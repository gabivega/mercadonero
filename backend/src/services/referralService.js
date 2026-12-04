// services/referralService.js
import ReferralConfig from "../models/ReferralConfig.js";
import Referral from "../models/Referral.js";
import User from "../models/User.js";
import Order from "../models/Order.js";
import Product from "../models/Product.js";
import { computeReferrerWithdrawable } from "./rewardsService.js";

/**
 * Obtiene (y crea si hace falta) el documento de configuración global de
 * referidos. Como es singleton, devolvemos el primero que exista.
 */
export async function getReferralConfig() {
  let config = await ReferralConfig.findOne({});
  if (!config) {
    try {
      config = await ReferralConfig.create({});
    } catch (e) {
      // Si ya fue creado concurrentemente, lo releemos.
      config = await ReferralConfig.findOne({});
    }
  }
  return config;
}

/**
 * Normaliza y valida el % de referido que quiere ofrecer un vendedor en un
 * producto, según los topes de la config global.
 *
 * @returns { enabled: boolean, percent: number, error?: string }
 */
export async function resolveProductReferral(rawReferral, { listingType } = {}) {
  // Solo aplica a productos de pago (los clasificados no van por colateral).
  if (listingType === "classified" || !rawReferral?.enabled) {
    return { enabled: false, percent: 0 };
  }

  const config = await getReferralConfig();
  if (!config.enabled) {
    // Referidos deshabilitados a nivel plataforma: lo tratamos como apagado.
    return { enabled: false, percent: 0 };
  }

  const percent = Number(rawReferral.percent);

  if (!Number.isFinite(percent) || percent <= 0) {
    return {
      enabled: false,
      percent: 0,
      error: "El porcentaje de referido debe ser mayor a 0.",
    };
  }

  if (percent > config.maxPercent) {
    return {
      enabled: false,
      percent: 0,
      error: `El porcentaje de referido no puede superar el ${config.maxPercent}%.`,
    };
  }

  return { enabled: true, percent: Math.round(percent * 100) / 100 };
}

/**
 * CALCULA el reparto del reward entre referidor y comprador (reparto
 * configurable, por defecto 75/25 desde `config.referrerSharePercent`).
 *
 * Base de cálculo: SUBTOTAL USD de la orden (productos, SIN envío). Usamos
 * `order.financials.totalUsd`, que ya refleja el precio efectivo (oferta
 * aplicada) por cantidad.
 *
 *   totalUsd    = baseUsd * (percent / 100)
 *   referrerUsd = totalUsd * (referrerSharePercent / 100)
 *   buyerUsd    = totalUsd - referrerUsd
 *
 * Respeta el tope global `maxRewardUsdPerOrder` (si > 0).
 */
export function calculateReferralSplit(order, percent, config = {}) {
  const baseUsd = Number(order?.financials?.totalUsd) || 0;
  let totalUsd = baseUsd * (Number(percent) / 100);

  // Redondeo a 2 decimales para evitar ruido de flotantes.
  totalUsd = Math.round(totalUsd * 100) / 100;

  if (config.maxRewardUsdPerOrder > 0 && totalUsd > config.maxRewardUsdPerOrder) {
    totalUsd = config.maxRewardUsdPerOrder;
  }

  // Reparto configurable. Si llega un valor inválido (o no llega), usamos 75%
  // para el referidor como default de negocio actual.
  const rawShare = Number(config.referrerSharePercent);
  const referrerShare = Number.isFinite(rawShare)
    ? Math.min(100, Math.max(0, rawShare))
    : 75;

  // La parte del referidor se redondea; la del comprador se deriva como
  // diferencia para que la suma coincida exactamente (sin centavos perdidos).
  const referrerUsd =
    Math.round(totalUsd * (referrerShare / 100) * 100) / 100;
  const buyerUsd = Math.round((totalUsd - referrerUsd) * 100) / 100;

  return { baseUsd, totalUsd, referrerUsd, buyerUsd, referrerSharePercent: referrerShare };
}

