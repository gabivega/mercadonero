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
// Cotización real de envío: MISMA función que usa el checkout humano
// (createOrder → /api/shipping/quote). El origen sale de ZIPNOVA_ORIGIN_ID.
import { quoteShipment } from "./zipnovaService.js";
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
 * Calcula el costo de envio EN ARS para una orden de agente.
 *
 * Espeja EXACTAMENTE la logica del checkout humano (createOrder), pero SIN el
 * paso de "la opcion que eligio el comprador": el agente no ve la cotizacion
 * antes de comprar, asi que tomamos la opcion MAS BARATA (sort_by: "price").
 *
 * Reglas (en este orden):
 *   1. PICKUP                 -> $0 (retira en el local del vendedor).
 *   2. Envio gratis / digital -> $0 (`shipping.free` o `shipping.isDigital`).
 *   3. Modo "fixed"           -> el precio fijo que cargo el vendedor.
 *   4. Modo "arrange"         -> $0, se coordina por fuera.
 *   5. Modo "zipnova"         -> cotizacion REAL con el CP del comprador.
 *      Si Zipnova falla, NO inventamos un precio: devolvemos error para que la
 *      orden no se cree con envio en 0 (antes quedaba "pendiente" con
 *      `shippingPendingQuote` y el comprador pagaba de menos).
 *
 * @returns {Promise<{shippingArs:number, meta?:object} | {ok:false, code:string, hint:string}>}
 */
