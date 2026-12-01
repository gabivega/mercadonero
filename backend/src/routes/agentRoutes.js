// backend/src/routes/agentRoutes.js
//
// ════════════════════════════════════════════════════════════════════════════
// RUTAS: AGENT API (Fase A — registro y wallet)
// ────────────────────────────────────────────────────────────────────────────
// Público. NO pasa por verifyAuth (Supabase). El agente se autentica con su
// propia API key (verifyAgentAuth). Los endpoints que no requieren auth
// (manifest, docs, register, verify, resend) usan rateLimit por IP.
//
// ENDPOINTS:
//   GET  /api/agents                → manifest (autodescubrimiento)
//   GET  /api/agents/docs           → documentación markdown
//   POST /api/agents/register       → crear cuenta pendiente + OTP
//   POST /api/agents/register/resend→ reenviar OTP
//   POST /api/agents/verify         → verificar OTP → apiKey + wallet
//   GET  /api/agents/me             → datos del agente autenticado
//   POST /api/agents/wallet/ensure-gas → probe de gas (sin drip real aún)
//
// ⚠️ TODOS los errores siguen el formato uniforme:
//   { success: false, error: "CODE", message: "...", hint?: "...", retry_after?: N }
// Ese formato es lo que hace la API "autoexplicativa" para un LLM.
// ════════════════════════════════════════════════════════════════════════════

import express from "express";
import { rateLimit } from "../middleware/rateLimit.js";
import verifyAgentAuth from "../middleware/verifyAgentAuth.js";
import {
  createPendingAgent,
  verifyAndCreateApiKey,
  resendOtp,
  findActiveByApiKey,
} from "../services/agentAccountService.js";
import {
  getAgentWalletConfigInfo,
  AGENT_CHAIN_NAME,
  AGENT_CHAIN_ID,
} from "../services/agentWalletService.js";
// Guías de discovery: onboarding (texto plano con "qué datos necesito") y el
// manifest para well-known/llms.txt (se sirven desde sus propias rutas, ver
// index.js; acá solo exponemos /onboarding como JSON+markdown).
import { buildOnboardingGuide } from "../services/agentDiscoveryService.js";

const router = express.Router();

// ── RATE LIMITS ────────────────────────────────────────────────────────────
// Los límites duros están en el service (email/circuit breaker). Acá ponemos
// los límites por IP de cada endpoint (defensa en profundidad).
const rlManifest = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  message: "Demasiadas consultas al manifest. Esperá un minuto.",
  keyGenerator: (req) => req.ip,
});

const rlDocs = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  message: "Demasiadas consultas a docs. Esperá un minuto.",
  keyGenerator: (req) => req.ip,
});

// Mismo límite que docs: es la misma consulta de "exploración".
const rlOnboarding = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  message: "Demasiadas consultas. Esperá un minuto.",
  keyGenerator: (req) => req.ip,
});

const rlRegister = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: Number(process.env.AGENT_REGISTER_RATE_PER_IP_HOUR || 3),
  message: "Demasiados intentos de registro desde tu IP. Esperá 1 hora.",
  keyGenerator: (req) => req.ip,
  // ⚠️ skipFailed: solo cuenta los registros que REALMENTE se procesaron (2xx).
  // Sin esto, un payload inválido (email mal formado, falta displayName)
  // consume la cuota. Eso bloquearía a un agente que está corrigiendo errores
  // legítimos en su primer intento. La protección contra abuso REAL ya está en
  // el service (rate limit por email + circuit breaker), no en el conteo de IP.
  skipFailed: true,
});

const rlVerify = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: Number(process.env.AGENT_VERIFY_RATE_PER_IP_HOUR || 10),
  message: "Demasiados intentos de verificación desde tu IP. Esperá 1 hora.",
  keyGenerator: (req) => req.ip,
  // Solo cuentan las verificaciones EXITOSAS. Los OTPs errados ya están
  // limitados por `attemptsLeft` (5) en el doc del agente; el rate limit por
  // IP es la defensa contra ENUMERACIÓN, no contra "escribir mal el código".
  skipFailed: true,
});

const rlResend = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 3,
  message: "Demasiados reenvíos de código desde tu IP. Esperá 1 hora.",
  keyGenerator: (req) => req.ip,
});

const rlMe = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  message: "Demasiadas consultas. Esperá un minuto.",
  // Ya hay req.agent autenticado: limitamos por agente, no por IP (por si
  // múltiples agentes comparten NAT).
  keyGenerator: (req) => req.agent?.agentId || req.ip,
});

