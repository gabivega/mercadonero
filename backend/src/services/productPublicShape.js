// backend/src/services/productPublicShape.js
//
// ════════════════════════════════════════════════════════════════════════════
// SHAPE PÚBLICO DE UN PRODUCTO — lo que el MCP puede devolver
// ────────────────────────────────────────────────────────────────────────────
// El endpoint HTTP `getProductById` devuelve el documento CASI completo: trae
// `providerRef` (proveedor, `costPvpArs`, códigos), `moderation` (quién aprobó,
// cuándo), `seller` populado con `walletAddress`/`accountStatus` y campos
// internos de métricas. Nada de eso es daño para un humano mirando su propia
// ficha, pero NO debe salir por un canal para agentes.
//
// Acá definimos una LISTA BLANCA: sólo estos campos se exponen vía MCP.
// Si se agrega un campo al modelo, NO se filtra solo: hay que agregarlo acá,
// que es exactamente lo que queremos (fail-closed).
//
// ⚠️ El endpoint HTTP NO usa esto: sigue igual (compat de contrato, §3).
// ════════════════════════════════════════════════════════════════════════════

// Campos de primer nivel que SÍ salen. El resto se descarta.
const PUBLIC_TOP_FIELDS = [
  "_id",
  "name",
  "slug",
  "price",
  "currency",
  "condition",
  "stock",
  "brand",
  "model",
  "subCategory",
  "category",
  "listingType",
  "images",
  "description",
  "specifications",
  "sellerVerificationLevel",
  "rating",
  "sold",
  "location",
  "createdAt",
];

// Sub-shape de `sale` (sólo lo informativo).
function publicSale(sale) {
  if (!sale || typeof sale !== "object") return undefined;
  return {
    active: Boolean(sale.active),
    price: Number(sale.price) || 0,
  };
}

// Sub-shape de `referral` (sólo lo público: si hay reintegro y cuánto).
function publicReferral(referral) {
  if (!referral || typeof referral !== "object") return undefined;
  return {
    enabled: Boolean(referral.enabled),
    percent: Number(referral.percent) || 0,
    ...(referral.referrerSharePercent !== undefined
      ? { referrerSharePercent: Number(referral.referrerSharePercent) || 0 }
      : {}),
    ...(referral.programEnabled !== undefined
      ? { programEnabled: Boolean(referral.programEnabled) }
      : {}),
  };
}

// Sub-shape de `socialSelling` (tiers de compra grupal + grupos activos).
function publicSocialSelling(ss) {
  if (!ss || typeof ss !== "object") return undefined;
  return {
    enabled: Boolean(ss.enabled),
    durationHours: Number(ss.durationHours) || 0,
    tiers: ss.tiers && typeof ss.tiers === "object" ? ss.tiers : {},
    activePoolsCount: Number(ss.activePoolsCount) || 0,
  };
}

// Sub-shape de `shipping` (lo que el comprador necesita saber).
function publicShipping(shipping) {
  if (!shipping || typeof shipping !== "object") return undefined;
  return {
    isDigital: Boolean(shipping.isDigital),
    free: Boolean(shipping.free),
    cost: Number(shipping.cost) || 0,
    shippingTime: shipping.shippingTime || "",
    ...(shipping.delivery && typeof shipping.delivery === "object"
      ? {
          delivery: {
            homeDelivery: Boolean(shipping.delivery.homeDelivery),
            pickup: Boolean(shipping.delivery.pickup),
            homeDeliveryMode: shipping.delivery.homeDeliveryMode || "",
          },
        }
      : {}),
  };
}

// Sub-shape de `payment` (medios aceptados).
function publicPayment(payment) {
  if (!payment || typeof payment !== "object") return undefined;
  return {
    acceptsTransfer: Boolean(payment.acceptsTransfer),
    acceptsCrypto: Boolean(payment.acceptsCrypto),
  };
}

// Sub-shape del vendedor: SOLO lo público (nombre de tienda + badge).
function publicSeller(seller, fallbackVerification) {
  const obj = seller && typeof seller === "object" ? seller : null;
  const level =
    obj?.verificationLevel ||
    (obj?.isVerified || fallbackVerification ? "blue" : "none");
  return {
    shopName: obj?.shop?.name || obj?.name || obj?.username || "",
    username: obj?.username || "",
    verificationLevel: level,
  };
}

/**
 * Recorta un producto (lean o doc) al shape público apto para MCP.
 *
 * @param {object} raw  Documento/lean de Product.
 * @param {object} [opts]
 * @param {boolean} [opts.includeDescription=true]  Las búsquedas omiten la
 *   descripción; la ficha la incluye.
 * @returns {object}
 */
export function toPublicProduct(raw, opts = {}) {
  if (!raw || typeof raw !== "object") return null;
  const includeDescription = opts.includeDescription !== false;

  const out = {};
  for (const key of PUBLIC_TOP_FIELDS) {
    if (raw[key] === undefined) continue;
    if (key === "description" && !includeDescription) continue;
    out[key] = raw[key];
  }

  out._id = String(raw._id);
  out.name = raw.name || "";
  out.slug = raw.slug || "";
  out.price = Number(raw.price) || 0;
  out.currency = raw.currency || "ARS";
  out.condition = raw.condition || "new";
  out.stock = Number(raw.stock) || 0;
  out.brand = raw.brand || "";
  out.subCategory = raw.subCategory || "";
  out.category = raw.category || "";
  out.listingType = raw.listingType || "product";
  out.rating = Number(raw.rating) || 0;
  out.sold = Number(raw.sold) || 0;
  out.images = Array.isArray(raw.images)
    ? raw.images
        .map((img) => (typeof img === "string" ? img : img?.url))
        .filter(Boolean)
    : [];
  out.specifications = Array.isArray(raw.specifications)
    ? raw.specifications
        .filter((s) => s && s.key)
        .map((s) => ({ key: String(s.key), value: String(s.value ?? "") }))
    : [];
  out.location = raw.location
    ? { city: raw.location.city || "", province: raw.location.province || "" }
    : { city: "", province: "" };

  const sale = publicSale(raw.sale);
  if (sale) out.sale = sale;
  const referral = publicReferral(raw.referral);
  if (referral) out.referral = referral;
  const socialSelling = publicSocialSelling(raw.socialSelling);
  if (socialSelling) out.socialSelling = socialSelling;
  const shipping = publicShipping(raw.shipping);
  if (shipping) out.shipping = shipping;
  const payment = publicPayment(raw.payment);
  if (payment) out.payment = payment;

  out.seller = publicSeller(raw.seller, raw.sellerIsVerified);
  out.sellerVerificationLevel = out.seller.verificationLevel;

  out.url = raw.slug ? `https://mercadonero.com/producto/${raw.slug}` : "";
  return out;
}

export default toPublicProduct;