export async function computeShippingArs(product, deliveryMethod, buyer, seller) {
  // 1) PICKUP: retiro en el local del vendedor -> envio $0, sin cotizacion.
  if (deliveryMethod === "pickup") {
    return { shippingArs: 0 };
  }

  // 2) Envio gratis / producto digital: no se cobra flete (misma regla que
  //    `isOrderShippingFree` del checkout humano).
  if (product?.shipping?.free === true || product?.shipping?.isDigital === true) {
    return { shippingArs: 0 };
  }

  const mode =
    product?.shipping?.delivery?.homeDeliveryMode ||
    (product?.shipping?.delivery?.homeDelivery === false ? "arrange" : "zipnova");

  // 3) Precio fijo propio del vendedor.
  if (mode === "fixed") {
    const cost = Number(product?.shipping?.cost) || 0;
    return { shippingArs: cost > 0 ? cost : 0 };
  }
  // 4) A convenir: sin costo en el checkout.
  if (mode === "arrange") {
    return { shippingArs: 0 };
  }

    // 5) ZIPNOVA: cotización real. El ORIGEN es del VENDEDOR (multiorigen): cada
  //    seller despacha desde su propio depósito. Ver shop.location.zipnovaOriginId.
  //    El destino es la dirección del comprador, ya validada (CP de 4 dígitos
  //    o CPA y provincia real, ver agentBuyerValidation).
  const address = buyer?.address;
  if (!address?.postalCode) {
    return fail(
      "BUYER_ADDRESS_REQUIRED",
      "Para cotizar el envío necesitamos el código postal del comprador (buyer.address.postalCode).",
    );
  }

  // ── ORIGEN DEL ENVÍO ──────────────────────────────────────────────────
  // `shop.location.zipnovaOriginId` (multiorigen). Si el vendedor no tiene uno
  // cargado, caemos al default global del .env (ZIPNOVA_ORIGIN_ID), que es el
  // depósito de la tienda propia. NO inventamos un origen: si no hay ninguno,
  // no podemos cotizar y la orden no debe crearse.
  // ⚠️ El fallback está acotado: cuando entren vendedores de OTRAS ciudades hay
  // que cargarles su origin. Mientras el envío venga de una sola ciudad, el
  // default es correcto. Ver nota en User.js (shop.location.zipnovaOriginId).
  const sellerOriginId = seller?.shop?.location?.zipnovaOriginId ?? null;
  const fallbackOriginId = Number(process.env.ZIPNOVA_ORIGIN_ID) || null;
  const originId = sellerOriginId || fallbackOriginId;

  if (
    process.env.ENFORCE_SELLER_SHIPPING_ORIGIN === "true" &&
    !sellerOriginId
  ) {
    // Modo estricto (para cuando haya vendedores de varias ciudades): sin
    // origin propio NO se cotiza. Evita cotizar desde el depósito de la tienda
    // propia un despacho que saldría de otra ciudad (precio incorrecto).
    return fail(
      "SELLER_SHIPPING_ORIGIN_MISSING",
      "El vendedor todavía no tiene configurado su punto de despacho para cotizar el envío. Elegí retiro en el local o reintentá más tarde.",
    );
  }

  const dim = product?.shipping?.dimensions || {};
  const weightKg = Number(dim.weight);
  const length = Number(dim.length || dim.depth);
  const zipItem = {
    sku: product?.sku || undefined,
    description: product?.name || undefined,
    // Mismos defaults que usa createOrder cuando el producto no tiene medidas.
    weight: weightKg > 0 ? Math.ceil(weightKg * 1000) : 500,
    height: Number(dim.height) > 0 ? Math.ceil(Number(dim.height)) : 10,
    width: Number(dim.width) > 0 ? Math.ceil(Number(dim.width)) : 15,
    length: length > 0 ? Math.ceil(length) : 20,
  };

  const quoteRes = await quoteShipment({
    // Origen resuelto arriba (multiorigen). Si es null, buildQuoteBody cae al
    // ZIPNOVA_ORIGIN_ID del .env (mismo comportamiento que el checkout humano).
    origin_id: originId || undefined,
    declared_value: Number(product?.price) || 0,
    destination: {
      zipcode: String(address.postalCode).trim(),
      city: address.city,
      state: address.province,
      street: address.street,
      street_number: address.number,
    },
    items: [zipItem],
    type_packaging: "dynamic",
    sort_by: "price",
  });

  if (!quoteRes.success) {
    // Fallar ABIERTO seria cobrarle $0 de envio al comprador. Preferimos no
    // crear la orden y devolver un error explicable (el owner humano puede
    // reintentar o elegir pickup).
    return fail(
      "SHIPPING_QUOTE_UNAVAILABLE",
      "No pudimos cotizar el envio para ese codigo postal en este momento. Reintenta en unos minutos o elegi retiro en el local.",
      { detail: quoteRes.error || "Zipnova no respondio" },
    );
  }

  const raw =
    quoteRes.data?.all_results ||
    quoteRes.data?.results ||
    (Array.isArray(quoteRes.data) ? quoteRes.data : []);

        const options = (raw || [])
    .map((r) => ({
      // ⚠️ `price_incl_tax` viene EN PESOS (no en centavos): el checkout humano
      // lo usa tal cual, sin dividir (ver Checkout.jsx / CheckoutShippingSelector).
      // Se verificó contra la API: Córdoba → 14320 = $14.320.
      priceArs: Math.round(Number(r?.amounts?.price_incl_tax || 0)),
      carrierName: r?.carrier?.name || r?.carrier?.code || "Logistica",
      serviceName: r?.service_type?.name || r?.service_type?.code || "",
      // Un servicio es "a domicilio" si NO trae puntos de retiro. Los que los
      // traen (Correo Argentino/OCA) son "entrega en punto de entrega", una
      // opción DISTINTA que el agente no puede elegir (ver nota abajo).
      isHomeDelivery: !(Array.isArray(r?.pickup_points) && r.pickup_points.length > 0),
    }))
    .filter((o) => Number.isFinite(o.priceArs) && o.priceArs > 0)
    // ── SOLO A DOMICILIO ────────────────────────────────────────────────
    // Decisión de producto (2026-12): el comprador del agente ENTREGA UNA
    // DIRECCIÓN, no un punto de retiro. Si cotizáramos "punto de entrega"
    // (más barato: ~$14.000 vs ~$21.000) la orden quedaría con una dirección
    // que nunca se usa y el paquete terminaría en una sucursal por sorpresa.
    // El agente puede consultar las opciones con `quoteAgentShipping()` y
    // preguntarle a su owner, pero HOY solo se contrata domicilio.
    // Mejora futura: aceptar `shippingServiceCode` y dejar elegir el punto.
    .filter((o) => o.isHomeDelivery)
    .sort((a, b) => a.priceArs - b.priceArs);

  if (options.length === 0) {
    return fail(
      "SHIPPING_QUOTE_UNAVAILABLE",
      "No hay envio a domicilio disponible para ese codigo postal. Probá con retiro en el local del vendedor.",
    );
  }

  // La mas barata: el agente no eligio una opcion previa como el humano.
  const chosen = options[0];
  return {
    shippingArs: chosen.priceArs,
    meta: {
      carrierName: chosen.carrierName,
      serviceName: chosen.serviceName,
      // Todas las opciones a DOMICILIO (el agente le muestra esto a su owner).
      options,
    },
  };
}

