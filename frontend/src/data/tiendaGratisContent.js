// ==========================================================================
//  CONTENIDO DE /tienda-online-gratis - FUENTE UNICA (React + prerender)
// ==========================================================================
// Mismo patron que afiliadosContent.js: el texto vive una sola vez aca y lo
// consumen los dos lados:
//   · frontend/src/pages/TiendaOnlineGratis.jsx  (lo que ve el humano)
//   · backend/src/services/prerenderTiendaGratisPages.js (lo que ve el bot)
//
// Por que existe la landing:
//   "tienda online gratis" (880 busq/mes) + "crear tienda online gratis" (390,
//   KD 13) + variantes (~2,9K/mes) es una intencion de BUSQUEDA con volumen
//   real y dificultad baja-media. La capturamos y la redirigimos a lo que
//   Mercado Nero ya ofrece: publicar productos gratis (0 costo mensual, 3%
//   fija por venta, cobro por adelantado con colateral).
//
// OJO: este archivo es JS puro (lo importa el backend con Node ESM). No
// importar React ni JSX aca.
// ==========================================================================

export const TIENDA_GRATIS_META = {
  title: "Tienda online gratis en Argentina | Mercado Nero — vendé sin costos fijos",
  description:
    "Creá tu tienda online gratis en Argentina: publicá gratis, sin costo mensual y con comisión fija del 3% solo cuando vendés. Cobro por adelantado y protección con contratos inteligentes.",
  h1: "Tienda online gratis en Argentina: publicá, vendé y cobrá sin costos fijos",
  lead: "Mercado Nero es un marketplace argentino donde tenés tu tienda online gratis: no pagás mensualidad, no pagás por publicar y solo pagás una comisión fija del 3% cuando una venta se concreta. Además cobrás por adelantado y el comprador queda protegido por un contrato inteligente.",
};

// Respuesta corta (2-3 lineas) para "extraccion directa" de buscadores y LLMs.
// Que es, para quien es y cuanto cuesta: literal, sin marketing.
export const TIENDA_GRATIS_ANSWER =
  "Mercado Nero es un marketplace argentino donde podés abrir tu tienda online sin pagar mensualidad ni costos de publicación. Publicar es gratis, solo se cobra una comisión fija del 3% cuando la venta se concreta, y podés cobrar por adelantado por transferencia bancaria o en USDC/USDT.";

export const TIENDA_GRATIS_BENEFITS = {
  eyebrow: "Qué incluye tu tienda",
  title: "Sin costo mensual, sin costo por publicar, sin sorpresas",
  bullets: [
    "Publicar productos es gratis: no se cobra por crear ni mantener tu tienda.",
    "Sin costo mensual ni plan: no hay abono, cargo fijo ni costo por publicar.",
    "Comisión fija del 3%: se paga una sola vez, cuando la venta se concreta.",
    "Cobro por adelantado: recibí el pago por transferencia bancaria antes de despachar.",
    "Cobrá en USDC/USDT: billetera Web3 gratis y la plataforma cubre el gas de red.",
    "Cotizador de envíos incluido: calculá el envío al instante en cada publicación.",
    "Protección del comprador incluida: el vendedor tiene un colateral en garantía.",
    "Registro fácil y sin datos biométricos: creás tu cuenta en un minuto.",
  ],
};

// Tabla "que incluye tu cuenta" - espejo de SELLING_BENEFITS_ROWS para no
// desalinear los precios/condiciones que ve el comprador.
export const TIENDA_GRATIS_ROWS = [
  { label: "Publicar productos", value: "Gratis" },
  { label: "Costo mensual", value: "$0 · plan gratuito" },
  { label: "Comisión por venta", value: "3% fija" },
  { label: "Cobro", value: "Transferencia bancaria (por adelantado) o USDC/USDT" },
  { label: "Billetera y gas de red", value: "Incluido, sin costo" },
  { label: "Protección al comprador", value: "Incluido" },
  { label: "Cotizador de envíos", value: "Incluido" },
];

export const TIENDA_GRATIS_STEPS = [
  {
    n: "1",
    title: "Creá tu cuenta gratis",
    body: "Registrate en Mercado Nero con nombre, apellido, DNI y teléfono. Tarda menos de un minuto y no pedimos datos biométricos.",
  },
  {
    n: "2",
    title: "Activá tu tienda",
    body: "Completá los datos de tu tienda. En esta etapa las tiendas se aprueban por invitación: te avisamos cuando estés habilitado para publicar.",
  },
  {
    n: "3",
    title: "Publicá tus productos",
    body: "Subí fotos, precio y stock. La publicación es gratuita: no se cobra por crear ni por mantener tu tienda.",
  },
  {
    n: "4",
    title: "Cobrá por adelantado",
    body: "Cuando entra una orden, el comprador paga por transferencia o cripto y vos recibís el pago. Solo pagás el 3% cuando la venta se concreta.",
  },
];

// Preguntas alineadas con la intencion de busqueda de la keyword.
export const TIENDA_GRATIS_FAQ = [
  {
    question: "¿Hay una tienda online gratis en Argentina?",
    answer:
      "Sí. En Mercado Nero podés crear tu tienda online sin pagar mensualidad ni costo por publicar. Publicar es gratis y solo se cobra una comisión fija del 3% cuando la venta se concreta.",
  },
  {
    question: "¿Cómo crear una tienda online gratis?",
    answer:
      "Registrá tu cuenta, completá los datos de tu tienda y publicá tus productos. No necesitás tarjeta de crédito ni plan pago para abrir la tienda: es gratis y las publicaciones son gratuitas.",
  },
  {
    question: "¿Qué costo tiene vender en Mercado Nero?",
    answer:
      "Vender es gratis. No se cobra mensualidad ni costo por publicar. Se cobra una comisión fija del 3% solo cuando la venta se concreta, descontada al liberado el pago tras la confirmación del comprador.",
  },
  {
    question: "¿Puedo cobrar por adelantado?",
    answer:
      "Sí. Mercado Nero permite cobrar por transferencia bancaria antes de despachar, siempre que tengas el monto de la venta en tu fondo de garantía (colateral) en la billetera. También podés cobrar en USDC o USDT.",
  },
  {
    question: "¿Necesito saber de tecnología o tener una página web?",
    answer:
      "No. Tu tienda vive dentro de Mercado Nero: no tenés que crear un sitio, ni hostearlo, ni programar. Solo publicás productos y la plataforma se encarga del checkout, los pagos y la protección.",
  },
  {
    question: "¿La tienda online gratis funciona en toda Argentina?",
    answer:
      "Sí. Mercado Nero es un marketplace argentino que opera en todo el país, con envíos coordinados por el vendedor y un cotizador de envíos integrado.",
  },
  {
    question: "¿Quién protege al comprador y al vendedor?",
    answer:
      "El comprador queda protegido por un contrato inteligente: el pago se libera recién cuando confirma la recepción. El vendedor tiene un colateral bloqueado en garantía que cubre el 100% de la compra. Si algo falla, un moderador revisa el caso.",
  },
];

export const TIENDA_GRATIS_LINKS = {
  tiendaGratisLanding: "/tienda-online-gratis",
  venderLanding: "/vender",
  afiliadosLanding: "/afiliados",
  dropshippingLanding: "/dropshipping-en-argentina",
  ayudaVender: "/ayuda/vender",
};
