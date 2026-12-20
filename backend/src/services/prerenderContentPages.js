// ══════════════════════════════════════════════════════════════════════════
//  PRERENDER — PÁGINAS DE CONTENIDO (vender / ayuda)
// ══════════════════════════════════════════════════════════════════════════
// Por qué existe este archivo:
//   Las páginas /vender, /ayuda, /ayuda/vender y /ayuda/comprar son las ÚNICAS
//   del sitio con contenido real de captación (comisión 3%, cobro por
//   adelantado, compra protegida). Pero son componentes React: un crawler que
//   no ejecuta JS (Bing, o un agente que hace `curl`) veía un <div id="root">
//   vacío. Estas rutas devuelven el MISMO contenido ya renderizado a HTML
//   + JSON-LD, igual que ya se hace con /producto y /c.
//
// ⚠️ El texto de acá tiene que COINCIDIR con el de los componentes React
//    (SellingBenefits.jsx, Ayuda.jsx, HelpSeller.jsx, HelpBuyer.jsx). Si se
//    cambia el copy allá, hay que actualizar acá: si divergen, el bot lee una
//    cosa y el humano ve otra (cloaking light, y confunde a quien mantenga).
//    Por eso el texto se guarda en UN solo lugar: este módulo.
//
// ⚠️ NO se escriben artículos nuevos: se prerenderiza lo que ya existe.
// ══════════════════════════════════════════════════════════════════════════

import { SELLING_BENEFITS_FAQ, SELLING_BENEFITS_ROWS } from "./contentPageData.js";
import {
  AFILIADOS_META,
  AFILIADOS_COMPARISON,
  AFILIADOS_FAQ,
  AFILIADOS_LINKS,
} from "../../../frontend/src/data/afiliadosContent.js";

const SITE_URL = (process.env.SITE_URL || "https://mercadonero.com").replace(/\/$/, "");
const SITE_NAME = "Mercado Nero";

const escapeHtml = (str = "") =>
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

// ── Plantilla HTML (misma que usa el resto del prerender) ────────────────
const renderHtml = ({ title, description, canonical, jsonLd, bodyHtml }) => `<!doctype html>
<html lang="es-AR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}" />
<link rel="canonical" href="${escapeHtml(canonical)}" />
<link rel="alternate" type="text/plain" href="/llms.txt" title="Agent API — llms.txt" />
<meta property="og:site_name" content="${escapeHtml(SITE_NAME)}" />
<meta property="og:type" content="website" />
<meta property="og:title" content="${escapeHtml(title)}" />
<meta property="og:description" content="${escapeHtml(description)}" />
<meta property="og:url" content="${escapeHtml(canonical)}" />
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
  .cta{display:inline-block;margin-top:20px;padding:12px 20px;background:#111;color:#fff;border-radius:8px;text-decoration:none;font-weight:600}
  table{border-collapse:collapse;width:100%;margin:12px 0}
  td{padding:8px 10px;border-bottom:1px solid #eee;font-size:.95rem}
  td:last-child{text-align:right;font-weight:700}
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;

// ══════════════════════════════════════════════════════════════════════════
//  /vender  — LANDING DE VENDEDORES
// ══════════════════════════════════════════════════════════════════════════
export const prerenderVender = (req, res) => {
  const canonical = `${SITE_URL}/vender`;

  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: SELLING_BENEFITS_FAQ.map((f) => ({
      "@type": "Question",
      name: f.question,
      acceptedAnswer: { "@type": "Answer", text: f.answer },
    })),
  };

  const bodyHtml = `
