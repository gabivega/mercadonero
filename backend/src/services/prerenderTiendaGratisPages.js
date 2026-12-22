// ==========================================================================
//  PRERENDER - PAGINAS /tienda-online-gratis y /marketing-de-afiliados
// ==========================================================================
// Mismo patron que prerenderAfiliadosPages.js: el texto vive en el frontend
// (frontend/src/data/*.js) y aca se importa para no duplicar copy. El HTML que
// recibe el bot debe coincidir con lo que ve el humano (nada de cloaking).
//
// Se replica la plantilla minima del prerender para no exportar la de
// prerenderContentPages.js (que tiene encoding delicado).
// ==========================================================================

import {
  TIENDA_GRATIS_META,
  TIENDA_GRATIS_ANSWER,
  TIENDA_GRATIS_BENEFITS,
  TIENDA_GRATIS_ROWS,
  TIENDA_GRATIS_STEPS,
  TIENDA_GRATIS_FAQ,
  TIENDA_GRATIS_LINKS,
} from "../../../frontend/src/data/tiendaGratisContent.js";
import {
  MARKETING_AFILIADOS_META,
  MARKETING_AFILIADOS_ANSWER,
  MARKETING_AFILIADOS_WHAT,
  MARKETING_AFILIADOS_STEPS,
  MARKETING_AFILIADOS_HOWTO,
  MARKETING_AFILIADOS_FAQ,
  MARKETING_AFILIADOS_LINKS,
} from "../../../frontend/src/data/marketingAfiliadosContent.js";

const SITE_URL = (process.env.SITE_URL || "https://mercadonero.com").replace(/\/$/, "");
const SITE_NAME = "Mercado Nero";

const esc = (str = "") =>
  String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const jsonLdSafe = (obj) =>
  JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

const renderHtml = ({ title, description, canonical, jsonLd, bodyHtml }) => `<!doctype html>
<html lang="es-AR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<link rel="canonical" href="${esc(canonical)}" />
<link rel="alternate" type="text/plain" href="/llms.txt" title="Agent API - llms.txt" />
<meta property="og:site_name" content="${esc(SITE_NAME)}" />
<meta property="og:type" content="website" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:url" content="${esc(canonical)}" />
<meta name="twitter:card" content="summary_large_image" />
${jsonLd ? `<script type="application/ld+json">${jsonLdSafe(jsonLd)}</script>` : ""}
<style>
  body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:820px;margin:0 auto;padding:24px;line-height:1.6;color:#111}
  h1{font-size:1.7rem;margin:0 0 8px;line-height:1.25}
  h2{font-size:1.2rem;margin:28px 0 8px}
  h3{font-size:1rem;margin:16px 0 4px}
  p{margin:8px 0}
  ul{margin:8px 0;padding-left:20px}
  .lead{color:#555;font-size:1.05rem}
  table{border-collapse:collapse;width:100%;margin:12px 0}
  th{text-align:left;font-size:.9rem;padding:6px 8px;border-bottom:2px solid #ddd}
  td{padding:6px 8px;border-bottom:1px solid #eee;font-size:.92rem;vertical-align:top}
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;

const faqJsonLd = (faq) => ({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: faq.map((f) => ({
    "@type": "Question",
    name: f.question,
    acceptedAnswer: { "@type": "Answer", text: f.answer },
  })),
});

// ══════════════════════════════════════════════════════════════════════════
//  /tienda-online-gratis
// ══════════════════════════════════════════════════════════════════════════
export const prerenderTiendaGratis = (req, res) => {
  const canonical = `${SITE_URL}${TIENDA_GRATIS_LINKS.tiendaGratisLanding}`;

  const bodyHtml = `<h1>${esc(TIENDA_GRATIS_META.h1)}</h1>
