// backend/src/services/collateralWithdrawGuard.js
//
// ════════════════════════════════════════════════════════════════════════════
// GUARD SERVER-SIDE CONTRA EL RETIRO DE COLATERAL CON ÓRDENES ABIERTAS (P0)
// ════════════════════════════════════════════════════════════════════════════
// CONTEXTO / POR QUÉ EXISTE
//
// El retiro de colateral es 100% client-side: el frontend firma directamente
// `withdrawCollateral` contra el contrato NeroCollateral con la smart wallet
// del vendedor. El backend NO participa de la firma. Hasta acá, la ÚNICA
// barrera era la del propio contrato:
//
//     require(totalCollateral - lockedCollateral >= _amount, "Saldo libre insuficiente");
//
// Esa regla es correcta SIEMPRE que exista un lock on-chain real para cada
// orden abierta. Pero hay escenarios donde la DB dice que hay garantía
// comprometida y on-chain NO hay lock:
//   - Órdenes creadas con el BYPASS de colateral (`financials.collateralBypassed`)
//     a propósito NO lockean on-chain.
//   - Una orden en `awaiting_collateral` (hold) reserva capacidad pero todavía
//     no depositó nada.
//   - Cualquier desincronización (lock liberado on-chain pero orden viva, etc.).
//
// En esos casos `lockedCollateral` on-chain = 0 y el contrato permite retirar
// TODO el saldo aunque haya órdenes abiertas que el vendedor tendría que
// respaldar. El comprador paga/transfiere, el vendedor retira su garantía y
// desaparece: la estafa que reportó el handoff (2026-12-09).
//
// ESTE GUARD es la defensa en profundidad: cuenta desde la DB cuánto colateral
// está COMPROMETIDO por órdenes abiertas del vendedor y bloquea el drip de gas
// de un retiro cuando detecta que en la cadena no hay lock que respalde esa
// garantía. Sin gas patrocinado, el retiro no se puede firmar (el user queda
// sin gas nativo just-in-time), así que es una barrera real y server-side.
//
// ⚠️ ALCANCE: sólo aplica a `withdraw_collateral`. Los demás opType (send,
// deposit, funding, etc.) no se ven afectados.
//
// LÍMITE conocido: un usuario con gas NATIVO propio (fuera del drip) podría
// firmar el retiro igual: este guard sólo cubre el camino del gas patrocinado.
// La barrera DURA final sigue siendo el lock on-chain correcto (colateral 100%
// con bypass OFF) + el contrato. Ver AGENTS.md §6b y §9b.
// ════════════════════════════════════════════════════════════════════════════
import Order from "../models/Order.js";
import { DEFAULT_CHAIN_ID } from "../config/chains.js";
import { getOrderLock } from "./blockchainServices.js";

// Estados en los que una orden puede tener colateral del vendedor retenido o
// reservando capacidad. Mismo criterio que `getMyCollateralBreakdown`
// (orderController) — si cambia allá, actualizar acá.
const HOLDING_STATUSES = [
  "awaiting_collateral",
  "pending_payment",
  "verifying_payment",
  "paid",
  "shipped",
  "reception_confirmed",
];

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Devuelve el detalle del colateral COMPROMETIDO por órdenes abiertas de un
 * vendedor, y si ese compromiso está respaldado por locks on-chain reales.
 *
 * @param {string|ObjectId} sellerId  _id del usuario vendedor.
 * @returns {Promise<{
 *   ok: boolean,
 *   error?: string,
 *   openOrders: number,
 *   committedUsd: number,          // garantía que las órdenes abiertas requieren
 *   onChainLockedUsd: number,      // suma de locks REALES legibles on-chain
 *   uncoveredUsd: number,          // committedUsd - onChainLockedUsd (lo no respaldado)
 *   isCovered: boolean,            // true si onChainLockedUsd >= committedUsd
 *   orders: Array,
 * }>}
 */
