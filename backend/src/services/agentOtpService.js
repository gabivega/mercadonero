// backend/src/services/agentOtpService.js
//
// ════════════════════════════════════════════════════════════════════════════
// OTP POR ACCIÓN PARA AGENTES IA (reemplaza la API key)
// ────────────────────────────────────────────────────────────────────────────
// POR QUÉ EXISTE (decisión de diseño 2026-12):
//   El flujo original emitía una `apiKey` (nero_sk_...) una sola vez, al
//   verificar el registro. Problema: un agente que es un LLM en una sesión de
//   chat NO tiene dónde persistirla de forma confiable → la pierde siempre, y
//   no había forma de recuperarla (solo se guardaba el hash). Quedaba muerto.
//
//   Además, una credencial de larga vida es MÁS débil que un segundo factor por
//   operación: si se filtra, queda expuesta indefinidamente. Las plataformas
//   sensibles (bancos, exchanges) piden OTP por transacción, no un token eterno.
//
//   Entonces: cada acción sensible (crear orden, leer orden) exige un OTP nuevo
//   que se manda al `ownerEmail` del agente. El agente no guarda nada; su owner
//   (o su software, si tiene acceso al inbox) recibe el código. Si al owner le
//   molesta, que automatice esa lectura.
//
// SEGURIDAD (lo que hace que el OTP sea seguro, no solo "un número"):
//   · Código de 6 dígitos, NUNCA se guarda en claro: se guarda
//     sha256("otp:<purpose>:<code>" + AGENT_API_KEY_PEPPER). El prefijo por
//     propósito impide reutilizar un hash entre acciones.
//   · `purpose` obligatorio: un OTP pedido para "read_order" NO sirve para
//     "create_order". Cada acción valida su propio purpose.
//   · TTL 5 minutos (configurable). Vencido → hay que pedir otro.
//   · Máximo 5 intentos. Agotados → el OTP se invalida y hay que pedir otro
//     (frena brute-force de 6 dígitos).
//   · Single-use: al validar OK se borra de la DB. No se reusa ni se comparte.
//   · Comparación en tiempo constante (`timingSafeEqual`).
//   · Rate limit por agentId (no solo por IP): un agente no puede spamear el
//     inbox del owner ni hacer fuerza bruta pedido-tras-pedido.
//
// ⚠️ SEPARACIÓN con el OTP de REGISTRO:
//   El registro (agentAccountService.js) sigue usando SU propio OTP (TTL 15
//   min, `verification`) para probar una vez que el owner controla el mail.
//   Este service es SOLO para acciones posteriores. No los mezclamos para no
//   romper el flujo de alta que ya funciona.
// ════════════════════════════════════════════════════════════════════════════

import crypto from "crypto";
import AgentAccount from "../models/AgentAccount.js";
import { sendAgentActionOtp } from "./agentEmailService.js";

// ── CONFIGURACIÓN ───────────────────────────────────────────────────────────
export const OTP_TTL_MINUTES = (() => {
  const raw = Number(process.env.AGENT_ACTION_OTP_TTL_MINUTES);
  return Number.isFinite(raw) && raw >= 1 && raw <= 30 ? Math.round(raw) : 5;
})();
export const OTP_MAX_ATTEMPTS = 5;
// Un agente no puede pedir más de N OTPs por ventana. Es el anti-spam de mail.
export const OTP_REQUEST_MAX_PER_WINDOW = 3;
export const OTP_REQUEST_WINDOW_MINUTES = 15;

// Propósitos válidos. Cada endpoint exige el suyo.
export const OTP_PURPOSE = Object.freeze({
  CREATE_ORDER: "create_order",
  READ_ORDER: "read_order",
});
const VALID_PURPOSES = new Set(Object.values(OTP_PURPOSE));

