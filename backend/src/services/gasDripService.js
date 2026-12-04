// backend/src/services/gasDripService.js
//
// SERVICIO DE "GAS DRIP" — la plataforma paga el gas del comprador.
//
// CONTEXTO / DECISIÓN DE ARQUITECTURA:
//   La plataforma NO custodia USDT bajo ningún concepto. El USDT del comprador
//   siempre vive en su propia wallet hasta que lo congela en el escrow.
//   Como el USDT de BSC no soporta EIP-2612 (permit) y no usamos ERC-4337, el
//   comprador necesita firmar sus txs (approve + createGroup/joinGroup) y éstas
//   consumen gas. Para que el comprador NUNCA se preocupe por el BNB, la
//   plataforma le transfiere (drip) un pequeño monto de BNB just-in-time,
//   suficiente para cubrir el gas de esas firmas.
//
// FLUJO:
//   1. Antes de que el comprador firme, el backend llama a prepareGas(...).
//   2. Si el comprador ya tiene BNB suficiente → no hace nada (o solo reporta).
//   3. Si le falta → verifica el rate-limit y le transfiere BNB desde la wallet
//      admin (que es la que paga el gas "de la plataforma").
//
// ANTI-ABUSO (de menor a mayor alcance):
//   - Máximo N drips por usuario/agente por día (GAS_DRIP_MAX_PER_DAY).
//   - PRESUPUESTO DIARIO GLOBAL (A8). La wallet admin es UNA sola y es la misma
//     que firma liberaciones/reembolsos del escrow. Sin tope global, N cuentas
//     (o agents) la vacían y se caen los fondeos que dependen del drip → escrow
//     fondeado que no puede liberarse. Se reserva un MONTO por red
//     (GAS_DRIP_DAILY_BUDGET_<RED>_NATIVE) con un claim ATÓMICO en GasDrip,
//     nunca "contar y después entregar" (esa es una carrera: ver A10/A11).
//   - FAIL-CLOSED: si la wallet admin está por debajo del colchón de seguridad
//     (GAS_DRIP_ADMIN_MIN_BALANCE_<RED>_NATIVE), NO se firma ninguna tx: se
//     devuelve un error claro ANTES de mandar algo que va a fallar por falta de
//     fondos.
//   - Solo se entrega si el balance nativo del user < el umbral DE SU RED
//     (getGasDripParams: cada red tiene su economía, no hay un valor único).
//   - Se registra cada drip en la colección GasDrip (auditoría).

import { ethers } from "ethers";
import dotenv from "dotenv";
import GasDrip from "../models/GasDrip.js";
import {
  getEscrowChainConfig,
  getGasDripParams,
  getChainConfig,
} from "../config/chains.js";
// A9-nonce: serialización + gestión de nonce de la wallet admin (compartida).
import {
  runExclusive,
  attachNonceManager,
  isNonceError,
  resetNonceFromChain,
} from "./adminNonceManager.js";

dotenv.config();

// ── CONFIGURACIÓN ──
// Antes TODO el servicio estaba atado a BSC (provider, wallet admin, balance y
// umbral). Con el escrow multichain el comprador puede fondear en Polygon Amoy
// o Base Sepolia, así que resolvemos provider/wallet/parámetros POR RED.
const BSC_PROVIDER_URL =
  process.env.BSC_TESTNET_RPC || "https://bsc-testnet-rpc.publicnode.com";
const PRIVATE_KEY = process.env.WALLET_PK;

// Switch maestro del drip.
//
// ⚠️ CAMBIO DE DEFAULT: antes era `?? "true"` (habilitado si no se declaraba).
// Eso significa que un entorno nuevo arrancaba REPARTIENDO gas sin que nadie lo
// decidiera. Ahora es opt-in: hay que poner GAS_DRIP_ENABLED=true explícito.
// (En el .env actual ya está en true, así que no cambia el comportamiento de
// testnet; solo protege entornos que se olviden de configurarlo.)
const GAS_DRIP_ENABLED =
  String(process.env.GAS_DRIP_ENABLED ?? "false") === "true";
// Máximo de drips por usuario por día (ventana rodante de 24h).
// Este límite es anti-abuso por usuario/agente, no económico por red.
const GAS_DRIP_MAX_PER_DAY = Number(process.env.GAS_DRIP_MAX_PER_DAY || 5);