<h1>Vender en Mercado Nero: comisión fija del 3% y cobro por adelantado</h1>
<p class="lead">Mercado Nero es un marketplace argentino donde vendés con protección total: comisión fija del 3%, sin costos mensuales y cobro por adelantado por transferencia bancaria o en USDC/USDT. Protegemos a compradores y vendedores con contratos inteligentes.</p>
<h2>Beneficios para vendedores</h2>
<ul>
  <li><strong>Cobrá tu venta por adelantado:</strong> recibí el pago por transferencia bancaria antes de despachar, mientras se protege al comprador. Trabajá con el stock de tu proveedor.</li>
  <li><strong>Comisión fija del 3%:</strong> una sola comisión por venta. Sin cargos ocultos ni costo por publicar.</li>
  <li><strong>Sin costos fijos:</strong> no pagás mensualidad ni por mantener tu tienda abierta.</li>
  <li><strong>Cobrá en USDC o USDT:</strong> dólares cripto garantizados por contratos inteligentes.</li>
  <li><strong>Billetera Web3 fácil y sin costo:</strong> creás tu billetera gratis y nosotros cubrimos el gas de red.</li>
  <li><strong>Cotizador de envíos incluido:</strong> calculá el costo de envío al instante en cada publicación.</li>
  <li><strong>Herramientas de promoción:</strong> sistema de referidos y reintegros en USD.</li>
  <li><strong>Registro fácil y rápido:</strong> sin datos biométricos.</li>
</ul>
<h2>Qué incluye tu cuenta</h2>
<table>
${SELLING_BENEFITS_ROWS.map(
  (r) => `<tr><td>${escapeHtml(r.label)}</td><td>${escapeHtml(r.value)}</td></tr>`,
).join("\n")}
</table>
<h2>Condiciones claras</h2>
<ul>
  <li>Para cobrar por adelantado se requiere una garantía (colateral) en tu billetera que cubre el 100% del importe del comprador.</li>
  <li>La comisión del 3% se descuenta al liberar el pago, tras la confirmación del comprador.</li>
  <li>El marketplace está en etapa de lanzamiento: la aprobación de tu tienda puede demorar unos días (sujeto a cupos).</li>
  <li>Solicitamos datos fiscales solo para validar la cuenta bancaria con la que cobrás por transferencia.</li>
</ul>
<h2>Preguntas frecuentes</h2>
${SELLING_BENEFITS_FAQ.map(
  (f) => `<h3>${escapeHtml(f.question)}</h3><p>${escapeHtml(f.answer)}</p>`,
).join("\n")}
<a class="cta" href="${escapeHtml(canonical)}">Quiero vender en Mercado Nero</a>
`;

  res.type("html").send(
    renderHtml({
      title: "Vender en Mercado Nero | Comisión 3% fija y cobro por adelantado",
      description:
        "Vendé en Mercado Nero: comisión fija del 3%, sin costos mensuales, cobro por adelantado por transferencia o en USDC/USDT. Marketplace argentino con compra protegida.",
      canonical,
      jsonLd: faqLd,
      bodyHtml,
    }),
  );
};

// ══════════════════════════════════════════════════════════════════════════
//  /ayuda — CENTRO DE AYUDA
// ══════════════════════════════════════════════════════════════════════════
export const prerenderAyuda = (req, res) => {
  const canonical = `${SITE_URL}/ayuda`;
  const bodyHtml = `
