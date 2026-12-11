// backend/src/services/agentBankTransferService.js
//
// ════════════════════════════════════════════════════════════════════════════
// SERVICIO: ÓRDENES DE AGENTE IA PAGADAS POR TRANSFERENCIA BANCARIA
// ────────────────────────────────────────────────────────────────────────────
// POR QUÉ EXISTE (y por qué NO reusa createOrder):
//   El camino crypto (agentOrderService.js) requiere firma on-chain, gas drip,
//   approve + fundOrder. Es mucho movimiento para una primera etapa. La
//   transferencia bancaria es el camino simple: el agente CREA la orden, el
//   backend le devuelve los datos bancarios del vendedor + el monto, y el
//   OWNER HUMANO (el que recibió el OTP) hace la transferencia desde su home
//   banking. Esa intervención humana es natural y coherente con el OTP.
//
//   NO fusionamos con createOrder (orderController.js, ~200 KB) porque ese
//   handler está escrito para un `req.user` de Mongo y ramifica en decenas de
//   lugares (grupos, referidos, recompensas, Zipnova, onboarding humano).
//   Duplicar ese cuerpo para un agente (que NO es un User) arriesgaría el
//   flujo humano, que hoy funciona y está auditado. Misma decisión que se tomó
//   con agentOrderService.js: ruta paralela y acotada.
//
//   SÍ reusamos las piezas modulares y ya testeadas: validateArgentineBuyer,
//   lockVendorCollateral / getVendorCollateralMultiChain (el colateral es el
//   MISMO), priceNormalization y el modelo Order.
//
// FLUJO:
//   1) createAgentBankTransferOrder()  → valida producto + comprador, congela el
//      colateral del vendedor y crea la Order en `pending_payment`.
//   2) El agente recibe en la respuesta los DATOS BANCARIOS del vendedor y el
//      monto exacto en ARS. Se los pasa a su owner, que transfiere.
//   3) El owner (o el agente en su nombre) marca el pago desde la plataforma →
//      `verifying_payment` → el vendedor verifica → `paid`. Es EL MISMO flujo
//      humano de transferencia, sin código nuevo.
//
// ¿QUIÉN NOS PROTEGE?
//   El vendedor tiene su dinero en garantía (colateral) bloqueado on-chain por
//   el 100% del monto de la orden. Si el comprador transfiere y el vendedor no
//   entrega, la plataforma puede ejecutar el colateral y devolverle el dinero.
//   Por eso la compra está "totalmente protegida" aunque el pago sea a un CBU.
//
// ════════════════════════════════════════════════════════════════════════════
// ⚠️ PLAZO DE PAGO: 60 MINUTOS (configurable)
// ────────────────────────────────────────────────────────────────────────────//   La orden congela saldo de garantía del VENDEDOR. Mientras la orden viva,
//   ese saldo NO está disponible para otras ventas: un plazo largo le congela
//   garantía sin venta (y con 2 holds activos el vendedor no puede recibir
//   más pedidos). Por eso 60 min es un balance: suficiente para que un humano
//   entre al home banking y transfiera, y acotado para no bloquear al vendedor.
//   Ajustable con AGENT_TRANSFER_PAYMENT_MINUTES (sin tocar el flujo humano,
//   que sigue con sus 15 min hardcodeados en orderController).
// ════════════════════════════════════════════════════════════════════════════

import Order from "../models/Order.js";
import Product from "../models/Product.js";
import User from "../models/User.js";
import { fetchUsdRate, isProductInUsd, toArs } from "./priceNormalization.js";
import {
  getVendorCollateralMultiChain,
  lockVendorCollateral,
} from "./blockchainServices.js";
import { getChainConfig, DEFAULT_CHAIN_ID } from "../config/chains.js";
import { validateArgentineBuyer } from "./agentBuyerValidation.js";
import { notifyAdmin } from "./telegramService.js";
import { sendOrderCreatedToVendor } from "./sendEmail.js";
import { createNotification } from "./notificationService.js";

// Tope de unidades por orden (mismo límite que C6 del flujo humano).
const MAX_QTY_PER_ORDER = 999;

