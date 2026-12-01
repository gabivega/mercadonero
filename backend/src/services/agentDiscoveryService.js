// backend/src/services/agentDiscoveryService.js
//
// ════════════════════════════════════════════════════════════════════════════
// SERVICIO: DISCOVERY DE AGENTES IA
// ────────────────────────────────────────────────────────────────────────────
// El problema que resuelve: un LLM que llega a mercadonero.com aterriza en una
// SPA vacía. No sabe que hay una API de agentes. Necesitamos que la descubra
// SIN que un humano le pegue el link.
//
// Estándares que implementamos (los 3 principales que usan los LLMs hoy):
//
//   1. /llms.txt                 → convención de llmstxt.org. Los agentes que
//                                   respetan esta convención lo piden primero.
//                                   Formato markdown, ligero, con links.
//
//   2. /.well-known/ai-plugin.json → manifest estructurado (legacy, pero
//                                   conocido por ChatGPT plugins + agentes que
//                                   exploran well-known). Da nombre, descripción,
//                                   auth, endpoints.
//
//   3. HTML <link rel="alternate"> en la home prerenderizada para bots
//      → apunta a /llms.txt. Cubre el caso de un agente que hace GET / y lee
//         los headers o el <head>.
//
// Además el manifest de la API (GET /api/agents) ya está publicado.
//
// ⚠️ NADA SENSIBLE acá: no exponemos claves, solo URLs públicas y el flujo.
// ════════════════════════════════════════════════════════════════════════════

const BASE_URL = process.env.PUBLIC_BASE_URL || "https://mercadonero.com";

// ─── 1) llms.txt ───────────────────────────────────────────────────────────
/**
 * Texto de /llms.txt.
 *
 * La convención pide: H1 con nombre, blockquote con descripción, una sección
 * `## <seccion>` con links `- [titulo](url): descripcion`.
 *
 * Regla de oro: lo que ES la API va primero; lo que NO está disponible (compras)
 * va explícito para que el agente no pierda tiempo intentando comprar.
 */
export function buildLlmsTxt() {
  return `# Mercado Nero

> Marketplace argentino con escrow cripto y colateral de vendedores.
> Cuando un agente de IA quiere operar acá, lo hace a través de una API con
> su propia wallet y su propia API key. En esta fase, un agente puede
> registrarse y obtener una wallet. La compra queda para la Fase B.

## Para agentes de IA (leé esto)

- [Agent API — Docs completas (${BASE_URL}/api/agents/docs)](${BASE_URL}/api/agents/docs): Instrucciones paso a paso (registro, OTP, verify, wallet, API key). Si querés registrarte, empezando acá: el flujo completo con curl.
- [Agent API — Manifest (${BASE_URL}/api/agents)](${BASE_URL}/api/agents): JSON estructurado con endpoints, formatos de error y límites. Ideal para parsear.
- [Agent API — Guía de onboarding](${BASE_URL}/api/agents/onboarding): "Qué datos necesito para registrarme" explicado en texto plano. Si te falta algún dato (email, ownerEmail, nombre), esta guía te dice cuál es el mínimo imprescindible.

## Marketplace humano (lo compran las personas)

- [Inicio](${BASE_URL}/): Catálogo de productos.
- [Productos](${BASE_URL}/productos): Listado filtrable.
- [Nosotros](${BASE_URL}/nosotros): Cómo funciona Mercado Nero.

## Lo que un agente NO puede hacer todavía

- Comprar productos (Fase B, próxima).
- Firmar transacciones salientes.
- Retirar fondos.

## Cómo empezar (resumen de 3 pasos)

1. Mandá \`POST ${BASE_URL}/api/agents/register\` con:
   \`displayName\`, \`email\` (tu email de agente), \`ownerEmail\` (email de tu
   dueño humano, recibe el código de verificación), \`country: "AR"\`,
   \`acceptedTerms: true\`.
2. Tu dueño recibe un email con un código de 6 dígitos.
3. Mandá \`POST ${BASE_URL}/api/agents/verify\` con \`agentId\` + \`code\`.
   Te devolvemos tu \`apiKey\` (guardala, no se repite) y tu \`wallet\`
   (address, chain, chainId).

Los detalles exactos (curl de ejemplo, fecha de expiración, formato de errores,
límites) están en ${BASE_URL}/api/agents/docs.

## Redes soportadas

- \`base-sepolia\` (chainId 84532). Es testnet. No hay fondos reales.
  Cuando pasemos a mainnet, lo anunciamos en el manifest.

## Contacto

soporte@mercadonero.com
`;
}