<h1>Ayuda de Mercado Nero: cómo funciona la compra protegida</h1>
<p class="lead">Entendé cómo opera Mercado Nero con contratos inteligentes y garantías on-chain: comisión fija del 3%, pagos por transferencia bancaria o cripto, y protección del 100% de la compra.</p>
<h2>Preguntas frecuentes</h2>
<h3>¿Qué es Mercado Nero y qué tiene de diferente con otros marketplaces?</h3>
<p>Mercado Nero es un marketplace multivendedor que integra tecnología blockchain y contratos inteligentes. Somos el único marketplace que permite que los vendedores cobren su venta por adelantado, mientras se ofrece al comprador la protección del 100% de su compra.</p>
<h3>¿Cuál es la comisión que cobra la plataforma?</h3>
<p>Comisión fija del 3% de cada transacción, descontada del colateral del vendedor o del pago del comprador en el contrato inteligente. No hay gastos ni impuestos adicionales. Además se reintegra un 2.5% al comprador al confirmar la recepción.</p>
<h3>¿Cómo es el proceso de compra?</h3>
<p>Elegís el producto, pasás al checkout, elegís dirección y envío, y pagás por transferencia bancaria directa o con criptomonedas (USDC en red Base). El contrato inteligente custodia el dinero hasta que confirmás la recepción.</p>
<h3>¿La plataforma retiene los fondos de los usuarios?</h3>
<p>No. La plataforma no retiene ni almacena activos de ningún usuario. Los fondos permanecen en la wallet del usuario o en el contrato inteligente.</p>
<h3>¿Cómo se coordinan los envíos y la entrega?</h3>
<p>La plataforma cuenta con un cotizador de envíos integrado. El vendedor puede usar el método que prefiera, o retiro en el local. El vendedor es quien cobra y coordina el envío.</p>
<h3>¿Qué pasa si el producto llega roto, fallado o no es lo que pedí?</h3>
<p>No marques la orden como completada: abrí una disputa. El colateral del vendedor queda bloqueado en la blockchain hasta que se resuelva. Un moderador revisa el caso y toma la determinación final.</p>
<p><a href="${escapeHtml(`${SITE_URL}/ayuda/vender`)}">Guía para vendedores</a> · <a href="${escapeHtml(`${SITE_URL}/ayuda/comprar`)}">Guía para compradores</a></p>
<a class="cta" href="${escapeHtml(`${SITE_URL}/`)}">Ir al catálogo</a>
`;

  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: "¿Qué es Mercado Nero y qué tiene de diferente con otros marketplaces?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Mercado Nero es un marketplace multivendedor que integra tecnología blockchain y contratos inteligentes. Somos el único marketplace que permite que los vendedores cobren su venta por adelantado, mientras se ofrece al comprador la protección del 100% de su compra.",
        },
      },
      {
        "@type": "Question",
        name: "¿Cuál es la comisión que cobra la plataforma?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Comisión fija del 3% de cada transacción, descontada en el contrato inteligente. No hay gastos ni impuestos adicionales. Se reintegra un 2.5% al comprador al confirmar la recepción.",
        },
      },
      {
        "@type": "Question",
        name: "¿Cómo es el proceso de compra?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Elegís el producto, pasás al checkout, elegís dirección y envío, y pagás por transferencia bancaria directa o con criptomonedas (USDC en red Base). El contrato inteligente custodia el dinero hasta que confirmás la recepción.",
        },
      },
      {
        "@type": "Question",
        name: "¿La plataforma retiene los fondos de los usuarios?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "No. La plataforma no retiene ni almacena activos de ningún usuario. Los fondos permanecen en la wallet del usuario o en el contrato inteligente.",
        },
      },
    ],
  };

  res.type("html").send(
    renderHtml({
      title: "Ayuda | Mercado Nero — cómo funciona la compra protegida",
      description:
        "Cómo funciona Mercado Nero: comisión fija del 3%, compra protegida con contratos inteligentes, pagos por transferencia bancaria o USDC y envíos a todo el país.",
      canonical,
      jsonLd: faqLd,
      bodyHtml,
    }),
  );
};

// ══════════════════════════════════════════════════════════════════════════
//  /ayuda/vender — GUÍA AVANZADA PARA VENDEDORES
// ══════════════════════════════════════════════════════════════════════════
export const prerenderAyudaVender = (req, res) => {
  const canonical = `${SITE_URL}/ayuda/vender`;
  const bodyHtml = `