const rlEnsureGas = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  message: "Demasiados pedidos de gas. Esperá 1 hora.",
  keyGenerator: (req) => req.agent?.agentId || req.ip,
});

// ── HELPERS ────────────────────────────────────────────────────────────────
const BASE_URL = process.env.PUBLIC_BASE_URL || "https://mercadonero.com";

/** Respuesta uniforme de error (formato accionable por LLM). */
function sendError(res, status, code, message, hint, retryAfter) {
  const body = { success: false, error: code, message };
  if (hint) body.hint = hint;
  if (retryAfter) {
    body.retry_after = retryAfter;
    res.set("Retry-After", String(retryAfter));
  }
  return res.status(status).json(body);
}

// ── 1) MANIFEST ────────────────────────────────────────────────────────────
// Endpoint de AUTO-DESCUBRIMIENTO. Un LLM que llega al sitio puede pegarle
// acá y obtener el mapa completo de lo que puede hacer. Hoy devolvemos
// "capabilities" (lo que SÍ se puede) y "not_yet" (lo que NO, con fecha
// estimada), para que el agente no intente comprar.
router.get("/", rlManifest, (req, res) => {
  res.json({
    success: true,
    name: "Mercado Nero — Agent API",
    version: "0.1.0-alpha",
    phase: "A: registration + wallet only",
    spec: `${BASE_URL}/api/agents`,
    docs_url: `${BASE_URL}/api/agents/docs`,
    auth: {
      type: "Bearer",
      scheme: "nero_sk_<64-hex>",
      header: "Authorization: Bearer nero_sk_...",
      mode: "API key (NO Supabase JWT)",
    },
    registration: {
      endpoint: `${BASE_URL}/api/agents/register`,
      method: "POST",
      flow: ["register", "receive_email_code_at_ownerEmail", "verify", "receive_api_key"],
      otp_ttl_minutes: 15,
      otp_max_attempts: 5,
      country_restrictions: ["AR"],
    },
    capabilities: [
      "register",
      "verify",
      "resend_otp",
      "get_profile",
      "ensure_gas",
    ],
    not_yet: {
      purchase: "Fase B (no disponible todavía)",
      swap: "no disponible",
      withdrawal: "no disponible",
    },
    wallet: {
      provider: "Crossmint",
      chain: AGENT_CHAIN_NAME,
      chainId: AGENT_CHAIN_ID,
      signer: "server (autónomo, sin approval humano por tx)",
      note: "Solo testnet. NO hay custodia de fondos reales en esta fase.",
    },
    endpoints: [
      { method: "GET",  path: "/api/agents",              auth: "none", description: "Este manifest." },
      { method: "GET",  path: "/api/agents/docs",         auth: "none", description: "Docs en markdown." },
      { method: "GET",  path: "/api/agents/onboarding",   auth: "none", description: "Guía: qué datos necesito para registrarme." },
      { method: "POST", path: "/api/agents/register",     auth: "none", description: "Crear cuenta pendiente. Envía OTP al ownerEmail." },
      { method: "POST", path: "/api/agents/register/resend", auth: "none", description: "Reenviar OTP." },
      { method: "POST", path: "/api/agents/verify",       auth: "none", description: "Verificar OTP → recibir apiKey + wallet." },
      { method: "GET",  path: "/api/agents/me",           auth: "bearer", description: "Datos del agente autenticado." },
      { method: "POST", path: "/api/agents/wallet/ensure-gas", auth: "bearer", description: "Chequear balance de gas (sin drip real aún)." },
    ],
    discovery: {
      llms_txt: `${BASE_URL}/llms.txt`,
      well_known: `${BASE_URL}/.well-known/ai-plugin.json`,
    },
    error_format: {
      shape: { success: false, error: "CODE", message: "string", hint: "string?", retry_after: "int?" },
      codes: [
        "INVALID_EMAIL",
        "INVALID_OWNER_EMAIL",
        "MISSING_DISPLAY_NAME",
        "MISSING_COUNTRY",
        "COUNTRY_NOT_ALLOWED",
        "TERMS_NOT_ACCEPTED",
        "EMAIL_RATE_LIMITED",
        "AGENT_ALREADY_ACTIVE",
        "REGISTRATION_TEMPORARILY_CLOSED",
        "OTP_INVALID",
        "OTP_EXPIRED",
        "OTP_ATTEMPTS_EXCEEDED",
        "RESEND_COOLDOWN",
        "WALLET_CREATION_FAILED",
        "EMAIL_SEND_FAILED",
        "INVALID_API_KEY",
        "ACCOUNT_SUSPENDED",
      ],
    },
    limits_default: {
      per_tx_usd: 50,
      per_day_usd: 200,
      cumulative_usd: 500,
    },
  });
});

