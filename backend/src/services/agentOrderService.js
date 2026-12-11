// backend/src/services/agentOrderService.js
//
// ════════════════════════════════════════════════════════════════════════════
// SERVICIO: ÓRDENES CREADAS POR AGENTES IA (Fase B)
// ────────────────────────────────────────────────────────────────────────────
// Un agente compra UN PRODUCTO = UNA ORDEN. No implementamos carrito: el agente
// no es un humano, se comporta distinto. Si quiere varios productos del mismo
// vendedor, hace varias órdenes (o lo agrupamos en una etapa futura).
//
// Flujo:
//   1) createAgentOrder()  → validar producto/datos, crear Order pending_payment.
//   2) fundAgentOrder()    → drip de gas + approve + fundOrder (server signer).
//   3) getAgentOrder()     → estado para el agente.
//
// ⚠️ DIFERENCIA CLAVE con el humano: el comprador humano firma fundOrder desde
// el BROWSER (Crossmint client-side). El AGENTE no tiene browser: firmamos con
// el SERVER SIGNER de Crossmint (agentWalletService.signWithAgent). El resto
// del ciclo de vida (buffer, disputas, release) es IDÉNTICO al humano.
//
// ⚠️ NO tocamos el flujo humano de createOrder (200 KB, con grupos/referidos/
// importadores). Esta es una ruta paralela y acotada para agentes.
//
// ════════════════════════════════════════════════════════════════════════════
//  PENDIENTE (Fase B.2) — ENVÍO
// ────────────────────────────────────────────────────────────────────────────
//  El checkout humano tiene 3 modos de envío a domicilio
//  (product.shipping.delivery.homeDeliveryMode):
//    · "fixed"   → el vendedor fija product.shipping.cost (en ARS).  ✅ HOY lo
//                  contemplamos: lo sumamos al escrow (convertido a USD).
//    · "zipnova" → cotización dinámica por carrier según CP/peso.
//                  ⛔ HOY NO lo cotizamos: como no conocemos el carrier
//                  elegido, ponemos envío = 0 y marcamos `shippingPending`.
//                  PENDIENTE: integrar `quoteShipment` (zipnovaService) y hacer
//                  que el agente elija opción. Hasta entonces, este modo se
//                  acepta con envío 0 (a cargo del vendedor / a coordinar).
//    · "arrange" → a convenir, sin costo en checkout → envío = 0.
//  Retiro en sucursal ("pickup") → envío = 0. (No lo implementamos para
//  agentes en esta fase.)
// ════════════════════════════════════════════════════════════════════════════

import { ethers } from "ethers";
import Order from "../models/Order.js";
import Product from "../models/Product.js";
import { fetchUsdRate, isProductInUsd, toArs } from "./priceNormalization.js";
import {
  getEscrowChainConfig,
  getCrossmintChainName,
  ESCROW_DEFAULT_CHAIN_ID,
} from "../config/chains.js";
import { signWithAgent, getAgentWallet } from "./agentWalletService.js";
import { dripGasForAgent } from "./gasDripService.js";
import { verifyOrderFunded } from "./escrowServices.js";
import { validateArgentineBuyer } from "./agentBuyerValidation.js";
// Cotización de envío compartida con el camino transferencia: UNA sola fuente
// de verdad para el costo del flete (pickup/gratis/fixed/arrange/zipnova).
import { computeShippingArs as sharedComputeShippingArs } from "./agentBankTransferService.js";
import { notifyAdmin } from "./telegramService.js";
import { AGENT_CHAIN_NAME, AGENT_CHAIN_ID } from "./agentWalletService.js";

// ABI mínimo del ERC-20 (approve/allowance/balance/decimals) y del NeroEscrow.
const ERC20_ABI = [
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
  "function decimals() view returns (uint8)",
];
const ESCROW_FUND_ABI = [
  "function fundOrder(string _orderId, address _buyer, address _seller, address _tokenAddress, uint256 _amount)",
];

// Tope de unidades por orden (anti-abuso, igual que C6 del flujo humano).
const MAX_QTY_PER_ORDER = 999;

function fail(code, hint, extra = {}) {
  return { ok: false, code, hint, ...extra };
}

