// ══════════════════════════════════════════════════════════════════════════
//  PRERENDER PARA BOTS / AGENTES DE IA
// ══════════════════════════════════════════════════════════════════════════
// El frontend es una SPA: `curl https://mercadonero.com/producto/x` devuelve
// `<div id="root">` VACÍO. Ningún crawler (Google, Bing) ni agente (GPTBot,
// ClaudeBot, PerplexityBot) ejecuta JavaScript para ver el contenido, así que
// hoy la ficha de producto es INVISIBLE para ellos.
//
// Solución: cuando detectamos un bot, Nginx nos manda a este servicio y
// devolvemos un HTML MÍNIMO pero COMPLETO con:
//   1. <title>/<meta description> reales del producto
//   2. Open Graph (preview en WhatsApp/Twitter/Telegram)
//   3. JSON-LD schema.org/Product  ← lo que consumen los agentes y Google
//   4. canonical + hreflang
//   5. Un <noscript> con el contenido legible (precio, stock, vendedor)
//
// ⚠️ ¿POR QUÉ DEL LADO DEL BACKEND y no en el build?
//   · Los productos cambian todo el tiempo (feed de proveedores, moderación).
//     Prerenderizar en el build dejaría precios viejos congelados.
//   · Necesitamos el estado REAL de visibilidad (moderación + tienda), que vive
//     en la DB y no en el bundle del front.
//
// ⚠️ LA VISIBILIDAD ES LA MISMA QUE LA DEL CATÁLOGO PÚBLICO. Si el producto
//   está pending/rejected, su vendedor está suspendido o la tienda no está
//   habilitada, devolvemos 404 con un HTML mínimo (NO un HTML "de producto").
//   Si no, estaríamos publicando a los motores de búsqueda algo que el usuario
//   humano no puede ver → penalización por cloaking.
//
// ⚠️ SOLO SE INYECTA `description` RECORTADA (~300 chars). El catálogo tiene
//   descripciones que vienen de scraping de proveedores (Elit/Directcar): no
//   tiene sentido propagar el texto completo ni exponer ruido de scraping.
// ══════════════════════════════════════════════════════════════════════════

import Product from "../models/Product.js";
import User from "../models/User.js";
import mongoose from "mongoose";
import { accentInsensitivePattern } from "../utils/slugify.js";
import allCategories from "../categoriesWithSlugs.js";
// FAQ del Home: fuente única compartida con el React (components/HomeFaq.jsx).
import { HOME_FAQ_ITEMS } from "../../../frontend/src/data/homeFaqContent.js";

// ── Dominio público (sin barra final). Misma variable que usa el sitemap. ──
const SITE_URL = (process.env.SITE_URL || "https://mercadonero.com").replace(
  /\/$/,
  "",
);

// ── Nombre comercial del sitio (para títulos y JSON-LD) ──────────────────
const SITE_NAME = "Mercado Nero";

// ── Imagen social por defecto (preview en X/Twitter, WhatsApp, Telegram) ──
// Los previews de redes NO ejecutan JS: leen el HTML crudo que les sirve
// Nginx (el prerender de acá). Si no hay `og:image`, X muestra el
// placeholder vacío. Esta es la imagen que usamos cuando la página no tiene
// una propia (home, categoría, páginas de contenido) — los productos usan su
// foto principal. Es un PNG 1080x1080 (logo + nombre, el mismo de IG).
// ⚠️ Un `og:image` debe ser URL ABSOLUTA apuntando al dominio público: X
// descarta las rutas relativas.
const DEFAULT_OG_IMAGE = `${SITE_URL}/assets/img/LOGO-MN-IG.png`;