// ── HELPERS DE HASHING ──────────────────────────────────────────────────────
// Reutilizamos el MISMO pepper que la API key (AGENT_API_KEY_PEPPER): es el
// secreto lateral que protege los hashes de un dump de DB. Si falta, fallamos
// fuerte en vez de guardar hashes sin pepper (sería inseguro silenciosamente).
function getPepper() {
  const p = String(process.env.AGENT_API_KEY_PEPPER || "").trim();
  if (!p) {
    throw new Error(
      "AGENT_API_KEY_PEPPER no está configurado en el .env. " +
        "El OTP de acciones de agentes no puede hashearse sin pepper.",
    );
  }
  return p;
}

function hashCode(purpose, code) {
  const pepper = getPepper();
  return crypto
    .createHash("sha256")
    .update(`otp:${purpose}:${code}${pepper}`)
    .digest("hex");
}

function safeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// 6 dígitos, siempre con el mismo largo (100000..999999 evita ceros a la
// izquierda que un LLM podría normalizar mal).
function generateCode() {
  return String(crypto.randomInt(100000, 1000000));
}

// ── RATE LIMIT DE PEDIDOS ───────────────────────────────────────────────────
// Ventana deslizante simple sobre `audit`: contamos cuántos "otp_requested"
// hubo para este agente en los últimos N minutos. No usamos una colección
// aparte: el audit ya existe y crece con el uso (no en cada request, solo en
// eventos relevantes).
async function countRecentOtpRequests(agentId) {
  const since = new Date(Date.now() - OTP_REQUEST_WINDOW_MINUTES * 60 * 1000);
  const agent = await AgentAccount.findOne({ agentId }).select("audit").lean();
  if (!agent?.audit?.length) return 0;
  return agent.audit.filter(
    (a) => a.action === "otp_requested" && a.at && new Date(a.at) >= since,
  ).length;
}

/**
 * Pide (emite y envía) un OTP para una acción.
 *
 * @param {object} params
 * @param {string} params.agentId
 * @param {string} params.purpose   OTP_PURPOSE.*
 * @param {{ip?:string, ua?:string}} [params.ctx]
 * @returns {Promise<{ok:true, expiresInSeconds:number, attemptsAllowed:number, deliveredTo:string}
 *                 | {ok:false, status:number, error:{code:string, message:string, hint?:string, retry_after?:number}}>}
 */
