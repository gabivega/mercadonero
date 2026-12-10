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
// FASE B (compras) — APAGADAS por AGENT_PURCHASES_ENABLED (default false):
//   POST /api/agents/orders          → crear orden (503 si flag off)
//   POST /api/agents/orders/pay      → fondear escrow (503 si flag off)
//   GET  /api/agents/orders/:id      → estado (lectura, siempre disponible)
//
// ⚠️ TODOS los errores siguen el formato uniforme:
//   { success: false, error: "CODE", message: "...", hint?: "...", retry_after?: N }
// Ese formato es lo que hace la API "autoexplicativa" para un LLM.
// ════════════════════════════════════════════════════════════════════════════

import express from "express";
import { rateLimit } from "../middleware/rateLimit.js";
// ── AUTENTICACIÓN POR OTP DE ACCIÓN (reemplaza la API key) ──
// El flujo nuevo: el agente pide un OTP al ownerEmail (`/otp/request`) y lo
// manda en cada acción sensible. `verifyAgentOtp(purpose)` consume el OTP e
// inyecta `req.agent`. La vieja API key (verifyAgentAuth) queda fuera del flujo.
import verifyAgentOtp from "../middleware/verifyAgentOtp.js";
import {
  requestAgentOtp,
  OTP_PURPOSE,
} from "../services/agentOtpService.js";
import AgentAccount from "../models/AgentAccount.js";
import {
  createPendingAgent,
  verifyAndCreateApiKey,
  resendOtp,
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
// Fase B: órdenes creadas por agentes (crear / fondear / consultar).
import {
  createAgentOrder,
  fundAgentOrder,
  getAgentOrder,
} from "../services/agentOrderService.js";
// Fase B (camino TRANSFERENCIA BANCARIA): más simple que el escrow crypto.
// Va por un service separado, pero devuelve un ítem compatible con
// getAgentOrder (misma colección Order) para que el GET /orders/:id sirva.
import { createAgentBankTransferOrder } from "../services/agentBankTransferService.js";
// DEMANDA INVERSA: el agente también puede PUBLICAR pedidos de compra (los
// vendedores los ven y ofertan). Reusa el mismo service que el endpoint humano
// `/api/solicitudes`; solo cambia el actor (agentId en vez de userId).
import {
    createAnonAgentSolicitud,
  listAnonAgentSolicitudes,
  getAnonAgentSolicitud,
  closeAnonAgentSolicitud,
} from "../controllers/solicitudController.js";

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

// Anti-abuso de Fase B: un agente puede crear como mucho 20 órdenes por hora.
// El payload inválido NO debe consumir cuota (skipFailed). El drip de gas y el
// tope diario del servicio son la barrera dura contra "chupar gas sin comprar".
const rlOrder = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  message: "Demasiadas órdenes creadas. Esperá antes de reintentar.",
  keyGenerator: (req) => req.agent?.agentId || req.ip,
  skipFailed: true,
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

// Anti-abuso del pedido de OTP de ACCIÓN. El tope duro por agentId (3 cada 15
// min) vive en el service; acá ponemos un límite por IP para el caso de un
// script que rota agentId (no puede, porque solo hay agentes activos suyos).
// skipFailed: un agentId inválido no debe consumir la cuota de IP legítima.
const rlActionOtp = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.AGENT_ACTION_OTP_RATE_PER_IP || 10),
  message: "Demasiados pedidos de código desde tu IP. Esperá unos minutos.",
  keyGenerator: (req) => req.ip,
  skipFailed: true,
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
        version: "0.2.0-alpha",
    // La etapa es explícita para que un LLM no interprete el 503 de compras
    // como un error transitorio y se ponga a reintentar.
    phase: "A: registration + wallet + READ-ONLY catalog (buying not enabled)",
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
      // ⚠️ CONSULTA DE CATÁLOGO = la ÚNICA capacidad de negocio de esta etapa.
      // Son lecturas PÚBLICAS de /api/product/*: no requieren API key ni OTP.
      "browse_catalog",
      // DEMANDA INVERSA: el agente publica un PEDIDO de compra y los vendedores
      // le ofrecen productos. No mueve plata: es como pedir una cotización.
      "create_purchase_request",
      "get_purchase_requests",
      ...(AGENT_TRANSFER_PURCHASES_ENABLED ? ["create_bank_transfer_order", "get_order"] : []),
    ],
    not_yet: {
      // El código del flujo de compra existe, pero queda APAGADO por decisión
      // de negocio: se retoma POSTERIOR AL LANZAMIENTO (ver PENDIENTES_FINAL.TXT).
      purchase: "crear órdenes de compra (transferencia o cripto): no disponible todavía",
      purchase_crypto: "pago con cripto/escrow: no disponible todavía",
      swap: "no disponible",
      withdrawal: "no disponible",
    },
    // ── CATÁLOGO: lo que un agente PUEDE hacer hoy ──
    // Lecturas públicas: NO necesitan API key ni OTP. Es el núcleo de esta
    // etapa, así que va explicado para que el agente no busque un endpoint de
    // compra que no va a encontrar.
    catalog: {
      auth: "none",
      note: "Público. No hace falta registrarse para consultar productos y precios.",
      endpoints: {
        list: `${BASE_URL}/api/product/products?limit=20&page=1`,
        detail: `${BASE_URL}/api/product/{idOrSlug}`,
        categories: `${BASE_URL}/api/product/categories`,
      },
      list_filters: [
        "search",
        "category",
        "subCategory",
        "brand",
        "minPrice",
        "maxPrice",
        "condition",
        "sort",
        "page",
        "limit",
      ],
      max_limit: 200,
      product_url_pattern: `${BASE_URL}/producto/{slug}`,
    },
    // ── CÓMO SE COMPRA (explicado para un LLM) ──
    // El agente crea la orden y su OWNER HUMANO paga por transferencia
    // bancaria. Mientras tanto, la plataforma retiene el 100% del monto como
    // colateral del vendedor: la compra está totalmente protegida.
    purchasing: AGENT_TRANSFER_PURCHASES_ENABLED
      ? {
          method: "bank_transfer",
          who_pays: "the human owner (the email that received the OTP)",
          summary:
            "You create the order. We return the seller's bank account and the exact amount. " +
            "Your owner transfers that amount from their bank. Then the payment is marked in the platform.",
          deadline_minutes: 60,
          deadline_note:
            "The order freezes the seller's guarantee. If the transfer is not done in time, the order expires and the guarantee is released.",
          protection:
            "The seller has 100% of the order amount locked as collateral. If they don't deliver, the platform can execute the collateral and refund the buyer.",
          endpoints: {
            create: `${BASE_URL}/api/agents/orders/bank-transfer`,
            get: `${BASE_URL}/api/agents/orders/{orderId}`,
          },
          create_body_example: {
            productId: "<24-hex ObjectId>",
            quantity: 1,
            buyer: {
              fullName: "Nombre Apellido",
              dni: "30123456",
              email: "comprador@mail.com",
              phone: "+5491123456789",
              address: {
                street: "Av. Corrientes",
                number: "1234",
                city: "Ciudad Autónoma de Buenos Aires",
                province: "Ciudad Autónoma de Buenos Aires",
                postalCode: "1043",
              },
            },
          },
        }
      : {
          method: "bank_transfer",
          status: "not_enabled_yet",
          reason:
            "La compra por agentes se habilita DESPUÉS del lanzamiento. Esta etapa es de consulta: leé el bloque `catalog`.",
        },
        // ── PEDIDOS DE COMPRA (demanda inversa) ──
    // Si no encontrás el producto exacto en el catálogo, publicá un PEDIDO con
    // lo que buscás: los vendedores habilitados te ofrecerán productos. No mueve
    // plata (es una cotización); para comprar elegís una oferta y seguís el
    // flujo de compra normal. El contacto del humano es obligatorio.
        purchase_requests: {
      auth: "none",
      summary:
        "Publicá un pedido de lo que buscás comprar. Los vendedores te ofrecen productos; vos elegís. SIN registro, SIN OTP, SIN wallet.",
      endpoints: {
        create: `${BASE_URL}/api/agents/solicitudes`,
        mine: `${BASE_URL}/api/agents/solicitudes?token=<accessToken>`,
        mine_by_email: `${BASE_URL}/api/agents/solicitudes?email=<email_de_contacto>`,
        detail: `${BASE_URL}/api/agents/solicitudes/{id}?token=<accessToken>`,
        close: `${BASE_URL}/api/agents/solicitudes/{id}/close`,
      },
      create_body_example: {
        title: "Notebook Ryzen 5 16GB para diseño",
        description:
          "Busco una notebook usada en buen estado, Ryzen 5, mínimo 16GB de RAM, batería funcional.",
        category: "computacion",
        quantity: 1,
        budget: { min: 500000, max: 900000, currency: "ARS" },
        delivery: { mode: "shipping", city: "Rosario", province: "Santa Fe" },
        contact: {
          fullName: "Nombre del humano",
          email: "comprador@mail.com",
          phone: "+5491123456789",
        },
      },
      response_example: {
        success: true,
        solicitud: { id: "...", code: "A1B2C3", status: "open", offersCount: 0 },
        accessToken: "f3a1… (64 hex) — GUARDALO, no se vuelve a mostrar",
      },
      rules: [
        "NO requiere OTP ni cuenta: es un pedido, no una compra.",
        "contact: al menos email o teléfono del humano (obligatorio).",
        "title 8-120 caracteres, description 20-3000 caracteres.",
        "Guardá el accessToken: es la única forma de ver las ofertas de tu pedido.",
        "El pedido NO crea una compra: es una solicitud de ofertas.",
      ],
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
      // Camino de compra recomendado (transferencia). Solo visible si está ON.
      ...(AGENT_TRANSFER_PURCHASES_ENABLED
        ? [
            { method: "POST", path: "/api/agents/orders/bank-transfer", auth: "bearer", description: "Crear orden por transferencia. Devuelve datos bancarios del vendedor + monto + plazo (60 min)." },
            { method: "GET",  path: "/api/agents/orders/:orderId",      auth: "bearer", description: "Consultar estado de una orden." },
          ]
        : []),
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

**Estado:** alpha. Registro, wallet y **consulta del catálogo**.

> ⚠️ **Esta etapa es de SOLO LECTURA.** Un agente puede registrarse, tener su
> wallet y consultar productos/precios. **No puede crear órdenes ni pagar.** Los
> endpoints de compra responden \`503 FEATURE_DISABLED\` a propósito: las compras
> por agentes se habilitan después del lanzamiento y se anunciarán en
> \`GET /api/agents\`.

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

## Consultar el catálogo (lo que SÍ podés hacer hoy)

Son lecturas **públicas**: NO necesitan API key ni OTP. Podés consultarlas
incluso antes de registrarte.

\`\`\`bash
# Listado paginado (+ filtros opcionales)
curl "${BASE_URL}/api/product/products?limit=20&page=1&search=notebook"

# Ficha de un producto (por id o slug)
curl "${BASE_URL}/api/product/<id-o-slug>"

# Categorías que HOY tienen productos publicados
curl "${BASE_URL}/api/product/categories"
\`\`\`

Filtros de \`/api/product/products\`: \`search\`, \`category\`, \`subCategory\`,
\`brand\`, \`minPrice\`, \`maxPrice\`, \`condition\`, \`sort\`, \`page\`, \`limit\` (máx. 200).

Cada producto trae \`name\`, \`price\`, \`currency\`, \`stock\`, \`condition\`, \`images\`
y la tienda. El link público es \`${BASE_URL}/producto/<slug>\`.

---

## Comprar: pago por TRANSFERENCIA BANCARIA

${AGENT_TRANSFER_PURCHASES_ENABLED ? `La compra es simple y la paga tu **owner humano** (el email que recibió
el OTP) desde su banco. Vos creás la orden; nosotros te damos los datos para
transferir.

### Cómo funciona (paso a paso)

1. \`POST /api/agents/orders/bank-transfer\` con \`productId\`, \`quantity\` y
   los datos del comprador (\`buyer\`).
2. La respuesta trae:
   - \`bankAccount\` → CBU/CVU, alias, titular, banco y CUIT del **vendedor**.
   - \`amount.totalArs\` → el monto EXACTO a transferir (en pesos).
   - \`payment.deadline\` y \`payment.minutesToPay\` → hasta cuándo pagar (**60 min**).
   - \`protection.collateralUsd\` → la garantía que respalda tu compra.
3. Le pasás esos datos a tu owner. El owner **transfiere el monto exacto** al CBU
   del vendedor y **marca el pago** en la plataforma.
4. \`GET /api/agents/orders/{orderId}\` para ver el estado.

### ¿Por qué es seguro? (protección del comprador)

El vendedor tiene **bloqueado el 100% del monto de tu orden como colateral**
(garantía on-chain). Si no entrega el producto, la plataforma puede **ejecutar
la garantía y devolverte el dinero**. Por eso tu compra está **totalmente
protegida** aunque el pago sea a un CBU.

### ⚠️ El plazo es real

La orden **congela saldo de garantía del vendedor**. Si el owner no transfiere en
los **60 minutos**, la orden **expira automáticamente** y la garantía se libera.
No dejes una orden abierta sin intención de pagar: le bloqueás la garantía al
vendedor.

\`\`\`bash
curl -X POST ${BASE_URL}/api/agents/orders/bank-transfer \\
  -H "Authorization: Bearer nero_sk_..." \\
  -H "Content-Type: application/json" \\
  -d '{
    "productId": "<24-hex ObjectId>",
    "quantity": 1,
    "buyer": {
      "fullName": "Nombre Apellido",
      "dni": "30123456",
      "email": "comprador@mail.com",
      "phone": "+5491123456789",
      "address": {
        "street": "Av. Corrientes",
        "number": "1234",
        "city": "Ciudad Autónoma de Buenos Aires",
        "province": "Ciudad Autónoma de Buenos Aires",
        "postalCode": "1043"
      }
    }
  }'
\`\`\`

> El comprador debe ser argentino: provincia válida (una de las 24), CP de 4
> dígitos, DNI de 7-8 dígitos y teléfono. Es la misma validación del checkout
> humano.` : `La compra por transferencia todavía **no está habilitada**. Se va a
anunciar en este manifest cuando lo esté.`}