// ══════════════════════════════════════════════════════════════════════════
//  DETECCIÓN DE BOTS
// ══════════════════════════════════════════════════════════════════════════
// Lista EXPLÍCITA (no un `/\b(bot|crawler)\b/` genérico) por dos motivos:
//   1. Un regex genérico matchea User-Agents legítimos raros y le servimos
//      HTML estático a un usuario real → experiencia rota.
//   2. Queremos saber EXACTAMENTE a quién servimos prerender, para poder
//      auditarlo en los logs y agregar/quitarlo sin adivinar.
//
// Cubre: buscadores tradicionales, crawlers de LLM y previews de redes.
const BOT_PATTERNS = [
  // Buscadores tradicionales
  "googlebot", "bingbot", "yandex", "duckduckbot", "baiduspider",
  "applebot", "slurp",
  // Crawlers de IA (OpenAI, Anthropic, Perplexity, Meta, Google, etc.)
  "gptbot", "chatgpt-user", "oai-searchbot", "claude", "anthropic-ai",
  "claudebot", "claude-web", "perplexitybot", "perplexity-user",
  "google-extended", "ccbot", "meta-externalagent", "facebookbot",
  "bytespider", "youbot", "amazonbot", "cohere-ai", "diffbot",
  "ai2bot", "timpibot", "omgilibot",
  // Previews de redes sociales (no ejecutan JS tampoco)
  "facebookexternalhit", "twitterbot", "linkedinbot", "telegrambot",
  "whatsapp", "slackbot", "discordbot", "pinterestbot", "embedly",
  // Herramientas de SEO que quieren el HTML crudo
  "ahrefsbot", "semrushbot", "screaming frog", "mj12bot",
];

/**
 * ¿El User-Agent corresponde a un bot que necesita HTML prerenderizado?
 * @param {string} ua - header User-Agent
 * @returns {boolean}
 */
export const isBot = (ua = "") => {
  const lower = String(ua).toLowerCase();
  if (!lower) return false;
  return BOT_PATTERNS.some((p) => lower.includes(p));
};

// ══════════════════════════════════════════════════════════════════════════
//  HELPERS DE ESCAPEO (SEGURIDAD)
// ══════════════════════════════════════════════════════════════════════════
// ⚠️ TODO dato que venga de la DB va escapado. El `name` y la `description`
// los escribe un vendedor (o un scraper de proveedor) y se inyectan en HTML:
// sin escapar, un nombre como `<script>alert(1)</script>` ejecutaría código en
// el dominio del sitio. Para el JSON-LD además hay que neutralizar `</script>`
// dentro del JSON, que cerraría el bloque y permitiría inyectar markup.
const escapeHtml = (str = "") =>
  String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// Serializa un objeto como JSON-LD SEGURO para incrustar en <script>.
const jsonLdSafe = (obj) =>
  JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

// Traduce el estado interno de stock a los valores de schema.org.
// `InStock` / `OutOfStock` / `PreOrder` son los que entienden Google y los
// agentes; inventar valores propios haría que se ignore el campo.
const availabilityFor = (p) => {
  if (p.status === "out_of_stock") return "https://schema.org/OutOfStock";
  const available = Math.max(0, (p.stock ?? 0) - (p.reservedStock ?? 0));
  return available > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock";
};

// schema.org usa "NewCondition" / "UsedCondition" / "RefurbishedCondition".
const conditionFor = (condition) =>
  condition === "used"
    ? "https://schema.org/UsedCondition"
    : condition === "refurbished"
      ? "https://schema.org/RefurbishedCondition"
      : "https://schema.org/NewCondition";

// Recorta la descripción a un largo razonable. No es censura, es higiene:
// las fichas de proveedor traen descripciones de miles de caracteres.
const truncate = (str = "", max = 320) => {
  const clean = String(str).replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  // Cortamos en el último espacio antes del límite para no partir palabras.
  return clean.slice(0, clean.lastIndexOf(" ", max) || max) + "…";
};

// Precio final: si hay oferta vigente, ese es el precio real de venta.
// `sale.expiresAt` vacío/null = oferta sin vencimiento.
const effectivePrice = (p) => {
  const hasSale =
    p.sale?.active === true &&
    Number(p.sale?.price) > 0 &&
    (!p.sale?.expiresAt || new Date(p.sale.expiresAt) > new Date());
  return hasSale ? Number(p.sale.price) : Number(p.price);
};