// Escapa texto para insertarlo en un mensaje HTML de Telegram (evita que un
// nombre de producto/comprador con < o & rompa el parseo del mensaje).
function escapeTg(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Cotizacion de envio del camino CRIPTO.
 *
 * Reusa la MISMA logica que el camino transferencia (agentBankTransferService):
 * pickup $0, envio gratis $0, `fixed` precio del vendedor, `arrange` $0 y
 * `zipnova` con `quoteShipment()` REAL (solo domicilio, con el origen del
 * vendedor). Antes aca "zipnova" quedaba en 0 "pendiente" y el agente compraba
 * sin pagar envio.
 *
 * @returns {Promise<{shippingArs:number, meta?:object} | {ok:false, code:string, hint:string}>}
 */
async function computeShippingArs(product, deliveryMethod, buyer, seller) {
  return sharedComputeShippingArs(product, deliveryMethod, buyer, seller);
}

/**
 * Convierte a USD: producto (ARS o USD) + envío (ARS).
 * ⚠️ El monto se calcula EN EL BACKEND desde el producto y su config de envío,
 * NUNCA se toma del agente (si confiáramos en un `amountUsd` del cliente, un
 * agente podría pagar centavos por un producto caro).
 */
async function computeAmounts(product, quantity, deliveryMethod = "shipping", buyer = null, seller = null) {
  const inUsd = isProductInUsd(product);
  const usdRate = await fetchUsdRate();
  if (!usdRate) {
    return fail(
      "USD_RATE_UNAVAILABLE",
      "No pudimos obtener la cotización del dólar. Reintentá en un par de minutos.",
    );
  }

  const unitArs = inUsd ? toArs(product.price, usdRate) : Number(product.price);
  const productsArs = unitArs * quantity;

  // Costo de envío REAL (misma lógica que la transferencia). Puede devolver error.
  const shipping = await computeShippingArs(product, deliveryMethod, buyer, seller);
  if (shipping.ok === false) return shipping;
  const { shippingArs } = shipping;
  const totalArs = productsArs + shippingArs;

  const productsUsd = Number((productsArs / usdRate).toFixed(2));
  const shippingUsd = Number((shippingArs / usdRate).toFixed(2));
  const totalUsd = Number((productsUsd + shippingUsd).toFixed(2));

  if (!(totalUsd > 0)) {
    return fail("INVALID_AMOUNT", "El monto calculado del pedido es inválido.");
  }
  return {
    ok: true,
    usdRate,
    productsArs,
    shippingArs,
    totalArs,
    productsUsd,
    shippingUsd,
    totalUsd,
    shippingPending: false,
  };
}

/**
 * Crea una orden pendiente de pago para un agente (1 producto).
 */
export async function createAgentOrder({ agent, productId, quantity, buyerRaw, chain }) {
  if (!agent?.agentId) return fail("AGENT_REQUIRED", "Agente no autenticado.");
  if (!String(productId || "").match(/^[a-f0-9]{24}$/i)) {
    return fail("INVALID_PRODUCT_ID", "'productId' debe ser un ObjectId de Mongo válido.");
  }

  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY_PER_ORDER) {
    return fail(
      "INVALID_QUANTITY",
      `'quantity' debe ser un entero entre 1 y ${MAX_QTY_PER_ORDER}.`,
    );
  }

  // ── 1) Datos del comprador (validación argentina) ──────────────────────
  const buyerVal = validateArgentineBuyer(buyerRaw);
  if (!buyerVal.ok) return fail(buyerVal.code, buyerVal.hint);
  const buyer = buyerVal.buyer;

  // ── 2) Producto visible + stock ────────────────────────────────────────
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
  if (!seller.walletAddress) {
    return fail("SELLER_WALLET_MISSING", "El vendedor no tiene wallet configurada.");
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

  // ── 3) Montos (producto + envío, calculados en backend) ────────────────
  const amounts = await computeAmounts(product, qty, "shipping", buyer, seller);
  if (!amounts.ok) return amounts;

  // ── 4) Red + token ─────────────────────────────────────────────────────
  const chainName = chain || AGENT_CHAIN_NAME;
  if (chainName !== AGENT_CHAIN_NAME) {
    return fail("CHAIN_NOT_SUPPORTED", `Solo soportamos la red "${AGENT_CHAIN_NAME}" para agentes.`);
  }
  const cfg = getEscrowChainConfig(AGENT_CHAIN_ID);
  if (!cfg.contractAddress || !cfg.tokenAddress) {
    return fail(
      "ESCROW_NOT_CONFIGURED",
      "El escrow no está configurado para esta red (falta contrato o token en el .env).",
    );
  }

  // ── 5) Crear el documento Order ────────────────────────────────────────
  const itemsSnapshot = [
    {
      productId: product._id,
      title: product.name,
      description: product.description || product.name || "",
      price: product.price,
      quantity: qty,
      image:
        (Array.isArray(product.images) && product.images[0]) ||
        (product.image ? product.image : ""),
    },
  ];

  const order = new Order({
    buyer: null, // no es un User del marketplace; identidad = agentId
    seller: seller._id,
    products: [product._id],
    itemsSnapshot,
    shippingAddress: {
      street: buyer.address.street,
      number: buyer.address.number,
      city: buyer.address.city,
      province: buyer.address.province,
      zipCode: buyer.address.postalCode,
      fullName: buyer.fullName,
      phone: buyer.phone,
      dni: buyer.dni,
    },
    deliveryMethod: "shipping",
    payment: {
      method: "crypto",
      token: cfg.tokenSymbol,
      tokenAddress: cfg.tokenAddress,
      status: "unpaid",
      chainId: AGENT_CHAIN_ID,
    },
    status: "pending_payment",
    // totalAmount en ARS (igual que las órdenes humanas). Incluye envío.
    totalAmount: amounts.totalArs,
    productsAmount: amounts.productsArs,
  });

  // ── 6) Campos de agente (auditoría + trazabilidad) ─────────────────────
  order.createdByAgent = agent.agentId;
  order.buyerSnapshot = {
    fullName: buyer.fullName,
    dni: buyer.dni,
    email: buyer.email,
    phone: buyer.phone,
    address: buyer.address,
  };

  // financials: el escrow = productos (USD) + envío (USD). El fee 3% se cobra
  // sobre el total retenido (igual que el flujo humano).
  const platformFeeUsd = Number((amounts.totalUsd * 0.03).toFixed(2));
  order.financials = {
    usdRate: amounts.usdRate,
    totalUsd: amounts.productsUsd,
    shippingCostUsd: amounts.shippingUsd,
    escrowAmountUsd: amounts.totalUsd, // lo que el agente fondea (productos + envío)
    platformFeeUsd,
    sellerNetReleaseUsd: Number((amounts.totalUsd - platformFeeUsd).toFixed(2)),
  };

  // Marca si el envío quedó pendiente de cotizar (modo zipnova).
  if (amounts.shippingPending) {
    order.shippingPendingQuote = true;
  }

  try {
    await order.save();
  } catch (error) {
    console.error("[AgentOrder] Error guardando orden:", error.message);
    return fail("ORDER_SAVE_FAILED", "No pudimos crear la orden. Reintentá.");
  }

  // ── 7) Reservar stock ──────────────────────────────────────────────────
  try {
    await Product.updateOne({ _id: product._id }, { $inc: { reservedStock: qty } });
  } catch (error) {
    console.warn("[AgentOrder] No se pudo reservar stock:", error.message);
  }

  // ── 8) Notificar al admin por Telegram (no bloqueante) ─────────────────
  notifyAdmin("agent_order_created", {
    header: "🤖 <b>Orden creada por un AGENTE IA</b>",
    lines: [
      `Agente: <b>${escapeTg(agent.displayName || agent.agentId)}</b> (${escapeTg(agent.agentId)})`,
      `Producto: ${escapeTg(product.name)} × ${qty}`,
      `Comprador: ${escapeTg(buyer.fullName)} · DNI ${escapeTg(buyer.dni)}`,
      `Envío a: ${escapeTg(buyer.address.city)}, ${escapeTg(buyer.address.province)} (CP ${escapeTg(buyer.address.postalCode)})`,
      `Total a fondear: <b>US$ ${amounts.totalUsd}</b>${amounts.shippingPending ? " (envío a cotizar)" : ""}`,
      `Orden: <code>${order._id}</code>`,
    ],
  }).catch(() => {});

  return {
    ok: true,
    order: {
      orderId: order._id.toString(),
      status: order.status,
      productId: product._id.toString(),
      quantity: qty,
      productsArs: amounts.productsArs,
      shippingArs: amounts.shippingArs,
      shippingPending: amounts.shippingPending,
      totalArs: amounts.totalArs,
      escrowAmountUsd: amounts.totalUsd,
      productsUsd: amounts.productsUsd,
      shippingUsd: amounts.shippingUsd,
      usdRate: amounts.usdRate,
      tokenSymbol: cfg.tokenSymbol,
      tokenAddress: cfg.tokenAddress,
      chain: chainName,
      chainId: AGENT_CHAIN_ID,
      escrowContractAddress: cfg.contractAddress,
      sellerAddress: seller.walletAddress,
      paymentStatus: "unpaid",
    },
  };
}

/**
 * Fondea la orden del agente: drip de gas + approve + fundOrder (server signer).
 *
 * ⚠️ El drip va DESPUÉS de crear la orden: un bot sin intención de comprar no
 * puede "chuparnos" gas.
 */
export async function fundAgentOrder({ agent, orderId }) {
  if (!agent?.agentId) return fail("AGENT_REQUIRED", "Agente no autenticado.");
  if (!orderId) return fail("INVALID_ORDER_ID", "Falta orderId.");

  const order = await Order.findById(orderId);
  if (!order) return fail("ORDER_NOT_FOUND", "La orden no existe.");
  if (order.createdByAgent !== agent.agentId) {
    return fail("FORBIDDEN", "Esta orden no pertenece a tu agente.");
  }
  if (order.status !== "pending_payment") {
    return fail("ORDER_NOT_PAYABLE", `La orden está en estado "${order.status}" y no se puede pagar.`);
  }
  if (order.payment?.status === "funded") {
    return fail("ALREADY_FUNDED", "La orden ya está fondeada.");
  }

  const chainId = Number(order.payment?.chainId || AGENT_CHAIN_ID);
  const cfg = getEscrowChainConfig(chainId);
  if (!cfg.contractAddress || !cfg.tokenAddress) {
    return fail("ESCROW_NOT_CONFIGURED", "El escrow no está configurado para esta red.");
  }
  if (!order.financials?.escrowAmountUsd) {
    return fail("ORDER_WITHOUT_AMOUNT", "La orden no tiene un monto para fondear.");
  }

  // ── 1) Wallet del agente ──────────────────────────────────────────────
  const agentWallet = await getAgentWallet(agent.agentId);
  if (!agentWallet) return fail("AGENT_WALLET_MISSING", "Tu agente no tiene wallet Crossmint.");
  const buyerAddress = agentWallet.address;

  // ── 2) Drip de gas (solo para un agente con orden ya creada) ──────────
  const drip = await dripGasForAgent({
    agentId: agent.agentId,
    walletAddress: buyerAddress,
    reason: "agent_order",
    refId: order._id,
    chainId,
  });
  if (!drip.success) {
    return fail("GAS_DRIP_FAILED", drip.error || "No pudimos entregar gas a tu wallet.");
  }

  // ── 3) Wallet del vendedor (on-chain seller) ──────────────────────────
  const sellerDoc = await Product.findById(order.products?.[0]).populate("seller");
  const sellerWallet = sellerDoc?.seller?.walletAddress;
  if (!sellerWallet) {
    return fail("SELLER_WALLET_MISSING", "El vendedor no tiene wallet configurada.");
  }

  // ── 4) approve + fundOrder (server signer) ────────────────────────────
  const provider = new ethers.JsonRpcProvider(cfg.chain.rpc);
  const token = new ethers.Contract(cfg.tokenAddress, ERC20_ABI, provider);
  const tokenDecimals = Number(cfg.tokenDecimals || 6);
  const amountUnits = ethers.parseUnits(
    String(order.financials.escrowAmountUsd),
    tokenDecimals,
  );

  // Saldo suficiente?
  const balance = await token.balanceOf(buyerAddress).catch(() => null);
  if (balance !== null && balance < amountUnits) {
    return fail(
      "INSUFFICIENT_FUNDS",
      `Tu wallet no tiene saldo suficiente. Se necesitan ${order.financials.escrowAmountUsd} ${cfg.tokenSymbol} y hay ${ethers.formatUnits(balance, tokenDecimals)}.`,
    );
  }

  // 4a) approve si el allowance es bajo.
  const allowance = await token.allowance(buyerAddress, cfg.contractAddress).catch(() => 0n);
  if (allowance < amountUnits) {
    const approveData = token.interface.encodeFunctionData("approve", [
      cfg.contractAddress,
      amountUnits,
    ]);
    const approved = await signWithAgent(agent.agentId, { to: cfg.tokenAddress, data: approveData });
    if (!approved.success) {
      return fail("APPROVE_FAILED", approved.error || "No se pudo autorizar el uso del token.");
    }
    await waitForAllowance(provider, token, buyerAddress, cfg.contractAddress, amountUnits);
  }

  // 4b) fundOrder (buyer = wallet del agente; el contrato usa msg.sender).
  const escrowIface = new ethers.Interface(ESCROW_FUND_ABI);
  const fundData = escrowIface.encodeFunctionData("fundOrder", [
    String(order._id),
    buyerAddress,
    sellerWallet,
    cfg.tokenAddress,
    amountUnits,
  ]);
  const funded = await signWithAgent(agent.agentId, {
    to: cfg.contractAddress,
    data: fundData,
  });
  if (!funded.success) {
    return fail("FUND_FAILED", funded.error || "No se pudo fondear el escrow.");
  }

  // ── 5) Verificación on-chain REAL ─────────────────────────────────────
  const verification = await verifyOrderFunded(
    String(order._id),
    order.financials.escrowAmountUsd,
    chainId,
  );
  if (!verification.success || !verification.funded || !verification.amountMatches) {
    return fail(
      "FUND_NOT_VERIFIED",
      "La transacción se envió pero el escrow no quedó fondeado correctamente on-chain.",
      { txHash: funded.txHash },
    );
  }

  // ── 6) Persistir estado ───────────────────────────────────────────────
  order.payment.status = "funded";
  order.payment.txHash = funded.txHash;
  order.payment.fundedAt = new Date();
  order.status = "paid";
  await order.save();

  // Stock: convertir reserva en venta.
  const qty = order.itemsSnapshot?.[0]?.quantity || 0;
  try {
    await Product.updateOne(
      { _id: order.products?.[0] },
      { $inc: { reservedStock: -qty, sold: qty } },
    );
  } catch (_) {
    /* No crítico */
  }

  return {
    ok: true,
    order: {
      orderId: order._id.toString(),
      status: order.status,
      paymentStatus: "funded",
      txHash: funded.txHash,
      escrowAmountUsd: order.financials.escrowAmountUsd,
      chain: getCrossmintChainName(chainId),
    },
  };
}

/**
 * Espera (con timeout) a que el allowance on-chain sea ≥ amount.
 */
async function waitForAllowance(provider, token, owner, spender, amount, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const current = await token.allowance(owner, spender).catch(() => 0n);
    if (current >= amount) return true;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

/**
 * Devuelve el estado de una orden del agente.
 *
 * Sirve para los DOS caminos: escrow crypto (agentOrderService) y transferencia
 * bancaria (agentBankTransferService). Ambos persisten en la colección Order,
 * así que un único GET cubre a los dos. Los campos propios del escrow
 * (txHash, escrowAmountUsd) quedan en null/undefined para una orden bancaria.
 */
export async function getAgentOrder({ agent, orderId }) {
  if (!agent?.agentId) return { ok: false, message: "Agente no autenticado." };
  const order = await Order.findOne({ _id: orderId, createdByAgent: agent.agentId });
  if (!order) return { ok: false, message: "Orden no encontrada." };

  const isBankTransfer = order.payment?.method === "bank_transfer";

  return {
    ok: true,
    order: {
      orderId: order._id.toString(),
      status: order.status,
      paymentMethod: order.payment?.method || "crypto",
      paymentStatus: order.payment?.status || "unpaid",
      txHash: order.payment?.txHash || null,
      totalArs: order.totalAmount,
      shippingPending: Boolean(order.shippingPendingQuote),
      // Datos del escrow crypto (null en una orden por transferencia).
      escrowAmountUsd: isBankTransfer
        ? undefined
        : order.financials?.escrowAmountUsd,
      // Garantía congelada del vendedor (existe en ambos caminos).
      collateralAmountUsd:
        order.financials?.collateralAmountUsd ?? order.financials?.escrowAmountUsd ?? null,
      productsUsd: order.financials?.totalUsd,
      shippingUsd: order.financials?.shippingCostUsd,
      quantity: order.itemsSnapshot?.[0]?.quantity,
      productName: order.itemsSnapshot?.[0]?.title,
      // Plazo: para una orden bancaria `expiresAt` es la hora límite de pago.
      expiresAt: order.expiresAt || null,
      createdAt: order.createdAt,
    },
  };
}