<h1>Guía para vendedores: cómo cobrar por adelantado y vender en Mercado Nero</h1>
<p class="lead">Todo lo que necesitás saber para vender en Mercado Nero: cómo recibís el pago, cómo funciona la garantía (colateral), cómo se descuenta la comisión del 3% y qué pasa si hay una disputa.</p>
<h2>¿Cómo y cuándo recibo el pago de la venta?</h2>
<p>Hay dos formas de pago: transferencia bancaria y criptomonedas (USDT o USDC). En transferencia bancaria recibís el dinero en tu cuenta por adelantado (con saldo en tu wallet como garantía). En cripto, el comprador deposita en un contrato inteligente y se libera el saldo hacia tu wallet cuando confirma la recepción, descontando la comisión.</p>
<h2>¿Puedo cobrar mis ventas por adelantado?</h2>
<p>Sí. Mercado Nero es el único marketplace que permite cobrar tus ventas por adelantado mediante transferencia bancaria, mientras se protege al comprador. Cuando ingresa una orden, se congela el monto equivalente en un contrato inteligente hasta que se concreta la entrega.</p>
<h2>¿De dónde se descuenta la comisión de la plataforma?</h2>
<p>La comisión por venta exitosa (3%) se descuenta automáticamente del contrato inteligente de la orden: del colateral en pagos por transferencia, o del saldo a liberar en pagos con cripto. Se descuenta cuando el comprador confirma la recepción.</p>
<h2>¿Qué pasa si hay fallas, el producto es incorrecto o hay una disputa?</h2>
<p>Si el comprador indica que el producto llegó dañado o no coincide, se abre un periodo de disputa y el saldo permanece congelado en el contrato hasta resolverse. Si el reclamo es justo, el comprador puede requerir la devolución de su dinero y se libera tu colateral una vez acreditado el reintegro.</p>
<h2>¿Mercado Nero custodia mis fondos en algún momento?</h2>
<p>No, nunca. La plataforma no tiene acceso a tus claves, no abre cuentas bancarias a tu nombre ni guarda tus criptomonedas. Vos sos el único custodio absoluto de tus fondos: todo el proceso ocurre entre tu wallet y el contrato inteligente.</p>
<h2>¿Si no tengo saldo en garantía, puedo vender igual?</h2>
<p>Sí: tus productos son visibles y los compradores pueden generar órdenes. Tenés 15 minutos para depositar el saldo en garantía o la orden expira automáticamente. Recomendamos tener saldo disponible para no perder ventas.</p>
<a class="cta" href="${escapeHtml(`${SITE_URL}/vender`)}">Quiero empezar a vender</a>
`;

  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: "¿Cómo y cuándo recibo el pago de la venta?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Hay dos formas de pago: transferencia bancaria y criptomonedas (USDT o USDC). En transferencia bancaria recibís el dinero en tu cuenta por adelantado (con saldo en tu wallet como garantía). En cripto, el comprador deposita en un contrato inteligente y se libera el saldo cuando confirma la recepción.",
        },
      },
      {
        "@type": "Question",
        name: "¿Puedo cobrar mis ventas por adelantado?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Sí. Mercado Nero permite cobrar tus ventas por adelantado mediante transferencia bancaria, mientras se protege al comprador. Cuando ingresa una orden, se congela el monto equivalente en un contrato inteligente hasta que se concreta la entrega.",
        },
      },
      {
        "@type": "Question",
        name: "¿De dónde se descuenta la comisión de la plataforma?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "La comisión del 3% se descuenta automáticamente del contrato inteligente de la orden: del colateral en pagos por transferencia, o del saldo a liberar en pagos con cripto.",
        },
      },
      {
        "@type": "Question",
        name: "¿Mercado Nero custodia mis fondos en algún momento?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "No, nunca. La plataforma no tiene acceso a tus claves ni guarda tus criptomonedas: vos sos el único custodio de tus fondos.",
        },
      },
    ],
  };

  res.type("html").send(
    renderHtml({
      title: "Guía para vendedores | Mercado Nero — cobrá por adelantado",
      description:
        "Cómo vender en Mercado Nero: cobro por adelantado, comisión fija del 3%, garantía (colateral) en contratos inteligentes y qué pasa en caso de disputa.",
      canonical,
      jsonLd: faqLd,
      bodyHtml,
    }),
  );
};

// ══════════════════════════════════════════════════════════════════════════
//  /ayuda/comprar — GUÍA AVANZADA PARA COMPRADORES
// ══════════════════════════════════════════════════════════════════════════
export const prerenderAyudaComprar = (req, res) => {
  const canonical = `${SITE_URL}/ayuda/comprar`;
  const bodyHtml = `
