import mongoose from "mongoose";

const { Schema } = mongoose;

/**
 * CONFIGURACIÓN GLOBAL DEL SITIO (documento único).
 *
 * Hoy guarda una sola cosa: la CURADURÍA DE DESTACADOS del Home.
 *
 * ── POR QUÉ EXISTE ──────────────────────────────────────────────────────────
 * Antes los "destacados" eran un array de IDs hardcodeado en el front
 * (`frontend/src/config/featuredProducts.js`). Para cambiarlos había que:
 *   (a) buscar el _id de Mongo de cada producto, y
 *   (b) editar un archivo .js y redeployar el frontend.
 * Era incómodo y además imposible de operar sin acceso al repo.
 *
 * Ahora la lista vive en la BASE (accesible desde el panel de admin, con
 * buscador de productos) y el Home la pide por HTTP. El archivo del front
 * queda SOLO como fallback para el primer arranque (si todavía no hay config).
 *
 * ── EL ORDEN ES LA CURADURÍA ───────────────────────────────────────────────
 * El array se guarda tal cual se manda: los primeros salen primero en el
 * carrusel. Por eso el panel permite subir/bajar cada producto.
 *
 * ── ⚠️ DESTACAR NO ES UNA PUERTA TRASERA ───────────────────────────────────
 * Este documento solo dice "quiero que estos ids aparezcan arriba". La
 * VISIBILIDAD se sigue resolviendo en `productController` con la misma regla
 * que el catálogo público (status active + moderación approved + vendedor con
 * tienda habilitada + wallet si es producto de pago). Si un id destacado se
 * pausa, se rechaza o su vendedor pierde la tienda, simplemente no se muestra.
 *
 * Documento único: upsert sobre `{ singleton: "main" }`.
 */
const siteConfigSchema = new Schema(
  {
    // Candado del singleton: garantiza un solo documento de configuración.
    singleton: {
      type: String,
      default: "main",
      unique: true,
      immutable: true,
    },

    // ── DESTACADOS DEL HOME ────────────────────────────────────────────
    featured: {
      // IDs de Product, EN ORDEN (lo primero sale primero en el carrusel).
      // Se guarda como array de ObjectId para que un id inválido nunca entre.
      productIds: {
        type: [Schema.Types.ObjectId],
        ref: "Product",
        default: [],
      },
      // Auditoría: quién y cuándo tocó la lista por última vez.
      updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
      updatedAt: { type: Date, default: null },
    },
  },
  { timestamps: true },
);

const SiteConfig =
  mongoose.models.SiteConfig ||
  mongoose.model("SiteConfig", siteConfigSchema);

export default SiteConfig;
