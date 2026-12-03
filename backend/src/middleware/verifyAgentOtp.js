// backend/src/middleware/verifyAgentOtp.js
//
// ════════════════════════════════════════════════════════════════════════════
// MIDDLEWARE: AUTENTICACIÓN DE AGENTES POR OTP DE ACCIÓN
// ────────────────────────────────────────────────────────────────────────────
// Reemplaza a `verifyAgentAuth` (API key). Cada request sensible manda en el
// body:
//     { "agentId": "agent_...", "otp": "123456", ...resto del payload }
// y este middleware:
//   1) valida que vengan agentId + otp,
//   2) delega en `consumeAgentOtp` (chequea purpose, TTL, intentos),
//   3) si es OK, inyecta `req.agent` con la MISMA forma que inyectaba
//      `verifyAgentAuth` → los handlers existentes NO cambian.
//
// ⚠️ El OTP se CONSUME al pasar por acá (single-use). Por eso este middleware
//    va una sola vez por request y ANTES del handler.
//
// ⚠️ Separación de identidades (igual que el viejo verifyAgentAuth):
//    · `verifyAuth`  (JWT de Supabase)  → req.user
//    · `verifyAgentOtp` (OTP del owner) → req.agent
//    Son EXCLUYENTES. `req.agent` NO es un User de Mongo.
// ════════════════════════════════════════════════════════════════════════════

import { consumeAgentOtp } from "../services/agentOtpService.js";

/**
 * Devuelve un middleware Express atado a un `purpose` concreto.
 * Usar SIEMPRE como factory: `verifyAgentOtp(OTP_PURPOSE.CREATE_ORDER)`.
 * No exponer una versión "sin purpose": el purpose es lo que impide que un
 * OTP de lectura sirva para crear una orden.
 *
 * @param {string} purpose  OTP_PURPOSE.*
 * @returns {import("express").RequestHandler}
 */
function verifyAgentOtp(purpose) {
  return async (req, res, next) => {
    try {
      // Aceptamos agentId/otp desde body (POST) o query (GET).
      // Por qué query en GET: un GET no tiene body. El agente manda
      // `?agentId=...&otp=...`. Es menos prolijo, pero es el único lugar donde
      // puede ir un GET. El OTP va en la URL (logueado por proxies): por eso
      // vive 5 min y es single-use — el riesgo residual es aceptable.
      const agentId = String(req.body?.agentId || req.query?.agentId || "").trim();
      const otp = String(req.body?.otp || req.query?.otp || "").trim();

      if (!agentId) {
        return res.status(400).json({
          success: false,
          error: "AGENT_ID_REQUIRED",
          message: "Falta 'agentId' en el body.",
          hint: "Enviá { agentId, otp, ... }. Ver POST /api/agents/otp/request.",
        });
      }
      if (!otp) {
        return res.status(400).json({
          success: false,
          error: "OTP_REQUIRED",
          message: "Falta 'otp' en el body.",
          hint: "Pedí un código con POST /api/agents/otp/request y mandalo en 'otp'.",
        });
      }

      const result = await consumeAgentOtp({
        agentId,
        purpose,
        code: otp,
        ctx: { ip: req.ip, ua: req.headers["user-agent"] || "" },
      });

      if (!result.ok) {
        const err = result.error || {};
        const body = {
          success: false,
          error: err.code || "OTP_INVALID",
          message: err.message || "No autorizado.",
        };
        if (err.hint) body.hint = err.hint;
        if (err.attempts_left != null) body.attempts_left = err.attempts_left;
        if (err.retry_after) {
          body.retry_after = err.retry_after;
          res.set("Retry-After", String(err.retry_after));
        }
        return res.status(result.status || 401).json(body);
      }

      // ✓ Autorizado. Inyectamos req.agent con la misma forma que verifyAgentAuth.
      req.agent = result.agent;
      return next();
    } catch (error) {
      console.error("[verifyAgentOtp] Error:", error?.message || error);
      return res.status(500).json({
        success: false,
        error: "INTERNAL_ERROR",
        message: "Error interno autenticando el código.",
        hint: "Reintentá. Si persiste, contactá soporte.",
      });
    }
  };
}

export default verifyAgentOtp;