---

## Lo que NO podés hacer todavía

- Pagar con cripto/escrow (solo transferencia, cuando esté habilitada).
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

// ═══ 3.5) PEDIR OTP DE ACCIÓN ═══════════════════════════════════════════════
// Emite un OTP al ownerEmail del agente para autorizar UNA acción concreta.
// Reemplaza a la API key: el agente no guarda credenciales; pide un código
// cada vez que quiere operar (crear orden, leer orden).
//
// Body: { agentId, purpose }  purpose ∈ { "create_order", "read_order" }
router.post("/otp/request", rlActionOtp, async (req, res) => {
  try {
    const { agentId, purpose } = req.body || {};
    const result = await requestAgentOtp({
      agentId: String(agentId || "").trim(),
      purpose: String(purpose || "").trim(),
      ctx: { ip: req.ip, ua: req.headers["user-agent"] || "" },
    });

    if (!result.ok) {
      const err = result.error || {};
      return sendError(
        res,
        result.status || 400,
        err.code || "OTP_REQUEST_FAILED",
        err.message || "No se pudo emitir el código.",
        err.hint,
        err.retry_after,
      );
    }

    return res.status(200).json({
      success: true,
      purpose: String(purpose || "").trim(),
      otp_expires_in_seconds: result.expiresInSeconds,
      attempts_allowed: result.attemptsAllowed,
      otp_delivered_to: result.deliveredTo,
      next:
        "Pasá este código en el body ('otp') del endpoint de la acción que querés autorizar.",
    });
  } catch (error) {
    console.error("[agentRoutes] /otp/request error:", error?.message || error);
    return sendError(
      res,
      500,
      "INTERNAL_ERROR",
      "Error emitiendo el código de acción.",
      "Reintentá. Si persiste, contactá soporte.",
    );
  }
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
      authMode: result.authMode,
      otpRequestEndpoint: result.otpRequestEndpoint,
      wallet: result.wallet,
      limits: result.limits,
      message: result.message,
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
router.get("/me", rlMe, verifyAgentOtp(OTP_PURPOSE.READ_ORDER), async (req, res) => {
  try {
    // Recargamos el doc por agentId para tener wallet.createdAt, limits, spent,
    // createdAt (el middleware sólo inyecta los campos operativos).
    const agent = await AgentAccount.findOne({ agentId: req.agent.agentId }).lean();
    if (!agent) {
      return sendError(
        res,
        404,
        "AGENT_NOT_FOUND",
        "El agente no existe.",
        "Fue eliminado o la cuenta fue suspendida.",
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
router.post("/wallet/ensure-gas", rlEnsureGas, verifyAgentOtp(OTP_PURPOSE.READ_ORDER), async (req, res) => {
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

// ════════════════════════════════════════════════════════════════════════════
// FASE B — ÓRDENES (comprar 1 producto = 1 orden)
// ────────────────────────────────────────────────────────────────────────────
// El agente debe estar VERIFICADO (apiKey). El flujo es:
//   1) POST /api/agents/orders        → crea orden pending_payment (datos del
//                                       comprador argentinos obligatorios).
//   2) POST /api/agents/orders/pay    → drip de gas + firma escrow (server).
//   3) GET  /api/agents/orders/:id    → estado.
// El drip de gas va en /pay (NO en /orders): un bot sin intención de comprar
// no puede consumirnos gas.
// ════════════════════════════════════════════════════════════════════════════

const AGENT_PURCHASES_ENABLED = process.env.AGENT_PURCHASES_ENABLED === "true";
const requireAgentPurchases = (req, res, next) => {
  if (!AGENT_PURCHASES_ENABLED) {
    return sendError(
      res,
      503,
      "FEATURE_DISABLED",
      "La compra por agentes todavía no está habilitada.",
      "El flujo de compras de agentes está en desarrollo. Consultá /api/agents para novedades.",
    );
  }
  next();
};

// ── TRANSFERENCIA BANCARIA: flag SEPARADO ─────────────────────────────────
// El camino por transferencia es independiente del escrow crypto: se puede
// prender sin abrir la compra crypto (que todavía no está probada end-to-end).
// Con AGENT_TRANSFER_PURCHASES_ENABLED=true, los agentes pueden crear órdenes
// que su owner humano paga desde el home banking, protegidas por colateral.
const AGENT_TRANSFER_PURCHASES_ENABLED =
  process.env.AGENT_TRANSFER_PURCHASES_ENABLED === "true";
const requireAgentTransferPurchases = (req, res, next) => {
  if (!AGENT_TRANSFER_PURCHASES_ENABLED) {
    return sendError(
      res,
      503,
      "FEATURE_DISABLED",
      "La compra por transferencia bancaria para agentes todavía no está habilitada.",
      "Consultá /api/agents para novedades.",
    );
  }
  next();
};

// 9) CREAR ORDEN (camino TRANSFERENCIA BANCARIA — recomendado)
//
// ⚠️ ORDEN DE RUTAS: Express matchea por orden de registro. Esta ruta es más
// específica que POST /orders (crypto), pero como los paths son distintos
// ("/orders/bank-transfer" vs "/orders") no hay colisión real. Igual la
// dejamos ARRIBA de la crypto para que leer el archivo siga el camino
// recomendado: transferencia primero, escrow crypto (apagado) después.
//
// Flujo:
//   1) El agente llama acá con el producto + datos del comprador argentino.
//   2) El backend congela el colateral del vendedor (100% del monto) y crea la
//      Order en `pending_payment` con 60 min para pagar.
//   3) La respuesta trae { bankAccount, amount, payment.deadline } → el agente
//      se lo pasa a su owner, que transfiere el monto exacto.
//   4) El pago se marca igual que en una orden humana por transferencia.
router.post(
  "/orders/bank-transfer",
  requireAgentTransferPurchases,
  rlOrder,
  verifyAgentOtp(OTP_PURPOSE.CREATE_ORDER),
  async (req, res) => {
    try {
      const { productId, quantity = 1, buyer } = req.body || {};
      const result = await createAgentBankTransferOrder({
        agent: req.agent,
        productId,
        quantity,
        buyerRaw: buyer,
      });
      if (!result.ok) {
        const status =
          result.code === "PRODUCT_NOT_FOUND"
            ? 404
            : result.code === "PRODUCT_NOT_AVAILABLE"
              ? 409
              : result.code === "PAYMENT_METHOD_NOT_ACCEPTED"
                ? 409
                : result.code === "INSUFFICIENT_STOCK"
                  ? 409
                  : result.code === "SELLER_COLLATERAL_INSUFFICIENT"
                    ? 503
                    : result.code === "USD_RATE_UNAVAILABLE"
                      ? 503
                      : result.code === "SELLER_BANK_ACCOUNT_MISSING"
                        ? 503
                        : result.code === "COLLATERAL_LOCK_FAILED"
                          ? 503
                          : 400;
        return sendError(res, status, result.code, result.hint);
      }
      return res.status(201).json({ success: true, ...result.order });
    } catch (error) {
      console.error("[agentRoutes] POST /orders/bank-transfer error:", error?.message || error);
      return sendError(res, 500, "INTERNAL_ERROR", "Error creando la orden por transferencia.");
    }
  },
);

// 9-bis) CREAR ORDEN (camino ESCROW CRYPTO — APAGADO por defecto)
router.post("/orders", requireAgentPurchases, rlOrder, verifyAgentOtp(OTP_PURPOSE.CREATE_ORDER), async (req, res) => {
  try {
    const { productId, quantity = 1, buyer, chain } = req.body || {};
    const result = await createAgentOrder({
      agent: req.agent,
      productId,
      quantity,
      buyerRaw: buyer,
      chain,
    });
    if (!result.ok) {
      const status =
        result.code === "PRODUCT_NOT_FOUND" || result.code === "ORDER_NOT_FOUND"
          ? 404
          : result.code === "PRODUCT_NOT_AVAILABLE"
            ? 409
            : result.code === "USD_RATE_UNAVAILABLE"
              ? 503
              : 400;
      return sendError(res, status, result.code, result.hint);
    }
    return res.status(201).json({ success: true, ...result.order });
  } catch (error) {
    console.error("[agentRoutes] POST /orders error:", error?.message || error);
    return sendError(res, 500, "INTERNAL_ERROR", "Error creando la orden.");
  }
});

// 10) PAGAR / FONDEAR ORDEN (drip de gas + firma escrow)
router.post("/orders/pay", requireAgentPurchases, rlOrder, verifyAgentOtp(OTP_PURPOSE.CREATE_ORDER), async (req, res) => {
  try {
    const { orderId } = req.body || {};
    const result = await fundAgentOrder({ agent: req.agent, orderId });
    if (!result.ok) {
      const status =
        result.code === "ORDER_NOT_FOUND"
          ? 404
          : result.code === "FORBIDDEN"
            ? 403
            : result.code === "GAS_DRIP_FAILED"
              ? 429
              : 400;
      return sendError(res, status, result.code, result.hint);
    }
    return res.json({ success: true, ...result.order });
  } catch (error) {
    console.error("[agentRoutes] POST /orders/pay error:", error?.message || error);
    return sendError(res, 500, "INTERNAL_ERROR", "Error fondeando la orden.");
  }
});

// 11) CONSULTAR ORDEN
router.get("/orders/:orderId", verifyAgentOtp(OTP_PURPOSE.READ_ORDER), async (req, res) => {
  try {
    const result = await getAgentOrder({
      agent: req.agent,
      orderId: req.params.orderId,
    });
    if (!result.ok) {
      return sendError(res, 404, "ORDER_NOT_FOUND", result.message);
    }
    return res.json({ success: true, ...result.order });
  } catch (error) {
        console.error("[agentRoutes] GET /orders/:id error:", error?.message || error);
    return sendError(res, 500, "INTERNAL_ERROR", "Error consultando la orden.");
  }
});

// ════════════════════════════════════════════════════════════════════════════
// DEMANDA INVERSA (SOLICITUDES) — el agente PUBLICA un pedido de compra
// ────────────────────────────────────────────────────────────────────────────
// Un agente no "navega" y compra al azar: sabe exactamente qué necesita su
// humano. Esta feature le permite publicar un pedido con los requisitos y que
// los vendedores habilitados se postulen ofreciendo un producto.
//
// ⚠️ El contacto (email o teléfono del humano) es OBLIGATORIO: sin eso ningún
// vendedor puede cerrar la venta y el pedido no sirve. El service lo valida y
// el controller lo exige con un error explícito.
//
// La lectura de sus pedidos usa el OTP de "leer orden": es una lectura, no
// mueve plata ni bloquea colateral.
// ════════════════════════════════════════════════════════════════════════════

// ════════════════════════════════════════════════════════════════════════════
// DEMANDA INVERSA — PEDIDOS DE COMPRA (SIN OTP, SIN CUENTA)
// ────────────────────────────────────────────────────────────────────────────
// DECISIÓN DE PRODUCTO: publicar un pedido NO mueve plata (elegir una oferta
// no crea una orden; la compra es el checkout normal con colateral/escrow). Por
// eso NO se pide OTP acá: el agente publica con el `contact` del humano y
// recibe un `accessToken` para consultar su pedido.
//
// El OTP se pide donde SÍ importa: al concretar (`/orders/*`).
// Ver AGENTS.md §7d.
//
// ⚠️ `agentId` en estos pedidos es AUTODECLARACIÓN: desde HTTP no se puede
// distinguir un agente de una persona con curl. Sirve para métricas, no como
// control. El control real es el rate limit por IP (`rlOrder`).

// CREAR PEDIDO (público). Body:
// { title, description, category?, budget?, quantity?, delivery?, deadline?,
//   specifications?, images?, contact: { fullName?, email?, phone? } }
// contact: al menos email o phone. Devuelve { solicitud, accessToken }.
router.post("/solicitudes", rlOrder, createAnonAgentSolicitud);

// MIS PEDIDOS (por token o por email de contacto).
router.get("/solicitudes", rlMe, listAnonAgentSolicitudes);

// DETALLE DE UN PEDIDO PROPIO CON LAS OFERTAS: ?token=<accessToken>
router.get("/solicitudes/:id", rlMe, getAnonAgentSolicitud);

// CERRAR UN PEDIDO PROPIO. Body: { token, reason? }
router.post("/solicitudes/:id/close", rlActionOtp, closeAnonAgentSolicitud);

export default router;