/**
 * RESUELVE el referidor entrante al crear una orden, a partir del
 * `referrerId` que manda el front (capturado de `?ref=`).
 *
 * Devuelve el ObjectId del referidor válido, o null si no aplica. NO lanza:
 * la atribución es best-effort y NUNCA debe romper el flujo de compra.
 *
 * Reglas:
 *   - Debe venir un valor (id de usuario).
 *   - Debe existir un usuario con ese _id.
 *   - No puede ser el propio comprador (anti-auto-referido).
 *   - Debe haber EXACTAMENTE un producto con referido activo? No: la orden
 *     puede tener varios productos; tomamos el referido del PRIMER producto
 *     con referral habilitado (los pools son excluyentes con referidos).
 *
 * @returns { referrerId: ObjectId|null, percent: number }
 */
export async function resolveOrderReferrer(rawReferrerId, { buyerId, itemsSnapshot = [] } = {}) {
  try {
    if (!rawReferrerId) return { referrerId: null, percent: 0 };

    // Validamos formato de ObjectId para no romper queries.
    const isValid = /^[a-fA-F0-9]{24}$/.test(String(rawReferrerId));
    if (!isValid) return { referrerId: null, percent: 0 };

    // Anti-auto-referido.
    if (buyerId && String(rawReferrerId) === String(buyerId)) {
      return { referrerId: null, percent: 0 };
    }

    // El referidor debe existir.
    const referrer = await User.findById(rawReferrerId).select("_id");
    if (!referrer) return { referrerId: null, percent: 0 };

    // El porcentaje sale del primer producto de la orden que tenga referido
    // activo. Si la orden mezcla productos, el % del primero habilitado manda
    // (es un caso límite; normalmente una orden es de un vendedor/producto).
    const productIds = itemsSnapshot.map((it) => it.productId).filter(Boolean);
    let percent = 0;
    if (productIds.length) {
      const product = await Product.findOne({
        _id: { $in: productIds },
        "referral.enabled": true,
      }).select("referral");
      if (product?.referral?.enabled && product.referral.percent > 0) {
        percent = Number(product.referral.percent);
      }
    }

    // Si ningún producto ofrece referido, no atribuimos nada.
    if (percent <= 0) return { referrerId: null, percent: 0 };

    return { referrerId: referrer._id, percent };
  } catch (e) {
    console.error("[Referral] Error resolviendo referidor de la orden:", e.message);
    return { referrerId: null, percent: 0 };
  }
}

/**
 * ACREDITA la recompensa de referido de una orden COMPLETADA.
 *
 * Idempotente: si ya existe un Referral con `creditAccrued === true` para la
 * orden, no vuelve a acreditar. Igual que el cashback, se llama al pasar la
 * orden a "completed".
 *
 * Espera que la orden tenga `order.referral` con:
 *   { referrer, percent }  (el buyer se toma de order.buyer)
 *
 * @returns { success, applied, reason?, split? }
 */