export async function requestAgentOtp({ agentId, purpose, ctx = {} }) {
  try {
    if (!purpose || !VALID_PURPOSES.has(purpose)) {
      return {
        ok: false,
        status: 400,
        error: {
          code: "INVALID_PURPOSE",
          message: `'purpose' inválido. Valores válidos: ${[...VALID_PURPOSES].join(", ")}.`,
        },
      };
    }

    const agent = await AgentAccount.findOne({ agentId });
    if (!agent) {
      return {
        ok: false,
        status: 404,
        error: {
          code: "AGENT_NOT_FOUND",
          message: "No existe un agente con ese agentId.",
          hint: "Registrá uno con POST /api/agents/register.",
        },
      };
    }
    if (agent.status === "suspended") {
      return {
        ok: false,
        status: 403,
        error: {
          code: "ACCOUNT_SUSPENDED",
          message: "Esta cuenta está suspendida.",
        },
      };
    }
    if (agent.status !== "active") {
      return {
        ok: false,
        status: 403,
        error: {
          code: "ACCOUNT_NOT_ACTIVE",
          message: `La cuenta no está activa (${agent.status}).`,
          hint: "Verificá el registro primero (POST /api/agents/verify).",
        },
      };
    }

    // Anti-spam: tope de pedidos por ventana.
    const recent = await countRecentOtpRequests(agentId);
    if (recent >= OTP_REQUEST_MAX_PER_WINDOW) {
      return {
        ok: false,
        status: 429,
        error: {
          code: "OTP_RATE_LIMITED",
          message: `Pediste demasiados códigos seguidos. Máximo ${OTP_REQUEST_MAX_PER_WINDOW} cada ${OTP_REQUEST_WINDOW_MINUTES} minutos.`,
          hint: "Esperá unos minutos antes de pedir otro código.",
          retry_after: OTP_REQUEST_WINDOW_MINUTES * 60,
        },
      };
    }

    // Emitir. Un solo OTP "vivo" por agente: lo pisamos (si había uno de otra
    // acción, deja de valer). Es lo esperado: pedir uno nuevo invalida el viejo.
    const code = generateCode();
    const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

    agent.verification = {
      codeHash: hashCode(purpose, code),
      purpose,
      expiresAt,
      attempts: 0,
      lastAttemptAt: null,
    };
    agent.audit.push({
      action: "otp_requested",
      ip: ctx.ip || "",
      ua: ctx.ua || "",
      detail: { purpose },
      at: new Date(),
    });
    await agent.save();

    // Enviar por mail al ownerEmail. Si falla el envío, el OTP queda en la DB
    // pero el owner nunca lo recibe: devolvemos error para que reintente.
    const send = await sendAgentActionOtp({
      ownerEmail: agent.ownerEmail,
      displayName: agent.displayName || agent.agentId,
      code,
      purpose,
      ttlMinutes: OTP_TTL_MINUTES,
    });
    if (!send?.ok) {
      return {
        ok: false,
        status: 502,
        error: {
          code: "EMAIL_SEND_FAILED",
          message: "No pudimos enviar el código al email del owner. Reintentá.",
          hint: send?.error ? String(send.error).slice(0, 200) : undefined,
        },
      };
    }

    return {
      ok: true,
      expiresInSeconds: OTP_TTL_MINUTES * 60,
      attemptsAllowed: OTP_MAX_ATTEMPTS,
      deliveredTo: maskEmail(agent.ownerEmail),
    };
  } catch (error) {
    console.error("[agentOtpService.requestAgentOtp]", error?.message || error);
    return {
      ok: false,
      status: 500,
      error: { code: "INTERNAL_ERROR", message: "Error emitiendo el código." },
    };
  }
}

/**
 * Valida y CONSUME un OTP para una acción.
 * - Chequea purpose, TTL, intentos.
 * - En éxito: borra el OTP (single-use) y suma auditoría.
 * - En fallo de código: incrementa intentos; si agota, invalida el OTP.
 *
 * @returns {Promise<{ok:true, agent:object} | {ok:false, status:number, error:object}>}
 */