// ── TOPE GLOBAL DE LA WALLET ADMIN (A8) ───────────────────────────────────
// OJO: es un monto EN MONEDA NATIVA por red, NO "N drips". Un tope en cantidad
// de drips no protege la billetera: el monto por red cambia (BSC/Base/Polygon),
// así que "100 drips" puede ser polvo o puede ser caro. El presupuesto en
// moneda es la cota real de lo que puede salir de la wallet admin en 24h.
//
// Se resuelve POR RED con `getAdminGuardParams` (lectura perezosa del .env):
//   0 / sin definir → tope DESACTIVADO.
// El default de testnet es amplio a propósito: no queremos que un desarrollo
// normal choque con un límite chico y parezca un bug.
const DEFAULT_DAILY_BUDGET_NATIVE = "1";
// Colchón mínimo que debe QUEDARLE a la wallet admin DESPUÉS de un drip. Si el
// saldo no cubre (drip + colchón) → fail-closed. ⚠️ No es un "umbral de aviso":
// es el punto en que dejamos de firmar para no vaciar la wallet que TAMBIÉN
// firma liberaciones/reembolsos del escrow. 0 → solo exige cubrir el drip.
const DEFAULT_ADMIN_MIN_BALANCE_NATIVE = "0";

// ── RUNTIME POR RED (provider + admin wallet cacheados) ──
// Se usa la MISMA PRIVATE_KEY como admin en todas las redes (los deploys del
// escrow usan la misma cuenta). El RPC sale del registro de redes.
const runtimeCache = new Map(); // chainId → { provider, adminWallet, config }

function getRuntime(chainId) {
  const config = getEscrowChainConfig(chainId);
  const key = config.chainId;
  if (runtimeCache.has(key)) return runtimeCache.get(key);

  const rpc = config.chain?.rpc || BSC_PROVIDER_URL;
    const provider = new ethers.JsonRpcProvider(rpc);
  const adminWallet = PRIVATE_KEY
    ? attachNonceManager(new ethers.Wallet(PRIVATE_KEY, provider))
    : null;

  const runtime = { provider, adminWallet, config };
  runtimeCache.set(key, runtime);
  return runtime;
}

/**
 * Lee el balance de la MONEDA NATIVA (BNB/POL/ETH) de una dirección en una red.
 * @returns {Promise<{success:boolean, balanceWei?:bigint, balanceNative?:number, error?:string}>}
 */
export async function getNativeBalance(address, chainId) {
  try {
    const { provider, config } = getRuntime(chainId);
    if (!ethers.isAddress(address)) {
      return { success: false, error: "Dirección inválida" };
    }
    const balanceWei = await provider.getBalance(address);
    return {
      success: true,
      balanceWei,
      balanceNative: Number(ethers.formatEther(balanceWei)),
      nativeSymbol: config.nativeSymbol,
    };
  } catch (error) {
    console.error("[GasDrip] Error leyendo balance nativo:", error.message);
    return { success: false, error: error.message };
  }
}

/**
 * Compat: lee el balance nativo en la red por defecto del escrow.
 * (Los callers viejos asumían BSC; ahora respetan la red del escrow.)
 */
export async function getBnbBalance(address, chainId) {
  const bal = await getNativeBalance(address, chainId);
  return bal.success
    ? { ...bal, balanceBnb: bal.balanceNative, balanceNative: undefined }
    : bal;
}

/**
 * Determina si un usuario necesita un drip de gas en una red.
 *
 * El umbral es POR RED (`getGasDripParams`): 0.0001 ETH en Base no es lo mismo
 * que 0.0015 tBNB en BSC. Si la red es mainnet y no está configurada, devuelve
 * error en vez de aplicar un umbral de testnet.
 *
 * @returns {Promise<{success:boolean, needsDrip:boolean, balanceNative?:number, error?:string}>}
 */
export async function needsGas(address, chainId) {
  const bal = await getNativeBalance(address, chainId);
  if (!bal.success) return { success: false, needsDrip: false, error: bal.error };

  let params;
  try {
    // getNativeBalance ya resolvió la red; usamos el chainId efectivo.
    const { config } = getRuntime(chainId);
    params = getGasDripParams(config.chainId);
  } catch (error) {
    // Mainnet sin configurar: NO aplicar un default de testnet.
    return { success: false, needsDrip: false, error: error.message };
  }

  const threshold = Number(params.min);
  return {
    success: true,
    needsDrip: bal.balanceNative < threshold,
    balanceNative: bal.balanceNative,
    balanceBnb: bal.balanceNative, // compat
    nativeSymbol: bal.nativeSymbol,
    threshold,
  };
}

/**
 * Cuenta cuántos drips completados recibió un usuario en las últimas 24h.
 */
async function countRecentDrips(userId) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return GasDrip.countDocuments({
    user: userId,
    status: "completed",
    createdAt: { $gte: since },
  });
}

// ════════════════════════════════════════════════════════════════════════════
// GUARDAS GLOBALES DE LA WALLET ADMIN (A8)
// ────────────────────────────────────────────────────────────────────────────
// Las dos funciones de abajo comparten la MISMA wallet admin con el escrow
// (WALLET_PK). Por eso `dripGas` y `dripGasForAgent` DEBEN pasar por acá juntas:
// si solo cubriésemos a los humanos, los agentes podrían vaciarla igual.
// ════════════════════════════════════════════════════════════════════════════

