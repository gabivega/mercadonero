import Product from "../models/Product.js";
import User from "../models/User.js";
import allCategories from "../categoriesWithSlugs.js";

// ══════════════════════════════════════════════════════════════════════════
//  ⚠️ MISMAS REGLAS DE VISIBILIDAD QUE EL CATÁLOGO PÚBLICO
// ══════════════════════════════════════════════════════════════════════════
// El sitemap ANTES emitía TODAS las URLs de productos con `status:"active"`,
// sin mirar la moderación ni la tienda del vendedor. Resultado: le decíamos a
// Google "indexá estas 9.700 URLs" y un montón daban 404 (pending/rejected,
// o de vendedores con la tienda desactivada).
//
// Un sitemap con URLs rotas es peor que no tener sitemap: Google baja la
// confianza en el archivo completo y deja de rastrear también las URLs
// BUENAS. Ahora replicamos exactamente el filtro de `getProducts`:
//   1. status:"active" + moderation.status:"approved"   (en el query)
//   2. vendedor con cuenta activa + shop.active + shop.approved  (acá)
//
// Se duplica el helper a propósito (este controller no debe importar el
// productController completo). Si cambia la regla, tocar los TRES lugares:
// productController.js, prerenderService.js y acá. Ver AGENTS.md §5.
const sellerCanSellPublicly = (seller) => {
  if (!seller || typeof seller !== "object") return false;
  if ((seller.accountStatus || "active") !== "active") return false;
  return seller.shop?.active === true && seller.shop?.approved === true;
};

/**
 * Dominio público del sitio (sin barra final). Se puede sobreescribir con la
 * variable de entorno SITE_URL. Es la base de TODAS las URLs del sitemap.
 */
const SITE_URL = (process.env.SITE_URL || "https://mercadonero.com").replace(
  /\/$/,
  "",
);

// Escapa caracteres especiales de XML (&, <, >, ", ') en URLs y textos.
const escapeXml = (str = "") =>
  String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const urlTag = ({ loc, lastmod, changefreq, priority }) => {
  return `  <url>
    <loc>${escapeXml(loc)}</loc>${
      lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : ""
    }${changefreq ? `\n    <changefreq>${changefreq}</changefreq>` : ""}${
    priority ? `\n    <priority>${priority}</priority>` : ""
  }
  </url>`;
};

/**
 * GET /sitemap.xml
 * Sitemap dinámico con:
 *   - Home
 *   - Todas las categorías (/c/<slug>)
 *   - Todos los productos activos, usando su URL SEO (/producto/<slug>)
 * Se genera al vuelo desde la base. Para catálogos muy grandes conviene
 * paginar en varios sitemaps (sitemap-index), pero para el volumen actual un
 * único archivo alcanza.
 */
export const getSitemap = async (req, res) => {
  try {
    const today = new Date().toISOString().split("T")[0];

    const urls = [];

    // 1. Home
    urls.push(
      urlTag({
        loc: `${SITE_URL}/`,
        lastmod: today,
        changefreq: "daily",
        priority: "1.0",
      }),
    );

        // 2. LANDINGS DE CONTENIDO (captación). Páginas estáticas con copy propio,
    //    prerenderizadas para bots. Se listan acá porque son el destino de los
    //    clusters de búsqueda de marca/nicho y sin esto Google tarda mucho en
    //    descubrirlas (solo entraría por enlaces internos).
    const contentPaths = [
      "/vender",
      "/afiliados",
      "/dropshipping-en-argentina",
      "/tienda-online-gratis",
      "/marketing-de-afiliados",
      "/ayuda",
      "/ayuda/vender",
      "/ayuda/comprar",
      "/agentic-commerce",
    ];
    contentPaths.forEach((path) => {
      urls.push(
        urlTag({
          loc: `${SITE_URL}${path}`,
          lastmod: today,
          changefreq: "weekly",
          priority: "0.8",
        }),
      );
    });

        // 3. Categorías raíces (`/c/<slug>`).
    // ⚠️ `allCategories` es un ÁRBOL: cada categoría raíz tiene `slug` y sus
    // subcategorías también, pero `/c/<subslug>` NO es una ruta navegable del
    // front (los resultados trabajan sobre el slug raíz). Emitir las
    // subcategorías solo agregaba URLs que rebotan a "Sin resultados".
    allCategories.forEach((cat) => {
      if (cat.slug) {
        urls.push(
          urlTag({
            loc: `${SITE_URL}/c/${cat.slug}`,
            changefreq: "daily",
            priority: "0.7",
          }),
        );
      }
    });

        // 3. Productos VISIBLES (mismo criterio que el catálogo público).
    //    ANTES se filtraba solo por `status:"active"`: el sitemap anunciaba a
    //    Google productos pending/rejected y de tiendas desactivadas, que al
    //    abrirlos devuelven 404. Un sitemap con URLs rotas hace que Google
    //    desconfíe del archivo completo (deja de rastrear también las buenas).
    //
    //    Filtro: status activo + moderación aprobada (en el query, usa índice)
    //    + slug presente + vendedor habilitado (necesita populate → se valida
    //    en JS con el mismo helper que el catálogo).
    const candidates = await Product.find(
      {
        status: "active",
        "moderation.status": "approved",
        slug: { $exists: true, $ne: "" },
      },
      // Proyección mínima: slug, fecha y seller (para validar la tienda).
      "slug updatedAt seller",
    )
      .sort({ updatedAt: -1 })
      .populate("seller", "shop accountStatus")
      .lean();

    const products = candidates.filter((p) => sellerCanSellPublicly(p.seller));

    products.forEach((p) => {
      urls.push(
        urlTag({
          loc: `${SITE_URL}/producto/${p.slug}`,
          lastmod: (p.updatedAt || new Date()).toISOString().split("T")[0],
          changefreq: "weekly",
          priority: "0.8",
        }),
      );
    });

    // 4. TIENDAS VISIBLES (`/tienda/<username>`).
    //    Mismo criterio que el catálogo y el prerender: cuenta activa + tienda
    //    habilitada (active+approved) + con al menos 1 producto visible. Una
    //    tienda vacía no aporta nada al índice.
    const sellers = await User.find(
      {
        "shop.active": true,
        "shop.approved": true,
        accountStatus: "active",
        username: { $exists: true, $nin: ["", null] },
      },
      "username shop.updatedAt updatedAt",
    ).lean();

    if (sellers.length > 0) {
      // Conteo de productos VISIBLES por vendedor (mismo filtro que el catálogo).
      const counts = await Product.aggregate([
        {
          $match: {
            status: "active",
            "moderation.status": "approved",
            seller: { $in: sellers.map((s) => s._id) },
          },
        },
        { $group: { _id: "$seller", n: { $sum: 1 } } },
      ]);
      const countById = new Map(counts.map((c) => [String(c._id), c.n]));
      sellers.forEach((s) => {
        if ((countById.get(String(s._id)) || 0) === 0) return;
        urls.push(
          urlTag({
            loc: `${SITE_URL}/tienda/${encodeURIComponent(s.username)}`,
            lastmod: (s.updatedAt || new Date()).toISOString().split("T")[0],
            changefreq: "weekly",
            priority: "0.6",
          }),
        );
      });
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>`;

    res.header("Content-Type", "application/xml; charset=utf-8");
    res.send(xml);
  } catch (error) {
    console.error("Error generando sitemap:", error);
    res.status(500).send("Error generando sitemap");
  }
};

