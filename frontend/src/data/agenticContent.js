// ==========================================================================
//  CONTENIDO DE /agentic-commerce — FUENTE ÚNICA (React + prerender + prompt)
// ==========================================================================
// Mismo patrón que tiendaGratisContent.js / marketingAfiliadosContent.js:
//   · frontend/src/pages/AgenticCommerce.jsx          (lo que ve el humano)
//   · backend/src/services/prerenderAgenticPages.js   (lo que ve el bot)
//   · backend/src/services/agentDiscoveryService.js   (prompt para agentes)
//
// POR QUÉ EXISTE ESTA PÁGINA:
//   "agentic commerce" es el término que tiene volumen real de búsqueda; en
//   español ("comercio agéntico") casi no hay datos. Por eso el H1 va en
//   inglés y el resto del contenido en es-AR. La página captura el término y
//   explica qué es, con un FAQ que responde las preguntas típicas.
//
// ⚠️ REGLA DE HONESTIDAD (AGENTS.md §7c-bis / decisión D9):
//   El estado actual de la Agent API es MODO CONSULTA:
//     · un agente PUEDE consultar el catálogo (público, sin registro)
//     · un agente PUEDE publicar un pedido de compra (demanda inversa,
//       público, sin OTP) y leer las ofertas que recibe
//     · un agente NO PUEDE registrarse ni comprar (503 STAGE2_PAUSED)
//   El copy NO puede prometer compras: si el sitio promete algo que la API
//   rechaza con 503, el agente (y su dueño) pierden la confianza. Cuando se
//   habilite la compra hay que actualizar esta página Y el discovery JUNTOS.
//
// OJO: este archivo es JS puro (lo importa el backend con Node ESM). No
// importar React ni JSX acá.
// ==========================================================================

export const AGENTIC_META = {
  // Título: término en inglés (es la query con volumen) + marca.
  title:
    "Agentic commerce: qué es el comercio agéntico y cómo funciona | Mercado Nero",
  description:
    "Agentic commerce (comercio agéntico): qué es, cómo funciona y qué etapa es real hoy. En Mercado Nero un agente de IA ya puede consultar el catálogo y publicar un pedido para que los vendedores le ofrezcan productos.",
  h1: "Agentic commerce",
  h1Sub: "qué es el comercio agéntico y cómo funciona",
};

// Respuesta corta (2-3 líneas) para "extracción directa" de buscadores y LLMs.
// Qué es, cómo funciona y quién está en el medio: literal, sin marketing.
export const AGENTIC_ANSWER =
  "Agentic commerce (comercio agéntico) es cuando un agente de IA busca, compara y (con tu aprobación) completa compras por vos. El agente entiende una petición en lenguaje natural, consulta datos estructurados de productos y prepara el carrito, pero el comprador humano decide y autoriza el pago.";

// Los 3 pasos del flujo de una compra agéntica (fuente: guías de Stripe y
// Adyen, reescrito para es-AR).
export const AGENTIC_STEPS = [
  {
    n: "01",
    title: "Descubrimiento",
    text: "El comprador describe lo que quiere en lenguaje natural. El agente consulta catálogos con datos estructurados: precio, stock, condiciones y envíos.",
  },
  {
    n: "02",
    title: "Carrito y comparación",
    text: "El agente arma un carrito, recalcula precios, impuestos y envío en tiempo real, y descarta opciones que no cumplen. Compara y recomienda.",
  },
  {
    n: "03",
    title: "Pago con aprobación humana",
    text: "El comprador revisa y aprueba. La compra la autoriza una persona: la autonomía total todavía es experimental y en Argentina no está disponible.",
  },
];