// Alias de red para nombrar las env, espejando GAS_DRIP_AMOUNT_<ALIAS> /
// GAS_DRIP_MIN_<ALIAS> que ya usa chains.js. Así los nombres son predecibles:
//   GAS_DRIP_DAILY_BUDGET_BASE_SEPOLIA_NATIVE
//   GAS_DRIP_ADMIN_MIN_BALANCE_BASE_SEPOLIA_NATIVE
const ALIAS_BY_CHAIN = {
  84532: "BASE_SEPOLIA",
  80002: "POLYGON_AMOY",
  97: "BSC_TESTNET",
  8453: "BASE",
  137: "POLYGON",
  56: "BSC",
};

/**
 * Parámetros del tope global y del colchón de seguridad, POR RED.
 *
 * Se leen en runtime (no al importar) para que un cambio de .env + restart tome
 * efecto sin tocar código. 0 / sin definir → tope desactivado / colchón 0.
 *
 * @param {object} chain config de red (getChainConfig)
 * @returns {{dailyBudgetNative:number, adminMinBalanceNative:number, nativeSymbol:string}}
 */
function getAdminGuardParams(chain) {
  const key = ALIAS_BY_CHAIN[Number(chain?.chainId)] || "";
  const budgetRaw = key
    ? process.env[`GAS_DRIP_DAILY_BUDGET_${key}_NATIVE`]
    : undefined;
  const minAdminRaw = key
    ? process.env[`GAS_DRIP_ADMIN_MIN_BALANCE_${key}_NATIVE`]
    : undefined;

  const dailyBudgetNative =
    budgetRaw !== undefined && budgetRaw !== ""
      ? Number(budgetRaw)
      : Number(DEFAULT_DAILY_BUDGET_NATIVE);
  const adminMinBalanceNative =
    minAdminRaw !== undefined && minAdminRaw !== ""
      ? Number(minAdminRaw)
      : Number(DEFAULT_ADMIN_MIN_BALANCE_NATIVE);

  return {
    dailyBudgetNative: Number.isFinite(dailyBudgetNative) ? dailyBudgetNative : 0,
    adminMinBalanceNative: Number.isFinite(adminMinBalanceNative)
      ? adminMinBalanceNative
      : 0,
    nativeSymbol: chain?.nativeCurrency || "native",
  };
}

/**
 * FAIL-CLOSED: ¿la wallet admin puede pagar este drip sin bajar del colchón?
 *
 * Lee el balance del ADMIN, no del usuario. Se llama ANTES de crear la fila de
 * auditoría y ANTES de firmar: si no alcanza, no se manda ninguna tx. La
 * alternativa (dejar que la tx falle) deja al usuario esperando un error
 * críptico del RPC y, peor, puede dejar un escrow a medio fondear.
 *
 * @returns {Promise<{ok:boolean, balanceNative:number, neededNative:number, adminAddress:string|null, nativeSymbol:string, message?:string}>}
 */
async function checkAdminCanPay(chainId, dripAmountNative) {
  const { provider, adminWallet } = getRuntime(chainId);
  const guard = getAdminGuardParams(getChainConfig(chainId));
  const neededNative =
    Number(dripAmountNative || 0) + Number(guard.adminMinBalanceNative || 0);

  if (!adminWallet) {
    // Situación anómala: sin WALLET_PK no se puede ni evaluar. Fail-closed.
    return {
      ok: false,
      balanceNative: 0,
      neededNative,
      adminAddress: null,
      nativeSymbol: guard.nativeSymbol,
      message: "La wallet de la plataforma no está configurada.",
    };
  }

  let bal;
  try {
    bal = await provider.getBalance(adminWallet.address);
  } catch (error) {
    // RPC caído: NO asumimos que alcanza. Fail-closed (mismo criterio que M14:
    // "no se pudo leer" NO es "no hay riesgo").
    console.error("[GasDrip] No se pudo leer el balance del admin:", error.message);
    return {
      ok: false,
      balanceNative: 0,
      neededNative,
      adminAddress: adminWallet.address,
      nativeSymbol: guard.nativeSymbol,
      message:
        "No pudimos verificar el gas de la plataforma. Intentá de nuevo en un minuto.",
    };
  }

  const balanceNative = Number(ethers.formatEther(bal));
  if (bal < ethers.parseEther(String(neededNative))) {
    return {
      ok: false,
      balanceNative,
      neededNative,
      adminAddress: adminWallet.address,
      nativeSymbol: guard.nativeSymbol,
      message:
        "El gas de la plataforma está agotado. El equipo ya fue notificado; " +
        "probá más tarde.",
    };
  }

  return {
    ok: true,
    balanceNative,
    neededNative,
    adminAddress: adminWallet.address,
    nativeSymbol: guard.nativeSymbol,
  };
}