// Misma regla de visibilidad que `sellerCanSellPublicly` de productController.
// Se DUPLICA a propósito (no se importa) para que este servicio sea una
// unidad autónoma y no arrastre el controller entero con sus dependencias
// (Pool, referralService, telegram...). Si cambia la regla, hay que tocar los
// DOS lugares: acá y en productController.js §5 del AGENTS.md.
const sellerCanSellPublicly = (seller) => {
  if (!seller || typeof seller !== "object") return false;
  if ((seller.accountStatus || "active") !== "active") return false;
  return seller.shop?.active === true && seller.shop?.approved === true;
};

// ══════════════════════════════════════════════════════════════════════════
//  CARGA DE DATOS
// ══════════════════════════════════════════════════════════════════════════

/**
 * Busca un producto VISIBLE por slug o id. Devuelve null si no es publicable.
 * Aplica exactamente el mismo filtro que `getProductById` del catálogo.
 */
const findVisibleProduct = async (idOrSlug) => {
  const value = String(idOrSlug || "").trim();
  if (!value) return null;

  const lookup =
    mongoose.Types.ObjectId.isValid(value) && value.length === 24
      ? { _id: value }
      : { slug: value };

  const product = await Product.findOne(lookup).populate(
    "seller",
    "username name shop shopName isVerified accountStatus",
  );

  if (!product) return null;
  if (product.status !== "active") return null;
  if (product.moderation?.status !== "approved") return null;
  if (!sellerCanSellPublicly(product.seller)) return null;

  return product;
};

/**
 * Productos visibles para el home / página de categoría.
 * Mismo criterio que `getProducts`: status active + moderado + vendedor
 * habilitado. No exige wallet acá porque una tarjeta no cobra; el checkout
 * sí lo exige y lo valida el backend.
 */
const findVisibleProducts = async (filter = {}, limit = 24) => {
  const docs = await Product.find(
    {
      ...filter,
      status: "active",
      "moderation.status": "approved",
      slug: { $exists: true, $ne: "" },
    },
    // Proyección mínima: el prerender no necesita description completa ni
    // specifications. Menos payload, más rápido, menos exposición.
    "name slug images price currency sale stock reservedStock condition brand category subCategory listingType",
  )
    .sort({ createdAt: -1 })
    .limit(limit)
    .populate("seller", "shop accountStatus")
    .lean();

  return docs.filter((p) => sellerCanSellPublicly(p.seller));
};

