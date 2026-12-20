// ==========================================================================
//  PRERENDER - PAGINAS DE AFILIADOS / DROPSHIPPING
// ==========================================================================
// Por que estan en un archivo aparte:
//   prerenderContentPages.js ya tiene ~360 lineas y un encoding delicado.
//   Esto es una extension aislada que importa la MISMA fuente de texto que el
//   React (frontend/src/data/afiliadosContent.js), para no duplicar copy.
//
// OJO: `renderHtml` / `escapeHtml` / `jsonLdSafe` estan definidos en
// prerenderContentPages.js. Para no exportar esa plantilla (y no mover codigo
// existente), aca se replica la MISMA plantilla minima. Si cambia la del otro
// archivo, esto es cosmetico: el HTML de los bots igual lleva title,
// description, canonical, og y JSON-LD.
// ==========================================================================

import {
  AFILIADOS_META,
  AFILIADOS_COMPARISON,
  AFILIADOS_FAQ,
  AFILIADOS_LINKS,
} from "../../../frontend/src/data/afiliadosContent.js";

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

const comparisonTableHtml = () => {
  const head = AFILIADOS_COMPARISON.columns
    .map((c) => `<th>${esc(c)}</th>`)
    .join("");
  const rows = AFILIADOS_COMPARISON.rows
    .map(
      (r) =>
        `<tr><td>${esc(r.label)}</td><td>${esc(r.dropshipping)}</td><td>${esc(r.nero)}</td></tr>`,
    )
    .join("\n");
  return `<table><tr><th></th>${head}</tr>\n${rows}\n</table>`;
};

// ══════════════════════════════════════════════════════════════════════════
//  /afiliados
// ══════════════════════════════════════════════════════════════════════════
export const prerenderAfiliados = (req, res) => {
  const canonical = `${SITE_URL}${AFILIADOS_LINKS.afiliadosLanding}`;

  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: AFILIADOS_FAQ.map((f) => ({
      "@type": "Question",
      name: f.question,
      acceptedAnswer: { "@type": "Answer", text: f.answer },
    })),
  };

  const bodyHtml = `<h1>${esc(AFILIADOS_META.h1)}</h1>
<p class="lead">${esc(AFILIADOS_META.lead)}</p>
<h2>Dropshipping clasico vs. afiliado en Mercado Nero</h2>
${comparisonTableHtml()}
<h2>Preguntas frecuentes</h2>
${AFILIADOS_FAQ.map((f) => `<h3>${esc(f.question)}</h3><p>${esc(f.answer)}</p>`).join("\n")}
<p><a href="${esc(canonical)}">Quiero ser afiliado en Mercado Nero</a></p>
<p><a href="${esc(`${SITE_URL}${AFILIADOS_LINKS.dropshippingLanding}`)}">Dropshipping en Argentina: que es y cuanto cuesta</a></p>`;

  res.type("html").send(
    renderHtml({
      title: AFILIADOS_META.title,
      description: AFILIADOS_META.description,
      canonical,
      jsonLd: faqLd,
      bodyHtml,
    }),
  );
};