export async function accrueReferralForOrder(order) {
  if (!order || !order.referral?.referrer) {
    return { success: false, applied: false, reason: "sin_referidor" };
  }

  // Idempotencia por orden (índice único también lo protege a nivel DB).
  const existing = await Referral.findOne({ order: order._id });
  if (existing?.creditAccrued) {
    return { success: false, applied: false, reason: "ya_acreditado" };
  }

  const config = await getReferralConfig();
  if (!config.enabled) {
    return { success: false, applied: false, reason: "referidos_deshabilitados" };
  }

  const referrerId = order.referral.referrer;
  const buyerId = order.buyer;

  // Anti-abuso: el referidor no puede ser el propio comprador.
  if (String(referrerId) === String(buyerId)) {
    return { success: false, applied: false, reason: "auto_referido" };
  }

  const [referrer, buyer] = await Promise.all([
    User.findById(referrerId),
    User.findById(buyerId),
  ]);
  if (!referrer || !buyer) {
    return { success: false, applied: false, reason: "usuario_no_encontrado" };
  }

  // Validamos el % contra los topes vigentes al momento de acreditar.
  const percent = Number(order.referral.percent) || 0;
  if (percent <= 0 || percent > config.maxPercent) {
    return { success: false, applied: false, reason: "porcentaje_invalido" };
  }

  const split = calculateReferralSplit(order, percent, config);
  if (split.totalUsd <= 0) {
    return { success: false, applied: false, reason: "monto_cero" };
  }

  const orderTag = String(order._id).slice(-6).toUpperCase();
  // Título del producto para mostrarlo en el detalle del movimiento.
  const productTitle = order.itemsSnapshot?.[0]?.title || "";

  // Acreditamos al REFERIDOR y al COMPRADOR de forma atómica ($inc).
  await User.updateOne(
    { _id: referrer._id },
    {
      $inc: {
        "referral.balance": split.referrerUsd,
        "referral.earned": split.referrerUsd,
      },
      $push: {
        "referral.transactions": {
          type: "earned",
          amount: split.referrerUsd,
          description: `Referido por orden #${orderTag}`,
          refType: "order",
          refId: order._id,
          orderId: order._id,
          productTitle,
          role: "referrer",
          status: "completed",
        },
      },
    },
  );

  await User.updateOne(
    { _id: buyer._id },
    {
      $inc: {
        "referral.balance": split.buyerUsd,
        "referral.earned": split.buyerUsd,
      },
      $push: {
        "referral.transactions": {
          type: "earned",
          amount: split.buyerUsd,
          description: `Reintegro por referido en orden #${orderTag}`,
          refType: "order",
          refId: order._id,
          orderId: order._id,
          productTitle,
          role: "buyer",
          status: "completed",
        },
      },
    },
  );

  // Persistimos/registramos el Referral (idempotente vía upsert).
  await Referral.findOneAndUpdate(
    { order: order._id },
    {
      $set: {
        product: order.products?.[0] || null,
        buyer: buyer._id,
        referrer: referrer._id,
        percent,
        baseUsd: split.baseUsd,
        totalUsd: split.totalUsd,
        referrerUsd: split.referrerUsd,
        buyerUsd: split.buyerUsd,
        creditAccrued: true,
        status: "credited",
        creditedAt: new Date(),
      },
    },
    { upsert: true, new: true },
  );

  console.log(
    `[Referral] Orden ${order._id}: reward US$ ${split.totalUsd} (referidor ${split.referrerUsd} / comprador ${split.buyerUsd}).`,
  );

  // Persistimos los montos acreditados en la propia orden para poder mostrarlos
  // en la ficha (OrderDetail) sin consultar la colección Referral. No hace falta
  // bloquear la orden: es un update acotado del subdoc `referral`.
  try {
    await Order.updateOne(
      { _id: order._id },
      {
        $set: {
          "referral.totalUsd": split.totalUsd,
          "referral.referrerUsd": split.referrerUsd,
          "referral.buyerUsd": split.buyerUsd,
          "referral.creditAccrued": true,
        },
      },
    );
  } catch (e) {
    console.error("[Referral] No se pudieron guardar los montos en la orden:", e.message);
  }

  return { success: true, applied: true, split };
}

/**
 * RETIRA saldo de referidos fuera de la plataforma (extracción a la wallet).
 *
 * Espejo de `withdrawCashback`: descuenta el saldo de forma ATÓMICA al
 * instante (sin aprobación manual), respetando:
 *   - `allowWithdraw` de la config global (el admin puede cortarlo sin
 *     desactivar todo el programa de referidos).
 *   - `minWithdrawalUsd` (umbral mínimo de retiro).
 *   - Saldo suficiente del usuario.
 *
 * El depósito on-chain a la wallet del usuario se resuelve aparte; acá solo
 * registramos la operación y actualizamos los saldos off-chain.
 *
 * @returns { success, applied?, error? }
 */
