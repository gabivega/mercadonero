// ══════════════════════════════════════════════════════════════════════════
//  DATOS DE LAS PÁGINAS DE CONTENIDO (vender / ayuda)
// ══════════════════════════════════════════════════════════════════════════
// Fuente ÚNICA del texto "resumido" que se sirve a los bots (prerender) y que
// se usa como FAQPage JSON-LD. Tiene que reflejar el copy de:
//   · frontend/src/components/SellingBenefits.jsx  (beneficios / tabla)
//   · frontend/src/pages/Ayuda.jsx
//   · frontend/src/pages/HelpSeller.jsx
//   · frontend/src/pages/HelpBuyer.jsx
//
// ⚠️ Si cambiás el copy de las pantallas React, actualizá también estos datos:
//    si divergen, el bot lee una cosa y el humano ve otra.
// ══════════════════════════════════════════════════════════════════════════

// Filas de la tabla "Qué incluye tu cuenta" (mismas que INCLUDED en el JSX).
export const SELLING_BENEFITS_ROWS = [
  { label: "Publicar productos", value: "Gratis" },
  { label: "Costo mensual", value: "$0 · plan gratuito" },
  { label: "Comisión por venta", value: "3% fija" },
  { label: "Cobro", value: "Transferencia bancaria (por adelantado) o USDC/USDT" },
  { label: "Billetera y gas de red", value: "Incluido, sin costo" },
  { label: "Protección al comprador", value: "Incluido" },
  { label: "Cotizador de envíos", value: "Incluido" },
];

// Preguntas/respuestas para el FAQPage JSON-LD de /vender.
export const SELLING_BENEFITS_FAQ = [
  {
    question: "¿Cuánto cuesta vender en Mercado Nero?",
    answer:
      "Vender es gratis: no se cobra mensualidad ni costo por publicar. Se cobra una comisión fija del 3% solo cuando la venta se concreta.",
  },
  {
    question: "¿Cuánto es la comisión y cuándo se descuenta?",
    answer:
      "La comisión es del 3% fija y se descuenta al liberar el pago, después de que el comprador confirma la recepción del producto.",
  },
  {
    question: "¿Puedo cobrar mi venta por adelantado?",
    answer:
      "Sí. Mercado Nero permite cobrar por transferencia bancaria antes de despachar, siempre que tengas el monto de la venta en tu fondo de garantía (colateral) en la billetera.",
  },
  {
    question: "¿Qué es el colateral o garantía?",
    answer:
      "Es un saldo que el vendedor deja bloqueado en un contrato inteligente como respaldo de la compra del comprador. Se libera automáticamente cuando la operación termina bien; si hay una disputa la resuelve un moderador.",
  },
  {
    question: "¿En qué puedo cobrar?",
    answer:
      "En USDC o USDT, o por transferencia bancaria. La billetera Web3 se crea gratis y la plataforma cubre el gas de red.",
  },
];
