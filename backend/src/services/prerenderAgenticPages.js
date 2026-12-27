// ==========================================================================
//  PRERENDER — /agentic-commerce
// ==========================================================================
// Mismo patrón que prerenderTiendaGratisPages.js: el texto vive en el
// frontend (frontend/src/data/agenticContent.js) y acá se importa para no
// duplicar copy. El HTML que recibe el bot debe coincidir con lo que ve el
// humano (nada de cloaking).
//
// Por qué existe: /agentic-commerce hoy es un componente React y un bot que
// no ejecuta JS (Bing, GPTBot, ClaudeBot, PerplexityBot) veía el <div id="root">
// vacío. Es justo la página que le habla al términos "agentic commerce", la
// query con volumen real. Este handler le sirve HTML + JSON-LD.
//
// Se replica la plantilla mínima del prerender para no exportar la de
// prerenderContentPages.js (que tiene encoding delicado).
// ==========================================================================

import {
  AGENTIC_META,
  AGENTIC_ANSWER,
  AGENTIC_STEPS,
  AGENTIC_STAGES,
  AGENTIC_COMPARISON,
  AGENTIC_TODAY,
  AGENTIC_FAQ,
  AGENTIC_LINKS,
  buildAgentPrompt,
} from "../../../frontend/src/data/agenticContent.js";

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
<meta property="og:type" content="article" />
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
  .sub{color:#666;font-size:1.1rem;margin:0 0 12px}
  .cta{display:inline-block;margin-top:16px;padding:10px 18px;background:#F26722;color:#fff;border-radius:8px;text-decoration:none;font-weight:600}
  table{border-collapse:collapse;width:100%;margin:12px 0}
  th{text-align:left;font-size:.9rem;padding:6px 8px;border-bottom:2px solid #ddd}
  td{padding:6px 8px;border-bottom:1px solid #eee;font-size:.92rem;vertical-align:top}
  .tag{display:inline-block;font-size:.75rem;font-weight:700;padding:2px 8px;border-radius:99px;margin-right:6px}
  .ok{background:#e7f7ed;color:#146c37}
  .no{background:#fdeaea;color:#9b1c1c}
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;

// ── JSON-LD: WebPage (artículo) + FAQPage ─────────────────────────────────
const webPageJsonLd = (canonical) => ({
  "@context": "https://schema.org",
  "@type": "WebPage",
  name: AGENTIC_META.h1,
  headline: `Agentic commerce: ${AGENTIC_META.h1Sub}`,
  description: AGENTIC_META.description,
  url: canonical,
  inLanguage: "es-AR",
  publisher: { "@type": "Organization", name: SITE_NAME, url: SITE_URL },
  about: {
    "@type": "Thing",
    name: "Agentic commerce",
    description: AGENTIC_ANSWER,
  },
});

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
//  /agentic-commerce
// ══════════════════════════════════════════════════════════════════════════
export const prerenderAgenticCommerce = (req, res) => {
  const canonical = `${SITE_URL}${AGENTIC_LINKS.agentic}`;

  const comparisonRows = AGENTIC_COMPARISON.rows
    .map(
      (r) =>
        `<tr><td>${esc(r.label)}</td><td>${esc(r.traditional)}</td><td>${esc(r.agentic)}</td></tr>`,
    )
    .join("\n");

  const stagesHtml = AGENTIC_STAGES.map(
    (s) =>
      `<p><span class="tag ${s.available ? "ok" : "no"}">${s.available ? "Disponible hoy" : "Todavía experimental"}</span><strong>${esc(s.label)}</strong><br />${esc(s.text)}</p>`,
  ).join("\n");

  const bodyHtml = `<h1>${esc(AGENTIC_META.h1)}</h1>
<p class="sub">${esc(AGENTIC_META.h1Sub)}</p>
<p class="lead">${esc(AGENTIC_ANSWER)}</p>

<h2>Cómo funciona el agentic commerce</h2>
<ul>
${AGENTIC_STEPS.map((s) => `<li><strong>${esc(s.title)}:</strong> ${esc(s.text)}</li>`).join("\n")}
</ul>

<h2>Las tres etapas del comercio agéntico</h2>
${stagesHtml}

<h2>${esc(AGENTIC_COMPARISON.title)}</h2>
<table>
<tr><th>&nbsp;</th><th>Comercio electrónico tradicional</th><th>Agentic commerce</th></tr>
${comparisonRows}
</table>

<h2>${esc(AGENTIC_TODAY.title)}</h2>
<p>${esc(AGENTIC_TODAY.lead)}</p>
<h3>Un agente ya puede</h3>
<ul>
${AGENTIC_TODAY.can.map((c) => `<li>${esc(c)}</li>`).join("\n")}
</ul>
<h3>Un agente todavía no puede</h3>
<ul>
${AGENTIC_TODAY.cannot.map((c) => `<li>${esc(c)}</li>`).join("\n")}
</ul>

<h2>Conectá tu agente con Mercado Nero</h2>
<p>Pegale este prompt a tu agente de IA. Con eso ya puede consultar el catálogo
público y publicar un pedido de compra para que los vendedores te ofreen
productos, sin registro, sin OTP y sin wallet.</p>
<pre>${esc(buildAgentPrompt({ baseUrl: SITE_URL }))}</pre>
<p>También podés descargar las instrucciones: <a href="${esc(`${SITE_URL}${AGENTIC_LINKS.agentPrompt}`)}">${esc(AGENTIC_LINKS.agentPrompt)}</a></p>

<h2>Preguntas frecuentes</h2>
${AGENTIC_FAQ.map((f) => `<h3>${esc(f.question)}</h3><p>${esc(f.answer)}</p>`).join("\n")}

<p><a class="cta" href="${esc(`${SITE_URL}${AGENTIC_LINKS.pedidos}`)}">Ver los pedidos buscados</a></p>
<p><a href="${esc(`${SITE_URL}${AGENTIC_LINKS.agentDocs}`)}">Agent API — Docs</a> · <a href="${esc(`${SITE_URL}${AGENTIC_LINKS.agentManifest}`)}">Manifest</a> · <a href="${esc(`${SITE_URL}${AGENTIC_LINKS.llms}`)}">llms.txt</a></p>
<p><a href="${esc(`${SITE_URL}${AGENTIC_LINKS.vender}`)}">Vender en Mercado Nero</a> · <a href="${esc(`${SITE_URL}${AGENTIC_LINKS.ayuda}`)}">Ayuda</a></p>`;

  // Dos bloques JSON-LD (WebPage + FAQPage) en un array. El render los emite
  // como un único <script type="application/ld+json"> con un array válido:
  // schema.org acepta un @graph o un array. Para evitar duplicar la etiqueta
  // usamos @graph.
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [webPageJsonLd(canonical), faqJsonLd(AGENTIC_FAQ)],
  };

  res.type("html").send(
    renderHtml({
      title: AGENTIC_META.title,
      description: AGENTIC_META.description,
      canonical,
      jsonLd,
      bodyHtml,
    }),
  );
};