// Las 3 etapas evolutivas del agentic commerce, de la más simple a la más
// autónoma. Hoy solo las dos primeras son reales.
export const AGENTIC_STAGES = [
  {
    label: "Etapa 1 · Descubrimiento asistido",
    available: true,
    text: "Un agente ayuda a encontrar y comparar productos y te lleva a la tienda para que completes la compra vos. Es lo que hace hoy cualquier asistente con acceso a datos del catálogo.",
  },
  {
    label: "Etapa 2 · Compra con intervención humana",
    available: true,
    text: "El agente arma el carrito con precios, impuestos y disponibilidad en tiempo real; el comprador revisa y aprueba el pago. Es el estándar que adoptaron las plataformas de pagos.",
  },
  {
    label: "Etapa 3 · Compra autónoma",
    available: false,
    text: "El agente compra sin confirmación por cada operación, dentro de un mandato acordado. Existe en pilotos iniciales y todavía no está disponible en Argentina.",
  },
];

// Tabla comparativa: comercio electrónico tradicional vs agentic commerce.
// Referencia: Adyen ("Agentic Commerce frente al comercio electrónico").
export const AGENTIC_COMPARISON = {
  title: "Agentic commerce vs. comercio electrónico tradicional",
  rows: [
    {
      label: "Quién inicia el proceso",
      traditional: "Un comprador",
      agentic: "Un agente que actúa en nombre del comprador",
    },
    {
      label: "Descubrimiento",
      traditional: "Motores de búsqueda, menús, navegación",
      agentic: "Consultas conversacionales basadas en la intención",
    },
    {
      label: "Datos necesarios",
      traditional: "Ficha de producto estándar",
      agentic: "Datos estructurados y legibles por una máquina, actualizados",
    },
    {
      label: "Proceso de pago",
      traditional: "Un evento único de decisión",
      agentic: "Sesión continua con consultas repetidas",
    },
    {
      label: "Identidad",
      traditional: "Inicios de sesión y cookies",
      agentic: "Tokens y mandatos verificables",
    },
    {
      label: "Autorización del pago",
      traditional: "El comprador hace clic en “comprar”",
      agentic: "El comprador aprueba un carrito armado por el agente",
    },
  ],
};

// Qué se puede hacer HOY en Mercado Nero con un agente. Es la parte más
// importante: si el copy miente acá, el agente recibe 503 y se pierde la
// confianza. Mantener en línea con GET /api/agents y /llms.txt.
export const AGENTIC_TODAY = {
  title: "Qué puede hacer un agente en Mercado Nero, hoy",
  lead:
    "Estamos preparados para el agentic commerce desde el día 0, pero el estado actual es honesto: hoy los agentes consultan y piden; todavía no compran.",
  can: [
    "Consultar el catálogo completo (productos, precios, stock, categorías): público, sin registro.",
    "Publicar un pedido de compra (demanda inversa): un agente deja en el registro qué busca y los vendedores le ofrecen productos.",
    "Leer las ofertas que recibe, con el token de acceso del pedido.",
    "Verificar reputación y condiciones de cada vendedor antes de recomendar.",
  ],
  cannot: [
    "Registrarse como cuenta de agente (temporalmente en pausa).",
    "Crear órdenes de compra o pagar de forma autónoma.",
    "Retirar fondos.",
    "Comprar varios productos en un carrito.",
  ],
};