export async function withdrawReferral(user, amountUsd, refId = null) {
  const config = await getReferralConfig();

  // El retiro solo tiene sentido si el programa está activo y permitido.
  if (!config.enabled) {
    return { success: false, error: "El programa de referidos está deshabilitado." };
  }
  if (!config.allowWithdraw) {
    return { success: false, error: "La extracción de referidos está deshabilitada." };
  }

  const amount = Number(amountUsd);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { success: false, error: "Monto inválido." };
  }
  if (amount < config.minWithdrawalUsd) {
    return {
      success: false,
      error: `El monto mínimo de retiro es US$ ${config.minWithdrawalUsd}.`,
    };
  }
  // ── TOPE POR ROL (Opción B) ──────────────────────────────────────────
  // Solo es retirable la ganancia como REFERIDOR (lo que ganó por compartir
  // enlaces). La mitad del COMPRADOR en referidos es saldo de recompensas que
  // se usa en checkout, NO se retira. Derivamos el tope de las transacciones
  // `earned` con role "referrer" (menos lo ya retirado), sin migrar el modelo.
  const withdrawable = computeReferrerWithdrawable(user);
  if (amount > withdrawable) {
    return {
      success: false,
      error: `Solo podés retirar tu ganancia como referidor (US$ ${withdrawable}).`,
    };
  }

  const rounded = Math.round(amount * 100) / 100;

  await User.updateOne(
    { _id: user._id },
    {
      $inc: {
        "referral.balance": -rounded,
        "referral.withdrawn": rounded,
      },
      $push: {
        "referral.transactions": {
          type: "withdrawn",
          amount: -rounded,
          description: "Retiro de referidos fuera de la plataforma",
          refType: "withdrawal",
          refId,
          status: "completed",
        },
      },
    },
  );

  return { success: true, applied: rounded };
}

/**
 * RETIRO MANUAL POR ADMIN (B7 · A10).
 *
 * Pagar el retiro de referidos se resuelve HOY de forma MANUAL: alguien hace la
 * transferencia bancaria/cripto al usuario y luego necesita dejar el saldo en
 * cero de forma RECONCILIABLE (que la cuenta cuadre con lo que salió). Sin este
 * endpoint, el admin tenía que tocar Mongo a mano (sin auditoría ni idempotencia)
 * → dos personas podían descontar el mismo pago dos veces, o no quedar registro.
 *
 * Reglas (ver AUDITORIA-ESTADO §8, B7):
 *   - Descuenta con CLAIM ATÓMICO (`findOneAndUpdate` condicional: el saldo debe
 *     alcanzar EN LA MISMA operación), nunca `user.save()` después de leer —eso
 *     es una carrera (la misma lección de A10/A11).
 *   - Respeta el tope REAL retirable (`computeReferrerWithdrawable`: solo la
 *     ganancia como REFERIDOR, no la parte del comprador). El admin liquida lo
 *     que efectivamente corresponde retirar.
 *   - Es IDEMPOTENTE por `txHash`: si la misma transferencia se registra dos
 *     veces → 409 y NO se descuenta dos veces.
 *   - Deja auditoría en `referral.transactions` (tipo `withdrawn`, con `txHash`,
 *     quién lo hizo y nota) y suma a `referral.withdrawn`.
 *   - NO exige `config.enabled` / `allowWithdraw` / `minWithdrawalUsd`: el admin
 *     es quien ya decidió pagar a mano (el retiro público está cerrado, esto es
 *     el fallback de conciliación).
 *
 * @param {object} p
 * @param {ObjectId|string} p.userId
 * @param {number} p.amountUsd
 * @param {string} p.txHash        - hash/referencia de la transferencia (idempotencia)
 * @param {string} [p.note]
 * @param {ObjectId|string} [p.adminId] - admin que registra la operación
 * @returns {Promise<{success:boolean, statusCode?:number, code?:string, error?:string, applied?:number, balance?:number, withdrawable?:number}>}
 */
