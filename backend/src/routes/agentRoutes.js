// backend/src/routes/agentRoutes.js
//
// ════════════════════════════════════════════════════════════════════════════
// RUTAS: AGENT API (Fase A — registro y wallet)
// ────────────────────────────────────────────────────────────────────────────
// Público. NO pasa por verifyAuth (Supabase). El agente se autentica por OTP
// de acción (verifyAgentOtp: agentId + otp). ⚠️ NO hay API key de larga vida
// (el viejo verifyAgentAuth quedó sin uso). Los endpoints que no requieren auth
// (manifest, docs, register, verify, resend, otp/request, solicitudes públicas)
// usan rateLimit por IP.
//
// ENDPOINTS:
//   GET  /api/agents                → manifest (autodescubrimiento)
//   GET  /api/agents/docs           → documentación markdown
//   GET  /api/agents/onboarding     → guía de onboarding
//   POST /api/agents/register       → crear cuenta pendiente + OTP de registro
//   POST /api/agents/register/resend→ reenviar OTP de registro
//   POST /api/agents/verify         → verificar OTP de registro → cuenta activa
//   POST /api/agents/otp/request    → pedir OTP de acción (read_order/create_order)
//   GET  /api/agents/me             → datos del agente (agentId+otp)
//   POST /api/agents/wallet/ensure-gas → probe de gas (agentId+otp)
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
import {
  createAgentBankTransferOrder,
  quoteAgentShipping,
} from "../services/agentBankTransferService.js";
// AVISO DE PAGO del agente: el owner humano transfirió y se lo dijo al agente.
// El agente avisa acá → la orden pasa a `verifying_payment` y el VENDEDOR
// verifica la plata. No existe en el flujo crypto (el escrow se acredita solo).
import { reportAgentPayment } from "../services/agentPaymentReportService.js";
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

// ── KILL SWITCH: LA ETAPA 2 (REGISTRO + COMPRAS) QUEDÓ APAGADA ─────────────
// ──────────────────────────────────────────────────────────────────────────
// DECISIÓN DE PRODUCTO (2026-12-14): para el lanzamiento la Agent API queda
// en **MODO CONSULTA**. Un agente puede:
//   - descubrir el catálogo (GET /api/product/*, público, sin auth),
//   - leer el discovery (llms.txt, AGENTS.md, ai-plugin.json, manifest, docs),
//   - PUBLICAR un pedido de compra (solicitudes, sin OTP) y ver sus ofertas.
// NO puede registrar cuenta, ni pedir OTP, ni crear/pagar órdenes.
//
// POR QUÉ: el flujo de compra del agente (transferencia bancaria) ya andaba
// end-to-end, pero dejaba vivos huecos de consistencia (p.ej. un vendedor
// calificando una orden de agente con `buyer: null` tiraba TypeError → 500 en
// /api/review). Se apaga la etapa 2 hasta poder probaba con tiempo.
//
// ⚠️ CÓMO FUNCIONA: este es un interruptor MAESTRO, no un flag por .env.
// Prendido (`isAgentStage2Paused() === true`) fuerzan OFF los dos flags de
// Fases B: aunque el .env del server tenga
// `AGENT_TRANSFER_PURCHASES_ENABLED=true` (HOY lo tiene), la compra NO se
// habilita. Es a propósito: el .env no viaja con el deploy y no queremos que
// un flag viejo residual reabra la compra por accidente.
// Para retomar la etapa 2 (con tiempo para las pruebas): cambiar
// `AGENT_STAGE2_PAUSED` a false (o setear AGENT_STAGE2_UNPAUSE=true en el .env).
const AGENT_STAGE2_PAUSED =
  process.env.AGENT_STAGE2_UNPAUSE === "true" ? false : true;

// Flags reales efectivos = los del .env Y el kill switch. Si la etapa 2 está
// pausada, ambos quedan en false sin importar el .env.
const AGENT_PURCHASES_ENABLED =
  !AGENT_STAGE2_PAUSED && process.env.AGENT_PURCHASES_ENABLED === "true";
const AGENT_TRANSFER_PURCHASES_ENABLED =
  !AGENT_STAGE2_PAUSED &&
  process.env.AGENT_TRANSFER_PURCHASES_ENABLED === "true";

// El REGISTRO también se pausa con la etapa 2: sin compras, una cuenta de
// agente no sirve para nada (y abrir registro invita a que un LLM se registre
// solo, cree que puede comprar, y choque con el 503). El gate global para
// "cualquier cosa que cree estado o pida OTP" se aplica abajo con
// `requireStage2`. La CONSULTA (catálogo, discovery, solicitudes públicas) NO
// pasa por este gate.
// ⚠️ SE DECLARAN ACÁ ARRIBA, antes del handler GET "/" (manifest), porque el
// manifest las usa para decidir qué endpoints publicar. En ESM los `const`
// tienen Temporal Dead Zone: si se usan ANTES de su declaración, el handler
// tira `ReferenceError` en RUNTIME y `GET /api/agents` devuelve 500. Ese es el
// PRIMER endpoint que consulta todo agente: un 500 ahí = "el sitio está roto".
// Bug real corregido 2026-12: NO mover estas declaraciones más abajo.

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