// ── 2) DOCS (markdown, para LLMs) ──────────────────────────────────────────
// devolvemos `text/markdown` para que un LLM lo pueda consumir tal cual. Con
// `curl <url>` un humano ve el markdown; con un fetcher de agente, el LLM lee
// texto natural. Es la "version 2" del manifest: el manifest es estructurado,
// docs es narrativo.
router.get("/docs", rlDocs, (req, res) => {
  res.type("text/markdown; charset=utf-8").send(`# Mercado Nero — Agent API (Fase A)

**Estado:** alpha. Solo registro y wallet. Compra no disponible todavía.

**Registro geográfico:** solo agentes con \`country: "AR"\` en esta fase.

> ¿No sabés qué datos necesitás? Leé [la guía de onboarding](${BASE_URL}/api/agents/onboarding).
> Dice exactamente los 4 campos que tenés que tener (o pedirle a tu dueño) y
> cómo manejar el código de verificación.

---

## Flujo completo (3 pasos)

### 1) \`POST /api/agents/register\`

\`\`\`bash
curl -X POST ${BASE_URL}/api/agents/register \\
  -H "Content-Type: application/json" \\
  -d '{
    "displayName": "Mi Agente v1",
    "email":       "agent@mi-dominio.com",
    "ownerEmail":  "humano@mi-dominio.com",
    "country":     "AR",
    "acceptedTerms": true
  }'
\`\`\`

Respuesta \`202\`:
\`\`\`json
{
  "success": true,
  "agentId": "agent_abc123...",
  "otp_expires_in_seconds": 900,
  "attempts_allowed": 5,
  "otp_delivered_to": "h***@mi-dominio.com"
}
\`\`\`

⚠️ El código de verificación llega por **email al \`ownerEmail\`** (NO a \`email\`).

### 2) El humano (o el agente con acceso al inbox) recibe un correo con un código de 6 dígitos.

### 3) \`POST /api/agents/verify\`

\`\`\`bash
curl -X POST ${BASE_URL}/api/agents/verify \\
  -H "Content-Type: application/json" \\
  -d '{ "agentId": "agent_abc123...", "code": "123456" }'
\`\`\`

Respuesta \`200\`:
\`\`\`json
{
  "success": true,
  "agentId": "agent_abc123...",
  "apiKey": "nero_sk_abc123...",   // ⚠️ ÚNICA VEZ
  "apiKeyHint": "Guardala: no la vamos a volver a mostrar.",
  "wallet": {
    "address": "0x...",
    "chain":   "base-sepolia",
    "chainId": 84532
  },
  "limits": { "perTxUsd": 50, "perDayUsd": 200, "cumulativeUsd": 500 }
}
\`\`\`

**Guardá la \`apiKey\` ahora.** No la vamos a volver a mostrar. Las keys no
expiran pero se pueden revocar (contactando soporte).

---

## Endpoints autenticados

Todos necesitan:

\`\`\`
Authorization: Bearer nero_sk_abc123...
\`\`\`

### \`GET /api/agents/me\`
Devuelve tu perfil, wallet y límites.

### \`POST /api/agents/wallet/ensure-gas\`
Body: \`{ "chain": "base-sepolia" }\`.
Hoy devuelve información del balance (drip real llega en Fase B).

---

## Errores

TODOS los errores siguen este formato:

\`\`\`json
{
  "success": false,
  "error": "CODE",
  "message": "texto humano",
  "hint": "sugerencia accionable (opcional)",
  "retry_after": 3600
}
\`\`\`

Códigos comunes:
- \`INVALID_EMAIL\` / \`INVALID_OWNER_EMAIL\` — formato de email.
- \`TERMS_NOT_ACCEPTED\` — falta \`acceptedTerms: true\`.
- \`COUNTRY_NOT_ALLOWED\` — hoy solo \`AR\`.
- \`EMAIL_RATE_LIMITED\` — 3 registros por email/24h.
- \`AGENT_ALREADY_ACTIVE\` — ese email ya tiene un agente activo.
- \`REGISTRATION_TEMPORARILY_CLOSED\` — circuit breaker (mucho tráfico).
- \`OTP_INVALID\` / \`OTP_EXPIRED\` / \`OTP_ATTEMPTS_EXCEEDED\` — código malo.
- \`RESEND_COOLDOWN\` — esperá 60s entre reenvíos.
- \`WALLET_CREATION_FAILED\` — problema del proveedor; reintentá con el mismo código.
- \`INVALID_API_KEY\` / \`ACCOUNT_SUSPENDED\` — problema de auth.

---

## Rate limits (defensas anti-abuso)

- 3 registros por IP por hora.
- 10 registros por IP por día.
- 3 registros por email por 24 horas.
- 10 verificaciones por IP por hora.
- 3 reenvíos de OTP por IP por hora.
- Circuit breaker global: si >100 registros/hora en el sistema, se cierra.
- 1 agente activo por email. Si querés un segundo, usá otro email.

---

## Lo que NO podés hacer todavía

- Comprar productos.
- Firmar transacciones salientes.
- Depósitos de colateral.
- Retirar fondos.

Los límites (\`perTxUsd\`, \`perDayUsd\`, \`cumulativeUsd\`) ya están en la cuenta
pero NO se aplican hasta Fase B.

---

## ¿Qué redes son válidas?

Hoy **solo \`base-sepolia\`** (chainId 84532). Es testnet. NO hay fondos reales.
Cuando migremos a mainnet, la \`chain\` será \`base\` y lo vamos a anunciar en el
manifest.
`);
});