// ══════════════════════════════════════════════════════════════════════════
//  PLANTILLA HTML
// ══════════════════════════════════════════════════════════════════════════
// Es un HTML autónomo (no carga el bundle de React) porque su único fin es
// ser leído por un bot: cargar 1MB de JS para un crawler es desperdicio y
// empeora el TTFB medido por Google.
const renderHtml = ({ title, description, canonical, ogImage, ogType, jsonLd, bodyHtml }) => {
  // La ficha NO lleva "<meta robots noindex>": es contenido público indexable.
  // (Hoy el index.html del SPA tiene noindex global mientras el sitio no está
  // online; si saliera a producción sin quitarlo, los productos indexados por
  // esta vía dependerían solo de robots.txt. Ver nota en robots.txt.)
  //
  // ⚠️ og:image SIEMPRE presente: si la página no trae una propia (home,
  // categoría, contenido) caemos al logo. Sin `og:image`, X/Twitter muestra
  // un recuadro de imagen vacía en lugar de la tarjeta.
  const socialImage = ogImage || DEFAULT_OG_IMAGE;
  // og:type según la página: los productos son "product" (lo entiende el
  // schema de Facebook/Open Graph), el resto "website". Si no se pasa,
  // asumimos "website" para no publicar un home como si fuera un producto.
  const socialType = ogType || "website";
  return `<!doctype html>
<html lang="es-AR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}" />
<link rel="canonical" href="${escapeHtml(canonical)}" />
<!-- Discovery para agentes IA: apunta al llms.txt con el flujo de registro. -->
<link rel="alternate" type="text/plain" href="/llms.txt" title="Agent API — llms.txt" />
<link rel="alternate" type="application/json" href="/.well-known/ai-plugin.json" title="Agent API — manifest" />
<meta property="og:site_name" content="${escapeHtml(SITE_NAME)}" />
<meta property="og:type" content="${escapeHtml(socialType)}" />
<meta property="og:title" content="${escapeHtml(title)}" />
<meta property="og:description" content="${escapeHtml(description)}" />
<meta property="og:url" content="${escapeHtml(canonical)}" />
<meta property="og:image" content="${escapeHtml(socialImage)}" />
<meta property="og:image:alt" content="${escapeHtml(SITE_NAME)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${escapeHtml(title)}" />
<meta name="twitter:description" content="${escapeHtml(description)}" />
<meta name="twitter:image" content="${escapeHtml(socialImage)}" />
${jsonLd ? `<script type="application/ld+json">${jsonLdSafe(jsonLd)}</script>` : ""}
<style>
  body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:820px;margin:0 auto;padding:24px;line-height:1.5;color:#111}
  h1{font-size:1.6rem;margin:0 0 4px}
  .brand{color:#666;margin:0 0 16px}
  .price{font-size:1.4rem;font-weight:700;margin:8px 0}
  .old{color:#999;text-decoration:line-through;font-weight:400;font-size:1rem;margin-left:8px}
  .meta{color:#555;font-size:.95rem;margin:4px 0}
  img{max-width:100%;border-radius:8px;margin:16px 0}
  .cta{display:inline-block;margin-top:16px;padding:12px 20px;background:#111;color:#fff;border-radius:8px;text-decoration:none}
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
};

// Precio formateado en ARS/USD para mostrar en el <noscript>.
const fmtPrice = (amount, currency = "ARS") => {
  const n = Number(amount) || 0;
  const locale = currency === "USD" ? "en-US" : "es-AR";
  const iso = currency === "USD" ? "USD" : "ARS";
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: iso,
      maximumFractionDigits: 0,
    }).format(n);
  } catch {
    return `$ ${n}`;
  }
};

// ══════════════════════════════════════════════════════════════════════════
//  HANDLER: FICHA DE PRODUCTO  (GET /producto/:slug)
// ══════════════════════════════════════════════════════════════════════════
// ── SKU para JSON-LD (schema.org) ───────────────────────────────────────────
// Google Search Console: "El valor del campo sku no es válido" cuando el SKU
// trae espacios o símbolos raros. El importador de Elit copia
// `codigo_producto` tal cual (ej. "FORCE GC300 W"), que es un nombre corto de
// producto, no un código. Schema.org espera un identificador compacto.
// Regla: si el sku no es "token-safe" (A-Z 0-9 _ - . sin espacios), probamos
// con el codigo_alfa del proveedor; si tampoco sirve, caemos al id del doc
// (siempre válido y único). El sku visible del producto NO se toca.
const SKU_SAFE_RE = /^[A-Za-z0-9._-]{1,64}$/;
const schemaSku = (product) => {
  const candidates = [
    product.sku,
    product.providerRef?.codigo_alfa,
    product.providerRef?.codigo_producto,
    String(product._id || ""),
  ];
  for (const c of candidates) {
    const v = String(c || "").trim();
    if (SKU_SAFE_RE.test(v)) return v;
  }
  // Último recurso: compactar espacios (aunque sea, deja de ser inválido).
  const fallback = String(product.sku || product._id || "").trim().replace(/\s+/g, "-");
  return fallback || String(product._id);
};

export const prerenderProduct = async (req, res) => {
  try {
    const { slug } = req.params;
    const product = await findVisibleProduct(slug);

    // ⚠️ Cloaking prevenido: si el producto no es visible al público humano,
    // el bot recibe 404. Nunca un HTML con datos de algo oculto.
    if (!product) {
      res.status(404);
      return res.type("html").send(
        renderHtml({
          title: `${SITE_NAME} — Publicación no disponible`,
          description: "Esta publicación ya no está disponible.",
          canonical: `${SITE_URL}/`,
          bodyHtml: `<h1>Publicación no disponible</h1><p>Esta publicación ya no está disponible o fue pausada.</p><a class="cta" href="${escapeHtml(SITE_URL)}">Ir al catálogo</a>`,
        }),
      );
    }

    const canonical = `${SITE_URL}/producto/${product.slug}`;
    const price = effectivePrice(product);
    const hasSale = price !== Number(product.price);
    const availability = availabilityFor(product);
    const available = Math.max(0, (product.stock ?? 0) - (product.reservedStock ?? 0));
    const mainImage =
      product.images?.find((i) => i.isMain)?.url || product.images?.[0]?.url || "";
    const sellerName =
      product.seller?.shop?.name || product.sellerName || product.seller?.username || "";
    const condition = product.condition || "new";
    const conditionLabel =
      condition === "used" ? "Usado" : condition === "refurbished" ? "Reacondicionado" : "Nuevo";

    const shortDescription = truncate(product.description);

    // ── JSON-LD schema.org/Product ──────────────────────────────────────
    // Es el contrato que leen los agentes y Google. Campos clave:
    //   · offers.priceCurrency + price  → el agente sabe si le sirve
    //   · availability                  → InStock/OutOfStock
    //   · url                           → el enlace canónico para citar
    //   · seller / brand / sku          → trazabilidad y deduplicación
    // NO incluimos rating/review porque no todos los productos tienen
    // reseñas reales: inventar AggregateRating es motivo de penalización
    // manual en Google (structured data spam).
    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "Product",
      name: product.name,
      sku: schemaSku(product),
      description: shortDescription,
      ...(mainImage ? { image: [mainImage] } : {}),
      ...(product.brand ? { brand: { "@type": "Brand", name: product.brand } } : {}),
      ...(product.category ? { category: product.category } : {}),
      itemCondition: conditionFor(condition),
      offers: {
        "@type": "Offer",
        url: canonical,
        priceCurrency: product.currency === "USD" ? "USD" : "ARS",
        price: price.toFixed(2),
        availability,
        itemCondition: conditionFor(condition),
        ...(sellerName
          ? { seller: { "@type": "Organization", name: sellerName } }
          : {}),
      },
    };

    const bodyHtml = `
<h1>${escapeHtml(product.name)}</h1>
${product.brand ? `<p class="brand">${escapeHtml(product.brand)}</p>` : ""}
${mainImage ? `<img src="${escapeHtml(mainImage)}" alt="${escapeHtml(product.name)}" />` : ""}
<p class="price">${escapeHtml(fmtPrice(price, product.currency))}${hasSale ? `<span class="old">${escapeHtml(fmtPrice(product.price, product.currency))}</span>` : ""}</p>
<p class="meta">Condición: ${escapeHtml(conditionLabel)}</p>
<p class="meta">Disponibilidad: ${available > 0 ? `${available} unidad(es) disponible(s)` : "Sin stock"}</p>
${sellerName ? `<p class="meta">Vendedor: ${escapeHtml(sellerName)}</p>` : ""}
${product.location?.city ? `<p class="meta">Ubicación: ${escapeHtml([product.location.city, product.location.province].filter(Boolean).join(", "))}</p>` : ""}
<p>${escapeHtml(shortDescription)}</p>
<a class="cta" href="${escapeHtml(canonical)}">Ver publicación completa</a>
<p class="meta">Compra protegida: tu pago queda retenido y se libera recién cuando confirmás la recepción.</p>
`;

    res.type("html").send(
      renderHtml({
        // ⚠️ El `name` puede traer una cotización de proveedor floja (ej.
        // "… — 188 USD" de un scraper) que CONTRADICE el precio real en ARS.
        // En el <title> (lo que se ve en Google y en la preview de WhatsApp)
        // usamos solo el nombre, sin el precio, para no publicar dos monedas
        // distintas. El precio real va en el JSON-LD y en el cuerpo.
        title: `${product.name} | ${SITE_NAME}`,
        description: shortDescription || `${product.name} en ${SITE_NAME}. Compra protegida.`,
        canonical,
        ogImage: mainImage,
        ogType: "product",
        jsonLd,
        bodyHtml,
      }),
    );
  } catch (error) {
    console.error("[prerender] product:", error);
    res.status(500).type("html").send(
      renderHtml({
        title: `${SITE_NAME} — Error`,
        description: "",
        canonical: `${SITE_URL}/`,
        bodyHtml: `<h1>Error temporal</h1>`,
      }),
    );
  }
};

// ══════════════════════════════════════════════════════════════════════════
//  HANDLER: HOME  (GET /)
// ══════════════════════════════════════════════════════════════════════════
export const prerenderHome = async (req, res) => {
  try {
    const products = await findVisibleProducts({}, 24);
    const canonical = `${SITE_URL}/`;

    // ItemList de productos destacados: le da a los agentes un punto de
    // entrada con los productos más nuevos, sin tener que paginar la API.
    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: SITE_NAME,
      url: canonical,
      // ⚠️ El target tiene que ser la URL REAL del buscador (la ruta del SPA
      // es `/search?q=`). Antes apuntaba a
      // `/productos?search=`, una ruta que NO existe en el router del front
      // (la ruta es `/search?q=`): le estábamos dando a Google un enlace que
      // 404ea, así que el sitelinks-searchbox se descarta.
      potentialAction: {
        "@type": "SearchAction",
        target: {
          "@type": "EntryPoint",
          urlTemplate: `${SITE_URL}/search?q={search_term_string}`,
        },
        "query-input": "required name=search_term_string",
      },
    };

    // FAQPage: mismas preguntas/respuestas que el acordeón visible del Home.
    const faqLd = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: HOME_FAQ_ITEMS.map((f) => ({
        "@type": "Question",
        name: f.question,
        acceptedAnswer: { "@type": "Answer", text: f.answer },
      })),
    };

    const listLd = {
      "@context": "https://schema.org",
      "@type": "ItemList",
      itemListElement: products.map((p, i) => ({
        "@type": "ListItem",
        position: i + 1,
        url: `${SITE_URL}/producto/${p.slug}`,
        name: p.name,
      })),
    };

    const bodyHtml = `
<h1>${escapeHtml(SITE_NAME)}</h1>
<p class="meta">Marketplace argentino con compra protegida, envío y garantía de vendedores.</p>
<h2>Productos recientes</h2>
<ul>
${products
  .map(
    (p) =>
      `<li><a href="${escapeHtml(`${SITE_URL}/producto/${p.slug}`)}">${escapeHtml(p.name)}</a> — ${escapeHtml(fmtPrice(effectivePrice(p), p.currency))}</li>`,
  )
  .join("\n")}
</ul>
<h2>Preguntas frecuentes</h2>
${HOME_FAQ_ITEMS.map((f) => `<h3>${escapeHtml(f.question)}</h3><p>${escapeHtml(f.answer)}</p>`).join("\n")}
<a class="cta" href="${escapeHtml(`${SITE_URL}/search`)}">Ver todo el catálogo</a>
`;

    // Dos bloques JSON-LD: el principal va en el <head>, el ItemList al body.
    res.type("html").send(
      renderHtml({
        title: `${SITE_NAME} | Comprá y vendé en Argentina con compra protegida`,
        description:
          "Mercado Nero: marketplace argentino con compra protegida, garantía de vendedores y envío a todo el país.",
        canonical,
        jsonLd,
        bodyHtml: `${bodyHtml}<script type="application/ld+json">${jsonLdSafe(listLd)}</script><script type="application/ld+json">${jsonLdSafe(faqLd)}</script>`,
      }),
    );
  } catch (error) {
    console.error("[prerender] home:", error);
    res.status(500).type("html").send("Error temporal");
  }
};

// ══════════════════════════════════════════════════════════════════════════
//  HANDLER: CATEGORÍA  (GET /c/:slug)
// ══════════════════════════════════════════════════════════════════════════
export const prerenderCategory = async (req, res) => {
  try {
    const { slug } = req.params;
    const category = allCategories.find((c) => c.slug === slug);

    if (!category) {
      res.status(404).type("html").send(`<h1>Categoría no encontrada</h1>`);
      return;
    }

    const products = await findVisibleProducts({ category: category.slug }, 24);
    const canonical = `${SITE_URL}/c/${category.slug}`;

    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: category.name,
      url: canonical,
      ...(products.length
        ? {
            hasPart: products.slice(0, 10).map((p) => ({
              "@type": "Product",
              name: p.name,
              url: `${SITE_URL}/producto/${p.slug}`,
              offers: {
                "@type": "Offer",
                price: effectivePrice(p).toFixed(2),
                priceCurrency: p.currency === "USD" ? "USD" : "ARS",
                availability: availabilityFor(p),
              },
            })),
          }
        : {}),
    };

    const bodyHtml = `
<h1>${escapeHtml(category.name)}</h1>
<p class="meta">${products.length} producto(s) disponibles en ${escapeHtml(SITE_NAME)}.</p>
<ul>
${products
  .map(
    (p) =>
      `<li><a href="${escapeHtml(`${SITE_URL}/producto/${p.slug}`)}">${escapeHtml(p.name)}</a> — ${escapeHtml(fmtPrice(effectivePrice(p), p.currency))}</li>`,
  )
  .join("\n")}
</ul>
<a class="cta" href="${escapeHtml(canonical)}">Ver todos</a>
`;

    res.type("html").send(
      renderHtml({
        title: `${category.name} | ${SITE_NAME}`,
        description: `Comprá ${category.name} en ${SITE_NAME} con compra protegida y envío a todo el país.`,
        canonical,
        jsonLd,
        bodyHtml,
      }),
    );
  } catch (error) {
    console.error("[prerender] category:", error);
    res.status(500).type("html").send("Error temporal");
  }
};

// ══════════════════════════════════════════════════════════════════════════
//  HANDLER: TIENDA / PERFIL PÚBLICO  (GET /tienda/:slug)
// ══════════════════════════════════════════════════════════════════════════
// La página de tienda (`mercadonero.com/tienda/<username>`) es un destino que
// el vendedor comparte en redes. Para que Google y los agentes puedan leerla,
// prerenderizamos un HTML mínimo con:
//   · title / description reales (nombre de tienda, cantidad de productos)
//   · JSON-LD schema.org/Organization (nombre, logo, ubicación) + ItemList
//   · canonical /tienda/<username>
//   · links a los productos visibles (solo los que el humano también puede ver)
//
// ⚠️ MISMA VISIBILIDAD QUE EL CATÁLOGO: si la cuenta no está activa, o la
// tienda no está habilitada (shop.active+approved), o no existe → 404 (evita
// cloaking: nunca indexamos algo que el humano no puede ver).
// ⚠️ NUNCA exponemos PII: sólo nombre público, ciudad/provincia, logo y
// productos visibles (mismo contrato que `getPublicUserProfile`).
const findVisibleShop = async (slug) => {
  const value = String(slug || "").trim().toLowerCase();
  if (!value) return null;
  const user = await User.findOne({ username: value })
    .select("username firstName lastName name shop accountStatus avatar verificationLevel isVerified")
    .lean();
  if (!user) return null;
  if ((user.accountStatus || "active") !== "active") return null;
  const shopSellable = user.shop?.active === true && user.shop?.approved === true;
  if (!shopSellable) return null;
  return user;
};

export const prerenderShop = async (req, res) => {
  try {
    const { slug } = req.params;
    const user = await findVisibleShop(slug);

    if (!user) {
      res.status(404);
      return res.type("html").send(
        renderHtml({
          title: `${SITE_NAME} — Tienda no disponible`,
          description: "Esta tienda no está disponible.",
          canonical: `${SITE_URL}/`,
          bodyHtml: `<h1>Tienda no disponible</h1><p>Esta tienda no existe o no está habilitada.</p><a class="cta" href="${escapeHtml(SITE_URL)}">Ir al catálogo</a>`,
        }),
      );
    }

    const products = await Product.find(
      {
        seller: user._id,
        status: "active",
        "moderation.status": "approved",
        slug: { $exists: true, $ne: "" },
      },
      "name slug images price currency sale stock reservedStock condition brand location",
    )
      .sort({ createdAt: -1 })
      .limit(24)
      .lean();

    // Misma barrera de wallet para productos de pago que el catálogo: si el
    // vendedor no tiene wallet, los productos de pago no se pueden comprar y
    // no deben listarse como disponibles. Para el prerender sólo replicamos
    // el filtro de listingType:"product" (los clasificados no la requieren).
    const wallet = (await User.findById(user._id).select("walletAddress").lean())?.walletAddress;

    const visible = products.filter((p) => p.listingType !== "product" || wallet);

    const shopName = user.shop?.name || user.username || "Tienda";
    const canonical = `${SITE_URL}/tienda/${encodeURIComponent(user.username)}`;
    const city = user.shop?.location?.city || "";
    const province = user.shop?.location?.province || "";
    const logo = user.shop?.logo || user.avatar || "";

    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: shopName,
      url: canonical,
      ...(logo ? { logo } : {}),
      ...(city || province
        ? {
            address: {
              "@type": "PostalAddress",
              addressLocality: city,
              addressRegion: province,
              addressCountry: "AR",
            },
          }
        : {}),
    };

    const listLd = {
      "@context": "https://schema.org",
      "@type": "ItemList",
      itemListElement: visible.map((p, i) => ({
        "@type": "ListItem",
        position: i + 1,
        url: `${SITE_URL}/producto/${p.slug}`,
        name: p.name,
      })),
    };

    const description = user.shop?.description
      ? truncate(user.shop.description)
      : `${shopName} en ${SITE_NAME}: ${visible.length} producto(s) con compra protegida.`;

    const bodyHtml = `
<h1>${escapeHtml(shopName)}</h1>
${logo ? `<img src="${escapeHtml(logo)}" alt="${escapeHtml(shopName)}" />` : ""}
${city || province ? `<p class="meta">Ubicación: ${escapeHtml([city, province].filter(Boolean).join(", "))}</p>` : ""}
<p class="meta">${visible.length} producto(s) disponibles</p>
<ul>
${visible
  .map(
    (p) =>
      `<li><a href="${escapeHtml(`${SITE_URL}/producto/${p.slug}`)}">${escapeHtml(p.name)}</a> — ${escapeHtml(fmtPrice(effectivePrice(p), p.currency))}</li>`,
  )
  .join("\n")}
</ul>
<a class="cta" href="${escapeHtml(canonical)}">Ver tienda completa</a>
`;

    res.type("html").send(
      renderHtml({
        title: `${shopName} | ${SITE_NAME}`,
        description,
        canonical,
        ogImage: logo || undefined,
        jsonLd,
        bodyHtml: `${bodyHtml}<script type="application/ld+json">${jsonLdSafe(listLd)}</script>`,
      }),
    );
  } catch (error) {
    console.error("[prerender] shop:", error);
    res.status(500).type("html").send("Error temporal");
  }
};
