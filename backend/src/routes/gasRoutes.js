// backend/src/routes/gasRoutes.js
//
// ────────────────────────────────────────────────────────────────────────────
// RUTA DE GAS PATROCINADO ("ensure gas")
// ────────────────────────────────────────────────────────────────────────────
// El frontend firma con la smart wallet Crossmint 100% del lado cliente (send de
// tokens, depósito/retiro de colateral). Como esas tx NO pasan por el backend,
// el backend no puede cubrir el gas "por detrás". La solución es que el
// frontend llame a este endpoint ANTES de firmar: acá resolvemos el drip de gas
// nativo (BNB/POL/ETH) desde la wallet admin, de modo que la smart wallet tenga
// con qué firmar.
//
// ¿Por qué no un paymaster? El gas sponsorship de Crossmint requiere plan
// premium (pricing por venta). Mientras tanto, "drip" de moneda nativa desde la
// wallet admin es la forma controlada de pagar el gas del user. El rate-limit
// del servicio (GAS_DRIP_MAX_PER_DAY) y la política de operaciones acotan el
// abuso.
//
// Contrato de respuesta: { success, message, ...data }
// ────────────────────────────────────────────────────────────────────────────
import express from "express";
import verifyAuth from "../middleware/verifyAuth.js";
import attachUser from "../middleware/attachUser.js";
import { dripGas, needsGas } from "../services/gasDripService.js";
import { getChainConfig, SUPPORTED_CHAIN_IDS } from "../config/chains.js";
import { notifyAdmin } from "../services/telegramService.js";
// Guard P0: impide patrocinar el gas de un RETIRO de colateral cuando el
// vendedor tiene órdenes abiertas cuya garantía NO está respaldada on-chain.
import { checkWithdrawAllowed } from "../services/collateralWithdrawGuard.js";

const router = express.Router();

// Mapeo de los nombres de red que usa Crossmint en el frontend → chainId EVM.
// (El frontend llama send()/writeContract() con estos nombres.)
const CROSSMINT_CHAIN_TO_ID = {
  "polygon-amoy": 80002,
  "base-sepolia": 84532,
  "bsc-testnet": 97,
  // ── MAINNET ──────────────────────────────────────────────────────────────
  // Base mainnet: el front (VITE_CROSSMINT_CHAIN="base") manda "base" al pedir
  // gas antes de firmar. Sin esta entrada, el drip rechazaba la red en mainnet.
  base: 8453,
};

/**
 * POST /api/gas/ensure
 * Body: { chain: "polygon-amoy"|"base-sepolia"|"bsc-testnet", opType?: string }
 *
 * Garantiza que la wallet del usuario tenga gas nativo para firmar en la red
 * indicada. Si ya tiene suficiente, no hace nada. Si no, entrega un drip.
 *
 * ⚠️ Es IDEMPOTENTE dentro del umbral: si el usuario ya tiene gas, responde
 * `skipped`. Por eso es seguro llamarlo antes de CADA operación.
 */