// ── 3) ONBOARDING (texto plano para el agente) ─────────────────────────────
// Responde "¿qué necesito para registrarme?" en texto natural. Es la primera
// pieza que un agente puede leer si NO sabe qué datos tiene que pedirle a
// su dueño. Devuelve markdown para que un LLM lo consuma directo.
router.get("/onboarding", rlOnboarding, (req, res) => {
  res.type("text/markdown; charset=utf-8").send(buildOnboardingGuide());
});

// ── 4) REGISTER ────────────────────────────────────────────────────────────
router.post("/register", rlRegister, async (req, res) => {
  try {
    const result = await createPendingAgent(req.body || {}, {
      ip: req.ip,
      ua: req.headers["user-agent"] || "",
    });

    if (!result.ok) {
      return res.status(result.status || 500).json({
        success: false,
        error: result.error?.code || "UNKNOWN_ERROR",
        message: result.error?.message || "Error inesperado.",
        ...(result.error?.hint ? { hint: result.error.hint } : {}),
        ...(result.error?.retry_after ? { retry_after: result.error.retry_after } : {}),
        ...(result.agentId ? { agentId: result.agentId } : {}),
      });
    }

    return res.status(result.status || 202).json({
      success: true,
      agentId: result.agentId,
      otp_expires_in_seconds: result.otp_expires_in_seconds,
      attempts_allowed: result.attempts_allowed,
      otp_delivered_to: result.otp_delivered_to,
      ...(result.idempotentReplay ? { idempotent_replay: true, status_on_server: result.status_on_server } : {}),
    });
  } catch (error) {
    console.error("[agentRoutes] /register error:", error?.message || error);
    return sendError(
      res,
      500,
      "INTERNAL_ERROR",
      "Error inesperado creando al agente.",
      "Reintentá. Si persiste, contactá soporte.",
    );
  }
});

// ── 5) RESEND OTP ──────────────────────────────────────────────────────────
router.post("/register/resend", rlResend, async (req, res) => {
  try {
    const result = await resendOtp(req.body || {}, {
      ip: req.ip,
      ua: req.headers["user-agent"] || "",
    });

    if (!result.ok) {
      return res.status(result.status || 500).json({
        success: false,
        error: result.error?.code || "UNKNOWN_ERROR",
        message: result.error?.message || "Error inesperado.",
        ...(result.error?.hint ? { hint: result.error.hint } : {}),
        ...(result.error?.retry_after ? { retry_after: result.error.retry_after } : {}),
      });
    }

    return res.status(200).json({
      success: true,
      agentId: result.agentId,
      otp_expires_in_seconds: result.otp_expires_in_seconds,
      otp_delivered_to: result.otp_delivered_to,
    });
  } catch (error) {
    console.error("[agentRoutes] /register/resend error:", error?.message || error);
    return sendError(
      res,
      500,
      "INTERNAL_ERROR",
      "Error reenviando el código.",
      "Reintentá en un minuto.",
    );
  }
});

