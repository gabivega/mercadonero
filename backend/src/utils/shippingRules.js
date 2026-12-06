/**
 * ¿El pedido completo tiene ENVÍO GRATIS?
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * REGLA DE NEGOCIO (punto 20 del pre-lanzamiento)
 * ═══════════════════════════════════════════════════════════════════════════
 * El envío se cobra UNA sola vez por pedido (no se suman envíos). Por lo tanto:
 *
 *   - Si el pedido tiene UN SOLO producto → gratis si ese producto tiene envío
 *     gratis (comportamiento de siempre).
 *   - Si el pedido tiene VARIOS productos → alcanza con que UNO tenga envío
 *     gratis para que TODO el envío salga gratis. El vendedor ya se comprometió
 *     a absorber el flete de ese ítem; cobrarle el flete del otro generaría el
 *     absurdo de que el comprador paga por un pedido cuya política de envío
 *     gratis ya se activó.
 *
 * ANTES esto era `every(...)`: con 1 producto gratis + 1 producto con envío de
 * $15.000, el checkout cobraba los $15.000 aunque el pedido ya calificaba para
 * envío gratis. El bug estaba tanto en el front (resumen del checkout) como en
 * el back (cálculo del monto de la orden y del colateral a congelar).
 *
 * Los productos DIGITALES no tienen envío físico: para ellos el ítem equivale a
 * "gratis" (no aporta costo), pero NO activan el envío gratis del pedido por sí
 * solos. Sólo un producto con `shipping.free === true` lo hace.
 *
 * @param {Array<{shipping?: {free?: boolean, isDigital?: boolean}}>} items
 * @returns {boolean} true si el pedido se cotiza con envío $0.
 */
export const isOrderShippingFree = (items = []) => {
  if (!Array.isArray(items) || items.length === 0) return false;
  // Un producto con envío gratis alcanza para todo el pedido.
  return items.some((it) => it?.shipping?.free === true);
};