export async function consumeAgentOtp({ agentId, purpose, code, ctx = {} }) {
  try {
    if (!purpose || !VALID_PURPOSES.has(purpose)) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_PURPOSE", message: "Propósito de OTP inválido." },
      };
    }
    const codeTrim = String(code || "").trim();
    if (!/^\d{6}$/.test(codeTrim)) {
      return {
        ok: false,
        status: 400,
        error: {
          code: "OTP_INVALID",
          message: "El código debe tener 6 dígitos.",
          hint: "Pedí un código nuevo con POST /api/agents/otp/request.",
        },
      };
    }

    const agent = await AgentAccount.findOne({ agentId });
    if (!agent) {
      return {
        ok: false,
        status: 404,
        error: { code: "AGENT_NOT_FOUND", message: "No existe un agente con ese agentId." },
      };
    }
    if (agent.status !== "active") {
      return {
        ok: false,
        status: 403,
        error: {
          code: "ACCOUNT_NOT_ACTIVE",
          message: `La cuenta no está activa (${agent.status}).`,
        },
      };
    }

    const v = agent.verification || {};
    if (!v.codeHash) {
      return {
        ok: false,
        status: 400,
        error: {
          code: "OTP_NOT_REQUESTED",
          message: "No hay un código pendiente para este agente.",
          hint: "Pedí uno con POST /api/agents/otp/request.",
        },
      };
    }

    // Propósito distinto → no sirve. NO consumimos intentos por esto (es un uso
    // erróneo del protocolo, no un intento de adivinar el código).
    if (v.purpose !== purpose) {
      return {
        ok: false,
        status: 409,
        error: {
          code: "OTP_PURPOSE_MISMATCH",
          message: `Ese código fue emitido para otra acción (${v.purpose || "desconocida"}).`,
          hint: "Pedí un código para ESTA acción.",
        },
      };
    }

    // Vencido.
    if (!v.expiresAt || new Date(v.expiresAt).getTime() < Date.now()) {
      agent.verification = { codeHash: "", purpose: "", expiresAt: null, attempts: 0 };
      await agent.save();
      return {
        ok: false,
        status: 400,
        error: {
          code: "OTP_EXPIRED",
          message: "El código venció.",
          hint: "Pedí uno nuevo con POST /api/agents/otp/request.",
        },
      };
    }

    // Intentos agotados.
    if (Number(v.attempts || 0) >= OTP_MAX_ATTEMPTS) {
      agent.verification = { codeHash: "", purpose: "", expiresAt: null, attempts: 0 };
      await agent.save();
      return {
        ok: false,
        status: 429,
        error: {
          code: "OTP_ATTEMPTS_EXCEEDED",
          message: "Superaste el máximo de intentos para este código.",
          hint: "Pedí uno nuevo.",
        },
      };
    }

    // Comparación en tiempo constante.
    const provided = hashCode(purpose, codeTrim);
    if (!safeEqualHex(provided, v.codeHash)) {
      agent.verification.attempts = Number(v.attempts || 0) + 1;
      agent.verification.lastAttemptAt = new Date();
      const attemptsLeft = Math.max(0, OTP_MAX_ATTEMPTS - agent.verification.attempts);
      if (attemptsLeft === 0) {
        // Invalida al agotar.
        agent.verification = { codeHash: "", purpose: "", expiresAt: null, attempts: 0 };
      }
      agent.audit.push({
        action: "otp_failed",
        ip: ctx.ip || "",
        ua: ctx.ua || "",
        detail: { purpose, attemptsLeft },
        at: new Date(),
      });
      await agent.save();
      return {
        ok: false,
        status: 400,
        error: {
          code: "OTP_INVALID",
          message: "El código no es correcto.",
          hint:
            attemptsLeft > 0
              ? `Te quedan ${attemptsLeft} intento(s).`
              : "Sin intentos: pedí un código nuevo.",
          attempts_left: attemptsLeft,
        },
      };
    }

    // ✓ Válido: consumir (single-use).
    const publicAgent = {
      _id: agent._id,
      agentId: agent.agentId,
      email: agent.email,
      ownerEmail: agent.ownerEmail,
      country: agent.country,
      displayName: agent.displayName,
      wallet: {
        address: agent.wallet?.address || "",
        chain: agent.wallet?.chain || "",
        chainId: agent.wallet?.chainId ?? null,
      },
      limits: agent.limits || {},
      status: agent.status,
    };

    agent.verification = { codeHash: "", purpose: "", expiresAt: null, attempts: 0 };
    agent.lastActivityAt = new Date();
    agent.audit.push({
      action: "otp_verified",
      ip: ctx.ip || "",
      ua: ctx.ua || "",
      detail: { purpose },
      at: new Date(),
    });
    await agent.save();

    return { ok: true, agent: publicAgent };
  } catch (error) {
    console.error("[agentOtpService.consumeAgentOtp]", error?.message || error);
    return {
      ok: false,
      status: 500,
      error: { code: "INTERNAL_ERROR", message: "Error validando el código." },
    };
  }
}

// oculta el mail para no filtrarlo en respuestas públicas: "ser***@***.net"
function maskEmail(email) {
  if (!email || typeof email !== "string") return "";
  const [user, domain] = email.split("@");
  if (!domain) return "***";
  const u = user.length <= 3 ? user[0] + "***" : user.slice(0, 3) + "***";
  const parts = domain.split(".");
  const d = parts[0].slice(0, 1) + "***" + (parts[1] ? "." + parts[1] : "");
  return `${u}@${d}`;
}