/**
 * Suma los wei gastados en las últimas 24h para una red, contando `pending` y
 * `completed` (NO `failed`: un deadlock/revert no consumió fondos).
 *
 * Se cuentan los `pending` porque un drip que todavía no confirmó YA puede
 * mandar una tx; si no los contáramos habría una ventana entre crear y confirmar
 * en la que dos requests podrían pasar el tope.
 */
async function sumSpent24h(chainId, since) {
  const rows = await GasDrip.find({
    chainId,
    status: { $in: ["pending", "completed"] },
    createdAt: { $gte: since },
  })
    .select("amountWei")
    .lean();

  let total = 0n;
  for (const r of rows) {
    try {
      total += BigInt(r.amountWei || "0");
    } catch (_) {
      /* fila corrupta: se ignora */
    }
  }
  return total;
}

/**
 * RESERVA ATÓMICA del presupuesto diario global (por red).
 *
 * ⚠️ POR QUÉ NO "CONTAR Y DESPUÉS ENTREGAR": dos requests que llegan juntas
 * leerían el mismo total y ambas pasarían el control → doble gasto (es LA misma
 * lección de A10/A11). Acá "reservar" es crear la fila `pending` de GasDrip:
 *       1) se crea la fila (ya suma al total de 24h),
 *       2) se vuelve a sumar (confirmGlobalReservation),
 *       3) si el total supera el presupuesto, se BORRA la fila y se rechaza.
 * Como Mongo aplica las escrituras en orden, ante N requests concurrentes la
 * última en confirmar detecta el exceso y se borra: nunca se entrega más del
 * presupuesto (salvo, como máximo, el drip que estaba reservando al cortar).
 *
 * La fila se crea como `globalReservation` (sin dueño todavía): el modelo lo
 * permite a propósito para que exista antes de saber a quién va el gas. Si el
 * cupo se gana, el caller la COMPLETA con user|agentId (nunca crea otra).
 *
 * @returns {Promise<{ok:boolean, row?:object|null, spentWei?:bigint, budgetWei?:bigint, excess?:boolean}>}
 */
async function reserveGlobalBudget({ budgetWei, amountWei, chainId }) {
  if (budgetWei <= 0n) {
    // Tope desactivado para esta red (0 o sin definir). No reservamos nada.
    return { ok: true, row: null, spentWei: 0n, budgetWei: 0n };
  }

    try {
    const row = await GasDrip.create({
      globalReservation: true,
      chainId,
      // La reserva se crea ANTES de saber a quién va el gas; `walletAddress` es
      // required, así que va un placeholder y el caller lo reemplaza al
      // completar la fila. Una reserva huérfana (bug) se detecta por
      // `globalReservation:true` y se limpia con dropGlobalReservation().
      walletAddress: "0x0000000000000000000000000000000000000000",
      amountWei: amountWei.toString(),
      amountBnb: Number(ethers.formatEther(amountWei)),
      status: "pending",
      reason: "other",
    });
    return { ok: true, row, budgetWei };
  } catch (error) {
    // Si el modelo no acepta una fila sin dueño, caemos a un conteo no atómico:
    // preferimos SEGUIR con el tope (con una ventana chica) antes que romper el
    // drip por completo.
    console.warn("[GasDrip] Reserva atómica no disponible:", error.message);
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const spent = await sumSpent24h(chainId, since);
    if (spent + amountWei > budgetWei) {
      return { ok: false, excess: true, spentWei: spent, budgetWei };
    }
    return { ok: true, row: null, spentWei: spent, budgetWei };
  }
}

/**
 * Verifica (después de crear la fila de reserva) si el presupuesto se excedió.
 * Si sí, borra la fila y devuelve `excess`. Si no, devuelve la fila lista para
 * completarse con los datos reales del drip.
 */
async function confirmGlobalReservation({ row, budgetWei, chainId }) {
  if (!row || budgetWei <= 0n) return { ok: true, spentWei: 0n };
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const spent = await sumSpent24h(chainId, since);
  if (spent > budgetWei) {
    await GasDrip.deleteOne({ _id: row._id }).catch(() => {});
    return { ok: false, excess: true, spentWei: spent, budgetWei };
  }
  return { ok: true, spentWei: spent };
}

/**
 * ACCIÓN: ENTREGAR EL DRIP DE GAS.
 *
 * @param {object} opts
 * @param {string} opts.userId        - id Mongo del usuario
 * @param {string} opts.walletAddress - wallet que firma (embedded del comprador)
 * @param {"create_group"|"join_group"|"approve"|"other"} [opts.reason]
 * @param {string} [opts.refId]       - id del Pool/orden (opcional)
 * @param {number} [opts.chainId]     - red del escrow (default: red del escrow)
 * @returns {Promise<object>} resultado del drip
 */