<h1>Guía para compradores: compra protegida en Mercado Nero</h1>
<p class="lead">Entendé cómo protegemos tus compras: contrato inteligente con garantía, transferencia directa o pago con USDC, y protección del 100% hasta que confirmás la recepción.</p>
<h2>¿Cómo funciona el proceso de compra en Mercado Nero?</h2>
<p>Elegís el producto y avanzás al checkout. Pagás por transferencia bancaria directa al CBU/CVU o alias del vendedor, o con cripto desde tu wallet Web3. El pago queda protegido hasta que confirmás la recepción.</p>
<h2>¿Qué garantías tengo de que el vendedor me va a enviar el producto?</h2>
<p>Tu compra está protegida por un contrato inteligente inmutable en la blockchain. Para recibir pagos por transferencia, la plataforma exige al vendedor un colateral en garantía equivalente a la orden. Si pagás con cripto, tu dinero queda retenido en el contrato hasta que recibís el producto.</p>
<h2>¿Cómo y a quién le realizo el pago por transferencia?</h2>
<p>Al completar el checkout se muestran los datos bancarios del vendedor. Solo está permitido transferir desde tu propia cuenta (tiene que coincidir con tus datos de usuario) y por el monto exacto de la orden.</p>
<h2>¿Cómo se puede abonar con criptomonedas?</h2>
<p>Activá tu wallet Web3 desde la sección "billetera" (sin costo). Depositás USDC en la red Base y en el checkout elegís el método de pago y autorizás la transacción desde tu wallet. Recibís un código OTP por email para autorizarla.</p>
<h2>¿Cómo se coordinan los envíos y la entrega?</h2>
<p>Cada vendedor decide qué método de envío ofrece. El envío puede ser gratis o con costo adicional, detallado en el checkout. El vendedor es responsable del número de seguimiento y de cumplir los tiempos de entrega.</p>
<h2>¿Qué pasa si el producto llega roto, fallado o no es lo que pedí?</h2>
<p>No marques la orden como completada: abrí una disputa. El colateral del vendedor queda bloqueado en la blockchain hasta que se resuelva. Un moderador revisa el caso; si el fallo es a tu favor, se te reintegra el dinero.</p>
<a class="cta" href="${escapeHtml(`${SITE_URL}/`)}">Ver catálogo</a>
`;

  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: "¿Cómo funciona el proceso de compra en Mercado Nero?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Elegís el producto y avanzás al checkout. Pagás por transferencia bancaria directa al CBU/CVU o alias del vendedor, o con cripto desde tu wallet Web3. El pago queda protegido hasta que confirmás la recepción.",
        },
      },
      {
        "@type": "Question",
        name: "¿Qué garantías tengo de que el vendedor me va a enviar el producto?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Tu compra está protegida por un contrato inteligente inmutable. Para recibir pagos por transferencia, la plataforma exige al vendedor un colateral en garantía equivalente a la orden. Si pagás con cripto, tu dinero queda retenido hasta que recibís el producto.",
        },
      },
      {
        "@type": "Question",
        name: "¿Qué pasa si el producto llega roto, fallado o no es lo que pedí?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "No marques la orden como completada: abrí una disputa. El colateral del vendedor queda bloqueado en la blockchain hasta que se resuelva. Si el fallo es a tu favor, se te reintegra el dinero.",
        },
      },
    ],
  };

  res.type("html").send(
    renderHtml({
      title: "Guía para compradores | Mercado Nero — compra protegida",
      description:
        "Cómo comprar seguro en Mercado Nero: protección del 100% con contratos inteligentes, pagos por transferencia o USDC y qué hacer si algo sale mal.",
      canonical,
      jsonLd: faqLd,
      bodyHtml,
    }),
  );
};