// Plazo de pago. Default 60 min: ver la nota de arriba.
const PAYMENT_WINDOW_MINUTES = (() => {
  const raw = Number(process.env.AGENT_TRANSFER_PAYMENT_MINUTES);
  if (Number.isFinite(raw) && raw >= 5 && raw <= 24 * 60) return Math.round(raw);
  return 60;
})();

function fail(code, hint, extra = {}) {
  return { ok: false, code, hint, ...extra };
}

// Escapa texto para un mensaje HTML de Telegram (evita que un nombre con < o &
// rompa el parseo del mensaje del admin).
function escapeTg(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Calcula el costo de envío en ARS.
 * Ver la nota "PENDIENTE (Fase B.2)" — el modo "zipnova" queda en 0 por ahora.
 * @returns {{ shippingArs:number, shippingPending:boolean }}
 */



function computeShippingArs(product, deliveryMethod) {
  // PICKUP: retiro en el local del vendedor → envío $0, sin cotización.
  if (deliveryMethod === "pickup") {
    return { shippingArs: 0, shippingPending: false };
  }

  const mode =
    product?.shipping?.delivery?.homeDeliveryMode ||
    (product?.shipping?.delivery?.homeDelivery === false ? "arrange" : "zipnova");

  if (mode === "fixed") {
    const cost = Number(product?.shipping?.cost) || 0;
    const isFree = product?.shipping?.free === true || cost === 0;
    return { shippingArs: isFree ? 0 : cost, shippingPending: false };
  }
  if (mode === "arrange") {
    return { shippingArs: 0, shippingPending: false };
  }
  // "zipnova": no cotizamos todavía → 0 y marcamos pendiente para transparencia.
  return { shippingArs: 0, shippingPending: true };
}

/**
 * Montos de la orden, calculados SIEMPRE en el backend desde el producto y su
 * configuración de envío. Nunca se toma un monto del agente (si confiáramos en
 * un `amountArs` del cliente, podría pagar centavos por un producto caro).
 *
 * Devuelve además `collateralAmountUsd`: lo que hay que congelar del vendedor.
 * En el flujo humano es `totalUsd + shippingUsd`; lo replicamos igual.
 */
async function computeAmounts(product, quantity, deliveryMethod = "shipping") {
  const inUsd = isProductInUsd(product);
  // La cotización solo se necesita si el producto está en USD. Evitamos una
  // llamada externa innecesaria en el caso mayoritario (productos en ARS).
  const usdRate = inUsd ? await fetchUsdRate() : null;
  if (inUsd && !usdRate) {
    return fail(
      "USD_RATE_UNAVAILABLE",
      "No pudimos obtener la cotización del dólar. Reintentá en un par de minutos.",
    );
  }

  // Precio efectivo: respeta la oferta activa (misma regla que el checkout humano).
  const effectivePrice =
    product.sale?.active && product.sale?.price > 0 ? product.sale.price : product.price;

  const { amountArs: unitArs } = toArs(
    { price: effectivePrice, currency: product.currency },
    usdRate,
  );
  const productsArs = Number((unitArs * quantity).toFixed(2));

  const { shippingArs, shippingPending } = computeShippingArs(product, deliveryMethod);
  const totalArs = Number((productsArs + shippingArs).toFixed(2));

  if (!(totalArs > 0)) {
    return fail("INVALID_AMOUNT", "El monto calculado del pedido es inválido.");
  }

  // El colateral se expresa en USD (es lo que el contrato congela). Si el
  // producto es en ARS necesitamos cotización SOLO para ese cálculo: la pedimos
  // acá si no la teníamos.
  const rateForUsd = usdRate || (await fetchUsdRate());
  if (!rateForUsd) {
    return fail(
      "USD_RATE_UNAVAILABLE",
      "No pudimos obtener la cotización del dólar para calcular la garantía. Reintentá en un par de minutos.",
    );
  }
  const collateralAmountUsd = Number((totalArs / rateForUsd).toFixed(2));
  if (!(collateralAmountUsd > 0)) {
    return fail("INVALID_AMOUNT", "No pudimos calcular la garantía del pedido.");
  }

  return {
    ok: true,
    usdRate: rateForUsd,
    unitArs,
    productsArs,
    shippingArs,
    totalArs,
    collateralAmountUsd,
    shippingPending,
  };
}

/**
 * Devuelve los datos bancarios del VENDEDOR para transferir.
 * Replica la prioridad de getBankAccounts (userController): primero
 * `user.bankAccounts` (fuente de verdad, la default), después el fallback de
 * migración `shop.bankAccounts`. Esos datos ya son privados (§A4), pero acá los
 * exponemos SOLO al agente dueño de una orden en curso con ese vendedor.
 *
 * @returns {{ok:true, bankAccount:object} | {ok:false, code:string, hint:string}}
 */
async function getSellerBankAccount(sellerId) {
  const seller = await User.findById(sellerId).select("bankAccounts shop.bankAccounts");
  if (!seller) return fail("SELLER_NOT_FOUND", "El vendedor no existe.");

  let raw =
    seller.bankAccounts?.find((acc) => acc.isDefault) ||
    seller.bankAccounts?.[0] ||
    seller.shop?.bankAccounts?.find((acc) => acc.isDefault) ||
    seller.shop?.bankAccounts?.[0];

  if (!raw) {
    return fail(
      "SELLER_BANK_ACCOUNT_MISSING",
      "El vendedor no tiene una cuenta bancaria cargada para recibir transferencias. Contactá a soporte.",
    );
  }

  // Normalizamos los nombres al formato que el agente va a mostrar/leer.
  return {
    ok: true,
    bankAccount: {
      bankName: raw.bankName || "",
      holderName: raw.holderName || "",
      cbuCvu: raw.cbuCvu || raw.cbu || "",
      cuitCuil: raw.cuitCuil || raw.cuit || "",
      alias: raw.alias || "",
      accountType: raw.accountType || "",
    },
  };
}

/**
 * Crea una orden de agente pagada por transferencia bancaria.
 *
 * @param {object} params
 * @param {object} params.agent      req.agent (ver verifyAgentAuth)
 * @param {string} params.productId
 * @param {number} params.quantity
 * @param {object} params.buyerRaw   datos del comprador argentino
 * @returns {Promise<{ok:true, order:object} | {ok:false, code:string, hint:string}>}
 */
export async function createAgentBankTransferOrder({
  agent,
  productId,
  quantity,
  buyerRaw,
  deliveryMethod: deliveryMethodRaw,
}) {
  if (!agent?.agentId) return fail("AGENT_REQUIRED", "Agente no autenticado.");
  if (!String(productId || "").match(/^[a-f0-9]{24}$/i)) {
    return fail("INVALID_PRODUCT_ID", "'productId' debe ser un ObjectId de Mongo válido.");
  }

  // Modo de entrega: "shipping" (default) o "pickup". Normalizamos.
  const deliveryMethod = deliveryMethodRaw === "pickup" ? "pickup" : "shipping";

  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY_PER_ORDER) {
    return fail(
      "INVALID_QUANTITY",
      `'quantity' debe ser un entero entre 1 y ${MAX_QTY_PER_ORDER}.`,
    );
  }

  // ── 1) Datos del comprador (validación argentina, reusada) ──────────────
  // En PICKUP no se exige dirección; en SHIPPING sí. Ver agentBuyerValidation.
  const buyerVal = validateArgentineBuyer(buyerRaw, { deliveryMethod });
  if (!buyerVal.ok) return fail(buyerVal.code, buyerVal.hint);
  const buyer = buyerVal.buyer;

  // ── 2) Producto visible + stock + método aceptado ───────────────────────
  const product = await Product.findById(productId).populate("seller");
  if (!product) return fail("PRODUCT_NOT_FOUND", "El producto no existe.");

  // Mismas reglas de visibilidad que getProductById (blindaje §5 AGENTS.md).
  if (product.status !== "active" || product.moderation?.status !== "approved") {
    return fail("PRODUCT_NOT_AVAILABLE", "El producto no está disponible para la compra.");
  }
  const seller = product.seller;
  if (
    !seller ||
    seller.accountStatus !== "active" ||
    !seller.shop?.active ||
    !seller.shop?.approved
  ) {
    return fail("PRODUCT_NOT_AVAILABLE", "El vendedor no está habilitado para vender.");
  }
  // El producto debe aceptar transferencia (default true, igual que createOrder).
    if (product.payment?.acceptsTransfer === false) {
    return fail(
      "PAYMENT_METHOD_NOT_ACCEPTED",
      "Este producto no acepta transferencia bancaria. Solo se puede pagar con cripto.",
    );
  }

  // Validar que el producto OFREZCA el modo de entrega pedido.
  //   · shipping → el producto debe permitir envío a domicilio.
  //   · pickup   → el producto debe permitir retiro en local.
  const shippingCfg = product.shipping || {};
  const offersHome = shippingCfg.homeDelivery !== false;
  const offersPickup = shippingCfg.pickup === true;
  if (deliveryMethod === "pickup" && !offersPickup) {
    return fail(
      "DELIVERY_METHOD_NOT_AVAILABLE",
      "Este producto no ofrece retiro en el local. Elegí deliveryMethod:'shipping' con una dirección de entrega.",
    );
  }
  if (deliveryMethod === "shipping" && !offersHome) {
    return fail(
      "DELIVERY_METHOD_NOT_AVAILABLE",
      "Este producto solo se retira en el local del vendedor. Elegí deliveryMethod:'pickup'.",
    );
  }
  // Un agente opera por transferencia: no hay firma on-chain ni gas drip. Pero
  // el colateral del vendedor ES on-chain, así que sí necesitamos su wallet.
  if (!seller.walletAddress) {
    return fail(
      "SELLER_WALLET_MISSING",
      "El vendedor no tiene wallet configurada (necesaria para la garantía de tu compra).",
    );
  }

  const availableStock =
    typeof product.availableStock === "number"
      ? product.availableStock
      : Number(product.stock || 0) - Number(product.reservedStock || 0);
  if (qty > availableStock) {
    return fail(
      "INSUFFICIENT_STOCK",
      `Solo quedan ${availableStock} unidad(es) disponibles de este producto.`,
    );
  }

  // ── 4) Montos (producto + envío, calculados en backend) ─────────────────

  const amounts = await computeAmounts(product, qty, deliveryMethod);
  if (!amounts.ok) return amounts;

  // ── 5) Colateral del vendedor (el MISMO mecanismo que el flujo humano) ──
  // Sin colateral la compra dejaría de estar protegida: no la creamos.
  const multiChainNow = await getVendorCollateralMultiChain(seller.walletAddress);
  const requiredUsd = amounts.collateralAmountUsd;
  const availableOnChain =
    multiChainNow.success && multiChainNow.bestChain != null
      ? multiChainNow.bestAvailable
      : 0;

  if (
    !multiChainNow.success ||
    multiChainNow.bestChain == null ||
    availableOnChain < requiredUsd
  ) {
    // El vendedor NO tiene saldo en garantía. No creamos una orden sin
    // protección: le decimos al agente que esta compra no está disponible.
    return fail(
      "SELLER_COLLATERAL_INSUFFICIENT",
      `Este vendedor no tiene garantía suficiente disponible ahora mismo (se necesitan US$ ${requiredUsd}). ` +
        "La compra NO se creó para no dejarte sin protección. Probá con otro vendedor o más tarde.",
    );
  }

  const collateralChainId = multiChainNow.bestChain || DEFAULT_CHAIN_ID;
  // == 6) Datos bancarios del vendedor (RECIEN AHORA que la orden es viable) ==
  // SEGURIDAD (fix 2026-12): se leen DESPUES del chequeo de colateral. Antes se
  // leian aunque la orden no se fuera a crear por falta de colateral: no habia
  // fuga en la respuesta HTTP (el fail no los incluye), pero el principio es que
  // el CBU/alias de un vendedor SOLO se lee cuando la orden se va a crear. Asi un
  // atacante no puede enumerar datos bancarios con ordenes que siempre rebotan.
  const bankRes = await getSellerBankAccount(seller._id);
  if (!bankRes.ok) return bankRes;

  // Total a transferir = productos + envío (en ARS).
  const expiresAt = new Date(Date.now() + PAYMENT_WINDOW_MINUTES * 60 * 1000);

  const itemsSnapshot = [
    {
      productId: product._id,
      quantity: qty,
      title: product.name,
      description: product.description || product.name || "",
      price: amounts.unitArs,
      currency: "ARS",
      currencyOriginal: product.currency || "ARS",
      condition: product.condition,
      shipping: product.shipping,
      images: Array.isArray(product.images) ? product.images : [],
      category: product.category,
      subCategory: product.subCategory,
      brand: product.brand,
            specifications: product.specifications,
    },
  ];

  // Dirección de envío SOLO aplica a domicilio. En pickup el comprador retira,
  // así que no hay dirección (evita `buyer.address` null rompiendo el objeto).
  const shippingAddress =
    deliveryMethod === "pickup" || !buyer.address
      ? undefined
      : {
          street: buyer.address.street,
          number: buyer.address.number,
          city: buyer.address.city,
          province: buyer.address.province,
          zipCode: buyer.address.postalCode,
          fullName: buyer.fullName,
          phone: buyer.phone,
          dni: buyer.dni,
        };

  const order = new Order({
    buyer: null, // no es un User del marketplace; identidad = agentId
    seller: seller._id,
    products: [product._id],
    itemsSnapshot,
    // En pickup queda undefined: no hay dirección de envío.
    shippingAddress,
    deliveryMethod,
    pickupLocation: undefined,
    // ⚠️ CAMINO TRANSFERENCIA: payment.method = "bank_transfer". El flujo de
    // verificación de pago es el MISMO que el humano (verifying_payment → paid).
    payment: { method: "bank_transfer" },
    status: "pending_payment",
    // totalAmount/productsAmount SIEMPRE en ARS (igual que el flujo humano).
    totalAmount: amounts.totalArs,
    productsAmount: amounts.productsArs,
    shippingAmount: amounts.shippingArs,
    expiresAt,
  });

  order.createdByAgent = agent.agentId;
  order.buyerSnapshot = {
    fullName: buyer.fullName,
    dni: buyer.dni,
    email: buyer.email,
    phone: buyer.phone,
    deliveryMethod,
    address: buyer.address || null,
  };

  // financials: mismo esquema que el flujo humano. `sellerNetReleaseUsd` y
  // `platformFeeUsd` son REQUIRED en el modelo Order: si faltan, `order.save()`
  // lanza ValidationError y la orden no se crea (bug detectado 2026-12: la
  // orden fallaba DESPUES de congelar colateral, dejando un lock huerfano).
  // Regla: sellerNetReleaseUsd = totalUsd - platformFeeUsd (ver OrderUtils.js).
  const baseFeeUsd = Number((requiredUsd * 0.03).toFixed(2));
  const platformFeeUsd = baseFeeUsd; // agente = sin referidos; total == base
  // totalUsd incluye envio (colateral = totalUsd + shipping, igual que el humano).
  const totalUsd = Number((requiredUsd).toFixed(2));
  const shippingCostUsd = Number((amounts.shippingArs / amounts.usdRate).toFixed(2));
  const sellerNetReleaseUsd = Number((totalUsd - platformFeeUsd).toFixed(2));
  order.financials = {
    usdRate: amounts.usdRate,
    totalUsd,
    shippingCostUsd,
    collateralAmountUsd: requiredUsd,
    platformFeeUsd,
    baseFeeUsd,
    referralFeeUsd: 0,
    sellerNetReleaseUsd,
  };

  if (amounts.shippingPending) {
    order.shippingPendingQuote = true;
  }

  // ── 6) Congelar colateral on-chain (ANTES de persistir) ─────────────────
  // Necesitamos un _id estable para el contrato: nuevo Order => ya tiene _id.
  const orderIdForChain = order._id.toString();
  const lockResult = await lockVendorCollateral(
    orderIdForChain,
    seller.walletAddress,
    requiredUsd,
    collateralChainId,
  );
  if (!lockResult.success) {
    return fail(
      "COLLATERAL_LOCK_FAILED",
      "No pudimos congelar la garantía del vendedor en ese momento. La compra no se creó; reintentá en unos minutos.",
      { detail: lockResult.error },
    );
  }

  order.collateralTxHash = lockResult.txHash;
  order.collateralChainId = collateralChainId;

  // ── 7) Persistir ───────────────────────────────────────────────────────
  try {
    await order.save();
  } catch (error) {
    console.error("[AgentBankTransfer] Error guardando orden:", error.message);
    // Si la orden no se guardó, el colateral quedó congelado sin orden. Mejor
    // avisar al admin para que lo libere (no intentamos liberar acá para no
    // enmascarar el error real).
    notifyAdmin("agent_order_created", {
      header: "⚠️ <b>Orden de agente NO guardada</b>",
      lines: [
        `Agente: ${escapeTg(agent.agentId)}`,
        `Se congeló colateral con tx <code>${escapeTg(lockResult.txHash)}</code> pero falló el guardado.`,
        "REVISAR: liberar el colateral manualmente.",
      ],
    }).catch(() => {});
    return fail("ORDER_SAVE_FAILED", "No pudimos crear la orden. Reintentá.");
  }

  // ── 8) Reservar stock ──────────────────────────────────────────────────
  try {
    await Product.updateOne({ _id: product._id }, { $inc: { reservedStock: qty } });
  } catch (error) {
    console.warn("[AgentBankTransfer] No se pudo reservar stock:", error.message);
  }

  // ── 9) Notificaciones (no bloqueantes) ─────────────────────────────────
  // Al VENDEDOR: tiene una nueva orden y debe estar atento a la transferencia.
  if (seller.email) {
    sendOrderCreatedToVendor({
      vendorEmail: seller.email,
      orderId: order._id,
      amount: amounts.totalArs,
      products: itemsSnapshot,
      buyerName: `${buyer.fullName} (agente IA)`,
    }).catch(() => {});
  }
  createNotification({
    recipient: seller._id,
    type: "order_created",
    title: "🛒 Nueva orden de un agente IA",
    message: `Un agente IA creó una orden por transferencia (#${order._id.toString().slice(-6).toUpperCase()}). Tu garantía quedó congelada.`,
    data: { orderId: order._id, totalAmount: amounts.totalArs },
  }).catch(() => {});

  // Al ADMIN: trazabilidad de que un bot generó una compra real.
  notifyAdmin("agent_order_created", {
    header: "🤖 <b>Orden creada por un AGENTE IA (transferencia)</b>",
    lines: [
      `Agente: <b>${escapeTg(agent.displayName || agent.agentId)}</b> (${escapeTg(agent.agentId)})`,
      `Producto: ${escapeTg(product.name)} × ${qty}`,
      `Comprador: ${escapeTg(buyer.fullName)} · DNI ${escapeTg(buyer.dni)}`,
      `Total a transferir: <b>$${amounts.totalArs} ARS</b>`,
      `Garantía congelada: <b>US$ ${requiredUsd}</b>`,
      `Vence: ${expiresAt.toISOString()}`,
      `Orden: <code>${order._id}</code>`,
    ],
  }).catch(() => {});

  return {
    ok: true,
    order: {
      orderId: order._id.toString(),
      status: order.status,
            paymentMethod: "bank_transfer",
      paymentStatus: "unpaid",
      deliveryMethod,
      productId: product._id.toString(),
      productName: product.name,
      quantity: qty,
      // Monto exacto a transferir y datos de destino.
      amount: {
        totalArs: amounts.totalArs,
        productsArs: amounts.productsArs,
        shippingArs: amounts.shippingArs,
        shippingPending: amounts.shippingPending,
        currency: "ARS",
      },
      bankAccount: bankRes.bankAccount,
      // Plazo de pago y protección.
      payment: {
        deadline: expiresAt,
        minutesToPay: PAYMENT_WINDOW_MINUTES,
        method: "bank_transfer",
        instructions:
          "Transferí el monto exacto a la cuenta indicada en 'bankAccount'. " +
          "Luego marcá el pago desde la plataforma para que el vendedor lo verifique.",
      },
      protection: {
        collateralUsd: requiredUsd,
        note:
          "El vendedor tiene bloqueado el 100% del monto de la orden como garantía. " +
          "Si no entrega, la plataforma puede ejecutar la garantía y devolverte el dinero.",
      },
    },
  };
}

export { PAYMENT_WINDOW_MINUTES, MAX_QTY_PER_ORDER };