router.post("/ensure", verifyAuth, attachUser, async (req, res) => {
  try {
    const { chain, opType } = req.body || {};

    // Resolver chainId desde el nombre de Crossmint o un chainId numérico.
    let chainId = null;
    if (typeof chain === "number") chainId = chain;
    else if (typeof chain === "string" && CROSSMINT_CHAIN_TO_ID[chain]) {
      chainId = CROSSMINT_CHAIN_TO_ID[chain];
    } else if (typeof chain === "string" && /^\d+$/.test(chain)) {
      chainId = Number(chain);
    }

    if (!chainId || !SUPPORTED_CHAIN_IDS.includes(chainId)) {
      return res.status(400).json({
        success: false,
        message: `Red no soportada: ${chain}. Soportadas: ${Object.keys(
          CROSSMINT_CHAIN_TO_ID,
        ).join(", ")}.`,
      });
    }

    // El usuario del request (attachUser) trae la address de Mongo. Es la que
    // recibe el drip. Debe estar presente.
    const walletAddress = req.user?.walletAddress;
    const userId = req.user?._id;
    if (!userId || !walletAddress) {
      return res.status(400).json({
        success: false,
        message: "El usuario no tiene wallet vinculada.",
      });
    }

    // ──────────────────────────────────────────────────────────────────────
    // 🛡️ GUARD P0: RETIRO DE COLATERAL CON ÓRDENES ABIERTAS.
    // El retiro es client-side; el único control server-side que tenemos es el
    // gas. Antes de patrocinarlo, verificamos que el vendedor NO esté retirando
    // garantía que respalda órdenes abiertas (sub-cubiertas on-chain). Si lo
    // está, bloqueamos (409). Cubre el caso del bypass / hold sin respaldo.
    // Sólo aplica a withdraw_collateral; el resto de operaciones no se toca.
    // ──────────────────────────────────────────────────────────────────────
    if (opType === "withdraw_collateral") {
      const amountUsd = Number(req.body?.amountUsd) || undefined;
      const guard = await checkWithdrawAllowed(userId, amountUsd);
      if (!guard.allowed) {
        return res.status(409).json({
          success: false,
          code: guard.code || "COLLATERAL_WITHDRAW_BLOCKED",
          message: guard.message,
          exposure: guard.exposure || null,
        });
      }
    }

    // 1) ¿Ya tiene gas suficiente? → no hace falta drip.
    //    `needsGas` también falla si la red es mainnet sin parámetros de gas
    //    drip configurados: en ese caso el 503 es más correcto que un 502, porque
    //    no es un fallo del RPC sino configuración faltante del servidor.
    const check = await needsGas(walletAddress, chainId);
    if (!check.success) {
      const isConfigError = /Gas drip sin configurar/i.test(check.error || "");
      return res.status(isConfigError ? 503 : 502).json({
        success: false,
        message: isConfigError
          ? "El gas patrocinado no está configurado para esta red. Contactá al soporte."
          : `No pudimos verificar el gas de la wallet: ${check.error}`,
      });
    }

    if (!check.needsDrip) {
      return res.json({
        success: true,
        message: "La wallet ya tiene gas suficiente.",
        skipped: true,
        gasReady: true,
        chainId,
        nativeSymbol: check.nativeSymbol,
        balanceNative: check.balanceNative,
      });
    }

    // 2) Entregar el drip. `reason` mapea al enum de GasDrip; usamos "other"
    //    para operaciones generales (send/colateral) y dejamos create_group /
    //    join_group para el flujo de pools.
    const reason =
      opType === "create_group" || opType === "join_group" ? opType : "other";

    const drip = await dripGas({
      userId,
      walletAddress,
      reason,
      chainId,
    });

    if (!drip.success) {
      // Casos posibles:
      //  - rateLimited: el usuario/agente superó su límite diario (anti-abuso) → 429.
      //  - configError: la red es mainnet y no tiene montos de gas drip → 503.
      //  - adminInsufficient: FAIL-CLOSED (A8). La wallet admin (la misma que firma
      //    el escrow) no cubre el drip + colchón. NO se firmó nada → 503 con
      //    mensaje claro. Avisamos al admin por Telegram (best-effort) porque es
      //    una situación que requiere acción humana (fondear la wallet).
      //  - globalLimited: se alcanzó el tope GLOBAL del día (A8) → 503.
      //  - otro → 502.
      if (drip.adminInsufficient) {
        notifyAdmin("gas_drip_rate_limited", {
          header: "⛽ <b>Gas de plataforma agotado (fail-closed)</b>",
          lines: [
            `Wallet admin por debajo del colchón — no se firmó ningún drip.`,
            `Red: ${check.nativeSymbol || chainId}`,
            `Balance admin: ${drip.adminBalance} · se necesitaba ~${drip.adminNeeded}`,
          ],
        }).catch(() => {});
      } else if (drip.globalLimited) {
        notifyAdmin("gas_drip_rate_limited", {
          header: "⛽ <b>Tope diario GLOBAL de gas alcanzado</b>",
          lines: [
            `Red ${check.nativeSymbol || chainId}: gastado ${drip.spentNative} de ${drip.budgetNative}`,
          ],
        }).catch(() => {});
      }

      const status = drip.rateLimited
        ? 429
        : drip.configError || drip.adminInsufficient || drip.globalLimited
          ? 503
          : 502;
      return res.status(status).json({
        success: false,
        message:
          drip.error ||
          "No pudimos entregar el gas para esta operación. Intentá más tarde.",
        rateLimited: Boolean(drip.rateLimited),
        configError: Boolean(drip.configError),
        adminInsufficient: Boolean(drip.adminInsufficient),
        globalLimited: Boolean(drip.globalLimited),
        recentCount: drip.recentCount,
      });
    }

    return res.json({
      success: true,
      message: drip.delivered
        ? `Gas entregado para operar en ${check.nativeSymbol}.`
        : "La wallet ya tenía gas suficiente.",
      gasReady: true,
      delivered: Boolean(drip.delivered),
      txHash: drip.txHash || null,
      amountNative: drip.amountNative ?? null,
      nativeSymbol: drip.nativeSymbol || check.nativeSymbol,
      chainId,
    });
  } catch (error) {
    console.error("[GasRoutes] Error en /ensure:", error);
    return res.status(500).json({
      success: false,
      message: "Error interno al preparar el gas. Intentá nuevamente.",
    });
  }
});

/** GET /api/gas/chains — redes soportadas (debug / diagnóstico). */
router.get("/chains", (req, res) => {
  try {
    const chains = SUPPORTED_CHAIN_IDS.map((id) => {
      const c = getChainConfig(id);
      return {
        chainId: id,
        key: c.key,
        name: c.name,
        nativeSymbol: c.nativeCurrency,
      };
    });
    res.json({ success: true, chains });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