export async function dripGas({
  userId,
  walletAddress,
  reason = "other",
  refId,
  chainId,
}) {
  // 0) Switch maestro.
  if (!GAS_DRIP_ENABLED) {
    return { success: true, skipped: true, reason: "GAS_DRIP_ENABLED=false" };
  }
  const { provider, adminWallet, config } = getRuntime(chainId);
  if (!adminWallet) {
    return { success: false, error: "WALLET_PK no configurada en el backend." };
  }
  if (!userId || !walletAddress) {
    return { success: false, error: "Faltan userId o walletAddress." };
  }
  if (!ethers.isAddress(walletAddress)) {
    return { success: false, error: "walletAddress inválida." };
  }

  // 1) ¿Ya tiene gas nativo suficiente? → no hace falta drip.
  const check = await needsGas(walletAddress, chainId);
  if (!check.success) return { success: false, error: check.error };
  if (!check.needsDrip) {
    return {
      success: true,
      skipped: true,
      reason: "El usuario ya tiene gas nativo suficiente.",
      balanceNative: check.balanceNative,
    };
  }

    // 2) Anti-abuso: rate-limit por usuario (24h).
  const recent = await countRecentDrips(userId);
  if (recent >= GAS_DRIP_MAX_PER_DAY) {
    return {
      success: false,
      error: `Límite de ${GAS_DRIP_MAX_PER_DAY} drips por día alcanzado.`,
      rateLimited: true,
      recentCount: recent,
    };
  }

  // 3) Monto POR RED. Si la red es mainnet y no está configurada, abortamos:
  //    preferimos NO entregar gas antes que entregar un monto de testnet
  //    (p. ej. 0.003 ETH por drip en Base mainnet).
  let params;
  try {
    params = getGasDripParams(config.chainId);
  } catch (error) {
    console.error("[GasDrip] Config inválida:", error.message);
    return { success: false, error: error.message, configError: true };
  }
  const dripAmount = params.amount;
  const amountWei = ethers.parseEther(String(dripAmount));

  // 3b) FAIL-CLOSED (A8): ¿la wallet admin cubre este drip sin bajar del
  //     colchón? Si no → error claro ANTES de firmar.
  const adminCheck = await checkAdminCanPay(config.chainId, dripAmount);
  if (!adminCheck.ok) {
    return {
      success: false,
      error: adminCheck.message,
      adminInsufficient: true,
      adminBalance: adminCheck.balanceNative,
      adminNeeded: adminCheck.neededNative,
    };
  }

  // 3c) TOPE GLOBAL (A8): reserva atómica del presupuesto diario por red. La
  //     fila `pending` se crea ANTES de firmar; si excede el presupuesto, se
  //     borra y se corta.
  const guard = getAdminGuardParams(getChainConfig(config.chainId));
  const budgetWei = ethers.parseEther(String(guard.dailyBudgetNative || 0));
  const reserve = await reserveGlobalBudget({
    budgetWei,
    amountWei,
    chainId: config.chainId,
  });
  let confirm = { ok: true };
  if (reserve.ok) {
    confirm = await confirmGlobalReservation({
      row: reserve.row,
      budgetWei,
      chainId: config.chainId,
    });
  }
  if (!reserve.ok || !confirm.ok) {
    return {
      success: false,
      error:
        "Se alcanzó el límite diario de gas de la plataforma. Probá más tarde.",
      globalLimited: true,
      spentNative: Number(ethers.formatEther((confirm.spentWei ?? reserve.spentWei) || 0n)),
      budgetNative: Number(guard.dailyBudgetNative || 0),
    };
  }

  // 4) Registrar el intento. Si reservamos cupo global, COMPLETAMOS esa fila
  //    (nunca creamos una segunda: el cupo ya está contado en ella). Si no hay
  //    tope, creamos la fila normal (igual sirve de auditoría + rate-limit).
  let dripRow;
  try {
    if (reserve.row) {
      dripRow = await GasDrip.findByIdAndUpdate(
        reserve.row._id,
        {
          $set: {
            user: userId,
            walletAddress: walletAddress.toLowerCase(),
            amountBnb: Number(dripAmount),
            amountWei: amountWei.toString(),
            reason,
            refId,
            balanceBeforeWei:
              check.balanceNative !== undefined ? String(check.balanceNative) : "0",
            status: "pending",
            globalReservation: false,
          },
        },
        { new: true },
      );
    } else {
      dripRow = await GasDrip.create({
        user: userId,
        walletAddress: walletAddress.toLowerCase(),
        amountBnb: Number(dripAmount),
        amountWei: amountWei.toString(),
        reason,
        refId,
        chainId: config.chainId,
        balanceBeforeWei:
          check.balanceNative !== undefined ? String(check.balanceNative) : "0",
        status: "pending",
      });
    }
  } catch (error) {
    // No pudimos completar la fila: liberamos el cupo reservado (si había) y
    // abortamos sin firmar (fail-closed).
    if (reserve.row) {
      await GasDrip.deleteOne({ _id: reserve.row._id }).catch(() => {});
    }
    console.error("[GasDrip] No se pudo registrar el drip:", error.message);
    return { success: false, error: "No pudimos registrar el gas. Intentá de nuevo." };
  }

    try {
    console.log(
      `[GasDrip] Enviando ${dripAmount} ${config.nativeSymbol} a ${walletAddress} (${reason}, chain ${config.chainId}, src ${params.source})...`,
    );
    // A9-nonce: serializamos la tx con el resto de txs del admin (misma wallet).
    const tx = await runExclusive(() =>
      adminWallet.sendTransaction({
        to: walletAddress,
        value: amountWei,
      }),
    );
    console.log(`[GasDrip] Tx enviada: ${tx.hash}`);
    const receipt = await tx.wait();

    // Verificación real on-chain: el balance del user debe haber subido.
    const after = await provider.getBalance(walletAddress);
    if (after < amountWei) {
      // No debería pasar, pero por si acaso.
      dripRow.status = "failed";
      dripRow.error = "El balance no refleja el drip tras la tx.";
      await dripRow.save();
      return {
        success: false,
        txHash: tx.hash,
        error: "La tx se minó pero el balance no refleja el drip. Intervención manual.",
      };
    }

    dripRow.status = "completed";
    dripRow.txHash = tx.hash;
    await dripRow.save();

        console.log(`[GasDrip] ✓ Drip confirmado en bloque ${receipt.blockNumber}`);
    return {
      success: true,
      delivered: true,
      txHash: tx.hash,
      amountNative: Number(dripAmount),
      amountBnb: Number(dripAmount), // compat
      nativeSymbol: config.nativeSymbol,
      blockNumber: receipt.blockNumber,
    };
    } catch (error) {
    dripRow.status = "failed";
    dripRow.error = error.reason || error.message;
    await dripRow.save();
    console.error("[GasDrip] Error enviando drip:", error.reason || error.message);
    // A9-nonce: si fue un choque de nonce, re-sembramos para el próximo intento.
    if (isNonceError(error)) {
      try {
        const { provider, adminWallet: aw } = getRuntime(chainId);
        await resetNonceFromChain(provider, aw.address);
      } catch (_) {}
    }
    return { success: false, error: error.reason || error.message };
  }
}

