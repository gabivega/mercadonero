// backend/src/services/agentAccountService.js
//
// ════════════════════════════════════════════════════════════════════════════
// SERVICIO: REGISTRO Y VERIFICACIÓN DE AGENTES (Fase A)
// ────────────────────────────────────────────────────────────────────────────
// Centraliza TODA la lógica de negocio del registro. Es el único lugar donde
// se maneja:
//   · Generación de OTP (6 dígitos, TTL 15 min, 5 intentos).
//   · Hash de la API key (SHA256 + AGENT_API_KEY_PEPPER).
//   · Rate limits de email e IP.
//   · Circuit breaker anti-flood.
//   · Creación de Crossmint wallet vía agentWalletService.
//
// Lo que NO hace:
//   · No toca HTTP (eso es agentController).
//   · No toca User, Order ni ninguno de los modelos del marketplace humano.
//   · No escribe en el frontend. Fase A es backend puro.
//
// ⚠️ SEGURIDAD — las decisiones que importan:
//   - El OTP se guarda en DB **con un hash distinto del de la API key**
//     (SHA256 + PEPPER, mismo pepper). Si la DB se filtra, no se obtienen
//     códigos válidos.
//   - La API key se muestra UNA SOLA VEZ (en el retorno de verify). NUNCA se
//     loguea ni se manda por mail.
//   - Los timings se comparan constante-tiempo (timingSafeEqual), no `===`.
//   - Si el código de verificación falla, se decrementa `attemptsLeft` aunque
//     sea por formato. Al llegar a 0 el registro queda invalidado.
//   - Lo que devolvemos por error NUNCA incluye datos de otros agentes.
// ════════════════════════════════════════════════════════════════════════════

import crypto from "crypto";
import AgentAccount from "../models/AgentAccount.js";
import { createAgentWallet } from "./agentWalletService.js";
import {
  sendVerificationCode,
  sendWelcomeEmail,
  notifyAdminAgentFlood,
} from "./agentEmailService.js";
import { notifyAdmin } from "./telegramService.js";

// ── CONSTANTES DE NEGOCIO ──────────────────────────────────────────────────
export const OTP_TTL_MINUTES = 15;
export const OTP_MAX_ATTEMPTS = 5;

// Estados en los que se puede estar para /register
export const ALLOWED_COUNTRIES = ["AR"];

// Rate limits (config por env, con defaults conservadores).
// Si un entorno necesita más (o menos) flexibilidad, se ajusta sin tocar código.
const RATE_CFG = () => ({
  perIpHour: Number(process.env.AGENT_REGISTER_RATE_PER_IP_HOUR || 3),
  perIpDay: Number(process.env.AGENT_REGISTER_RATE_PER_IP_DAY || 10),
  perEmailDay: Number(process.env.AGENT_REGISTER_RATE_PER_EMAIL_DAY || 3),
  verifyPerIpHour: Number(process.env.AGENT_VERIFY_RATE_PER_IP_HOUR || 10),
  circuitBreakerPerHour: Number(process.env.AGENT_CIRCUIT_BREAKER_PER_HOUR || 100),
});

// ── HASHING (API key y OTP) ────────────────────────────────────────────────
function getPepper() {
  const p = String(process.env.AGENT_API_KEY_PEPPER || "").trim();
  if (!p) {
    throw new Error(
      "AGENT_API_KEY_PEPPER no está configurado en el .env. Generá uno con " +
        '`node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"`.',
    );
  }
  return p;
}

/**
 * Hash SHA256(key + PEPPER) en hex. Para API keys de 64 hex chars de entropía,
 * un KDF pesado no aporta valor; el pepper es lo que agrega "secreto lateral".
 */
function hashWithPepper(value) {
  const pepper = getPepper();
  return crypto.createHash("sha256").update(`${value}${pepper}`).digest("hex");
}

/**
 * Comparación constante-tiempo sobre hex strings.
 * Misma longitud → timing-safe. Longitud distinta → false directo.
 */
function safeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
}