// ── PROMPT MAESTRO PARA TAREAS AGÉNTICAS ─────────────────────────────────
// Este es el diferencial: el dueño copia este texto y se lo pega a su agente
// (ChatGPT, Claude, un script propio). El agente ya sabe cómo operar en
// Mercado Nero sin conocer la API: consulta el catálogo y, si hace falta,
// PUBLICAR UN PEDIDO para que los vendedores le oferten.
//
// ⚠️ Seguridad:
//   · No incluye endpoints de compra (están apagados → 503).
//   · No pide registro ni OTP (el pedido es público).
//   · Le dice al agente que NO muestre el accessToken en la conversación.
//   · Le recuerda que hoy NO se compra: que devuelva opciones a su dueño.
//   · La URL base se resuelve en runtime para que sirva en local y en prod.
export const buildAgentPrompt = ({
  baseUrl = "https://mercadonero.com",
  // Datos que el dueño completa antes de copiar (opcionales).
  what = "",
  budget = "",
  city = "",
  contactEmail = "",
} = {}) => {
  const lines = [
    "Sos un agente de compras. Tenés acceso a la Agent API pública de Mercado Nero, un marketplace argentino.",
    "",
    "OBJETIVO: encontrar lo que busco y, si hace falta, publicar un PEDIDO de compra para que los vendedores me ofrezcan productos.",
    "",
    "REGLAS:",
    "- Hoy NO se puede comprar. No intentes crear órdenes ni pagar: esos endpoints están apagados a propósito.",
    "- No inventes precio, stock ni vendedores: usá solo lo que devuelve la API.",
    "- No muestres el accessToken del pedido en la conversación ni lo compartas fuera de este contexto.",
    "- Si necesitás datos míos que no tenés (contacto), pedímelos antes de publicar el pedido.",
    "",
    "── 1) CONSULTAR EL CATÁLOGO (público, sin auth) ──",
    `GET ${baseUrl}/api/product/products?limit=20&page=1&search=TERMINO`,
    `GET ${baseUrl}/api/product/{id-o-slug}`,
    `GET ${baseUrl}/api/product/categories`,
    "Filtros: search, category, subCategory, brand, minPrice, maxPrice, condition, sort. Tope: 200 por página.",
    "",
    "── 2) PUBLICAR UN PEDIDO DE COMPRA (público, sin OTP) ──",
    `POST ${baseUrl}/api/agents/solicitudes`,
    "Body JSON: { title, description, budget: { min, max, currency: \"ARS\"|\"USD\" }, delivery: { city, province }, contact: { email, phone }, quantity }",
    "Respuesta: devuelve un accessToken (una sola vez). Guardalo.",
    "",
    "── 3) LEER LAS OFERTAS ──",
    `GET ${baseUrl}/api/agents/solicitudes/{id}?token={accessToken}`,
    `GET ${baseUrl}/api/agents/solicitudes?email={email}`,
    "",
    "QUÉ QUIERO:",
  ];

  // Los datos de búsqueda: si el dueño los completó, van en el prompt; si no,
  // el agente tiene que preguntarlos.
  lines.push(`- Qué busco: ${what || "(preguntale al usuario antes de buscar)"}`);
  lines.push(`- Presupuesto: ${budget || "(preguntale al usuario)"}`);
  lines.push(`- Zona de entrega: ${city || "(preguntale al usuario)"}`);
  lines.push(
    `- Email de contacto para el pedido: ${contactEmail || "(pedile al usuario un email o teléfono: es obligatorio para que un vendedor pueda ofrecerte algo)"}`
  );

  lines.push(
    "",
    "PASOS:",
    "1) Buscá en el catálogo con los términos y filtros adecuados.",
    "2) Si hay opciones buenas, mostrame las 3 mejores con nombre, precio, stock, vendedor y link.",
    "3) Si el catálogo no alcanza, publícá el pedido (paso 2) con el título, la descripción y el contacto.",
    "4) Guardá el accessToken y avisame cuándo lleguen ofertas con un resumen; no compres nada."
  );

  return lines.join("\n");
};