/**
 * Gate de la ETAPA 2 (registro + compras): mientras `AGENT_STAGE2_PAUSED` esté
 * activo, cualquier endpoint que CREE estado o pida OTP responde 503 con un
 * mensaje explícito — para que un LLM lo lea como "esta etapa no está", no como
 * "error transitorio, reintente". La consulta (catálogo, discovery, solicitudes
 * públicas) NO pasa por acá.
 */
function requireStage2(req, res, next) {
  if (AGENT_STAGE2_PAUSED) {
    return sendError(
      res,
      503,
      "STAGE2_PAUSED",
      "El registro y las compras de agentes están temporalmente en pausa.",
      "Por ahora la Agent API es de SOLO CONSULTA: catálogo (GET /api/product/*), discovery (/llms.txt, /AGENTS.md) y pedidos de compra (POST /api/agents/solicitudes). Consultá GET /api/agents para ver qué está disponible hoy.",
    );
  }
  next();
}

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
    phase: AGENT_STAGE2_PAUSED
      ? "CONSULTA: catálogo público + pedidos de compra (demanda inversa). Registro/compra de agentes EN PAUSA (503 STAGE2_PAUSED)."
      : AGENT_TRANSFER_PURCHASES_ENABLED
        ? "A+B: registration + catalog + purchase requests + BANK TRANSFER purchases"
        : "A: registration + READ-ONLY catalog + purchase requests (buying not enabled)",
    stage2_paused: AGENT_STAGE2_PAUSED,
    spec: `${BASE_URL}/api/agents`,
    docs_url: `${BASE_URL}/api/agents/docs`,
    // ── AUTENTICACIÓN REAL ──
    // ⚠️ NO hay API key de larga vida. Cada acción sensible (ej. leer el
    // perfil) se autoriza con un OTP de 6 dígitos enviado al `ownerEmail`.
    // Esto DEBE coincidir exactamente con lo que hacen los endpoints: antes
    // el manifest prometía `Authorization: Bearer nero_sk_...` y ningún
    // endpoint lo aceptaba → el agente fallaba y concluía que el sitio estaba
    // roto. Corregido 2026-12.
        auth: AGENT_STAGE2_PAUSED
      ? {
          type: "none_for_consultation",
          mode: "Modo CONSULTA: el catálogo y los pedidos de compra son públicos (sin registro, sin OTP). El registro y las compras de agentes están EN PAUSA (503 STAGE2_PAUSED).",
          note: "No necesitás registrarte para consultar el catálogo ni publicar un pedido. Ver `capabilities`.",
        }
      : {
          type: "otp_per_action",
          mode: "OTP de 6 dígitos al ownerEmail, por acción (NO API key, NO Supabase JWT)",
          request_otp: `POST ${BASE_URL}/api/agents/otp/request  { agentId, purpose }`,
          use_otp: "Enviá { agentId, otp } en el body (POST) o en el query (GET) del endpoint de la acción.",
          purposes: [...new Set(Object.values(OTP_PURPOSE))],
          otp_ttl_minutes: 5,
          otp_max_attempts: 5,
          note: "No guardes credenciales: cada acción pide su código. El OTP vive 5 min y es single-use.",
          payment_report_note: "El aviso de pago (POST /api/agents/orders/{orderId}/payment-reported) NO pide un purpose nuevo: reutiliza el OTP create_order de la misma compra. Pedi un OTP con purpose create_order y usalo en ese endpoint.",
        },
    registration: AGENT_STAGE2_PAUSED
      ? {
          status: "paused",
          endpoint: `${BASE_URL}/api/agents/register`,
          http_today: "503 STAGE2_PAUSED",
          note: "El registro de agentes está temporalmente en pausa. No es un error transitorio: se reanuda más adelante y se anuncia acá.",
        }
      : {
          endpoint: `${BASE_URL}/api/agents/register`,
          method: "POST",
          flow: ["register", "receive_email_code_at_ownerEmail", "verify", "account_active"],
          otp_ttl_minutes: 15,
          otp_max_attempts: 5,
          country_restrictions: ["AR"],
          // /verify NO emite API key (auth por OTP de acción) ni wallet.
          issues: "cuenta activa (sin API key, sin wallet)",
        },
        capabilities: [
      // ⚠️ CONSULTA DE CATÁLOGO = la capacidad de negocio de esta etapa.
      // Son lecturas PÚBLICAS de /api/product/*: no requieren API key ni OTP.
      "browse_catalog",
      // DEMANDA INVERSA: el agente publica un PEDIDO de compra y los vendedores
      // le ofrecen productos. No mueve plata: es como pedir una cotización.
      "create_purchase_request",
      "get_purchase_requests",
      // Registro/compra: solo si la etapa 2 NO está pausada.
      ...(AGENT_STAGE2_PAUSED
        ? []
        : ["register", "verify", "resend_otp", "get_profile", "ensure_gas"]),
      ...(AGENT_TRANSFER_PURCHASES_ENABLED ? ["create_bank_transfer_order", "get_order"] : []),
    ],
        // ── LO QUE TODAVÍA NO ESTÁ ──
    // Honesto y accionable: dice qué NO se puede, CÓMO falla hoy (503), y qué
    // va a llegar. No prometemos fechas; sí decimos que los endpoints EXISTEN
    // y responden 503 FEATURE_DISABLED, para que el LLM no lo lea como "no hay
    // nada" ni como "error transitorio, reintentemos".
        not_yet: {
      // Se arma segun el flag: si la transferencia ya esta ON, NO debe decir "disabled"
      // (antes era estatico y contradecia la seccion `purchasing`, que si respeta el flag).
      registration: AGENT_STAGE2_PAUSED
        ? {
            status: "paused",
            http_today: "503 STAGE2_PAUSED",
            endpoints: [
              "POST /api/agents/register",
              "POST /api/agents/register/resend",
              "POST /api/agents/verify",
            ],
            coming: "El registro de agentes se reanuda más adelante.",
          }
        : { status: "enabled" },
      creates_orders: AGENT_STAGE2_PAUSED
        ? {
            status: "paused",
            http_today: "503 STAGE2_PAUSED",
            endpoints: [
              "POST /api/agents/orders/bank-transfer",
              "POST /api/agents/orders",
              "POST /api/agents/orders/pay",
              "POST /api/agents/shipping-quote",
              "GET  /api/agents/orders/{orderId}",
            ],
            coming: "La compra asistida (vos creás la orden, tu owner paga) se reanuda más adelante. Por ahora: catálogo + pedidos.",
          }
        : AGENT_TRANSFER_PURCHASES_ENABLED
          ? {
              status: "bank_transfer_enabled",
              http_today: "200 (bank-transfer habilitado)",
              endpoints: ["POST /api/agents/orders/bank-transfer"],
              coming: "La compra CRYPTO (escrow, POST /api/agents/orders) sigue apagada; la de transferencia ya funciona.",
            }
          : {
              status: "disabled",
              http_today: "503 FEATURE_DISABLED",
              endpoints: [
                "POST /api/agents/orders/bank-transfer",
                "POST /api/agents/orders",
                "POST /api/agents/orders/pay",
              ],
              coming: "Compra asistida: vos creas la orden, tu owner humano la paga (transferencia). Protegida por el colateral del vendedor.",
            },
      crypto_payment: {
        status: "disabled",
        coming: `Pago con USDC/escrow firmado por el agente (autonomo). Es el paso siguiente, en ${AGENT_CHAIN_NAME}.`,
      },
      swap: { status: "disabled", coming: "Sin planes." },
      withdrawal: { status: "disabled", coming: "Sin planes." },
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
        purchasing: AGENT_STAGE2_PAUSED
      ? {
          method: "bank_transfer",
          status: "paused",
          reason:
            "Las compras de agentes están temporalmente en pausa (503 STAGE2_PAUSED). Esta etapa es de CONSULTA: leé los bloques `catalog` y `purchase_requests`.",
          what_you_can_do_today: [
            "Consultar el catálogo público (GET /api/product/*).",
            "Publicar un pedido de compra (POST /api/agents/solicitudes) y recibir ofertas de vendedores.",
          ],
        }
      : AGENT_TRANSFER_PURCHASES_ENABLED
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
            // AVISO DE PAGO: el owner transfirió y el agente lo reporta.
            // Sin esto el ciclo queda cortado del lado del vendedor.
            report_payment: `POST ${BASE_URL}/api/agents/orders/{orderId}/payment-reported  { agentId, otp, reference? }`,
            // Público, sin OTP: para preguntarle al owner cómo quiere recibir
            // el pedido ANTES de crear la orden.
            quote_shipping: `${BASE_URL}/api/agents/shipping-quote`,
          },
          after_payment:
            "WHEN YOUR OWNER SAYS THE TRANSFER IS DONE, call POST /api/agents/orders/{orderId}/payment-reported " +
            "with { agentId, otp, reference } (reference = the transfer id / anything your owner has). " +
            "That moves the order to 'verifying_payment' and notifies the SELLER, who confirms the money arrived. " +
            "It does NOT mark the order as paid. The call is idempotent: calling it twice is safe.",
          delivery_note:
            "ASK YOUR OWNER BEFORE BUYING: home delivery vs pickup at the seller's store. " +
            "Call POST /api/agents/shipping-quote (public, no OTP) with { productId, buyer } to get the " +
            "real home-delivery prices for that postal code. Pickup is always free when the seller offers it. " +
            "Today only HOME DELIVERY prices are quoted; point-of-delivery options are not offered.",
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
      // La nota se deriva de la MISMA red activa que `chain`/`chainId`. Antes
      // decía siempre "Solo testnet" aunque el server corría en `base`
      // (mainnet): un agente leía "sin fondos reales" con chain 8453.
      note: AGENT_CHAIN_ID === 8453 || AGENT_CHAIN_ID === 1
        ? "Mainnet. Las órdenes de agente por transferencia bancaria NO mueven fondos on-chain (solo usan el colateral del vendedor)."
        : "Testnet. NO hay custodia de fondos reales en esta fase.",
    },
        endpoints: [
          { method: "GET",  path: "/api/agents",              auth: "none", description: "Este manifest." },
          { method: "GET",  path: "/api/agents/docs",         auth: "none", description: "Docs en markdown." },
          { method: "GET",  path: "/api/agents/onboarding",   auth: "none", description: "Guía: qué datos necesito para registrarme." },
          // Registro y OTP: solo se publican si la etapa 2 NO está pausada.
          ...(AGENT_STAGE2_PAUSED
            ? []
            : [
                { method: "POST", path: "/api/agents/register",     auth: "none", description: "Crear cuenta pendiente. Envía OTP de registro al ownerEmail." },
                { method: "POST", path: "/api/agents/register/resend", auth: "none", description: "Reenviar OTP de registro." },
                { method: "POST", path: "/api/agents/verify",       auth: "none", description: "Verificar OTP de registro → cuenta activa (SIN apiKey, SIN wallet)." },
                { method: "POST", path: "/api/agents/otp/request",  auth: "none", description: "Pedir OTP de acción (purpose: read_order / create_order)." },
                { method: "GET",  path: "/api/agents/me",           auth: "otp", description: "Datos del agente. Requiere agentId+otp (purpose read_order)." },
                { method: "POST", path: "/api/agents/wallet/ensure-gas", auth: "otp", description: "Chequear estado de gas (sin drip real aún). Requiere agentId+otp." },
              ]),
          // Pedidos de compra (demanda inversa): públicos, con accessToken.
          { method: "POST", path: "/api/agents/solicitudes",  auth: "none", description: "Publicar un PEDIDO de compra. Devuelve accessToken." },
          { method: "GET",  path: "/api/agents/solicitudes",  auth: "token|email", description: "Ver mis pedidos (por accessToken, o por email de contacto = lista liviana, sin ofertas)." },
          { method: "GET",  path: "/api/agents/solicitudes/:id", auth: "token", description: "Detalle de un pedido propio con ofertas (?token=...)." },
          ...(AGENT_STAGE2_PAUSED
            ? []
            : [
                { method: "POST", path: "/api/agents/solicitudes/:id/close", auth: "token", description: "Cerrar un pedido propio (body { token })." },
              ]),
                // Camino de compra (transferencia). Solo se publica si el flag está ON;
          // si está OFF los endpoints EXISTEN pero responden 503 (ver not_yet).
          ...(AGENT_TRANSFER_PURCHASES_ENABLED && !AGENT_STAGE2_PAUSED
            ? [
                { method: "POST", path: "/api/agents/shipping-quote", auth: "none", description: "Cotizar envío a domicilio (público). Preguntá a tu owner cómo quiere recibir el pedido antes de comprar." },
                { method: "POST", path: "/api/agents/orders/bank-transfer", auth: "otp", description: "Crear orden por transferencia. Devuelve datos bancarios del vendedor + monto + plazo (60 min)." },
                { method: "POST", path: "/api/agents/orders/:orderId/payment-reported", auth: "otp", description: "El owner ya transfirió: avisá acá. Pasa la orden a 'verifying_payment' y notifica al vendedor. NO la marca pagada." },
                { method: "GET",  path: "/api/agents/orders/:orderId",      auth: "otp", description: "Consultar estado de una orden." },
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
        "OTP_NOT_REQUESTED",
        "OTP_PURPOSE_MISMATCH",
        "OTP_RATE_LIMITED",
        "AGENT_ID_REQUIRED",
        "OTP_REQUIRED",
        "ACCOUNT_NOT_ACTIVE",
        "RESEND_COOLDOWN",
        "EMAIL_SEND_FAILED",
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
    // El encabezado de los docs debe reflejar el FLAG real (antes decia
    // "todavia NO esta habilitada" aunque AGENT_TRANSFER_PURCHASES_ENABLED ON).
    const purchaseBanner = AGENT_TRANSFER_PURCHASES_ENABLED
      ? "**Estado:** alpha. Registro, **consulta del catalogo**, **pedidos de compra** (demanda inversa) y **COMPRA POR TRANSFERENCIA BANCARIA** (la paga tu owner humano).\n\n>  **Esta etapa SI permite comprar por TRANSFERENCIA.** Un agente puede registrarse, consultar productos/precios, PUBLICAR UN PEDIDO de lo que busca, y **CREAR UNA ORDEN** que paga su owner humano por transferencia (protegida por el colateral del vendedor). La compra **cripto** (escrow) sigue apagada (503 `FEATURE_DISABLED`)." 
      : "**Estado:** alpha. Registro, **consulta del catalogo** y **pedidos de compra** (demanda inversa).\nLa COMPRA (crear ordenes) todavia NO esta habilitada.\n\n>  **Esta etapa NO es de compra.** Un agente puede registrarse, consultar productos/precios y PUBLICAR UN PEDIDO de lo que busca. **No puede crear ordenes ni pagar.** Los endpoints de compra responden `503 FEATURE_DISABLED` a proposito: se habilitan despues del lanzamiento y se anuncian en `GET /api/agents`.";
    res.type("text/markdown; charset=utf-8").send(`# Mercado Nero - Agent API (Fase A)

${purchaseBanner}
**Registro geográfico:** solo agentes con \`country: "AR"\` en esta fase.

> ¿No sabés qué datos necesitás? Leé [la guía de onboarding](${BASE_URL}/api/agents/onboarding).
> Dice exactamente los 4 campos que tenés que tener (o pedirle a tu dueño) y
> cómo manejar el código de verificación.

---

## Autenticación: OTP por acción (NO hay API key)

Esta API **no usa API keys ni tokens de larga vida**. Cada acción sensible
(ej. leer tu perfil) se autoriza con un **OTP de 6 dígitos** que se envía al
\`ownerEmail\` del agente:

1. \`POST /api/agents/otp/request\` con \`{ "agentId": "...", "purpose": "read_order" }\`.
2. Tu owner recibe el código por email.
3. Pasás \`{ "agentId": "...", "otp": "123456" }\` en el body (POST) o en el
   query string (GET) del endpoint que querés usar.

El OTP vive **5 minutos**, es **single-use** y su \`purpose\` lo ata a una acción
(un código pedido para \`read_order\` no sirve para \`create_order\`).

> ¿Por qué así? Un LLM en una sesión de chat no tiene dónde guardar un secreto
> de forma confiable, y un token eterno filtrado es inseguro. El OTP por acción
> es la barrera correcta. El costo: la fricción de leer el mail del owner.

---

## Flujo de registro (3 pasos)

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

Respuesta \`200\` (⚠️ **NO** trae \`apiKey\` ni wallet: la cuenta queda activa y
cada acción futura pide su OTP):
\`\`\`json
{
  "success": true,
  "agentId": "agent_abc123...",
  "authMode": "otp_per_action",
  "otpRequestEndpoint": "POST /api/agents/otp/request",
  "wallet": { "address": "", "chain": "", "chainId": null },
  "limits": { "perTxUsd": 50, "perDayUsd": 200, "cumulativeUsd": 500 },
  "message": "Agente verificado. Se autoriza cada acción con un OTP al ownerEmail."
}
\`\`\`

---

## Endpointer autenticados (OTP por acción)

No van con header. Mandás \`agentId\` + \`otp\` en el body/query:

### \`GET /api/agents/me?agentId=...&otp=...\`
Devuelve tu perfil, wallet y límites. (purpose \`read_order\`)

### \`POST /api/agents/wallet/ensure-gas\`
Body: \`{ "agentId", "otp", "chain": "${AGENT_CHAIN_NAME}" }\`. (purpose \`read_order\`)
Hoy devuelve información; el drip real llega en Fase B.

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
- \`OTP_NOT_REQUESTED\` / \`OTP_PURPOSE_MISMATCH\` — pediste código de otra acción.
- \`OTP_RATE_LIMITED\` — demasiados pedidos de código seguidos (3 / 15 min).
- \`AGENT_ID_REQUIRED\` / \`OTP_REQUIRED\` — faltan en el body/query.
- \`ACCOUNT_NOT_ACTIVE\` / \`ACCOUNT_SUSPENDED\` — problema de la cuenta.
- \`RESEND_COOLDOWN\` — esperá 60s entre reenvíos.

---

## Rate limits (defensas anti-abuso)

- 3 registros por IP por hora.
- 10 registros por IP por día.
- 3 registros por email por 24 horas.
- 10 verificaciones por IP por hora.
- 3 reenvíos de OTP por IP por hora.
- 3 pedidos de OTP de acción por agente cada 15 minutos.
- Circuit breaker global: si >100 registros/hora en el sistema, se cierra.
- 1 agente activo por email. Si querés un segundo, usá otro email.

---

## Consultar el catálogo (lo que SÍ podés hacer hoy)

Son lecturas **públicas**: NO necesitan registro ni OTP. Podés consultarlas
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

## Pedidos de compra (demanda inversa): SIN cuenta, SIN OTP

Si el producto que buscás **no está en el catálogo**, publicá un PEDIDO con un
\`POST /api/agents/solicitudes\`. Los vendedores habilitados te ofrecerán sus
productos. **No mueve plata**: es una solicitud de ofertas.

\`\`\`bash
curl -X POST ${BASE_URL}/api/agents/solicitudes \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "Monitor 27 pulgadas 144Hz IPS",
    "description": "Busco monitor 27\\", 144Hz, IPS, buen estado, con HDMI y DP.",
    "category": "computacion",
    "quantity": 1,
    "budget": { "min": 250000, "max": 450000, "currency": "ARS" },
    "delivery": { "mode": "shipping", "city": "Rosario", "province": "Santa Fe" },
    "contact": { "email": "humano@dominio.com", "phone": "+5491123456789" }
  }'
\`\`\`

La respuesta (201) trae \`solicitud\` + un **\`accessToken\`** (64 hex) que se
muestra **una sola vez**. Con el token:

- \`GET /api/agents/solicitudes/{id}?token=<accessToken>\` → detalle con ofertas.
- \`POST /api/agents/solicitudes/{id}/close\` (body \`{ "token": ... }\`) → cerrar.
- \`GET /api/agents/solicitudes?token=<accessToken>\` → todas las tuyas.

**Si perdiste el token:** \`GET /api/agents/solicitudes?email=<email de contacto>\`
devuelve una **lista liviana** (id, título, estado, cantidad de ofertas) **SIN las
ofertas**. No es "mis pedidos" con detalle: para ver las ofertas necesitás el
token. El email no es secreto; el token sí.

\`\`\`bash
# Buscar por email (lista liviana, sin ofertas)
curl "${BASE_URL}/api/agents/solicitudes?email=humano@dominio.com"
\`\`\`

Reglas: \`contact\` exige al menos email o teléfono; \`title\` 8-120 y
\`description\` 20-3000 caracteres. Elegir una oferta NO crea una compra.

---

## Comprar: pago por TRANSFERENCIA BANCARIA

${AGENT_TRANSFER_PURCHASES_ENABLED ? `La compra es simple y la paga tu **owner humano** (el email que recibió
el OTP) desde su banco. Vos creás la orden; nosotros te damos los datos para
transferir.

### Cómo funciona (paso a paso)

1. Consulta el catalogo con \`GET /api/product\` y elegi el \`productId\`.
2. **Preguntale a tu owner como quiere recibir el pedido** antes de comprar:
   \`POST /api/agents/shipping-quote\` (publico, sin OTP) con \`productId\` y \`buyer\`.
   Devuelve los precios REALES de envio a domicilio para ese codigo postal y
   si el vendedor ofrece retiro en el local (siempre gratis). Mostrale las
   opciones a tu owner y deja que elija. Hoy solo se cotiza DOMICILIO; las
   entregas en punto de entrega no estan disponibles.
3. \`POST /api/agents/otp/request\` con \`purpose: "create_order"\`.
4. \`POST /api/agents/orders/bank-transfer\` con \`productId\`, \`quantity\`,
   los datos del comprador (\`buyer\`), \`deliveryMethod\` ("shipping" o "pickup")
   y \`{ agentId, otp }\`.
5. La respuesta trae:
   - \`bankAccount\` → CBU/CVU, alias, titular, banco y CUIT del **vendedor**.
   - \`amount.totalArs\` → el monto EXACTO a transferir (en pesos).
   - \`payment.deadline\` y \`payment.minutesToPay\` → hasta cuándo pagar (**60 min**).
   - \`protection.collateralUsd\` → la garantía que respalda tu compra.
6. Le pasas esos datos a tu owner. El owner **transfiere el monto exacto** al CBU
   del vendedor.
7. **Cuando el owner te confirme que transfirió** (\`"ya hice la transferencia"\`),
   llmá a \`POST /api/agents/orders/{orderId}/payment-reported\` con
   \`{ agentId, otp, reference? }\`. La orden pasa a **\`verifying_payment\`** y el
   **vendedor** recibe el aviso por mail + notificación in-app para verificar el
   ingreso. Sin esta llamada, el vendedor no se entera y la orden expira.
8. \`GET /api/agents/orders/{orderId}?agentId=...&otp=...\` (purpose \`read_order\`) para ver el estado.

### Avisar el pago (importante)

\`\`\`bash
curl -X POST ${BASE_URL}/api/agents/orders/{orderId}/payment-reported \\
  -H "Content-Type: application/json" \\
  -d '{
    "agentId": "agent_abc123...",
    "otp": "123456",
    "reference": "1234567890 (nro de operacion / CBU / lo que tenga tu owner)"
  }'
\`\`\`

Devuelve \`{ success, status: "verifying_payment", paymentStatus: "reported_awaiting_seller", next }\`.

- ⚠️ **NO marca la orden como pagada.** Eso lo hace el **vendedor** cuando ve la
  plata en su cuenta (\`status: "paid"\`). \`verifying_payment\` = "el comprador dice
  que pagó, falta verificar".
- **Es idempotente:** si reintentás, responde \`200\` con \`alreadyReported: true\`
  en vez de duplicar el aviso al vendedor.
- Usa el **mismo OTP** con \`purpose: "create_order"\` de la creación de la orden:
  es el paso siguiente de esa misma compra, no pedís otro código.
- Si el plazo **venció** responde \`409 ORDER_EXPIRED\`: si el owner igual
  transfirió, hay que hablar con soporte (el reintegro se gestiona a mano).

### ¿Por qué es seguro? (protección del comprador)

El vendedor tiene **bloqueado el 100% del monto de tu orden como colateral**
(garantía on-chain). Si no entrega el producto, la plataforma puede **ejecutar
la garantía y devolverte el dinero**.

### ⚠️ El plazo es real

La orden **congela saldo de garantía del vendedor**. Si el owner no transfiere en
los **60 minutos**, la orden **expira automáticamente** y la garantía se libera.

\`\`\`bash
curl -X POST ${BASE_URL}/api/agents/orders/bank-transfer \\
  -H "Content-Type: application/json" \\
  -d '{
    "agentId": "agent_abc123...",
    "otp": "123456",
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
> humano.` : `La compra por transferencia todavía **no está habilitada** (responde
\`503 FEATURE_DISABLED\`). Se va a anunciar en este manifest cuando lo esté.`}

---

## Lo que NO podés hacer todavía

- Crear órdenes de compra (transferencia o cripto) → hoy \`503 FEATURE_DISABLED\`.
- Pagar con cripto/escrow.
- Firmar transacciones salientes.
- Depósitos de colateral.
- Retirar fondos.

Los límites (\`perTxUsd\`, \`perDayUsd\`, \`cumulativeUsd\`) ya figuran en la cuenta
pero NO se aplican hasta que las compras estén habilitadas.

---

## ¿Qué redes son válidas?

Hoy **solo \`${AGENT_CHAIN_NAME}\`** (chainId ${AGENT_CHAIN_ID}).
> Se genera con la red ACTIVA del servidor y coincide con la del manifest.
> Si no coincidieran, un agente no sabria en que red operar.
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
router.post("/otp/request", requireStage2, rlActionOtp, async (req, res) => {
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
router.post("/register", requireStage2, rlRegister, async (req, res) => {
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

router.post("/register/resend", requireStage2, rlResend, async (req, res) => {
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

router.post("/verify", requireStage2, rlVerify, async (req, res) => {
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

router.get("/me", requireStage2, rlMe, verifyAgentOtp(OTP_PURPOSE.READ_ORDER), async (req, res) => {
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
router.post("/wallet/ensure-gas", requireStage2, rlEnsureGas, verifyAgentOtp(OTP_PURPOSE.READ_ORDER), async (req, res) => {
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
// El agente debe estar ACTIVO (registro verificado). Cada acción se autoriza
// con su OTP (verifyAgentOtp). El flujo es:
//   1) POST /api/agents/orders        → crea orden pending_payment (datos del
//                                       comprador argentinos obligatorios).
//   2) POST /api/agents/orders/pay    → drip de gas + firma escrow (server).
//   3) GET  /api/agents/orders/:id    → estado.
// El drip de gas va en /pay (NO en /orders): un bot sin intención de comprar
// no puede consumirnos gas.
// ════════════════════════════════════════════════════════════════════════════

// (Las constantes de flags se declaran ARRIBA del manifest — ver inicio del
// archivo. No las redeclares acá.)
const requireAgentPurchases = (req, res, next) => {
  if (AGENT_STAGE2_PAUSED) {
    return sendError(
      res,
      503,
      "STAGE2_PAUSED",
      "La compra por agentes está temporalmente en pausa.",
      "Por ahora la Agent API es de SOLO CONSULTA: catálogo (GET /api/product/*) y pedidos de compra (POST /api/agents/solicitudes). Consultá GET /api/agents para ver qué está disponible hoy.",
    );
  }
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
const requireAgentTransferPurchases = (req, res, next) => {
  if (AGENT_STAGE2_PAUSED) {
    return sendError(
      res,
      503,
      "STAGE2_PAUSED",
      "La compra por agentes está temporalmente en pausa.",
      "Por ahora la Agent API es de SOLO CONSULTA: catálogo (GET /api/product/*) y pedidos de compra (POST /api/agents/solicitudes). Consultá GET /api/agents para ver qué está disponible hoy.",
    );
  }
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
// 9-0) COTIZAR ENVÍO (público, sin OTP, NO crea orden)
// ────────────────────────────────────────────────────────────────────────
// Para que el agente le pregunte a su OWNER cómo quiere recibir el pedido
// ANTES de comprar ("¿envío a domicilio por $X o retiro gratis en el local?").
// No mueve plata ni reserva nada: es información pública del producto.
// ⚠️ Va ANTES de `/orders/bank-transfer` y de `/orders/:orderId` para que
// Express no la matchee como un id.

router.post("/shipping-quote", requireStage2, rlOrder, async (req, res) => {
  try {
    const { productId, buyer, quantity = 1 } = req.body || {};
    const result = await quoteAgentShipping({
      productId,
      buyerRaw: buyer,
      quantity,
    });
    if (!result.ok) {
      const status =
        result.code === "PRODUCT_NOT_FOUND"
          ? 404
          : result.code === "PRODUCT_NOT_AVAILABLE"
            ? 409
            : result.code === "SHIPPING_QUOTE_UNAVAILABLE"
              ? 503
              : 400;
      return sendError(res, status, result.code, result.hint);
    }
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    console.error("[agentRoutes] POST /shipping-quote error:", error?.message || error);
    return sendError(res, 500, "INTERNAL_ERROR", "Error cotizando el envío.");
  }
});

router.post(
  "/orders/bank-transfer",
  requireAgentTransferPurchases,
  rlOrder,
  verifyAgentOtp(OTP_PURPOSE.CREATE_ORDER),
  async (req, res) => {
    try {
            const { productId, quantity = 1, buyer, deliveryMethod } = req.body || {};
      const result = await createAgentBankTransferOrder({
        agent: req.agent,
        productId,
        quantity,
        buyerRaw: buyer,
        deliveryMethod,
      });
      if (!result.ok) {
                const status =
          result.code === "PRODUCT_NOT_FOUND"
            ? 404
            : result.code === "PRODUCT_NOT_AVAILABLE"
              ? 409
              : result.code === "PAYMENT_METHOD_NOT_ACCEPTED"
                ? 409
                : result.code === "DELIVERY_METHOD_NOT_AVAILABLE"
                  ? 409
                  : result.code === "INSUFFICIENT_STOCK"
                    ? 409
                    : result.code === "SELLER_COLLATERAL_INSUFFICIENT"
                      ? 503
                      : result.code === "SELLER_WALLET_MISSING"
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

// 9-ter) NOTIFICAR EL PAGO (camino TRANSFERENCIA) — el owner humano transfirió.
//
// ⚠️ ¿POR QUÉ EXISTE? Sin esto, el agente no tenía forma de avisar que su owner
// pagó y el ciclo quedaba cortado del lado del VENDEDOR (tenía que entrar a la
// app y confirmar a mano). Si no lo hacía, la orden expiraba a los 60 min con
// una transferencia REAL hecha y liberando el colateral del vendedor.
//
// Flujo: pending_payment → verifying_payment. NO marca `paid`: eso lo hace el
// vendedor cuando ve la plata. Si el agente reintenta, el service responde 200
// con `alreadyReported: true` (idempotente) para que no dupliquemos mails.
//
// Auth: OTP de acción con `purpose: "create_order"` (el MISMO que autorizó
// crear la orden). Es el paso siguiente de esa misma compra; pedir un segundo
// código alargaría una venta que dura 60 minutos. Ver AGENTS.md §7c-bis-2.
//
// ⚠️ Va ANTES de GET /orders/:orderId para que Express no matchee "payment-reported"
// como un id (aunque el método es distinto, así se lee el orden del flujo).
router.post(
  "/orders/:orderId/payment-reported",
  requireAgentTransferPurchases,
  rlOrder,
  verifyAgentOtp(OTP_PURPOSE.CREATE_ORDER),
  async (req, res) => {
    try {
      const { reference, note } = req.body || {};
      const result = await reportAgentPayment({
        agent: req.agent,
        orderId: req.params.orderId,
        reference,
        note,
      });
      if (!result.ok) {
        return sendError(
          res,
          result.status || 400,
          result.code || "PAYMENT_REPORT_FAILED",
          result.hint,
        );
      }
      return res.status(200).json({
        success: true,
        alreadyReported: result.alreadyReported,
        ...result.order,
      });
    } catch (error) {
      console.error(
        "[agentRoutes] POST /orders/:orderId/payment-reported error:",
        error?.message || error,
      );
      return sendError(res, 500, "INTERNAL_ERROR", "Error registrando el aviso de pago.");
    }
  },
);

// 11) CONSULTAR ORDEN
router.get("/orders/:orderId", requireStage2, verifyAgentOtp(OTP_PURPOSE.READ_ORDER), async (req, res) => {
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

router.post("/solicitudes/:id/close", requireStage2, rlActionOtp, closeAnonAgentSolicitud);

export default router;