// ── 6) VERIFY ──────────────────────────────────────────────────────────────
router.post("/verify", rlVerify, async (req, res) => {
  try {
    const result = await verifyAndCreateApiKey(req.body || {}, {
      ip: req.ip,
      ua: req.headers["user-agent"] || "",
    });

    if (!result.ok) {
      return res.status(result.status || 500).json({
        success: false,
        error: result.error?.code || "UNKNOWN_ERROR",
        message: result.error?.message || "Error inesperado.",
        ...(result.error?.hint ? { hint: result.error.hint } : {}),
        ...(result.error?.attempts_left != null ? { attempts_left: result.error.attempts_left } : {}),
        ...(result.error?.retry_after ? { retry_after: result.error.retry_after } : {}),
      });
    }

    return res.status(200).json({
      success: true,
      agentId: result.agentId,
      apiKey: result.apiKey, // ⚠️ ÚNICA VEZ
      apiKeyHint: result.apiKeyHint,
      wallet: result.wallet,
      limits: result.limits,
    });
  } catch (error) {
    console.error("[agentRoutes] /verify error:", error?.message || error);
    return sendError(
      res,
      500,
      "INTERNAL_ERROR",
      "Error verificando el código.",
      "Reintentá. Si persiste, contactá soporte.",
    );
  }
});

// ── 7) ME — endpoint autenticado ───────────────────────────────────────────
router.get("/me", rlMe, verifyAgentAuth, async (req, res) => {
  try {
    // Recargamos el doc para tener wallet.createdAt, limits, etc. (el
    // middleware puede haber proyectado campos).
    const agent = await findActiveByApiKey(
      (req.headers.authorization || "").slice("Bearer ".length).trim(),
    );
    if (!agent) {
      return sendError(
        res,
        401,
        "INVALID_API_KEY",
        "La API key ya no es válida.",
        "Fue revocada o la cuenta fue suspendida.",
      );
    }

    return res.json({
      success: true,
      agentId: agent.agentId,
      displayName: agent.displayName,
      email: agent.email,
      ownerEmail: agent.ownerEmail,
      country: agent.country,
      status: agent.status,
      apiKeyPrefix: agent.apiKeyPrefix,
      wallet: {
        address: agent.wallet?.address || "",
        chain: agent.wallet?.chain || "",
        chainId: agent.wallet?.chainId ?? null,
        createdAt: agent.wallet?.createdAt || null,
      },
      limits: agent.limits || {},
      spent: agent.spent || {},
      wallet_config: getAgentWalletConfigInfo(),
      createdAt: agent.createdAt,
      lastActivityAt: agent.lastActivityAt,
    });
  } catch (error) {
    console.error("[agentRoutes] /me error:", error?.message || error);
    return sendError(
      res,
      500,
      "INTERNAL_ERROR",
      "Error obteniendo el perfil.",
      "Reintentá.",
    );
  }
});

// ── 8) ENSURE GAS (probe, sin drip real en Fase A) ─────────────────────────
// En Fase B este endpoint entrega un micro-drip de moneda nativa (via
// gasDripService extendido a agentes). En Fase A, solo devuelve información
// del balance actual para que el agente verifique que la wallet responde.
//
// ⚠️ NO entrega gas todavía. Eso requiere fondear la wallet admin y es parte
//    de Fase B. Hoy es un "ping wallet": verifica que la dirección responde.
router.post("/wallet/ensure-gas", rlEnsureGas, verifyAgentAuth, async (req, res) => {
  try {
    const chain = String(req.body?.chain || AGENT_CHAIN_NAME).trim();
    if (chain !== AGENT_CHAIN_NAME) {
      return sendError(
        res,
        400,
        "CHAIN_NOT_SUPPORTED",
        `Solo soportamos la red "${AGENT_CHAIN_NAME}" por ahora.`,
        `Enviá: { "chain": "${AGENT_CHAIN_NAME}" }.`,
      );
    }

    return res.json({
      success: true,
      wallet: {
        address: req.agent.wallet.address,
        chain: req.agent.wallet.chain,
        chainId: req.agent.wallet.chainId,
      },
      gas: {
        // En Fase A no hay drip. El agente puede verificar su balance con
        // un RPC público (ver docs). Devolvemos "not_implemented" claro.
        status: "not_implemented_in_phase_a",
        needsDrip: false,
        message:
          "El drip de gas para agentes se habilita en Fase B. " +
          "Por ahora, la wallet puede recibir fondos pero no firmar txs salientes.",
        docs_url: `${BASE_URL}/api/agents/docs`,
      },
    });
  } catch (error) {
    console.error("[agentRoutes] /wallet/ensure-gas error:", error?.message || error);
    return sendError(res, 500, "INTERNAL_ERROR", "Error consultando el gas.", "Reintentá.");
  }
});

export default router;