/**
 * CONSULTA DE ENVÍO (NO crea orden, NO congela colateral).
 *
 * El agente la usa para mostrarla a su owner ANTES de comprar: "¿a domicilio
 * ($X, Y días) o retiro en el local (gratis)?". Así la decisión de cómo recibir
 * el pedido la toma el humano, no un default nuestro.
 *
 * ⚠️ Solo devuelve opciones de ENVÍO A DOMICILIO (ver nota en computeShippingArs).
 * El retiro en el local se informa aparte con `pickupAvailable`, sin precio.
 *
 * No requiere OTP ni auth: es información pública del producto y no mueve plata.
 *
 * @param {object} params
 * @param {string} params.productId
 * @param {object} params.buyerRaw  (necesitamos su CP para cotizar)
 * @param {number} [params.quantity]
 */
export async function quoteAgentShipping({ productId, buyerRaw, quantity = 1 }) {
  if (!String(productId || "").match(/^[a-f0-9]{24}$/i)) {
    return fail("INVALID_PRODUCT_ID", "'productId' debe ser un ObjectId de Mongo válido.");
  }
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY_PER_ORDER) {
    return fail("INVALID_QUANTITY", `'quantity' debe ser un entero entre 1 y ${MAX_QTY_PER_ORDER}.`);
  }

  const product = await Product.findById(productId).populate("seller");
  if (!product) return fail("PRODUCT_NOT_FOUND", "El producto no existe.");
  if (product.status !== "active" || product.moderation?.status !== "approved") {
    return fail("PRODUCT_NOT_AVAILABLE", "El producto no está disponible para la compra.");
  }
  const seller = product.seller;

  // Solo validamos lo necesario para cotizar: la dirección del comprador.
  const buyerVal = validateArgentineBuyer(buyerRaw, { deliveryMethod: "shipping" });
  if (!buyerVal.ok) return fail(buyerVal.code, buyerVal.hint);
  const buyer = buyerVal.buyer;

  const shippingCfg = product.shipping || {};
  const pickupAvailable = shippingCfg.pickup === true;
  const homeAvailable = shippingCfg.homeDelivery !== false;

  if (!homeAvailable) {
    return {
      ok: true,
      homeDelivery: { available: false, options: [], reason: "El vendedor solo ofrece retiro en el local." },
      pickup: { available: pickupAvailable, priceArs: 0 },
    };
  }

  // Envío gratis / digital: no hay nada que cotizar.
  if (shippingCfg.free === true || shippingCfg.isDigital === true) {
    return {
      ok: true,
      homeDelivery: {
        available: true,
        free: true,
        options: [{ priceArs: 0, carrierName: null, serviceName: "Envío gratis" }],
      },
      pickup: { available: pickupAvailable, priceArs: 0 },
    };
  }

  const shipping = await computeShippingArs(product, "shipping", buyer, seller);
  if (shipping.ok === false) return shipping;

  return {
    ok: true,
    homeDelivery: {
      available: true,
      free: false,
      options: shipping.meta?.options || [],
      // Referencia para el owner: el precio que se va a cobrar (la más barata).
      recommendedArs: shipping.shippingArs,
    },
    pickup: { available: pickupAvailable, priceArs: 0 },
    note:
      "Hoy solo se puede contratar envío a domicilio o retiro en el local. " +
      "Los precios son en pesos argentinos (ARS) y NO incluyen el producto.",
  };
}

