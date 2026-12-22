// ==========================================================================
//  CONTENIDO DE /afiliados - FUENTE UNICA (React + prerender)
// ==========================================================================
// Por que existe este archivo:
//   La landing publica de afiliados la ven los HUMANOS como componente React
//   (pages/Afiliados.jsx) y los BOTS como HTML prerenderizado (servido por
//   backend/src/services/prerenderContentPages.js). Si cada uno tuviera su
//   propio copy, un crawler (Google, GPTBot) leeria una cosa y el usuario
//   veria otra: cloaking light que ademas ensucia el SEO.
//
//   Por eso TODO EL TEXTO vive aca una sola vez. El JSX y el prerender
//   iteran sobre estas colecciones. Si hay que cambiar una frase, se cambia
//   aca y los dos lados quedan sincronizados.
//
// OJO con los import desde backend: `backend` corre con Node ESM y no
// entiende JSX. Este archivo es JS puro (sin dependencias de React), a
// proposito. No agregar imports ni componentes.
// ==========================================================================

// -- Head (title / description / H1) --------------------------------------
export const AFILIADOS_META = {
  title: "Afiliados en Argentina | Mercado Nero - gana en USD sin invertir",
  description:
    "Gana una comision en USD por cada venta que generes compartiendo productos de Mercado Nero. Sin invertir, sin stock, sin atencion al cliente y sin riesgo.",
  h1: "Hace dropshipping en Argentina sin stock, sin inversion y sin riesgo",
  lead: "Comparti productos de Mercado Nero y gana una comision en USD por cada venta que se concrete con tu enlace. Mejoramos la dinámica del dropshipping, para que vos no tengas que asumir la responsabilidad de la venta, devoluciones ni reclamos: La plataforma protege a los compradores, el vendedor se encarga de todo, vos solo ganas por cada venta que llegue mediante tus enlaces.",
};

// -- Bloque de "por que es mejor que dropshipping" (copy narrativo) -----
// Este es el corazon de la landing: convierte la INTENCION "dropshipping" en
// el producto real, que es el programa de afiliados.
export const AFILIADOS_WHY = {
  eyebrow: "Para que quede claro",
  title: "Dropshipping clasico? Eliminamos todos los problemas que lo hacen inviable",
  paragraphs: [
    "Si estas pensando en hacer dropshipping en Argentina, hoy tenes dos caminos: montar una tienda con un proveedor que no controlas (y rezar que responda, despache a tiempo, que los productos sean de calidad y que no desaparezca), o sumarte a Mercado Nero como afiliado y librarte de toda esa parte.",
    "En un dropshipping clasico, vos sos el responsable de la venta y tenes que resolver el producto, el envio, el reclamo y la devolucion. En Mercado Nero, esa parte ya la cubrimos: el vendedor tiene que cumplir la venta y el envío, porque todas las transacciones estan protegidas. Vos vas a cobrar la comision de cada venta concretada, sin hacer nada mas que compartir los enlaces de los productos en redes sociales.",
    "Eliminamos los problemas comunes del dropshipping en Latinoamérica, donde no hay una estructura bien armada para que el sistema funcione: no hay pasarelas de pago confiables, no hay proveedores que respondan, no hay garantia para el comprador ni para el vendedor. Mercado Nero es un marketplace consolidado que protege a todos los actores y te permite ganar dinero como afiliado sin invertir ni asumir riesgos.",
  ],
  bullets: [
    "No tenes que adelantar plata para comprar stock: no hay stock tuyo.",
    "No sos el responsable legal de la venta: el que vende es el vendedor, que es otro usuario con su garantia en juego.",
    "No atendes al cliente: los mensajes y reclamos le llegan al vendedor, no a vos.",
    "No te haces cargo de la logistica: el envio lo coordina el vendedor con el comprador.",
    "No te preocupa si el proveedor desaparece: el vendedor ya tiene la garantia bloqueada en blockchain.",
    "No dependes de una pasarela de tarjetas: usamos transferencia bancaria y USDC.",
  ],
};

