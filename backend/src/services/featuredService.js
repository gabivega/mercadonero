// services/featuredService.js
//
// ═══════════════════════════════════════════════════════════════════════════
// DESTACADOS DEL HOME — curaduría manual persistida en Mongo
// ═══════════════════════════════════════════════════════════════════════════
// Antes la lista vivía en `frontend/src/config/featuredProducts.js` (array de
// ids hardcodeado): cambiarla exigía editar un archivo y redeployar. Ahora
// vive en `SiteConfig.featured.productIds` y el admin la maneja desde el panel.
//
// DOS CONSUMIDORES, UNA SOLA REGLA:
//   · getFeaturedProducts()  → el Home (`GET /api/product/featured`).
//   · getFeaturedAdmin()     → el panel de admin (ver el estado de cada id).
// Ambos aplican la MISMA visibilidad que el catálogo público. Si destacás algo
// que no se ve, NO se muestra: destacar no revive publicaciones.
import mongoose from "mongoose";
import Product from "../models/Product.js";
import SiteConfig from "../models/SiteConfig.js";

// Tope defensivo del carrusel: el Home no necesita más que esto.
export const FEATURED_LIMIT = 18;
// Tope del largo de la lista guardada (para que el panel no la use como DB).
export const FEATURED_MAX_IDS = 60;

// ── REGLA DE VISIBILIDAD (copia de la de productController) ────────────────
// ⚠️ Es la MISMA regla que `sellerCanSellPublicly` en productController.js.
// Se repite acá (como en solicitudService) porque el controller no la exporta.
// Si cambia allá, hay que cambiarla acá: si no, el panel mostraría como
// "visible" algo que el catálogo descarta.
const sellerCanSellPublicly = (seller) => {
  // Seller no populado (sólo ObjectId): no hay datos para validar.
  if (!seller || typeof seller !== "object" || seller instanceof mongoose.Types.ObjectId) {
    return true;
  }
  if ((seller.accountStatus || "active") !== "active") return false;
  return seller.shop?.active === true && seller.shop?.approved === true;
};

