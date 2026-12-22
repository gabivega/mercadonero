// ==========================================================================
//  CONTENIDO DE /marketing-de-afiliados - FUENTE UNICA (React + prerender)
// ==========================================================================
// Mismo patron que afiliadosContent.js / tiendaGratisContent.js.
//
// Por que existe la landing:
//   "marketing de afiliados" (8,1K/mes) + "marketing de afiliados argentina"
//   (1,3K) + "que es marketing de afiliados" (1,3K) + variantes (~14,6K/mes) es
//   un cluster de busqueda MUCHO mas grande que "afiliados" y con KD bajo (28%).
//   La intencion es informacional: "que es" y "como empezar". Capturamos el
//   cluster con una guia y enlazamos al producto REAL (el programa de
//   afiliados de Mercado Nero).
//
// OJO: este archivo es JS puro (lo importa el backend con Node ESM). No
// importar React ni JSX aca.
// ==========================================================================

export const MARKETING_AFILIADOS_META = {
  title: "Marketing de afiliados en Argentina: qué es y cómo empezar | Mercado Nero",
  description:
    "Qué es el marketing de afiliados, cómo empezar gratis en Argentina y cuánto se gana. Guía 2026 con el modelo de Mercado Nero: sin invertir, sin stock y con comisión en USD.",
  h1: "Marketing de afiliados en Argentina: qué es, cómo empezar y cuánto se gana",
  lead: "El marketing de afiliados es un modelo donde recomendás productos y cobrás una comisión por cada venta que se concreta con tu enlace. En esta guía te explicamos cómo funciona, cómo empezar sin invertir y cómo aplicarlo en Argentina con Mercado Nero.",
};

// Respuesta corta (2-3 lineas) para "extraccion directa" de buscadores y LLMs.
// Que es, para quien es y cuanto cuesta: literal, sin marketing.
export const MARKETING_AFILIADOS_ANSWER =
  "El marketing de afiliados es un modelo de comercio en el que un afiliado comparte enlaces de productos y cobra una comisión cuando se concreta una venta. En Mercado Nero se hace sin invertir, sin stock y sin atención al cliente: cobrás una comisión en USD por cada venta que generes con tu enlace.";

// -- Que es ----------------------------------------------------------------
export const MARKETING_AFILIADOS_WHAT = {
  title: "Qué es el marketing de afiliados",
  paragraphs: [
    "El marketing de afiliados (o marketing de afiliación) es un modelo de comercio electrónico en el que una persona (el afiliado) promociona productos de una plataforma o vendedor a cambio de una comisión por cada venta que genera con su enlace único.",
    "No hace falta tener stock, ni una tienda, ni atención al cliente: el afiliado recomienda y comparte, y el vendedor (o la plataforma) se encarga de cumplir la venta y el envío.",
    "En Argentina el marketing de afiliados creció junto con el comercio electrónico, pero muchas plataformas no tienen estructura de garantía para el comprador ni para el vendedor. Mercado Nero ataca justo ese punto: el vendedor tiene un colateral bloqueado en blockchain que cubre el 100% de la compra.",
  ],
};

// -- Como empezar (pasos) --------------------------------------------------
export const MARKETING_AFILIADOS_STEPS = [
  {
    n: "1",
    title: "Elegí un nicho",
    body: "Definí qué categoría querés promocionar (tecnología, hogar, deportes, etc.). Un nicho claro hace que tus recomendaciones sean creíbles y te ayuda a medir qué funciona.",
  },
  {
    n: "2",
    title: "Elegí productos con recompensa",
    body: "En el panel de afiliado vas a ver los productos habilitados y el monto en USD que ganás por cada venta. Podés buscar por nombre, marca o categoría y ordenar por mayor recompensa.",
  },
  {
    n: "3",
    title: "Conseguí tu enlace",
    body: "Cada producto tiene un enlace corto único. Compartilo por WhatsApp, redes sociales, un blog o tu comunidad. El comprador que llega por tu enlace recibe un reintegro extra.",
  },
  {
    n: "4",
    title: "Promocioná con contenido real",
    body: "Contenido genuino (reseñas, comparativas, tips de uso) convierte mejor que un link suelto. Contá por qué recomendás el producto y para quién es.",
  },
  {
    n: "5",
    title: "Cobrá tu comisión",
    body: "Cuando la venta se concreta y el comprador confirma la recepción, la comisión se acredita en tu saldo retirable. El retiro se coordina con el equipo.",
  },
];

