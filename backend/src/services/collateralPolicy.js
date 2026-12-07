// backend/src/services/collateralPolicy.js
//
// ════════════════════════════════════════════════════════════════════════════
// POLÍTICA DE COLATERAL POR VENDEDOR (flujo humano de transferencia bancaria)
// ════════════════════════════════════════════════════════════════════════════
// Concentra la decisión de cuánto colateral exigir AL CREAR una orden. Hoy la
// usa `orderController.createOrder`, que es el único camino activo que congela
// colateral (el flujo de agentes IA está APAGADO por feature flag y NO se tocó).
// Igual se deja en un módulo aparte para que el día que el flujo de agentes se
// prenda, reutilice exactamente la misma regla en vez de copiarla.
//
// REGLA ACTUAL (decisión de negocio):
//   - Default: colateral al 100% del monto de la orden (comportamiento histórico).
//   - Excepción: `seller.shop.collateral.bypassOnCreate === true` → NO se exige
//     colateral AL CREAR LA ORDEN. La orden se crea igual y pasa a
//     `pending_payment` sin pasar por "awaiting_collateral".
//
// POR QUÉ EXISTE (decisión de negocio, no un bug):
//   Con el flujo normal, un comprador puede generar una orden de, p.ej.,
//   $3.000.000 ARS y el VENDEDOR queda obligado a depositar el colateral ANTES
//   de que el comprador transfiera. Si el comprador nunca paga, el vendedor
//   inmovilizó capital por una venta que no existió. El bypass le permite a un
//   vendedor de confianza (p.ej. la tienda propia) no depender de tener el
//   capital disponible en el segundo exacto en que alguien crea la orden.
//
// ⚠️ QUÉ NO HACE ESTE HELPER (a propósito):
//   No decide si mover fondos al liberar/completar. Eso sigue resolviéndose
//   contra la blockchain (`getOrderLock`). Si una orden nunca tuvo lock, la
//   liberación ya es idempotente: `lockUsd === 0` y no se reenvía la tx.
//
// ⚠️ ALCANCE DE CARA AL COMPRADOR:
//   El comprador NO se entera de nada. El checkout y la orden se ven idénticas
//   a una orden colateralizada. No se expone este flag en ninguna respuesta.
// ════════════════════════════════════════════════════════════════════════════

/**
 * ¿Este vendedor puede crear órdenes por transferencia sin exigir el
 * colateral al momento de crearlas?
 *
 * @param {object|null} seller Documento de User del vendedor (o populate de Product.seller)
 * @returns {boolean}
 */
export function sellerBypassesCollateralOnCreate(seller) {
  // Nunca "truthy" implícito: un valor parcial (o un objeto vacío) NO habilita
  // el bypass. Solo `true` explícito, persistido en la base.
  return seller?.shop?.collateral?.bypassOnCreate === true;
}

/**
 * Monto en USD de colateral que hay que congelar AL CREAR la orden.
 *
 * Devuelve `0` cuando el vendedor tiene el bypass activo; en ese caso, el
 * llamador NO debe invocar `lockVendorCollateral` ni pasar la orden a
 * "awaiting_collateral". En cualquier otro caso devuelve el monto exigido.
 *
 * @param {object|null} seller   Documento del vendedor
 * @param {number}      lockUsd  Monto en USD que exige el flujo normal (100%)
 * @returns {number} 0 si bypass; caso contrario, el monto pedido (redondeado a 2)
 */
export function collateralAmountToLockUsd(seller, lockUsd) {
  if (sellerBypassesCollateralOnCreate(seller)) return 0;
  const n = Number(lockUsd);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Number(n.toFixed(2));
}