// Fisher-Yates sobre una copia (no muta el original). Cada carga del Home
// devuelve un orden distinto: el carrusel no se ve "congelado".
const shuffle = (arr) => {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

// ¿Este producto se ve hoy en el catálogo público?
const isProductVisible = (p) =>
  Boolean(p) &&
  p.status === "active" &&
  p.moderation?.status === "approved" &&
  Boolean(p.seller) &&
  sellerCanSellPublicly(p.seller) &&
  (p.listingType !== "product" || Boolean(p.seller?.walletAddress));

// ═══════════════════════════════════════════════════════════════════════════
// CONFIG
// ═══════════════════════════════════════════════════════════════════════════

// Lee la config. Devuelve null si todavía no existe el documento (primer
// arranque) → quien llama decide si cae al fallback o trata la lista vacía.
export const getSiteConfig = async () => {
  const doc = await SiteConfig.findOne({ singleton: "main" }).lean();
  return doc || null;
};

// Lee los ids destacados en ORDEN. Devuelve null si NO hay config todavía
// (o sea: nunca se guardó una lista desde el panel). `null` ≠ `[]`:
//   · null → el caller usa el fallback del front (lista hardcodeada original).
//   · []   → el admin vació la lista a propósito (quiere el carrusel oculto).
export const getFeaturedIds = async () => {
  const doc = await getSiteConfig();
  if (!doc) return null;
  const ids = doc?.featured?.productIds || [];
  return ids.map((id) => String(id)).slice(0, FEATURED_MAX_IDS);
};

// ── FALLBACK LEGACY ──
// Mientras el admin nunca haya guardado una lista desde el panel, la lista
// hardcodeada original del front (`config/featuredProducts.js`) sigue siendo
// la fuente. Se sincroniza a mano en este array porque el backend no puede
// importar un archivo del frontend. Cuando el admin guarda por primera vez,
// la config de Mongo pasa a mandar y este fallback deja de usarse.
const LEGACY_FEATURED_IDS = [
  "6b00b9b5f30fcac0884b7352",
  "6b00b9d2f30fcac0884b7e5d",
  "6b00b9b4f30fcac0884b7328",
  "6b00b9cdf30fcac0884b7cac",
  "6b00b9aaf30fcac0884b6f1c",
  "6b00b9b3f30fcac0884b7299",
  "6b00b9caf30fcac0884b7b83",
  "6b00b9d7f30fcac0884b800c",
  "6b00b9a5f30fcac0884b6cb1",
  "6b00b988f30fcac0884b60f3",
  "6b00b9e7f30fcac0884b854a",
  "6b00b9b2f30fcac0884b7240",
  "6b00b9b5f30fcac0884b7389",
  "6b00b9d3f30fcac0884b7e9f",
  "6b00b9b6f30fcac0884b73c9",
];

// Lista EFECTIVA de destacados (config de Mongo o, si nunca hubo una, el
// fallback legacy). La usan tanto el Home como el panel.
export const getEffectiveFeaturedIds = async () => {
  const ids = await getFeaturedIds();
  if (ids !== null) return ids;
  return LEGACY_FEATURED_IDS.slice(0, FEATURED_MAX_IDS);
};

// Guarda la lista de ids (en orden). Devuelve la lista normalizada.
// Normalización: valida ObjectId, deduplica conservando la PRIMERA posición
// (el orden es la curaduría) y acota al tope.
export const setFeaturedIds = async (rawIds, adminUserId = null) => {
  const normalized = [];
  const seen = new Set();

  for (const raw of Array.isArray(rawIds) ? rawIds : []) {
    const id = String(raw || "").trim();
    if (!mongoose.Types.ObjectId.isValid(id) || id.length !== 24) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    normalized.push(id);
    if (normalized.length >= FEATURED_MAX_IDS) break;
  }

  const doc = await SiteConfig.findOneAndUpdate(
    { singleton: "main" },
    {
      $set: {
        "featured.productIds": normalized,
        "featured.updatedBy": adminUserId,
        "featured.updatedAt": new Date(),
      },
    },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  ).lean();

  return { ids: normalized, config: doc };
};

// ═══════════════════════════════════════════════════════════════════════════
// HOME — productos destacados (los que se MUESTRAN)
// ═══════════════════════════════════════════════════════════════════════════
// Devuelve los productos EN EL ORDEN de la curaduría, filtrados por la misma
// visibilidad pública. Si un id no existe o no es visible, se descarta.
export const getFeaturedProducts = async (ids = null) => {
  // `ids` explícito (query legacy `?ids=`) tiene prioridad; si no, la curaduría
  // guardada en Mongo (o el fallback legacy si nunca se guardó una lista).
  let list = ids;
  if (!Array.isArray(list)) {
    list = await getEffectiveFeaturedIds();
  }
  if (!list || list.length === 0) return [];

  // Normalizamos por si vienen de un query string.
  const clean = [];
  const seen = new Set();
  for (const raw of list) {
    const id = String(raw || "").trim();
    if (!mongoose.Types.ObjectId.isValid(id) || id.length !== 24) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    clean.push(id);
    if (clean.length >= FEATURED_MAX_IDS) break;
  }
  if (clean.length === 0) return [];

  const docs = await Product.find(
    {
      _id: { $in: clean },
      status: "active",
      "moderation.status": "approved",
    },
    { description: 0, specifications: 0 }, // el carrusel no los usa
  )
    .populate({
      path: "seller",
      // `verificationLevel` es necesario para el badge azul/dorado: sin él
      // las cards de destacados quedan sin check.
      select:
        "username name shop isVerified verificationLevel walletAddress accountStatus",
    })
    .lean();

  const visible = docs.filter(isProductVisible);

  // Reordenamos según la curaduría: Mongo devuelve en orden arbitrario.
  const byId = new Map(visible.map((p) => [String(p._id), p]));
  const curated = clean.map((id) => byId.get(id)).filter(Boolean);

  // ── SORT RANDOM ──
  // El admin elige el CONJUNTO de destacados, pero no queremos que los
  // visitantes vean siempre los mismos primeros (efecto "el carrusel no
  // cambia nunca"). En cada carga barajamos con Fisher-Yates: el pool es el
  // mismo, el orden varía. Se baraja DESPUÉS de recortar al tope? No: se
  // baraja el pool completo y luego se recorta, así "Destacados" va rotando
  // también cuáles de la lista entran cuando hay más ids que FEATURED_LIMIT.
  const ordered = shuffle(curated);

  // ═══ NIVEL DE VERIFICACIÓN DEL VENDEDOR (badge azul/dorado) ═══
  // Se deriva en tiempo real desde el `User` populado, igual que en
  // `getProducts`/`getProductById`. No se confía en `sellerIsVerified`
  // (es un snapshot que queda desactualizado).
  return ordered.slice(0, FEATURED_LIMIT).map((p) => {
    const sellerObj = p.seller && typeof p.seller === "object" ? p.seller : null;
    let level = "none";
    if (sellerObj) {
      level =
        sellerObj.verificationLevel || (sellerObj.isVerified ? "blue" : "none");
    } else if (p.sellerIsVerified) {
      level = "blue";
    }
    return { ...p, sellerVerificationLevel: level };
  });
};

// ═══════════════════════════════════════════════════════════════════════════
// PANEL DE ADMIN — la lista completa con el estado de cada producto
// ═══════════════════════════════════════════════════════════════════════════
// A diferencia del Home, acá NO filtramos por visibilidad: el admin necesita
// ver TODO lo que está en la lista (incluso lo que hoy NO se muestra) y POR
// QUÉ no se muestra. Con eso puede limpiar la lista sin adivinar.
export const getFeaturedAdmin = async () => {
  const ids = await getEffectiveFeaturedIds();

  if (ids.length === 0) {
    return { productIds: [], items: [] };
  }

  const docs = await Product.find(
    { _id: { $in: ids } },
    { description: 0, specifications: 0 },
  )
    .populate({
      path: "seller",
      select: "username name email shop isVerified verificationLevel walletAddress accountStatus",
    })
    .lean();

  const byId = new Map(docs.map((p) => [String(p._id), p]));

  const items = ids.map((id) => {
    const p = byId.get(id);

    if (!p) {
      return {
        _id: id,
        missing: true,
        visible: false,
        hiddenReason: "La publicación ya no existe en la base.",
      };
    }

    // Motivo legible de por qué NO se muestra (en orden de prioridad).
    let hiddenReason = "";
    if (p.status !== "active") {
      hiddenReason =
        p.status === "deleted"
          ? "Publicación eliminada."
          : p.status === "paused"
            ? "Publicación pausada por el vendedor."
            : "Sin stock (out_of_stock).";
    } else if (p.moderation?.status !== "approved") {
      hiddenReason =
        p.moderation?.status === "rejected"
          ? "Rechazada en moderación."
          : "Pendiente de aprobación (moderación).";
    } else if (!p.seller) {
      hiddenReason = "El vendedor ya no existe.";
    } else if (!sellerCanSellPublicly(p.seller)) {
      hiddenReason =
        (p.seller.accountStatus || "active") !== "active"
          ? "La cuenta del vendedor está suspendida."
          : "La tienda del vendedor no está habilitada (onboarding/aprobación).";
    } else if (p.listingType === "product" && !p.seller?.walletAddress) {
      hiddenReason = "El vendedor no tiene wallet vinculada (producto de pago).";
    }

    const sellerObj = p.seller && typeof p.seller === "object" ? p.seller : null;

    return {
      _id: String(p._id),
      name: p.name,
      slug: p.slug || "",
      category: p.category || "",
      brand: p.brand || "",
      price: p.price,
      currency: p.currency || "ARS",
      sale: p.sale || null,
      images: p.images || [],
      status: p.status,
      moderationStatus: p.moderation?.status || "pending",
      seller: sellerObj
        ? {
            _id: String(sellerObj._id),
            name:
              sellerObj.shop?.name ||
              [sellerObj.firstName, sellerObj.lastName].filter(Boolean).join(" ") ||
              sellerObj.username ||
              "",
            email: sellerObj.email || "",
          }
        : null,
      visible: !hiddenReason,
      hiddenReason,
    };
  });

  return { productIds: ids, items };
};