// -- Tabla comparativa Dropshipping clasico vs. Afiliado en Mercado Nero ---
// La tabla honesta es lo que va a definir la conversion. No escondemos el
// trade-off: el afiliado gana una comision fija, no el margen libre.
export const AFILIADOS_COMPARISON = {
  title: "Dropshipping clasico vs. afiliado en Mercado Nero",
  subtitle: "La tabla que conviene leer antes de arrancar uno u otro.",
  columns: ["Dropshipping clasico", "Afiliado en Mercado Nero"],
  rows: [
    { label: "Inversion inicial", dropshipping: "US$0 (o mas si compras stock)", nero: "US$0" },
    { label: "Stock propio", dropshipping: "No", nero: "No" },
    { label: "Responsable de la venta", dropshipping: "Vos", nero: "El vendedor (no vos)" },
    { label: "Atencion al cliente", dropshipping: "Vos", nero: "El vendedor" },
    { label: "Logistica y envios", dropshipping: "Vos o tu proveedor", nero: "El vendedor" },
    { label: "Devoluciones", dropshipping: "Las manejas vos", nero: "El vendedor" },
    { label: "Riesgo de estafa del proveedor", dropshipping: "Alto", nero: "Cero: La plataforma protege todas las transacciones" },
    { label: "Cobro del comprador", dropshipping: "Pasarela (3-8% + rechazos)", nero: "Automático es USDC en tu wallet" },
    { label: "Ganancia por venta", dropshipping: "Margen libre (precio - costo)", nero: "Comision fija (% del producto)" },
    { label: "Curva de aprendizaje", dropshipping: "Alta (ads, proveedores, logistica)", nero: "Baja: recomendas y compartis" },
    { label: "Si el producto no llega", dropshipping: "Sos responsable de resolverlo", nero: "La plataforma interviene, el vendedor es responsable" },
  ],
};

// -- Pasos del afiliado ----------------------------------------------------
export const AFILIADOS_STEPS = [
  {
    n: "1",
    title: "Crea tu cuenta gratis",
    body: "Registrate en Mercado Nero y completa tus datos basicos (nombre, apellido, DNI y telefono). Tarda menos de un minuto y no pedimos datos biometricos.",
  },
  {
    n: "2",
    title: "Solicita acceso al programa de afiliados",
    body: "Las solicitudes se revisan manualmente para mantener la calidad del programa. Envias tu pedido y te avisamos cuando este aprobado.",
  },
  {
    n: "3",
    title: "Elegi productos con recompensa",
    body: "En tu panel vas a ver los productos habilitados y el monto en USD que ganas por cada venta. Podes buscar por nombre, marca o categoria y ordenar por mayor recompensa.",
  },
  {
    n: "4",
    title: "Comparti tu enlace",
    body: "Cada producto tiene un enlace corto unico. Compartilo por WhatsApp, redes o donde quieras. Tu contacto tambien recibe un reintegro extra: ganamos todos.",
  },
  {
    n: "5",
    title: "Cobra tu comisión",
    body: "Cuando la venta se concreta y el comprador confirma la recepcion, la comision se acredita en tu saldo. Cuando querés, solicitas el retiro de los fondos.",
  },
];

// -- Datos que mostramos como "reparto vigente" ---------------------------
// OJO: el % exacto lo maneja el backend (ReferralConfig.referrerSharePercent,
// default 75/25 referidor/comprador). Aca NO prometemos un numero: decimos
// como funciona el reparto y que el monto se ve en cada producto.
export const AFILIADOS_HOWITWORKS = {
  title: "Como se reparte la recompensa",
  body: "Cada vendedor decide que porcentaje de su producto ofrece como recompensa. Ese porcentaje se reparte entre el afiliado que trajo la venta y el comprador que llego por el enlace. El monto exacto en USD de tu comision aparece en cada producto, en tu panel de afiliado. No prometemos un numero fijo: si el vendedor no activo recompensa, no aparece en la lista.",
};