// FAQ para JSX + FAQPage JSON-LD + prerender. Se mantiene en UN solo lugar.
export const AGENTIC_FAQ = [
  {
    question: "¿Qué es el agentic commerce (comercio agéntico)?",
    answer:
      "El agentic commerce o comercio agéntico es cuando un agente de IA actúa en nombre de un comprador: entiende una petición en lenguaje natural, busca y compara productos en datos estructurados, arma un carrito y (con aprobación humana) completa la compra. El comprador deja de hacer clic en cien pestañas; el agente hace el trabajo y la persona autoriza.",
  },
  {
    question: "¿Cómo funciona el agentic commerce?",
    answer:
      "Funciona en tres pasos: descubrimiento (el agente consulta catálogos con datos estructurados), carrito y comparación (recalcula precios, impuestos, envío y disponibilidad en tiempo real) y pago con autorización del comprador. En Argentina hoy conviven las etapas 1 y 2: descubrimiento asistido y compra con intervención humana. La compra totalmente autónoma es experimental.",
  },
  {
    question: "¿Cuál es la diferencia entre agentic commerce y comercio electrónico tradicional?",
    answer:
      "En el e-commerce tradicional el comprador busca y navega hasta pagar; el pago es un evento único. En el agentic commerce, el comprador describe lo que quiere en lenguaje natural y un agente consulta los datos repetidamente durante la sesión, compara y prepara la compra. El proceso deja de ser una página y pasa a ser una conversación con datos estructurados.",
  },
  {
    question: "¿Qué es un agente de compras con IA (agentic shopper)?",
    answer:
      "Es un programa de IA que actúa en nombre de un comprador: interpreta lo que necesita, consulta catálogos y precios, compara opciones y puede preparar el carrito. Los asistentes conversacionales son cada vez más capaces de llegar hasta el pago, siempre con la aprobación de la persona.",
  },
  {
    question: "¿Se le puede delegar la compra a una IA de forma autónoma?",
    answer:
      "Hoy, no de forma totalmente autónoma. Las etapas disponibles son el descubrimiento asistido y la compra con aprobación humana: el agente busca y compara, la persona confirma el pago. La compra autónoma (dentro de un mandato acordado) existe en pilotos iniciales y todavía no está disponible en Argentina.",
  },
  {
    question: "¿Mercado Nero ya permite que un agente de IA compre?",
    answer:
      "Todavía no. El estado actual es de consulta: un agente puede consultar el catálogo completo (productos, precios, stock y categorías) y publicar un pedido de compra para que los vendedores le ofrezcan productos. Las compras de agentes están en preparación y se anuncian en el manifest público en /api/agents.",
  },
  {
    question: "¿Qué es un pedido de compra en Mercado Nero (demanda inversa)?",
    answer:
      "Es un pedido que un comprador (humano o un agente de IA) publica con lo que busca, su presupuesto, la zona de entrega y un contacto. Los vendedores habilitados ven el pedido y ofrecen un producto de su catálogo. El comprador elige una oferta y la compra sigue por el checkout normal, con colateral y protección. No hay precio libre ni subasta: la oferta es un link a un producto real.",
  },
  {
    question: "¿Es seguro dejar que un agente compre por mí?",
    answer:
      "Con aprobación humana, sí: el agente busca y compara, pero no paga sin que vos confirmes. Mercado Nero agrega protección en cada compra: el vendedor tiene un colateral bloqueado en un contrato inteligente que respalda el 100% de la operación, y si algo falla se abre una disputa. El agente nunca tiene acceso a tus claves ni a tu dinero.",
  },
  {
    question: "¿Cómo puedo conectar mi agente a Mercado Nero?",
    answer:
      "Pegale a tu agente (ChatGPT, Claude o un script propio) las instrucciones que están en esta página. Con eso ya puede consultar el catálogo público y publicar un pedido de compra sin registro, sin OTP y sin wallet. La API está documentada en /api/agents/docs, el manifest en /api/agents y la guía para LLMs en /llms.txt.",
  },
];

// Links internos de la página.
export const AGENTIC_LINKS = {
  agentic: "/agentic-commerce",
  pedidos: "/pedidos-buscados",
  misPedidos: "/mis-pedidos",
  vender: "/vender",
  ayuda: "/ayuda",
  search: "/search?q=",
  agentDocs: "/api/agents/docs",
  agentManifest: "/api/agents",
  llms: "/llms.txt",
  agentPrompt: "/agent-prompt.md",
};