// ══════════════════════════════════════════════════════════════════════════
//  /dropshipping-en-argentina
// ══════════════════════════════════════════════════════════════════════════
// El FAQ debe coincidir con el del JSX (pages/DropshippingArgentina.jsx).
// Se guarda aca (y el JSX lo tiene en su const) porque es texto "de seccion
// editorial" del articulo, no del programa. Si cambia en uno, cambiar en otro.
const DROPSHIPPING_FAQ = [
  {
    question: "Que es el dropshipping?",
    answer:
      "Es un modelo de comercio electronico en el que el vendedor (vos) vende un producto sin tenerlo en stock: cuando entra una orden, le pasa el pedido a un proveedor que lo despacha directo al comprador. Vos te quedas con la diferencia entre el precio de venta y el costo del proveedor.",
  },
  {
    question: "Existen plataformas confiables de dropshipping en Argentina?",
    answer:
      "Hay cursos, tiendas y proveedores, pero no hay un marketplace consolidado con garantia real para el comprador ni para el vendedor. La razon principal es que en el dropshipping clasico nadie responde cuando el proveedor falla: no hay custodia del pago ni garantia economica bloqueada. Mercado Nero ataca justo ese punto.",
  },
  {
    question: "Se puede hacer dropshipping sin dinero?",
    answer:
      "En el dropshipping clasico si: no pagas stock por adelantado. Pero despues si tenes costos (anuncios, herramienta, tiempo) y el riesgo de estafado por el proveedor corre por tu cuenta. El programa de afiliados de Mercado Nero tiene la misma ventaja de arrancar con US$0 y agrega la proteccion que a vos te falta como vendedor: esa parte la cubre el vendedor.",
  },
  {
    question: "Dropshipping o afiliado: cambia la ganancia?",
    answer:
      "Si, cambia. En el dropshipping clasico ganas el margen libre (precio de venta menos costo del proveedor) y te quedas con el riesgo y la responsabilidad. Como afiliado ganas una comision fija por venta y no tenes ninguno de esos riesgos. No hay una opcion mejor en abstracto: depende de cuanta plata y responsabilidad quieras asumir.",
  },
  {
    question: "Por que Mercado Nero puede prometer una proteccion que un dropshipping no?",
    answer:
      "Porque el vendedor tiene una garantia (colateral) bloqueada en un contrato inteligente que cubre el 100% de la compra, y el pago se libera recien cuando el comprador confirma la recepcion. Si algo falla, un moderador revisa el caso y el colateral queda retenido hasta resolverlo. En un dropshipping clasico, esa proteccion no existe.",
  },
];

export const prerenderDropshipping = (req, res) => {
  const canonical = `${SITE_URL}${AFILIADOS_LINKS.dropshippingLanding}`;

  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: DROPSHIPPING_FAQ.map((f) => ({
      "@type": "Question",
      name: f.question,
      acceptedAnswer: { "@type": "Answer", text: f.answer },
    })),
  };

  const bodyHtml = `<h1>Dropshipping en Argentina: que es, cuanto cuesta y si conviene</h1>
<p class="lead">El dropshipping es un modelo real de comercio electronico, pero en Argentina tiene un problema: nadie responde cuando algo sale mal. Conoce la alternativa con garantia en blockchain.</p>
<h2>Que es el dropshipping</h2>
<p>Dropshipping es vender un producto sin tenerlo en stock. Publicas el producto, un comprador lo paga, y le pasas el pedido a un proveedor que despacha directo a la direccion del comprador. La ganancia es la diferencia entre el precio de venta y el costo del proveedor.</p>
<h2>Los riesgos reales del dropshipping en Argentina</h2>
<ul>
<li>El proveedor no cumple.</li>
<li>Logistica fuera de tu control.</li>
<li>Cobro con pasarela: comisiones y rechazos.</li>
<li>Nadie protege al comprador.</li>
</ul>
<h2>Dropshipping clasico vs. afiliado en Mercado Nero</h2>
${comparisonTableHtml()}
<h2>Preguntas frecuentes</h2>
${DROPSHIPPING_FAQ.map((f) => `<h3>${esc(f.question)}</h3><p>${esc(f.answer)}</p>`).join("\n")}
<p><a href="${esc(`${SITE_URL}${AFILIADOS_LINKS.afiliadosLanding}`)}">Conocer el programa de afiliados de Mercado Nero</a></p>`;

  res.type("html").send(
    renderHtml({
      title: "Dropshipping en Argentina: que es y como empezar sin riesgo | Mercado Nero",
      description:
        "Que es el dropshipping en Argentina, cuanto cuesta empezar y cuales son sus riesgos reales. Conoce la alternativa sin aduana y con garantia en blockchain: el programa de afiliados de Mercado Nero.",
      canonical,
      jsonLd: faqLd,
      bodyHtml,
    }),
  );
};