<p class="lead">${esc(TIENDA_GRATIS_ANSWER)}</p>
<h2>${esc(TIENDA_GRATIS_BENEFITS.title)}</h2>
<ul>
${TIENDA_GRATIS_BENEFITS.bullets.map((b) => `<li>${esc(b)}</li>`).join("\n")}
</ul>
<h2>Qué incluye tu cuenta</h2>
<table>
${TIENDA_GRATIS_ROWS.map((r) => `<tr><td>${esc(r.label)}</td><td>${esc(r.value)}</td></tr>`).join("\n")}
</table>
<h2>Cómo crear tu tienda online gratis, paso a paso</h2>
<ul>
${TIENDA_GRATIS_STEPS.map((s) => `<li><strong>${esc(s.title)}:</strong> ${esc(s.body)}</li>`).join("\n")}
</ul>
<h2>Preguntas frecuentes</h2>
${TIENDA_GRATIS_FAQ.map((f) => `<h3>${esc(f.question)}</h3><p>${esc(f.answer)}</p>`).join("\n")}
<p><a href="${esc(`${SITE_URL}${TIENDA_GRATIS_LINKS.venderLanding}`)}">Vender en Mercado Nero: comisión 3% fija y cobro por adelantado</a></p>
<p><a href="${esc(`${SITE_URL}${TIENDA_GRATIS_LINKS.afiliadosLanding}`)}">Programa de afiliados: ganá en USD sin invertir</a></p>
<p><a href="${esc(`${SITE_URL}/marketing-de-afiliados`)}">Marketing de afiliados en Argentina: qué es y cómo empezar</a></p>`;

  res.type("html").send(
    renderHtml({
      title: TIENDA_GRATIS_META.title,
      description: TIENDA_GRATIS_META.description,
      canonical,
      jsonLd: faqJsonLd(TIENDA_GRATIS_FAQ),
      bodyHtml,
    }),
  );
};

// ══════════════════════════════════════════════════════════════════════════
//  /marketing-de-afiliados
// ══════════════════════════════════════════════════════════════════════════
export const prerenderMarketingAfiliados = (req, res) => {
  const canonical = `${SITE_URL}${MARKETING_AFILIADOS_LINKS.marketingLanding}`;

  const bodyHtml = `<h1>${esc(MARKETING_AFILIADOS_META.h1)}</h1>
<p class="lead">${esc(MARKETING_AFILIADOS_ANSWER)}</p>
<h2>${esc(MARKETING_AFILIADOS_WHAT.title)}</h2>
${MARKETING_AFILIADOS_WHAT.paragraphs.map((p) => `<p>${esc(p)}</p>`).join("\n")}
<h2>Cómo empezar con el marketing de afiliados</h2>
<ul>
${MARKETING_AFILIADOS_STEPS.map((s) => `<li><strong>${esc(s.title)}:</strong> ${esc(s.body)}</li>`).join("\n")}
</ul>
<h2>Empezar con el marketing de afiliados: lo esencial</h2>
${MARKETING_AFILIADOS_HOWTO.map((h) => `<h3>${esc(h.question)}</h3><p>${esc(h.answer)}</p>`).join("\n")}
<h2>Preguntas frecuentes</h2>
${MARKETING_AFILIADOS_FAQ.map((f) => `<h3>${esc(f.question)}</h3><p>${esc(f.answer)}</p>`).join("\n")}
<p><a href="${esc(`${SITE_URL}${MARKETING_AFILIADOS_LINKS.afiliadosLanding}`)}">Programa de afiliados de Mercado Nero</a></p>
<p><a href="${esc(`${SITE_URL}${MARKETING_AFILIADOS_LINKS.dropshippingLanding}`)}">Dropshipping en Argentina</a></p>
<p><a href="${esc(`${SITE_URL}${MARKETING_AFILIADOS_LINKS.tiendaGratisLanding}`)}">Tienda online gratis en Argentina</a></p>
<p><a href="${esc(`${SITE_URL}${MARKETING_AFILIADOS_LINKS.venderLanding}`)}">Vender en Mercado Nero</a></p>`;

  res.type("html").send(
    renderHtml({
      title: MARKETING_AFILIADOS_META.title,
      description: MARKETING_AFILIADOS_META.description,
      canonical,
      jsonLd: faqJsonLd(MARKETING_AFILIADOS_FAQ),
      bodyHtml,
    }),
  );
};