/**
 * Preparación completa del fondeo: valida el saldo del comprador y garantiza
 * el gas (drip si hace falta). Pensado para llamarse ANTES de que el user firme.
 *
 * Soporta los DOS modelos de fondeo del escrow:
 *  - "token":  el comprador necesita saldo del TOKEN de pago + gas nativo.
 *  - "native": el comprador fondea con la MONEDA NATIVA, así que el "saldo de
 *              pago" ES el saldo nativo: se valida contra `requiredUsd` y el
 *              drip solo cubre el gas extra.
 *
 * @param {object} opts
 * @param {string} opts.userId
 * @param {string} opts.walletAddress
 * @param {string} [opts.usdtAddress]  - token de pago (vacío en modo native)
 * @param {number} opts.requiredUsd    - monto requerido para el fondeo
 * @param {"create_group"|"join_group"|"approve"} [opts.reason]
 * @param {string} [opts.refId]
 * @param {number} [opts.chainId]      - red del escrow
 */
export async function prepareFunding({
  userId,
  walletAddress,
  usdtAddress,
  requiredUsd,
  reason = "other",
  refId,
  chainId,
}) {
  const config = getEscrowChainConfig(chainId);
  const isNative = config.fundingMode === "native";
  const { provider } = getRuntime(chainId);

  if (!ethers.isAddress(walletAddress)) {
    return { success: false, error: "Dirección de wallet inválida." };
  }

  // 1) Validar saldo de pago on-chain.
  try {
    if (isNative) {
      // Modo nativo: el saldo de pago es el nativo de la red.
      const balWei = await provider.getBalance(walletAddress);
      const balUsd = Number(ethers.formatEther(balWei));
      if (requiredUsd && balUsd < Number(requiredUsd)) {
        return {
          success: false,
          insufficientUsdt: true,
          balanceUsd: balUsd,
          requiredUsd: Number(requiredUsd),
          nativeSymbol: config.nativeSymbol,
          error: `Saldo ${config.nativeSymbol} insuficiente (tenés ${balUsd.toFixed(
            4,
          )}, necesitás ${Number(requiredUsd).toFixed(2)}).`,
        };
      }
    } else {
      if (!ethers.isAddress(usdtAddress)) {
        return { success: false, error: "Dirección de token inválida." };
      }
      // ⚠️ NO asumir 18 decimales: usamos los declarados por la red.
      const decimals = Number.isFinite(config.tokenDecimals)
        ? config.tokenDecimals
        : 18;
      const erc20 = new ethers.Contract(
        usdtAddress,
        ["function balanceOf(address) view returns (uint256)"],
        provider,
      );
      const balWei = await erc20.balanceOf(walletAddress);
      const balUsd = Number(ethers.formatUnits(balWei, decimals));
      if (requiredUsd && balUsd < Number(requiredUsd)) {
        return {
          success: false,
          insufficientUsdt: true,
          balanceUsd: balUsd,
          requiredUsd: Number(requiredUsd),
          error: `Saldo ${config.tokenSymbol} insuficiente (tenés ${balUsd.toFixed(
            2,
          )}, necesitás ${Number(requiredUsd).toFixed(2)}).`,
        };
      }
    }
  } catch (error) {
    console.error("[GasDrip] Error validando saldo de pago:", error.message);
    return { success: false, error: error.message };
  }

  // 2) Garantizar gas (drip si hace falta).
  const drip = await dripGas({ userId, walletAddress, reason, refId, chainId });
  if (!drip.success) return drip;

  return {
    success: true,
    gasReady: true,
    drip: drip.delivered
      ? {
          delivered: true,
          txHash: drip.txHash,
          amountNative: drip.amountNative,
          amountBnb: drip.amountBnb,
        }
      : { delivered: false, reason: drip.reason || "ya tenía gas" },
  };
}