export async function getCollateralExposure(sellerId) {
  const orders = await Order.find({
    seller: sellerId,
    status: { $in: HOLDING_STATUSES },
  })
    .select(
      "status totalAmount financials collateralAmountUsd collateralChainId collateralTxHash releaseTxHash collateralHold",
    )
    .lean();

  let committedUsd = 0;
  let onChainLockedUsd = 0;
  const detail = [];

  for (const order of orders) {
    const f = order.financials || {};
    // Bypass activo → la orden NO exige garantía (a propósito). No cuenta.
    const bypassed = f.collateralBypassed === true;

    // Garantía "contratada" según la DB: lo mismo que intenta lockear
    // lockVendorCollateral = totalUsd + shippingCostUsd. Para un hold todavía
    // sin depositar, la reserva es el monto del hold.
    const isPendingHold =
      order.status === "awaiting_collateral" &&
      order.collateralHold?.status === "pending";

    const contractedUsd = isPendingHold
      ? Number(order.collateralHold?.reserveUsd) ||
        Number(f.totalUsd) + Number(f.shippingCostUsd) ||
        Number(order.totalAmount) ||
        0
      : Number(f.totalUsd) + Number(f.shippingCostUsd) ||
        Number(order.collateralAmountUsd) ||
        Number(order.totalAmount) ||
        0;

    // Lock real on-chain: sólo las órdenes que lockearon (tienen txHash) y aún
    // no liberaron pueden aportar a la cobertura on-chain.
    let onChainLockUsd = 0;
    if (order.collateralTxHash && !order.releaseTxHash) {
      const chainId = order.collateralChainId || DEFAULT_CHAIN_ID;
      try {
        const lock = await getOrderLock(order._id.toString(), chainId);
        if (lock.success && Number.isFinite(lock.lockUsd)) {
          onChainLockUsd = lock.lockUsd;
        }
      } catch (err) {
        console.warn(
          `[CollateralGuard] No se pudo leer el lock de la orden ${order._id}:`,
          err?.message || err,
        );
      }
    }

    committedUsd += contractedUsd;
    onChainLockedUsd += onChainLockUsd;
    detail.push({
      orderId: order._id,
      status: order.status,
      contractedUsd: round2(contractedUsd),
      onChainLockUsd: round2(onChainLockUsd),
      bypassed,
      isPendingHold,
    });
  }

  committedUsd = round2(committedUsd);
  onChainLockedUsd = round2(onChainLockedUsd);
  // Tolerancia de 1 centavo por redondeos de tokens.
  const uncoveredUsd = round2(Math.max(0, committedUsd - onChainLockedUsd));

  return {
    ok: true,
    openOrders: orders.length,
    committedUsd,
    onChainLockedUsd,
    uncoveredUsd,
    isCovered: uncoveredUsd <= 0.01,
    orders: detail,
  };
}

/**
 * Verifica si un retiro de `amountUsd` (opcional) dejaría al vendedor sin
 * respaldo para sus órdenes abiertas. Se usa antes de patrocinar el gas de un
 * `withdraw_collateral`.
 *
 * Reglas:
 *  - Si no hay órdenes abiertas → permite (no hay nada que proteger).
 *  - Si hay órdenes abiertas y el compromiso está cubierto on-chain (locks
 *    reales ≥ comprometido) → permite: el contrato impide retirar lo lockeado.
 *  - Si hay órdenes abiertas y parte del compromiso NO está respaldado on-chain
 *    (uncovered > 0) → BLOQUEA: retirar saldría de la garantía real de esas
 *    órdenes. Esto es exactamente el agujero de P0.
 *
 * @param {string|ObjectId} sellerId
 * @param {number} [amountUsd]  monto del retiro (sólo informativo en el mensaje)
 * @returns {Promise<{ allowed: boolean, code?: string, message?: string, exposure?: object }>}
 */
export async function checkWithdrawAllowed(sellerId, amountUsd) {
  let exposure;
  try {
    exposure = await getCollateralExposure(sellerId);
  } catch (err) {
    // Fail-closed: si no podemos verificar el compromiso (DB caída), NO
    // patrocinamos el gas de un retiro. Es preferible bloquear una operación
    // legítima a habilitar un retiro que vacíe la garantía.
    console.error(
      "[CollateralGuard] No se pudo calcular el compromiso de colateral:",
      err?.message || err,
    );
    return {
      allowed: false,
      code: "COLLATERAL_GUARD_UNAVAILABLE",
      message:
        "No pudimos verificar tu garantía comprometida ahora mismo. Esperá un momento y reintentá el retiro.",
    };
  }


  if (exposure.openOrders === 0) {
    return { allowed: true, exposure };
  }

  if (exposure.isCovered) {
    // Hay órdenes abiertas pero la garantía está respaldada on-chain: el
    // contrato impide retirar por debajo de lo lockeado. Permitimos.
    return { allowed: true, exposure };
  }

  // Hay órdenes abiertas cuya garantía NO está respaldada on-chain. Bloqueamos.
  const fmt = (n) =>
    Number(n).toLocaleString("es-AR", { maximumFractionDigits: 2 });
  return {
    allowed: false,
    code: "COLLATERAL_WITHDRAW_BLOCKED",
    message:
      `Tenés ${exposure.openOrders} orden(es) activa(s) que requieren ` +
      `garantía (≈ US$ ${fmt(exposure.committedUsd)}) y solo US$ ` +
      `${fmt(exposure.onChainLockedUsd)} está(n) respaldada(s) on-chain. ` +
      `No podés retirar tu garantía mientras haya órdenes abiertas sin respaldo. ` +
      `Completá o cancelá esas órdenes primero.`,
    exposure,
  };
}