// -- FAQ (usado por React y por el JSON-LD del prerender) -----------------
export const AFILIADOS_FAQ = [
  // {
  //   question: "Que es un afiliado en Mercado Nero y en que se diferencia de un referido?",
  //   answer:
  //     "Es lo mismo: un usuario que comparte el enlace de un producto y gana una comision en USD cuando la venta se concreta. Antes lo llamabamos 'sistema de referidos'; el programa es el mismo. Lo contamos aca como 'afiliados' porque es el termino que mas se usa para este tipo de negocio.",
  // },
  {
    question: "Necesito invertir plata o comprar stock para ser afiliado?",
    answer:
      "No. Para ser afiliado no pones un peso: no compras stock, no pagas una tienda y no tenes costos mensuales. Solo compartis el enlace del producto. El que vende es el vendedor, que es quien tiene su garantia bloqueada en blockchain.",
  },
  {
    question: "Es como hacer dropshipping?",
    answer:
      "Tiene el mismo atractivo (ganar dinero recomendando sin tener stock), pero es mas simple: en el dropshipping clasico vos sos el vendedor y tenes que responder por el envio, el reclamo y la devolucion. En Mercado Nero esa parte la cubre el vendedor con su colateral y el comprador esta protegido por un contrato inteligente. Vos ganas tu comision igual.",
  },
  {
    question: "Cuanto gano por cada venta?",
    answer:
      "Depende del producto: cada vendedor decide que porcentaje de su producto ofrece como recompensa, y ese monto se reparte entre el afiliado y el comprador. En tu panel vas a ver el monto exacto en USD de cada producto antes de compartirlo. No hay un porcentaje fijo ni promesas de ganancia.",
  },
  {
    question: "Quien paga la comision y de donde sale?",
    answer:
      "La recompensa sale del colateral que el vendedor ya tiene bloqueado en el contrato inteligente. Se descuenta cuando la orden se cierra y el comprador confirma la recepcion, junto con la comision de la plataforma. Si la orden se cancela o hay una disputa que se resuelve a favor del comprador, no se acredita recompensa.",
  },
  {
    question: "Puedo usar mi enlace en redes sociales o en un blog?",
    answer:
      "Si, en donde quieras: WhatsApp, Instagram, un blog o tu comunidad. Cada producto tiene un enlace corto unico y podes descargar un kit promocional (imagen 1080x1080 con tu QR) desde tu panel. Solo se espera que no lo uses para promociones enganosas.",
  },
  {
    question: "Como cobro mi saldo de afiliado?",
    answer:
      "Cuando la venta se concreta, la comision se acredita en tu saldo retirable. El retiro se coordina manualmente con el equipo (escribinos) y se procesa la transferencia. Hoy no hay retiro automatico on-chain instantaneo. El saldo se ve en tu panel de afiliado.",
  },
  {
    question: "Necesito tener una tienda o una pagina propia?",
    answer:
      "No. Con tu cuenta de usuario alcanza. No pedimos que abras una tienda, ni que publiques productos, ni que pongas un sitio. Tu unico trabajo es compartir productos habilitados desde tu panel.",
  },
  {
    question: "El comprador que llega por mi enlace paga mas?",
    answer:
      "No. El precio es el mismo que ve cualquier comprador, y ademas recibe un reintegro extra por haber llegado por un enlace de afiliado. Ese reintegro lo hace mas propenso a comprar y no te cuesta nada: sale de la misma recompensa del producto.",
  },
  {
    question: "Por que Mercado Nero es una alternativa mas segura que un dropshipping tipico?",
    answer:
      "Porque el comprador no depende de la palabra del vendedor. El vendedor tiene una garantia (colateral) bloqueada en un contrato inteligente que cubre el 100% de la compra, y el pago se libera recien cuando el comprador confirma la recepcion. Si algo falla, un moderador revisa el caso y el colateral queda retenido hasta resolverlo. En un dropshipping clasico, esa proteccion no existe.",
  },
];

// -- Modulos internos -----------------------------------------------------
// Links internos que atenuan terminos y dirigen a la pagina del otro:
//   · /afiliados                 -> /dropshipping-en-argentina (para el que busca el termino)
//   · /dropshipping-en-argentina -> /afiliados (para el que busca alternativa)
export const AFILIADOS_LINKS = {
  dropshippingLanding: "/dropshipping-en-argentina",
  afiliadosLanding: "/afiliados",
  venderLanding: "/vender",
  ayudaVender: "/ayuda/vender",
  tiendaGratisLanding: "/tienda-online-gratis",
};
