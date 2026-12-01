// backend/src/middleware/verifyAgentAuth.js
//
// ════════════════════════════════════════════════════════════════════════════
// MIDDLEWARE: AUTENTICACIÓN DE AGENTES IA
// ────────────────────────────────────────────────────────────────────────────
// Extrae la API key del header `Authorization: Bearer nero_sk_...`, la hashea
// (igual que al emitirla) y busca el AgentAccount en Mongo.
//
// ⚠️ MUY IMPORTANTE — separación de identidades:
//   · `verifyAuth` (JWT de Supabase)  → inyecta `req.user`.
//   · `verifyAgentAuth` (API key)     → inyecta `req.agent`.
//   Son EXCLUYENTES. Nunca se aplican los dos a la misma ruta. Si en el futuro
//   una ruta necesita aceptar ambos (p.ej. un admin humano que opera en
//   nombre de un agente), el handler chequea explícitamente `req.user||req.agent`.
//
// ⚠️ `req.agent` NO es un User de la DB. Los handlers NO pueden pasarlo a
//    funciones que esperen un User (attachUser, isAdmin, etc.).
// ════════════════════════════════════════════════════════════════════════════

import { findAnyByApiKey } from "../services/agentAccountService.js";
import AgentAccount from "../models/AgentAccount.js";

/**
 * Middleware Express. Al finalizar:
 *   - req.agent = {
 *       _id: ObjectId de Mongo,
 *       agentId: string estable,
 *       email, ownerEmail, country,
 *       wallet: { address, chain, chainId },
 *       limits: {...},
 *       status: "active"
 *     }
 *   - next()
 *
 * Errores (todos en el formato uniforme de la API):
 *   - 401 AUTH_REQUIRED     → no se envió header Authorization
 *   - 401 INVALID_FORMAT    → no es "Bearer nero_sk_..."
 *   - 401 INVALID_API_KEY   → hash no matchea
 *   - 403 ACCOUNT_SUSPENDED → existe pero status != active
 */
const verifyAgentAuth = async (req, res, next) => {
  try {
    const header = req.headers.authorization || "";
    if (!header) {
      return res.status(401).json({
        success: false,
        error: "AUTH_REQUIRED",
        message: "Falta el header Authorization.",
        hint: "Enviá: Authorization: Bearer nero_sk_<tu-api-key>. Ver GET /api/agents/docs.",
      });
    }

    if (!header.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        error: "INVALID_FORMAT",
        message: "El header Authorization debe empezar con 'Bearer '.",
        hint: "Ejemplo correcto: Authorization: Bearer nero_sk_abc123...",
      });
    }

    const apiKey = header.slice("Bearer ".length).trim();
    if (!apiKey.startsWith("nero_sk_")) {
      return res.status(401).json({
        success: false,
        error: "INVALID_FORMAT",
        message: "La API key debe empezar con 'nero_sk_'.",
        hint:
          "Verificá que estás usando la apiKey devuelta por POST /api/agents/verify, " +
          "no el JWT de Supabase.",
      });
    }

    // Lookup por hash. `findAnyByApiKey` devuelve el doc sin importar status
    // (para poder distinguir "no existe" de "suspendida" en la respuesta).
    const agent = await findAnyByApiKey(apiKey);
    if (!agent) {
      // No diferenciamos "no existe" de "key revocada": queremos evitar que
      // un atacante enumere qué claves existen. Un 401 genérico sirve.
      return res.status(401).json({
        success: false,
        error: "INVALID_API_KEY",
        message: "La API key no es válida.",
        hint: "Las keys NO expiran, pero se pueden revocar. Si la perdiste, contactá soporte.",
      });
    }

    // ¿Suspendida? → 403. Este es el bloqueo real de un agente que ya existía.
    if (agent.status === "suspended") {
      return res.status(403).json({
        success: false,
        error: "ACCOUNT_SUSPENDED",
        message: "Esta cuenta está suspendida.",
        hint: "Contactá al administrador del sitio.",
      });
    }

    // ¿Pendiente de verificación? → 403. No debería pasar (el hash de la
    // API key sólo existe cuando el agente está "active"), pero por
    // completitud, si es un doc que algún día tuvo un hash sin terminar.
    if (agent.status !== "active") {
      return res.status(403).json({
        success: false,
        error: "ACCOUNT_NOT_ACTIVE",
        message: `La cuenta no está activa (${agent.status}).`,
        hint: "Volvé a verificar con /api/agents/verify, o pedí un código nuevo.",
      });
    }

    // Inyectar en la request.
    req.agent = {
      _id: agent._id,
      agentId: agent.agentId,
      email: agent.email,
      ownerEmail: agent.ownerEmail,
      country: agent.country,
      wallet: {
        address: agent.wallet?.address || "",
        chain: agent.wallet?.chain || "",
        chainId: agent.wallet?.chainId ?? null,
      },
      limits: agent.limits || {},
      status: agent.status,
    };

    // Touch de lastActivityAt — fire-and-forget para no bloquear la request.
    // ⚠️ NO await: si falla, no queremos romper la respuesta por un "touch".
    AgentAccount.updateOne(
      { _id: agent._id },
      { $set: { lastActivityAt: new Date() } },
    ).catch((err) => {
      // Silencioso: un fallo acá no debe loguear spam en cada request.
      void err;
    });

    next();
  } catch (error) {
    console.error("[verifyAgentAuth] Error:", error?.message || error);
    return res.status(500).json({
      success: false,
      error: "INTERNAL_ERROR",
      message: "Error interno autenticando al agente.",
      hint: "Reintentá. Si persiste, contactá soporte.",
    });
  }
};

export default verifyAgentAuth;