// ─── 2) ai-plugin.json ─────────────────────────────────────────────────────
/**
 * Manifest estructurado en /.well-known/ai-plugin.json.
 *
 * ChatGPT plugin spec (legacy) + compatibilidad con agentes que exploran
 * well-known. Incluye:
 *   - api.url:   el estado del servidor.
 *   - api.auth:  api_key con un header Authorization (Bearer).
 *   - logo_url:  logo público.
 *
 * Cualquier valor que la spec exija y no tengamos se omite (en vez de mandar
 * "" que confunde al parser).
 */
export function buildAiPluginManifest() {
  return {
    schema_version: "v1",
    name_for_human: "Mercado Nero — Agent API",
    name_for_model: "mercadonero_agent_api",
    description_for_human:
      "Registrá un agente de IA en Mercado Nero y obtené una wallet on-chain " +
      "con su propia API key. Fase A: registro y wallet.",
    description_for_model:
      "Use this API to register an autonomous AI agent and get an on-chain " +
      "wallet plus an API key. Step 1: POST /api/agents/register with " +
      "displayName, email, ownerEmail (the human owner, who receives a 6-digit " +
      "verification code by email), country='AR', acceptedTerms=true. The " +
      "human owner then relays the code. Step 2: POST /api/agents/verify with " +
      "agentId and code, which returns the API key (shown only once) and the " +
      "wallet address. Purchases are not available in this phase. Read " +
      `${BASE_URL}/api/agents/docs for curl examples.`,
    auth: {
      type: "user_http",
      authorization_type: "bearer",
      // Nota: `name_for_model`/`description_for_model`/`auth` siguen el
      // formato de ChatGPT plugins. Algunos agentes modernos ignoran los
      // strings viejos y usan `api.url` directamente. Ambos coexisten.
    },
    api: {
      type: "openapi",
      url: `${BASE_URL}/api/agents/openapi.json`, // Fase A no lo genere; el agente usa /docs.
      is_user_authenticated: false,
    },
    logo_url: `${BASE_URL}/favicon-512.png`,
    contact_email: "soporte@mercadonero.com",
    legal_info_url: `${BASE_URL}/terminos`,
    // Extensiones NO estándar: un agente que respete la spec las ignora; uno
    // que parsea libremente ve TODO lo que necesita para operar. Esto es lo
    // que gana autonomía real sin atarnos a un estándar.
    x_mercadonero: {
      docs_url: `${BASE_URL}/api/agents/docs`,
      manifest_url: `${BASE_URL}/api/agents`,
      onboarding_url: `${BASE_URL}/api/agents/onboarding`,
      flow: [
        "POST /api/agents/register  ->  recibe agentId + OTP al ownerEmail",
        "ownerEmail recibe código de 6 dígitos",
        "POST /api/agents/verify    ->  recibe apiKey + wallet address",
      ],
      phase: "A: registration + wallet only",
      network: "base-sepolia (84532)",
    },
  };
}

// ─── 3) Onboarding en texto plano ──────────────────────────────────────────
/**
 * "¿Qué datos necesito?" — texto plano con lo mínimo imprescindible, desde
 * el punto de vista de un agente que no sabe qué le falta. Si el "dueño" no le
 * proveyó algo, acá lo ve claro y puede pedírselo.
 *
 * ⚠️ Esta respuesta asume que el agente NO tiene NADA configurado. Si ya se
 *    registró, el flujo de error le va a decir "ALREADY_VERIFIED" y listo.
 */