// ⚠️ Ya NO se exportan `GAS_DRIP_AMOUNT_BNB` / `GAS_DRIP_MIN_BNB` globales:
// eran un único valor aplicado a todas las redes (justo el bug que corregimos).
// El monto/umbral por red se obtiene con `getGasDripParams(chainId)` desde
// `../config/chains.js`. Si algún script externo necesitaba esos valores, debe
// pasar a usar esa función.
/**
 * DRIP DE GAS PARA AGENTES IA (Fase B).
 *
 * Un agente NO es un User del marketplace, así que no podemos usar `dripGas`
 * (que exige userId). Esta variante:
 *   - Identifica al agente por `agentId` (string).
 *   - Cuenta los drips por agentId en 24h (mismo tope que un usuario humano).
 *   - Transfiere la moneda nativa desde la wallet admin a la wallet del agente.
 *
 * ⚠️ SE LLAMA DESPUÉS de crear la orden y antes de firmar el escrow, NUNCA al
 * crear la orden: así un bot no puede "chuparnos" gas sin intención real de
 * comprar (decisión de negocio). El rate limit de órdenes + este tope diario
 * acotan el abuso.
 *
 * @param {object} opts
 * @param {string} opts.agentId        - agentId estable del agente.
 * @param {string} opts.walletAddress  - wallet del agente que va a firmar.
 * @param {string} opts.reason         - p.ej. "agent_order".
 * @param {string} [opts.refId]        - orderId que motivó el drip (auditoría).
 * @param {number} [opts.chainId]
 * @returns {Promise<{success:boolean, skipped?:boolean, drip?:object, error?:string}>}
 */