/**
 * Montos de la orden, calculados SIEMPRE en el backend desde el producto y su
 * configuración de envío. Nunca se toma un monto del agente (si confiáramos en
 * un `amountArs` del cliente, podría pagar centavos por un producto caro).
 *
 * Devuelve además `collateralAmountUsd`: lo que hay que congelar del vendedor
 * (incluye el envío, igual que en el flujo humano).
 */
async function computeAmounts(product, quantity, deliveryMethod = "shipping", buyer = null, seller = null) {
  const inUsd = isProductInUsd(product);
  // La cotizacion solo se necesita si el producto esta en USD. Evitamos una
  // llamada externa innecesaria en el caso mayoritario (productos en ARS).
  const usdRate = inUsd ? await fetchUsdRate() : null;
  if (inUsd && !usdRate) {
    return fail(
      "USD_RATE_UNAVAILABLE",
      "No pudimos obtener la cotizacion del dolar. Reintenta en un par de minutos.",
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

  const shipping = await computeShippingArs(product, deliveryMethod, buyer, seller);
  if (shipping.ok === false) return shipping;
  const { shippingArs } = shipping;
  const totalArs = Number((productsArs + shippingArs).toFixed(2));

  if (!(totalArs > 0)) {
    return fail("INVALID_AMOUNT", "El monto calculado del pedido es invalido.");
  }

  // El colateral se expresa en USD (es lo que el contrato congela). Si el
  // producto es en ARS necesitamos cotizacion SOLO para ese calculo: la pedimos
  // aca si no la teniamos.
  const rateForUsd = usdRate || (await fetchUsdRate());
  if (!rateForUsd) {
    return fail(
      "USD_RATE_UNAVAILABLE",
      "No pudimos obtener la cotizacion del dolar para calcular la garantia. Reintenta en un par de minutos.",
    );
  }
  const collateralAmountUsd = Number((totalArs / rateForUsd).toFixed(2));
  if (!(collateralAmountUsd > 0)) {
    return fail("INVALID_AMOUNT", "No pudimos calcular la garantia del pedido.");
  }

  return {
    ok: true,
    usdRate: rateForUsd,
    unitArs,
    productsArs,
    shippingArs,
    totalArs,
    collateralAmountUsd,
    shippingMeta: shipping.meta || null,
    // Ya no hay "pendiente": si no se pudo cotizar, devolvimos error arriba.
    shippingPending: false,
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
  // Un producto publicado en USD nunca pasa por aca: la transferencia es en ARS
  // y el precio en divisa no se cobra por banco (ver productController).
  if (
    product.payment?.acceptsTransfer === false ||
    String(product.currency || "").toUpperCase() === "USD"
  ) {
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

    // `buyer` va para cotizar con su CP; `seller` para usar SU origen de Zipnova.
  const amounts = await computeAmounts(product, qty, deliveryMethod, buyer, seller);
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
          // ⚠️ El schema Order.shippingAddress usa `streetNumber` (no `number`).
          // Con `number`, Mongoose descartaba el campo en silencio y el
          // vendedor no veía la altura para despachar.
          streetNumber: buyer.address.number,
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

    // Guardamos carrier/servicio cotizados para que el VENDEDOR sepa cómo
  // despachar (mismo campo `shippingDetails` que usa el checkout humano). Solo
  // aplica a envío a domicilio con cotización real de Zipnova.
  if (deliveryMethod === "shipping" && amounts.shippingMeta) {
    order.shippingDetails = {
      provider: amounts.shippingMeta.carrierName,
      serviceName: amounts.shippingMeta.serviceName || undefined,
      quotedPrice: amounts.shippingArs,
    };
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
        shippingPending: false,
        shippingCarrier: amounts.shippingMeta?.carrierName || null,
        shippingService: amounts.shippingMeta?.serviceName || null,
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