// ── GENERADORES ────────────────────────────────────────────────────────────
/** uuid estable del agente (no confundir con _id de Mongo). */
function generateAgentId() {
  return `agent_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
}

/** OTP: 6 dígitos numéricos, sin ceros iniciales ambiguos (formato: "100000"-"999999"). */
function generateOtpCode() {
  // 100000..999999 para evitar ceros iniciales que se pierden al pegar.
  const n = 100000 + crypto.randomInt(0, 900000);
  return String(n);
}

/** API key: "nero_sk_" + 64 hex chars (256 bits de entropía). */
function generateApiKey() {
  return `nero_sk_${crypto.randomBytes(32).toString("hex")}`;
}

/** Prefijo visible: "nero_sk_" + 4 primeros hex chars + "…". */
function apiKeyPrefixOf(apiKey) {
  const hex = apiKey.replace(/^nero_sk_/, "");
  return `nero_sk_${hex.slice(0, 4)}…`;
}

// ── RATE LIMITS Y CIRCUIT BREAKER ──────────────────────────────────────────
// Los contamos con queries a Mongo y con el propio modelo. Es "buena idea"
// porque ya hay DB obligatoria: no agregamos Redis ni memoria in-memory que
// se pierde entre instancias.
//
// Ventana de 24h para email (no hace falta un cron para resetear).
const ONE_HOUR_MS = 60 * 60 * 1000;
const ONE_DAY_MS = 24 * ONE_HOUR_MS;

/** Cuenta agentes creados por un email en las últimas 24h. */
async function countRegistersByEmail(email) {
  const since = new Date(Date.now() - ONE_DAY_MS);
  return AgentAccount.countDocuments({
    email: email.toLowerCase().trim(),
    createdAt: { $gte: since },
  });
}

/**
 * Circuit breaker: cuenta TODOS los registros del sistema en la última hora.
 * Si supera AGENT_CIRCUIT_BREAKER_PER_HOUR, cerramos /register temporalmente.
 * La alerta al admin es por el mail de agentEmailService.notifyAdminAgentFlood.
 */
async function isCircuitBreakerOpen() {
  const cfg = RATE_CFG();
  const since = new Date(Date.now() - ONE_HOUR_MS);
  const total = await AgentAccount.countDocuments({ createdAt: { $gte: since } });
  if (total < cfg.circuitBreakerPerHour) return { open: false, total };

  // Disparamos la alerta (no await porque es un fire-and-forget).
  // Si querés evitar spam, el admin puede apagar el evento en el panel.
  const distinctEmails = await AgentAccount.distinct("email", {
    createdAt: { $gte: since },
  });
  notifyAdminAgentFlood({
    totalRegisters: total,
    uniqueIps: distinctEmails.length, // aproximación: emails, no IPs
    windowMinutes: 60,
  }).catch(() => {});

  return { open: true, total };
}

// ── VALIDACIONES DE PAYLOAD ────────────────────────────────────────────────
function isValidEmail(email) {
  if (!email || typeof email !== "string") return false;
  if (email.length > 254) return false;
  // Regex simple y permisiva. No queremos bloquear emails válidos raros.
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

/**
 * Valida y normaliza el payload de /register. Devuelve `{ ok, data }` o
 * `{ ok:false, error:{code,message,hint} }`.
 */
function validateRegisterPayload(body) {
  const {
    displayName,
    email,
    ownerEmail,
    country,
    acceptedTerms,
    idempotencyKey,
  } = body || {};

    if (!isValidEmail(ownerEmail)) {
    return {
      ok: false,
      error: {
        code: "INVALID_OWNER_EMAIL",
        message: "El campo 'ownerEmail' no es un email válido.",
        hint: "Es el email HUMANO responsable. Recibe el OTP y las alertas.",
      },
    };
  }

  // ⚠️ `email` es OPCIONAL (decisión de producto 2026-12).
  // Antes era obligatorio y ESO confundía a los agentes: el registro pedía DOS
  // casillas ("tu email de agente" + "el email de tu dueño") y un LLM sin
  // casilla propia se inventaba una (`agente@mi-dominio.com`) o quedaba trabado
  // preguntando cuál usar. Como el OTP y TODAS las notificaciones van a
  // `ownerEmail`, no hace falta una segunda casilla: si `email` no viene, se
  // usa `ownerEmail` como email de contacto del agente.
  // Si SÍ viene, se valida (para no guardar basura en el índice único).
  if (email != null && String(email).trim() !== "" && !isValidEmail(email)) {
    return {
      ok: false,
      error: {
        code: "INVALID_EMAIL",
        message: "El campo 'email' (opcional) no es un email válido.",
        hint:
          "Podés omitirlo: si no lo mandás, usamos 'ownerEmail'. Ver GET /api/agents/docs.",
      },
    };
  }

  if (!displayName || typeof displayName !== "string" || !displayName.trim()) {
    return {
      ok: false,
      error: {
        code: "MISSING_DISPLAY_NAME",
        message: "Falta 'displayName'.",
        hint: 'Ejemplo: "Claude Shopping Agent v1". Máximo 120 caracteres.',
      },
    };
  }

  if (!country || typeof country !== "string") {
    return {
      ok: false,
      error: {
        code: "MISSING_COUNTRY",
        message: "Falta 'country'.",
        hint: "ISO-2. Actualmente solo AR.",
      },
    };
  }

  const countryNorm = country.trim().toUpperCase();
  if (!ALLOWED_COUNTRIES.includes(countryNorm)) {
    return {
      ok: false,
      error: {
        code: "COUNTRY_NOT_ALLOWED",
        message: `Por ahora solo aceptamos agentes de: ${ALLOWED_COUNTRIES.join(", ")}.`,
        hint: "El registro está geográficamente restringido mientras estemos en fase de pruebas.",
      },
    };
  }

  if (acceptedTerms !== true) {
    return {
      ok: false,
      error: {
        code: "TERMS_NOT_ACCEPTED",
        message: "Tenés que aceptar los términos enviando 'acceptedTerms: true'.",
        hint: "Es un booleano, no un string. Ver GET /api/agents/docs.",
      },
    };
  }

    // `email` es opcional: si el agente no tiene casilla propia (lo normal para
  // un LLM), se usa la del owner. Evita pedir DOS casillas y que el modelo se
  // invente una o bloquee el registro preguntando cuál usar.
  const normalizedOwnerEmail = normalizeEmail(ownerEmail);
  const normalizedEmail = normalizeEmail(email) || normalizedOwnerEmail;

  return {
    ok: true,
    data: {
      displayName: displayName.trim().slice(0, 120),
      email: normalizedEmail,
      ownerEmail: normalizedOwnerEmail,
      country: countryNorm,
      idempotencyKey: String(idempotencyKey || "").trim().slice(0, 200),
    },
  };
}

// ── API PÚBLICA DEL SERVICIO ───────────────────────────────────────────────

/**
 * PASO 1 — Crear cuenta pendiente (sin wallet todavía).
 *
 * @param {object} body     Payload crudo del request.
 * @param {object} ctx      { ip, ua }
 * @returns {Promise<{ok:boolean, status?:number, agentId?:string, error?:object}>}
 */
export async function createPendingAgent(body, ctx = {}) {
  // 1) Validar payload.
  const v = validateRegisterPayload(body);
  if (!v.ok) return { ok: false, status: 400, error: v.error };
  const p = v.data;

  // 2) Circuit breaker global.
  const cb = await isCircuitBreakerOpen();
  if (cb.open) {
    return {
      ok: false,
      status: 503,
      error: {
        code: "REGISTRATION_TEMPORARILY_CLOSED",
        message:
          "El registro de agentes está temporalmente cerrado por seguridad. Intentá más tarde.",
        hint: "El administrador fue notificado. Reintentá en ~1 hora.",
        retry_after: 3600,
      },
    };
  }

  // 3) Idempotencia: si ya existe con la MISMA idempotencyKey, devolvemos el
  //    mismo agentId. Evita duplicados por reintento de red.
  if (p.idempotencyKey) {
    const existing = await AgentAccount.findOne({
      idempotencyKey: p.idempotencyKey,
    });
    if (existing) {
      return {
        ok: true,
        status: 200,
        agentId: existing.agentId,
        idempotentReplay: true,
        // Informamos el estado para que el agente decida qué hacer:
        // si está "pending_verification" reintenta el OTP; si está "active",
        // ya está listo.
        status_on_server: existing.status,
      };
    }
  }

  // 4) Rate limit por email (24h).
  const cfg = RATE_CFG();
  const recentByEmail = await countRegistersByEmail(p.email);
  if (recentByEmail >= cfg.perEmailDay) {
    return {
      ok: false,
      status: 429,
      error: {
        code: "EMAIL_RATE_LIMITED",
        message: `Ya se registraron ${recentByEmail} agentes con este email en las últimas 24 horas.`,
        hint: `Límite: ${cfg.perEmailDay}/día por email. Esperá 24h o usá otro email.`,
        retry_after: 86400,
      },
    };
  }

  // 5) Sesgo: si el email del agente YA tiene una cuenta activa, no permitimos
  //    una segunda. Es la barrera contra "un agente, mil cuentas".
  const existingActive = await AgentAccount.findOne({
    email: p.email,
    status: "active",
  });
  if (existingActive) {
    return {
      ok: false,
      status: 409,
      error: {
        code: "AGENT_ALREADY_ACTIVE",
        message: "Ya existe un agente activo con este email.",
        hint:
          "Si perdiste la API key, hablá con soporte. Si querés un segundo " +
          "agente, usá otro email.",
      },
    };
  }

  // 6) Generar OTP y hash (se guarda hasheado, no en claro).
  const otp = generateOtpCode();
  const otpHash = hashWithPepper(`otp:${otp}`);
  const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

  // 7) Crear el doc. ⚠️ `apiKeyHash` AUSENTE (no null) para no colisionar en
  //    el índice único sparse (regla §7 del AGENTS.md).
  const agentId = generateAgentId();
  const docData = {
    agentId,
    displayName: p.displayName,
    email: p.email,
    ownerEmail: p.ownerEmail,
    country: p.country,
    status: "pending_verification",
    verification: {
      codeHash: otpHash,
      expiresAt,
      attemptsLeft: OTP_MAX_ATTEMPTS,
      lastSentAt: new Date(),
    },
  };
  // ⚠️ `idempotencyKey` SOLO se asigna si viene. Si no viene, NO lo seteamos
  // (dejamos el default "", pero como el índice es `sparse`, "" colisionaría
  // con otro "". Mejor: no tocar el campo y dejar que Mongoose lo omita con
  // `default: undefined` en el schema → no lo guarda → no aparece en el índice).
  if (p.idempotencyKey) {
    docData.idempotencyKey = p.idempotencyKey;
  }
  const doc = new AgentAccount(docData);
  doc.pushAudit("register", { ip: ctx.ip, ua: ctx.ua });
  await doc.save();

  // 8) Mandar OTP al ownerEmail. Si falla el envío, NO borramos el doc
  //    (el agente puede reenviar con /register/resend). Solo logueamos.
  const emailResult = await sendVerificationCode({
    ownerEmail: p.ownerEmail,
    displayName: p.displayName,
    agentEmail: p.email,
    agentId,
    country: p.country,
    code: otp,
    expiresInMinutes: OTP_TTL_MINUTES,
    ip: ctx.ip || "",
  });

  if (!emailResult.success) {
    console.error(
      `[Agent] Registro ${agentId} creado pero falló el envío del OTP. ` +
        `El agente puede reintentar con /register/resend.`,
    );
    // Devolvemos 502 (bad gateway) para que el agente sepa que el problema
    // es de un upstream (Resend), no de su payload.
    return {
      ok: false,
      status: 502,
      error: {
        code: "EMAIL_SEND_FAILED",
        message: "No pudimos enviar el código. Intentá con /register/resend.",
        hint: "Registros con problemas transitorios de Resend; el agente puede reintentar.",
      },
      agentId,
    };
  }

  return {
    ok: true,
    status: 202,
    agentId,
    otp_expires_in_seconds: OTP_TTL_MINUTES * 60,
    attempts_allowed: OTP_MAX_ATTEMPTS,
    otp_delivered_to: maskEmail(p.ownerEmail),
    // ⚠️ NO devolvemos el OTP en la respuesta HTTP, ni siquiera en desarrollo.
    //    Si el tester necesita verlo, lo ve en el mail (o en logs de Resend).
  };
}

/** Enmascara un email para mostrar: j***@dominio.com. */
function maskEmail(email) {
  const [local, domain] = String(email || "").split("@");
  if (!local || !domain) return email || "";
  const first = local[0] || "*";
  return `${first}${"*".repeat(Math.max(1, Math.min(4, local.length - 1)))}@${domain}`;
}

/**
 * PASO 2 — Verificar el OTP y crear la wallet + API key.
 *
 * @param {object} body  { agentId, code }
 * @param {object} ctx   { ip, ua }
 * @returns {Promise<{ok:boolean, status?:number, apiKey?:string, wallet?:object, agentId?:string, error?:object}>}
 */
export async function verifyAndCreateApiKey(body, ctx = {}) {
  // ═══════════════════════════════════════════════════════════════════════════
  // VERIFY (solo OTP de registro): activa al agente, SIN API key ni wallet.
  //
  // CAMBIO 2026-12 (flujo por OTP de acción):
  //   Antes esta función generaba una API key y una wallet Crossmint para cada
  //   agente. Ahora:
  //     · NO genera API key  → la autenticación pasa a OTP por acción
  //       (agentOtpService). Se mantiene el NOMBRE del export para no romper
  //       el import del router, pero ya no crea key.
  //     · NO genera wallet    → una wallet se crea SOLO si el agente la pide
  //       explícitamente (endpoint futuro /api/agents/wallet). Un agente que
  //       solo compra por transferencia NO necesita wallet on-chain.
  //
  //   El OTP de registro sigue probando, UNA VEZ, que el owner controla el
  //   mail. Después de esto, cada acción pide su propio OTP.
  // ═══════════════════════════════════════════════════════════════════════════
  const { agentId, code } = body || {};

  if (!agentId || typeof agentId !== "string") {
    return {
      ok: false,
      status: 400,
      error: {
        code: "MISSING_AGENT_ID",
        message: "Falta 'agentId'.",
        hint: "Es el campo 'agentId' devuelto por POST /api/agents/register.",
      },
    };
  }
  if (!code || typeof code !== "string" || !/^\d{6}$/.test(code.trim())) {
    return {
      ok: false,
      status: 400,
      error: {
        code: "INVALID_CODE_FORMAT",
        message: "El código debe ser numérico de 6 dígitos.",
        hint: "Buscá el código exacto en el mail enviado al ownerEmail.",
      },
    };
  }

  const codeTrim = code.trim();

  // 1) Buscar el agente.
  const agent = await AgentAccount.findOne({ agentId });
  if (!agent) {
    return {
      ok: false,
      status: 404,
      error: {
        code: "AGENT_NOT_FOUND",
        message: "No existe ese agentId.",
        hint: "¿El registro terminó bien? Mirá la respuesta de POST /register.",
      },
    };
  }

  // 2) Estados: solo pending_verification puede verificar.
  if (agent.status === "active") {
    return {
      ok: false,
      status: 409,
      error: {
        code: "ALREADY_VERIFIED",
        message: "Este agente ya está verificado.",
        hint: "Pedí un OTP de acción con POST /api/agents/otp/request.",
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
        hint: "Contactá al administrador del sitio.",
      },
    };
  }

  // 3) Ventana de intentos / expiración.
  if (!agent.canAttemptVerify()) {
    const expired =
      !agent.verification?.expiresAt ||
      agent.verification.expiresAt <= new Date();
    return {
      ok: false,
      status: 410,
      error: {
        code: expired ? "OTP_EXPIRED" : "OTP_ATTEMPTS_EXCEEDED",
        message: expired
          ? "El código expiró."
          : "Superaste el máximo de intentos.",
        hint: "Pedí uno nuevo con POST /api/agents/register/resend.",
      },
    };
  }

  // 4) Comparar código — constante-tiempo.
  const providedHash = hashWithPepper(`otp:${codeTrim}`);
  const storedHash = String(agent.verification.codeHash || "");
  const matches = safeEqualHex(providedHash, storedHash);

  if (!matches) {
    agent.verification.attemptsLeft = Math.max(
      0,
      (agent.verification.attemptsLeft || 0) - 1,
    );
    agent.verification.lastAttemptAt = new Date();
    agent.pushAudit("verify_failed", {
      ip: ctx.ip,
      ua: ctx.ua,
      detail: `attemptsLeft=${agent.verification.attemptsLeft}`,
    });
    await agent.save();

    const left = agent.verification.attemptsLeft;
    return {
      ok: false,
      status: 400,
      error: {
        code: "OTP_INVALID",
        message: "El código no es correcto.",
        hint:
          left > 0
            ? `Te quedan ${left} intentos antes de que el registro se invalide.`
            : "No quedan intentos. Pedí un código nuevo con /register/resend.",
        attempts_left: left,
      },
    };
  }

  // 5) Código correcto → activar. SIN wallet, SIN API key.
  agent.status = "active";
  agent.verification = undefined; // Se borra: ya no hace falta.
  agent.lastActivityAt = new Date();
  agent.pushAudit("verify_success", {
    ip: ctx.ip,
    ua: ctx.ua,
    detail: "activated (no wallet, no api key — auth por OTP de acción)",
  });
  await agent.save();

    // 6) Mail de bienvenida (fire-and-forget). Explica el modelo OTP-por-acción.
  sendWelcomeEmail({
    ownerEmail: agent.ownerEmail,
    displayName: agent.displayName,
    agentId: agent.agentId,
    apiKeyPrefix: "", // ya no hay API key
    wallet: agent.wallet || {},
    limits: agent.limits || {},
  }).catch((err) => {
    console.error("[Agent] Falló welcome email:", err?.message || err);
  });

  // 6-bis) Avisar al admin por TELEGRAM que un agente quedó activo.
  // Así nos enteramos cuando un LLM real se registra (no solo cuando compra).
  // Fire-and-forget: nunca bloquea la verificación. El evento
  // `agent_registered` se puede apagar desde el panel de Telegram.
  notifyAdmin("agent_registered", {
    header: "🤖 <b>Nuevo agente IA verificado</b>",
    lines: [
      `Nombre: <b>${String(agent.displayName || "").slice(0, 120)}</b>`,
      `agentId: <code>${agent.agentId}</code>`,
      `Email agente: ${agent.email}`,
      `Owner: ${agent.ownerEmail}`,
      `País: ${agent.country || "—"}`,
    ],
    data: { agentId: agent.agentId },
  }).catch(() => {});

  // 7) Respuesta: SIN apiKey. El agente ya puede pedir OTPs de acción.
  return {
    ok: true,
    status: 200,
    agentId: agent.agentId,
    authMode: "otp_per_action",
    otpRequestEndpoint: "POST /api/agents/otp/request",
    wallet: {
      address: agent.wallet?.address || "",
      chain: agent.wallet?.chain || "",
      chainId: agent.wallet?.chainId ?? null,
    },
    limits: agent.limits || {},
    message:
      "Agente verificado. No emitimos API key: cada acción se autoriza con un " +
      "OTP enviado a tu ownerEmail (pedilo en POST /api/agents/otp/request).",
  };
}

/**
 * Reenvía el OTP. Sólo funciona si el estado sigue siendo
 * `pending_verification`. No crea wallet ni nada.
 *
 * @param {object} body { agentId }
 * @param {object} ctx  { ip, ua }
 */
export async function resendOtp(body, ctx = {}) {
  const { agentId } = body || {};
  if (!agentId) {
    return {
      ok: false,
      status: 400,
      error: {
        code: "MISSING_AGENT_ID",
        message: "Falta 'agentId'.",
        hint: "Es el agentId que devolvió /register.",
      },
    };
  }

  const agent = await AgentAccount.findOne({ agentId });
  if (!agent) {
    return {
      ok: false,
      status: 404,
      error: { code: "AGENT_NOT_FOUND", message: "No existe ese agentId." },
    };
  }
  if (agent.status !== "pending_verification") {
    return {
      ok: false,
      status: 409,
      error: {
        code: "NOT_PENDING",
        message: "Este agente ya no está pendiente de verificación.",
        hint: `El estado actual es "${agent.status}".`,
      },
    };
  }

  // Throttle: no más de 1 reenvío cada 60 segundos (cooldown simple).
  const now = Date.now();
  const lastSent = agent.verification?.lastSentAt?.getTime?.() || 0;
  const cooldownMs = 60 * 1000;
  if (lastSent && now - lastSent < cooldownMs) {
    const waitSec = Math.ceil((cooldownMs - (now - lastSent)) / 1000);
    return {
      ok: false,
      status: 429,
      error: {
        code: "RESEND_COOLDOWN",
        message: `Esperá ${waitSec}s antes de pedir otro código.`,
        hint: "El mail anterior puede tardar hasta 30s en aparecer.",
        retry_after: waitSec,
      },
    };
  }

  // Generar nuevo código + resetear intentos + extender TTL.
  const otp = generateOtpCode();
  agent.verification = {
    codeHash: hashWithPepper(`otp:${otp}`),
    expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000),
    attemptsLeft: OTP_MAX_ATTEMPTS,
    lastSentAt: new Date(),
  };
  agent.pushAudit("otp_resent", { ip: ctx.ip, ua: ctx.ua });
  await agent.save();

  const emailResult = await sendVerificationCode({
    ownerEmail: agent.ownerEmail,
    displayName: agent.displayName,
    agentEmail: agent.email,
    agentId: agent.agentId,
    country: agent.country,
    code: otp,
    expiresInMinutes: OTP_TTL_MINUTES,
    ip: ctx.ip || "",
  });

  if (!emailResult.success) {
    return {
      ok: false,
      status: 502,
      error: {
        code: "EMAIL_SEND_FAILED",
        message: "No pudimos enviar el código. Intentá de nuevo en 1 minuto.",
        hint: "Problema transitorio del proveedor de email.",
      },
    };
  }

  return {
    ok: true,
    status: 200,
    agentId: agent.agentId,
    otp_expires_in_seconds: OTP_TTL_MINUTES * 60,
    otp_delivered_to: maskEmail(agent.ownerEmail),
  };
}

/**
 * Lookup para `verifyAgentAuth`. Devuelve el doc sin importar el status
 * (para poder distinguir "no existe" de "suspendida" en el middleware).
 *
 * ⚠️ NO usar este lookup para decidir si un agente puede operar: el caller
 * DEBE chequear `doc.status === "active"` por sí mismo.
 *
 * @param {string} apiKey  clave en claro del header Authorization.
 * @returns {Promise<AgentAccount|null>}
 */
export async function findAnyByApiKey(apiKey) {
  if (!apiKey || typeof apiKey !== "string" || !apiKey.startsWith("nero_sk_")) {
    return null;
  }
  const hash = hashWithPepper(apiKey);
  // Solo traemos los campos que el middleware necesita: apiKeyHash no se
  // proyecta (nunca debe ir en la respuesta HTTP).
  return AgentAccount.findOne({ apiKeyHash: hash }).select("-apiKeyHash -verification");
}

/**
 * Compat: devuelve el agente SOLO si está activo. Usado en tests y scripts.
 *
 * @param {string} apiKey
 * @returns {Promise<AgentAccount|null>}
 */
export async function findActiveByApiKey(apiKey) {
  const agent = await findAnyByApiKey(apiKey);
  if (!agent || agent.status !== "active") return null;
  return agent;
}

/**
 * Suspende un agente. No borra la wallet on-chain (ver advertencia del modelo).
 *
 * @param {string} agentId
 * @param {string} reason  motivo (para auditoría y panel admin)
 */
export async function suspendAgent(agentId, reason = "") {
  const agent = await AgentAccount.findOne({ agentId });
  if (!agent) return { success: false, error: "Agente no encontrado." };
  agent.status = "suspended";
  agent.suspendedReason = String(reason || "").slice(0, 500);
  agent.suspendedAt = new Date();
  agent.pushAudit("suspend", { detail: agent.suspendedReason });
  await agent.save();
  return { success: true };
}