export async function dripGasForAgent({
  agentId,
  walletAddress,
  reason = "agent_order",
  refId,
  chainId,
}) {
  if (!GAS_DRIP_ENABLED) {
    return { success: true, skipped: true, reason: "GAS_DRIP_ENABLED=false" };
  }
  const { adminWallet, config } = getRuntime(chainId);
  if (!adminWallet) {
    return { success: false, error: "WALLET_PK no configurada en el backend." };
  }
  if (!agentId) return { success: false, error: "agentId requerido." };
  if (!walletAddress || !ethers.isAddress(walletAddress)) {
    return { success: false, error: "walletAddress inválida." };
  }

  // 1) ¿Ya tiene gas? → no hace falta drip.
  const check = await needsGas(walletAddress, chainId);
  if (!check.success) return { success: false, error: check.error };
  if (!check.needsDrip) {
    return {
      success: true,
      skipped: true,
      reason: "El agente ya tiene gas nativo suficiente.",
      balanceNative: check.balanceNative,
    };
  }

  // 2) Anti-abuso: tope diario POR AGENTE (misma ventana que un usuario).
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const recent = await GasDrip.countDocuments({
    agentId,
    status: "completed",
    createdAt: { $gte: since },
  });
  if (recent >= GAS_DRIP_MAX_PER_DAY) {
    return {
      success: false,
      error: `Límite de ${GAS_DRIP_MAX_PER_DAY} drips por día alcanzado.`,
      rateLimited: true,
      recentCount: recent,
    };
  }

  // 3) Monto por red (mainnet sin configurar → abortar, no usar default testnet).
  let params;
  try {
    params = getGasDripParams(config.chainId);
  } catch (error) {
    console.error("[GasDrip/Agent] Config inválida:", error.message);
    return { success: false, error: error.message, configError: true };
  }
    const dripAmount = params.amount;
  const amountWei = ethers.parseEther(String(dripAmount));

  // 3b) FAIL-CLOSED (A8): misma wallet admin que los usuarios → mismas guardas.
  const adminCheck = await checkAdminCanPay(config.chainId, dripAmount);
  if (!adminCheck.ok) {
    return {
      success: false,
      error: adminCheck.message,
      adminInsufficient: true,
      adminBalance: adminCheck.balanceNative,
      adminNeeded: adminCheck.neededNative,
    };
  }

  // 3c) TOPE GLOBAL (A8): compartido con dripGas (misma wallet admin).
  const guard = getAdminGuardParams(getChainConfig(config.chainId));
  const budgetWei = ethers.parseEther(String(guard.dailyBudgetNative || 0));
  const reserve = await reserveGlobalBudget({
    budgetWei,
    amountWei,
    chainId: config.chainId,
  });
  let confirm = { ok: true };
  if (reserve.ok) {
    confirm = await confirmGlobalReservation({
      row: reserve.row,
      budgetWei,
      chainId: config.chainId,
    });
  }
  if (!reserve.ok || !confirm.ok) {
    return {
      success: false,
      error:
        "Se alcanzó el límite diario de gas de la plataforma. Probá más tarde.",
      globalLimited: true,
      spentNative: Number(ethers.formatEther((confirm.spentWei ?? reserve.spentWei) || 0n)),
      budgetNative: Number(guard.dailyBudgetNative || 0),
    };
  }

  // 4) Registrar intento. Si reservamos cupo global, COMPLETAMOS esa fila.
  let row;
  try {
    if (reserve.row) {
      row = await GasDrip.findByIdAndUpdate(
        reserve.row._id,
        {
          $set: {
            agentId,
            walletAddress: walletAddress.toLowerCase(),
            amountBnb: Number(dripAmount),
            amountWei: amountWei.toString(),
            reason,
            refId: refId || undefined,
            balanceBeforeWei: String(
              await adminWallet.provider.getBalance(walletAddress).catch(() => "0"),
            ),
            status: "pending",
            globalReservation: false,
          },
        },
        { new: true },
      );
    } else {
      row = await GasDrip.create({
        agentId,
        walletAddress: walletAddress.toLowerCase(),
        amountBnb: Number(dripAmount),
        amountWei: amountWei.toString(),
        reason,
        refId: refId || undefined,
        chainId: config.chainId,
        balanceBeforeWei: String(
          await adminWallet.provider.getBalance(walletAddress).catch(() => "0"),
        ),
        status: "pending",
      });
    }
  } catch (error) {
    if (reserve.row) {
      await GasDrip.deleteOne({ _id: reserve.row._id }).catch(() => {});
    }
    console.error("[GasDrip/Agent] No se pudo registrar el drip:", error.message);
    return { success: false, error: "No pudimos registrar el gas. Intentá de nuevo." };
  }

    // 5) Transferir gas nativo.
  try {
    // A9-nonce: serializamos la tx con el resto de txs del admin (misma wallet).
    const tx = await runExclusive(() =>
      adminWallet.sendTransaction({
        to: walletAddress,
        value: amountWei,
      }),
    );
    const receipt = await tx.wait();
    row.txHash = tx.hash;
    row.status = "completed";
    await row.save();
    console.log(
      `[GasDrip/Agent] ✓ ${dripAmount} gas → ${walletAddress} (agentId=${agentId}, tx=${tx.hash}, block=${receipt.blockNumber})`,
    );
    return {
      success: true,
      drip: { amount: dripAmount, txHash: tx.hash, nativeSymbol: check.nativeSymbol },
    };
  } catch (error) {
    row.status = "failed";
    row.error = error.reason || error.message || "Error enviando gas.";
    await row.save().catch(() => {});
    console.error("[GasDrip/Agent] Error enviando gas:", row.error);
    if (isNonceError(error)) {
      try {
        const { provider, adminWallet: aw } = getRuntime(chainId);
        await resetNonceFromChain(provider, aw.address);
      } catch (_) {}
    }
    return { success: false, error: row.error };
  }
}

export { GAS_DRIP_ENABLED, GAS_DRIP_MAX_PER_DAY };
