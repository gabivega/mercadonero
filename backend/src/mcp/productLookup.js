// backend/src/mcp/productLookup.js
//
// ════════════════════════════════════════════════════════════════════════════
// LECTURA PÚBLICA DE UN PRODUCTO PARA EL MCP (mismo criterio que la web)
// ────────────────────────────────────────────────────────────────────────────
// Replica EXACTAMENTE la visibilidad de `getProductById` (status active +
// moderation approved + sellerCanSellPublicly + wallet en productos de pago),
// pero devuelve el shape ACOTADO de `productPublicShape` (nunca el doc crudo).
//
// ⚠️ Cuenta la vista (`views++`) igual que la web: es la métrica que vemos en
// el panel. Fire-and-forget para no bloquear la respuesta al agente.
// ════════════════════════════════════════════════════════════════════════════

import Product from "../models/Product.js";
import mongoose from "mongoose";
import { sellerCanSellPublicly } from "../services/productQueryService.js";
import { toPublicProduct } from "../services/productPublicShape.js";

// Acepta id (ObjectId) o slug SEO. Mismo criterio que buildProductLookup.
const buildLookup = (idOrSlug = "") => {
  const value = String(idOrSlug).trim();
  if (mongoose.Types.ObjectId.isValid(value) && value.length === 24) {
    return { _id: value };
  }
  return { slug: value };
};

/**
 * Busca un producto público por id o slug.
 * @returns {Promise<object|null>}  null si no existe o no es visible.
 */
export async function findPublicProduct(idOrSlug) {
  const value = String(idOrSlug || "").trim();
  if (!value) return null;

  const product = await Product.findOne(buildLookup(value)).populate(
    "seller",
    "username name shop isVerified verificationLevel walletAddress accountStatus",
  );

  if (
    !product ||
    product.status !== "active" ||
    product.moderation?.status !== "approved" ||
    !product.seller ||
    !sellerCanSellPublicly(product.seller)
  ) {
    return null;
  }

  // Un producto de pago (escrow) sin wallet del vendedor no se puede comprar.
  if (product.listingType === "product" && !product.seller?.walletAddress) {
    return null;
  }

  // Vista (métrica). Best-effort.
  Product.updateOne({ _id: product._id }, { $inc: { views: 1 } }).catch(() => {});

  // Convertimos a lean-like para el shape público.
  const raw =
    typeof product.toObject === "function" ? product.toObject() : product;

  // Ubicación fallback desde el shop del vendedor si el producto no la trae.
  if (!raw.location?.city && raw.seller?.shop?.location?.city) {
    raw.location = {
      city: raw.seller.shop.location.city,
      province: raw.seller.shop.location.province || "",
    };
  }

  return toPublicProduct(raw, { includeDescription: true });
}