export async function adminWithdrawReferral({ userId, amountUsd, txHash, note = "", adminId }) {
  // ── Validaciones de entrada ──
  const cleanTxHash = String(txHash || "").trim();
  if (!cleanTxHash) {
    return { success: false, statusCode: 400, code: "TX_HASH_REQUIRED", error: "El txHash/comprobante es obligatorio." };
  }
  const amount = Math.round((Number(amountUsd) || 0) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) {
    return { success: false, statusCode: 400, code: "INVALID_AMOUNT", error: "Monto inválido." };
  }

  // ── Idempotencia: ¿ya se registró esta misma transferencia? ──
  // Buscamos en las transacciones de CUALQUIER usuario una `withdrawn` con el
  // mismo refId/txHash. Un hash ya usado NO se vuelve a aplicar.
    const already = await User.findOne({
    _id: userId,
    "referral.transactions": {
      $elemMatch: { type: "withdrawn", refType: "withdrawal", txHash: cleanTxHash },
    },
  }).select("_id");
  if (already) {
    return {
      success: false,
      statusCode: 409,
      code: "TX_ALREADY_REGISTERED",
      error: "Ese comprobante ya fue registrado. No se descuenta dos veces.",
    };
  }

  // Tope real retirable (ganancia como referidor menos lo ya retirado).
  const user = await User.findById(userId).select("referral");
  if (!user) {
    return { success: false, statusCode: 404, code: "USER_NOT_FOUND", error: "Usuario no encontrado." };
  }
  const withdrawable = computeReferrerWithdrawable(user);
  if (amount > withdrawable) {
    return {
      success: false,
      statusCode: 400,
      code: "AMOUNT_EXCEEDS_WITHDRAWABLE",
      error: `El monto supera lo retirable como referidor (US$ ${withdrawable}).`,
      withdrawable,
    };
  }

  // ── CLAIM ATÓMICO ──
  // Condición: el saldo total debe cubrir el monto EN ESTA operación y el
  // comprobante NO debe estar ya registrado (doble barrera de idempotencia a
  // nivel de la escritura, por si dos requests llegan a la vez).
  const updated = await User.findOneAndUpdate(
    {
      _id: userId,
      "referral.balance": { $gte: amount },
            "referral.transactions": {
        $not: { $elemMatch: { type: "withdrawn", refType: "withdrawal", txHash: cleanTxHash } },
      },
    },
    {
      $inc: {
        "referral.balance": -amount,
        "referral.withdrawn": amount,
      },
      $push: {
        "referral.transactions": {
          type: "withdrawn",
          amount: -amount,
          description: note?.trim()
            ? `Retiro manual (admin): ${note.trim()}`
            : "Retiro manual registrado por admin",
          refType: "withdrawal",
          // El txHash va en su campo string (refId es ObjectId) y es la clave
          // de idempotencia.
          txHash: cleanTxHash,
          role: "referrer",
          status: "completed",
        },
      },
        },
    { returnDocument: "after" },
  );

  if (!updated) {
    // No matcheó: o el saldo no alcanzaba en la escritura (carrera) o el mismo
    // comprobante se registró en paralelo. Revalidamos para devolver el motivo.
    const recheck = await User.findById(userId).select("referral");
        const dup = recheck?.referral?.transactions?.some(
      (t) => t.type === "withdrawn" && t.refType === "withdrawal" && String(t.txHash) === cleanTxHash,
    );
    if (dup) {
      return {
        success: false,
        statusCode: 409,
        code: "TX_ALREADY_REGISTERED",
        error: "Ese comprobante ya fue registrado. No se descuenta dos veces.",
      };
    }
    return {
      success: false,
      statusCode: 409,
      code: "INSUFFICIENT_BALANCE_RACE",
      error: "El saldo cambió durante la operación. Reintentá con el saldo actualizado.",
      balance: recheck?.referral?.balance ?? 0,
    };
  }

  console.log(
    `[Referral] Retiro manual (admin ${adminId || "?"}): US$ ${amount} a user ${userId}, tx ${cleanTxHash}.`,
  );

  return {
    success: true,
    applied: amount,
    balance: updated.referral?.balance ?? 0,
    withdrawn: updated.referral?.withdrawn ?? 0,
    txHash: cleanTxHash,
  };
}
