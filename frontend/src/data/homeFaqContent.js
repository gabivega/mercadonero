// ==========================================================================
//  CONTENIDO DEL FAQ DEL HOME - FUENTE UNICA (React + prerender)
// ==========================================================================
// Mismo patron que afiliadosContent.js / tiendaGratisContent.js: el texto vive
// una sola vez aca y lo consumen los dos lados:
//   · frontend/src/components/HomeFaq.jsx        (lo que ve el humano)
//   · backend/src/services/prerenderService.js   (JSON-LD + HTML para bots)
//
// Por que existe:
//   El FAQ del Home ataca las intenciones de busqueda de marca y de nicho que
//   todavia no tenian landing propia:
//     · "marketplace argentina" / "comprar y vender tecnologia"
//     · "alternativa a mercado libre"
//     · "vender y cobrar al instante" / "cobro por adelantado"
//     · "comprar placa de video usada segura argentina"
//     · "dropshipping argentina" / "ganar dinero vendiendo sin stock"
//     · "comercio agentico" / "comprar con agentes IA"
//
//   6 preguntas = 4 perfiles (comprador, vendedor, dropshipper/afiliado y
//   agente de IA). Es un bloque con FAQPage JSON-LD: Google lo puede leer como
//   rich result y un LLM puede extraer las respuestas literales.
//
// OJO: este archivo es JS puro (lo importa el backend con Node ESM). No
// importar React ni JSX aca.
// ==========================================================================

export const HOME_FAQ_TITLE = "Preguntas frecuentes";

export const HOME_FAQ_ITEMS = [
  {
    question: "¿Qué es Mercado Nero y en qué se diferencia de otros marketplaces?",
    answer:
      "Mercado Nero es un marketplace orientado a productos de tecnología, basado en blockchain. Tenemos muchas funciones que nos hacen totalmente diferentes al resto: Comisiones ultra bajas, pagos híbridos (transferencia bancaria o criptomonedas en USDC) con protección al comprador, posibilidad de que los vendedores cobren sus ventas por adelantado, sistema de marketing de afiliados en USD, sistema de demanda inversa, y estamos preparados para el agentic commerce (comercio agéntico) desde el día 0.",
  },
  {
    question: "¿Es Mercado Nero una alternativa a Mercado Libre para vender y comprar?",
    answer:
      "Sí. Mercado Nero es una plataforma alternativa a Mercado Libre, ya que es un marketplace multi vendedor que protege las transacciones entre vendedores y compradores. Es decir, no es otro sitio mas de avisos clasificados. Es una alternativa pensada para tiendas y vendedores de productos que buscan comisiones mas bajas, seguridad, mayor rentabilidad y los demás beneficios que ofrece la plataforma.",
  },
  {
    question: "¿Cómo funciona el cobro por adelantado para vendedores? ¿Puedo vender sin tener stock propio?",
    answer:
      "Una de las funciones mas importantes y únicas de Mercado Nero es que permite la posibilidad de cobrar las ventas ANTES de despachar. Cuando entra una orden, el comprador paga por transferencia bancaria al CBU/CVU/alias del vendedor y el vendedor recibe el dinero antes de despachar. Para que el comprador esté protegido, el vendedor tiene bloqueado en un contrato inteligente un saldo en garantía en USDC equivalente al 100% del importe: se libera cuando la venta termina bien y queda retenido si hay una disputa.",
  },
  {
    question: "¿Es seguro comprar productos nuevos o usados en Mercado Nero?",
    answer:
      "Sí. Todas las ordenes que se crean están protegidas, incluso cuando se paga por transferencia bancaria antes de que el vendedor siquiera despache el producto: Se le congela el monto equivalente a la orden en un contrato inteligente en USDC, y se le libera recién cuando el comprador confirma la recepción. Si el producto no llega o no coincide con lo publicado, el comprador puede abrir una disputa y un moderador revisa el caso. En caso de intento de estafa, el vendedor perdería su deposito en garantía.",
  },
  {
    question: "¿Cómo se puede comprar con criptomonedas?",
    answer:
      "El proceso es súper simple y no requiere conocimientos previos. En la seccion de billetera, activas la tuya (no tiene costo) y depositas USDC desde cualquier billetera virtual o App que permita enviar USDC como Binance, Belo, Lemon, Fiwind, Bitso, entre otras (por ahora solo red BASE habilitada). Una vez que tengas saldo para comprar, en el checkout elegis USDC como medio de pago y la plataforma calcula el monto total a depositar en el contrato inteligente correspondiente a esa compra. Cuando recibas el producto, el pago se le acredita al vendedor. Si tenes un problema, podes abrir una disputa y un moderador revisará el caso.",
  },
  {
    question: "¿Puedo hacer dropshipping o ganar comisiones vendiendo sin stock propio?",
    answer:
      "Sí. Con el programa de afiliados podés compartir productos del catálogo con tu enlace y cobrar una comisión en USD por cada venta que se concrete, sin invertir en stock ni gestionar envíos. El vendedor cumple la venta y el envío, y vos cobrás la comisión cuando el comprador confirma la recepción. No hace falta esperar 60 días para cobrar ni tener que facturar: La comision en USDC se liquida en tu wallet web3",
  },
  {
    question: "¿Cómo funciona Mercado Nero con agentes de IA?",
    answer:
      "La plataforma expone el catálogo en formato estructurado para agentes y modelos de lenguaje. Un asistente de IA puede consultar precios, stock y categorías sin scraping y comparar ofertas. Próximamente se podra automatizar la totalidad del proceso: Agentes podran registrarse y comprar directamente con intervención mínima de humanos.",
  },
];

// Links internos que se muestran debajo del acordeón (ayudan al enlazado
// interno y le dan continuidad al usuario que quiere comprar o vender).
export const HOME_FAQ_LINKS = {
  vender: "/vender",
  afiliados: "/afiliados",
  dropshipping: "/dropshipping-en-argentina",
  tiendaGratis: "/tienda-online-gratis",
  marketingAfiliados: "/marketing-de-afiliados",
  agentic: "/agentic-commerce",
};