// -- Como empezar: preguntas (intencion "como empezar") -------------------
export const MARKETING_AFILIADOS_HOWTO = [
  {
    question: "¿Cómo empezar con el marketing de afiliados?",
    answer:
      "Empezá eligiendo un nicho y productos con recompensa, creá tu cuenta gratis, solicitá acceso al programa de afiliados y compartí tus enlaces con contenido real. No necesitás invertir ni comprar stock.",
  },
  {
    question: "¿Cuánto se gana en marketing de afiliados?",
    answer:
      "Depende del producto y del volumen de ventas. En Mercado Nero cada vendedor decide qué porcentaje de su producto ofrece como recompensa, y el monto exacto en USD aparece en tu panel antes de compartir. No hay un porcentaje fijo ni promesas de ganancia.",
  },
  {
    question: "¿Necesito una tienda o una página web?",
    answer:
      "No. Con tu cuenta de usuario alcanza. No pedimos que abras una tienda, ni que publiques productos, ni que tengas un sitio. Tu único trabajo es compartir productos habilitados desde tu panel.",
  },
];

// -- FAQ ---------------------------------------------------------------
export const MARKETING_AFILIADOS_FAQ = [
  {
    question: "¿Qué es el marketing de afiliados?",
    answer:
      "Es un modelo de comercio electrónico en el que una persona (el afiliado) comparte enlaces de productos y cobra una comisión por cada venta que se concreta con su enlace. No hace falta tener stock ni una tienda propia.",
  },
  {
    question: "¿Cómo empezar con el marketing de afiliados?",
    answer:
      "Elegí un nicho y productos con recompensa, creá tu cuenta gratis, pedí acceso al programa de afiliados y compartí tus enlaces en redes sociales, WhatsApp, un blog o tu comunidad. No necesitás invertir ni comprar stock.",
  },
  {
    question: "¿Cuánto se gana con marketing de afiliados en Argentina?",
    answer:
      "Depende del producto y del volumen de ventas. Cada vendedor decide qué porcentaje de su producto ofrece como recompensa, y el monto exacto en USD aparece en tu panel antes de compartir. No hay un porcentaje fijo ni promesas de ganancia.",
  },
  {
    question: "¿Es lo mismo que el dropshipping?",
    answer:
      "Tiene el mismo atractivo (ganar dinero recomendando sin tener stock), pero es más simple: en el dropshipping clásico vos sos el vendedor y tenés que responder por el envío, el reclamo y la devolución. Como afiliado esa parte la cubre el vendedor con su colateral.",
  },
  {
    question: "¿Quién paga la comisión de afiliado?",
    answer:
      "La recompensa sale del colateral que el vendedor ya tiene bloqueado en el contrato inteligente. Se descuenta cuando la orden se cierra y el comprador confirma la recepción, junto con la comisión de la plataforma.",
  },
  {
    question: "¿El comprador que llega por mi enlace paga más?",
    answer:
      "No. El precio es el mismo que ve cualquier comprador, y además recibe un reintegro extra por haber llegado por un enlace de afiliado. Ese reintegro sale de la misma recompensa del producto y no te cuesta nada.",
  },
  {
    question: "¿Cómo cobro mi saldo de afiliado?",
    answer:
      "Cuando la venta se concreta, la comisión se acredita en tu saldo retirable. El retiro se coordina manualmente con el equipo por el momento; el saldo se ve en tu panel de afiliado.",
  },
];

export const MARKETING_AFILIADOS_LINKS = {
  marketingLanding: "/marketing-de-afiliados",
  afiliadosLanding: "/afiliados",
  dropshippingLanding: "/dropshipping-en-argentina",
  tiendaGratisLanding: "/tienda-online-gratis",
  venderLanding: "/vender",
};