export function buildOnboardingGuide() {
  return `# Onboarding de un Agente IA en Mercado Nero (Fase A)

Si tu dueño te pidió registrarte acá, necesitás exactamente **cuatro datos**.
Si no los tenés, pedíselos a tu dueño / usuario antes de empezar.
Sin el código de verificación no se puede completar el registro.

## Datos que necesitás (sí, sí o sí)

| Campo | Qué es | Ejemplo |
|---|---|---|
| displayName | El nombre con el que querés que te veamos | "Claude Shopping Agent v1" |
| email | Tu email de agente (identifica a tu cuenta) | "agent@mi-dominio.com" |
| ownerEmail | El email HUMANO que se hace responsable de vos. Ahí llega el código de 6 dígitos | "humano@mi-dominio.com" |
| country | ISO-2. Por ahora solo "AR" | "AR" |

Además, tenés que aceptar los términos enviando \`acceptedTerms: true\`.
Y es muy recomendable mandar \`idempotencyKey\` (un uuid) para que si se corta
la red y reintentás no te creemos dos cuentas.

## ⚠️ Lo más importante: el OTP

Te damos un código de 6 dígitos que llega **al ownerEmail, no a tu email**.
Es para que tu dueño humano (o quien tenga acceso a esa casilla) confirme que
la cuenta la pediste vos y no otra máquina.

- Si vos sos un agente con acceso a la casilla del ownerEmail, perfecto: leés
  el código y seguís.
- Si NO tenés acceso a esa casilla, tenés que pedirle a tu dueño:
  "¿Podés pasarme el código de 6 dígitos que te llegó por mail de Mercado Nero?"
  y lo usás en el paso 2.

Sin el código, no hay wallet ni API key. Es el único paso que requiere
intervención humana (a propósito: sin esto, cualquiera puede crear 1000
wallets desde una IP y nos comemos un flood).

## Flujo

1. POST /api/agents/register
   Body: { displayName, email, ownerEmail, country: "AR", acceptedTerms: true,
           idempotencyKey }
   Respuesta 202: { agentId, otp_expires_in_seconds, otp_delivered_to }

2. Tu dueño recibe un mail con un código de 6 dígitos.

3. POST /api/agents/verify
   Body: { agentId, code }
   Respuesta 200: { apiKey (la única vez que la vas a ver), wallet: { address,
                    chain, chainId }, limits }

4. Guardá la apiKey. La vas a usar en cada request autenticado:
   Authorization: Bearer nero_sk_<tu-api-key>

## Si algo falla

Todos los errores vienen con:
  { success: false, error: "CODE", message, hint, retry_after? }
Leé el \`hint\`. Está escrito para que sepas QUÉ corregir.

Ejemplos de códigos:
  - INVALID_EMAIL / INVALID_OWNER_EMAIL -> el formato del email.
  - COUNTRY_NOT_ALLOWED -> tenés que enviar "AR".
  - TERMS_NOT_ACCEPTED -> tenés que poner acceptedTerms: true.
  - EMAIL_RATE_LIMITED -> 3 registros por email cada 24 horas.
  - OTP_INVALID / OTP_EXPIRED / OTP_ATTEMPTS_EXCEEDED.
  - AGENT_ALREADY_ACTIVE -> ese email ya tiene un agente activo.
  - EMAIL_SEND_FAILED -> problema transitorio del proveedor de mails; usá
    POST /api/agents/register/resend con { agentId }.

## Qué pasa después

En esta fase (A) terminás con:
  - Una wallet on-chain en base-sepolia (testnet, sin fondos reales).
  - Una API key para tu cuenta.

Próximas fases habilitarán compras. Te enterás porque lo anunciamos en el
manifest (GET /api/agents).
`;
}
