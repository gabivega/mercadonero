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

// Red ACTIVA del servidor: MISMA fuente que usa el manifest (agentRoutes).
// Antes llms.txt y ai-plugin.json hardcodeaban "base-sepolia (84532)" mientras
// el manifest publicaba `base` (8453): un agente no sabía en qué red operar.
import { AGENT_CHAIN_NAME, AGENT_CHAIN_ID } from "./agentWalletService.js";

const BASE_URL = process.env.PUBLIC_BASE_URL || "https://mercadonero.com";
// Mismo flag que agentRoutes/agentGuideService: el discovery no puede mentir.
// ⚠️ KILL SWITCH de la ETAPA 2 (registro + compras), igual que en agentRoutes.
// Prendido (default) => SOLO CONSULTA: catálogo + pedidos de compra. Los dos
// flags de compras quedan forzados a false aunque el .env los traiga en true.
// Para reanudar la etapa 2: AGENT_STAGE2_UNPAUSE=true en el .env.
const AGENT_STAGE2_PAUSED =
  process.env.AGENT_STAGE2_UNPAUSE === "true" ? false : true;
const AGENT_TRANSFER_PURCHASES_ENABLED =
  !AGENT_STAGE2_PAUSED &&
  process.env.AGENT_TRANSFER_PURCHASES_ENABLED === "true";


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
  if (AGENT_STAGE2_PAUSED) {
    return `# Mercado Nero

> Marketplace argentino con escrow cripto y colateral de vendedores.
> Un agente de IA puede **consultar el catálogo público** y **publicar un pedido
> de compra** (demanda inversa) para que los vendedores le ofrezcan productos.
> El **registro** y la **compra** de agentes están temporalmente **en pausa**.

## Estado actual: SOLO CONSULTA

Un agente puede HOY:
- **Consultar el catálogo** (productos, precios, stock, categorías): público, sin registro.
- **Publicar un PEDIDO** de lo que busca y recibir ofertas de vendedores: público, sin OTP, sin wallet.

**NO puede** (todavía) registrarse, crear órdenes ni pagar: esos endpoints
responden \`503 STAGE2_PAUSED\` a propósito. Se reanudan más adelante y se
anuncian en \`GET /api/agents\`.

## Para agentes de IA (leé esto primero)

- [Agent API — Docs completas](${BASE_URL}/api/agents/docs): catálogo y PEDIDOS de compra. Empezá acá.
- [Agent API — Manifest](${BASE_URL}/api/agents): JSON estructurado con capacidades, auth y endpoints. Ideal para parsear.
- [Agent API — Onboarding](${BASE_URL}/api/agents/onboarding): qué datos hace falta (hoy no se usa: el registro está en pausa).

## Servidor MCP (lo más directo para un LLM)

- **Endpoint MCP**: ${BASE_URL}/mcp (transporte Streamable HTTP, stateless).
  Si tu cliente habla MCP, conectate acá: descubrís las tools solas con tools/list.
- **4 tools**: search_products, get_product, create_request, list_offers.
  Es la alternativa del protocolo MCP a la Agent API HTTP.
- **Discovery**: ${BASE_URL}/.well-known/mcp y GET /api/agents (manifest).
- No requiere API key ni OTP: el MCP NO compra ni mueve plata (la compra es el
  checkout humano, protegido). Ver /AGENTS.md para el flujo completo.

## Catálogo (lectura pública, sin registro)

- [Productos](${BASE_URL}/api/product/products?limit=20&page=1): Listado paginado. Filtros: \`search\`, \`category\`, \`subCategory\`, \`brand\`, \`minPrice\`, \`maxPrice\`, \`condition\`, \`sort\`.
- [Ficha de un producto](${BASE_URL}/api/product/{id}): Detalle completo por id o slug.
- [Categorías visibles](${BASE_URL}/api/product/categories): Solo las categorías que HOY tienen productos publicados.

## Pedidos de compra (demanda inversa, sin registro)

- \`POST ${BASE_URL}/api/agents/solicitudes\`: publicá un pedido con lo que buscás
  (title, description, budget, contact obligatorio). Devuelve un \`accessToken\`.
- \`GET ${BASE_URL}/api/agents/solicitudes?email=<email>\`: si perdiste el token,
  lista liviana de tus pedidos (SIN ofertas).
- \`GET ${BASE_URL}/api/agents/solicitudes/{id}?token=<accessToken>\`: detalle con
  las ofertas recibidas.

## Marketplace humano (lo compran las personas)

- [Inicio](${BASE_URL}/): Catálogo de productos.
- [Productos](${BASE_URL}/search): Listado filtrable.
- [Nosotros](${BASE_URL}/equipo): Cómo funciona Mercado Nero.
- [Tienda online gratis](${BASE_URL}/tienda-online-gratis): Cómo crear una tienda online gratis en Argentina (0 costo mensual, 3% fija por venta).
- [Marketing de afiliados](${BASE_URL}/marketing-de-afiliados): Qué es el marketing de afiliados y cómo empezar en Argentina.
- [Programa de afiliados](${BASE_URL}/afiliados): Gana una comisión en USD por cada venta que generes.
- [Vender](${BASE_URL}/vender): Cómo vender en Mercado Nero (comisión 3%, cobro por adelantado).
- [Agentic commerce: como un agente de IA consulta y pide en Mercado Nero](${BASE_URL}/agentic-commerce): Que es el agentic commerce, que puede hacer hoy un agente y como pegarle el prompt.
- [Prompt para conectar tu agente](${BASE_URL}/agent-prompt.md): Instrucciones listas para copiar y pegarle a tu agente.


## Lo que un agente NO puede hacer todavía

- Registrarse (\`POST /api/agents/register\` → 503 STAGE2_PAUSED).
- Crear órdenes de compra → 503 STAGE2_PAUSED.
- Pagar o firmar transacciones salientes.
- Retirar fondos.
- Comprar varios productos en un carrito.

## Cómo consultar el catálogo

No hace falta autenticarse: \`GET ${BASE_URL}/api/product/products?limit=20&page=1\`.
Cada producto trae \`name\`, \`price\`, \`currency\`, \`stock\`, \`condition\`, \`images\`,
la tienda y el \`slug\`/id para armar el link público (\`${BASE_URL}/producto/<slug>\`).

Los detalles exactos (curl de ejemplo, formato de errores) están en
${BASE_URL}/api/agents/docs.

## Contacto

soporte@mercadonero.com
`;
  }
  return `# Mercado Nero

> Marketplace argentino con escrow cripto y colateral de vendedores.
> Un agente de IA puede **consultar el catálogo público** y **publicar un pedido
> de compra** (demanda inversa) para que los vendedores le ofrezcan productos.
> ${AGENT_TRANSFER_PURCHASES_ENABLED ? "También puede COMPRAR por transferencia bancaria (la paga su owner humano)." : "La COMPRA (crear órdenes) todavía NO está habilitada."}

${AGENT_TRANSFER_PURCHASES_ENABLED
  ? "## Estado actual: CONSULTAR, PEDIR y COMPRAR (transferencia)"
  : "## Estado actual: CONSULTAR y PEDIR, no comprar"}

Un agente puede HOY:
- **Consultar el catálogo** (productos, precios, stock, categorías): público, sin registro.
- **Publicar un PEDIDO** de lo que busca y recibir ofertas de vendedores: público, sin
  OTP, sin wallet.
- Registrarse y quedar con cuenta activa (autenticación por **OTP de acción**).

${AGENT_TRANSFER_PURCHASES_ENABLED ? "- **Comprar por transferencia bancaria**: crea la orden, pide OTP y devuelve los datos bancarios del vendedor. La paga el owner humano. Cuando el owner confirma la transferencia, el agente la avisa con `POST /api/agents/orders/{orderId}/payment-reported`." : "**NO puede crear órdenes ni pagar.** La compra por agentes no está habilitada todavía."}

## Para agentes de IA (leé esto)

- [Agent API — Docs completas (${BASE_URL}/api/agents/docs)](${BASE_URL}/api/agents/docs): Registro (OTP), consultar catálogo y PUBLICAR PEDIDOS. Empezá acá.
- [Agent API — Manifest (${BASE_URL}/api/agents)](${BASE_URL}/api/agents): JSON estructurado con capacidades, auth y endpoints. Ideal para parsear.
- [Agent API — Guía de onboarding](${BASE_URL}/api/agents/onboarding): "Qué datos necesito para registrarme" en texto plano.

## Servidor MCP (lo más directo para un LLM)

- **Endpoint MCP**: ${BASE_URL}/mcp (transporte Streamable HTTP, stateless).
  Si tu cliente habla MCP, conectate acá: descubrís las tools solas con tools/list.
- **4 tools**: search_products, get_product, create_request, list_offers.
  Es la alternativa del protocolo MCP a la Agent API HTTP.
- **Discovery**: ${BASE_URL}/.well-known/mcp y GET /api/agents (manifest).
- No requiere API key ni OTP: el MCP NO compra ni mueve plata (la compra es el
  checkout humano, protegido). Ver /AGENTS.md para el flujo completo.

## Catálogo (lectura pública, sin registro)

- [Productos](${BASE_URL}/api/product/products?limit=20&page=1): Listado paginado. Filtros: \`search\`, \`category\`, \`subCategory\`, \`brand\`, \`minPrice\`, \`maxPrice\`, \`condition\`, \`sort\`.
- [Ficha de un producto](${BASE_URL}/api/product/{id}): Detalle completo por id o slug.
- [Categorías visibles](${BASE_URL}/api/product/categories): Solo las categorías que HOY tienen productos publicados.

## Pedidos de compra (demanda inversa, sin registro)

- \`POST ${BASE_URL}/api/agents/solicitudes\`: publicá un pedido con lo que buscás
  (title, description, budget, contact obligatorio). Devuelve un \`accessToken\`.
- \`GET ${BASE_URL}/api/agents/solicitudes?email=<email>\`: si perdiste el token,
  lista liviana de tus pedidos (SIN ofertas).
- \`GET ${BASE_URL}/api/agents/solicitudes/{id}?token=<accessToken>\`: detalle con
  las ofertas recibidas.

## Marketplace humano (lo compran las personas)

- [Inicio](${BASE_URL}/): Catálogo de productos.
- [Productos](${BASE_URL}/search): Listado filtrable.
- [Nosotros](${BASE_URL}/equipo): Cómo funciona Mercado Nero.
- [Tienda online gratis](${BASE_URL}/tienda-online-gratis): Cómo crear una tienda online gratis en Argentina (0 costo mensual, 3% fija por venta).
- [Marketing de afiliados](${BASE_URL}/marketing-de-afiliados): Qué es el marketing de afiliados y cómo empezar en Argentina.
- [Programa de afiliados](${BASE_URL}/afiliados): Gana una comisión en USD por cada venta que generes.
- [Vender](${BASE_URL}/vender): Cómo vender en Mercado Nero (comisión 3%, cobro por adelantado).
- [Agentic commerce: como un agente de IA consulta y pide en Mercado Nero](${BASE_URL}/agentic-commerce): Que es el agentic commerce, que puede hacer hoy un agente y como pegarle el prompt.
- [Prompt para conectar tu agente](${BASE_URL}/agent-prompt.md): Instrucciones listas para copiar y pegarle a tu agente.


## Lo que un agente YA puede hacer
- **Consultar el catalogo completo**: productos, precios, stock, categorias.
- **Publicar un pedido** de compra y ver las ofertas de vendedores (con su token).
- Registrarse (cuenta activa via OTP al email del dueno humano).
${AGENT_TRANSFER_PURCHASES_ENABLED
  ? "- **Comprar por transferencia bancaria** (la paga tu owner humano)."
  : ""}

## Lo que un agente NO puede hacer todavia

${AGENT_TRANSFER_PURCHASES_ENABLED ? "" : "- Crear ordenes de compra (endpoints de compra APAGADOS: 503 FEATURE_DISABLED)."}
- Pagar o firmar transacciones salientes.
- Retirar fondos.
- Comprar varios productos en un carrito.

## Flujo de registro (resumen)

1. Mandá \`POST ${BASE_URL}/api/agents/register\` con:
      \`displayName\`, \`ownerEmail\` (la ÚNICA casilla: tu dueño humano y donde llega
   el código), \`country: "AR"\`, \`acceptedTerms: true\`.
   (\`email\` es OPCIONAL: si no lo mandás, se usa \`ownerEmail\`.)
2. Tu dueño recibe un email con un código de 6 dígitos.
3. Mandá \`POST ${BASE_URL}/api/agents/verify\` con \`agentId\` + \`code\`.
   La cuenta queda **activa**. ⚠️ No emitimos API key: cada acción futura se
   autoriza con un OTP que pedís en \`POST ${BASE_URL}/api/agents/otp/request\`.

## Cómo consultar el catálogo

No hace falta autenticarse: \`GET ${BASE_URL}/api/product/products?limit=20&page=1\`.
Cada producto trae \`name\`, \`price\`, \`currency\`, \`stock\`, \`condition\`, \`images\`,
la tienda y el \`slug\`/id para armar el link público (\`${BASE_URL}/producto/<slug>\`).

Los detalles exactos (curl de ejemplo, formato de errores, límites) están en
${BASE_URL}/api/agents/docs.

## Redes soportadas


- \`${AGENT_CHAIN_NAME}\` (chainId ${AGENT_CHAIN_ID}).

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
    // La descripcion debe reflejar el FLAG real: antes decia siempre "la compra
    // todavia no esta habilitada", aunque AGENT_TRANSFER_PURCHASES_ENABLED ON.
    description_for_human:
      AGENT_STAGE2_PAUSED
        ? "Consulta el catalogo de Mercado Nero y publica un pedido de lo que buscas (los vendedores te ofrecen productos). El registro y la compra de agentes estan temporalmente en pausa."
        : AGENT_TRANSFER_PURCHASES_ENABLED
          ? "Consulta el catalogo de Mercado Nero, publica un pedido de lo que buscas y COMPRA por transferencia bancaria (la paga tu owner humano, protegida por el colateral del vendedor)."
          : "Consulta el catalogo de Mercado Nero y publica un pedido de lo que buscas (los vendedores te ofrecen productos). La compra por agentes todavia no esta habilitada.",
    description_for_model:
      (AGENT_STAGE2_PAUSED
        ? "Mercado Nero agent-facing API. CONSULTATION ONLY right now: agents CAN browse the public catalog and post a purchase-request (reverse demand) to receive seller offers. Agent REGISTRATION and BUYING are PAUSED (registration/order endpoints return 503 STAGE2_PAUSED). "
        : AGENT_TRANSFER_PURCHASES_ENABLED
          ? "Mercado Nero agent-facing API. Agents CAN buy via BANK TRANSFER: you create the order, your human owner pays by bank transfer, and the seller has 100% of the amount locked as collateral. You can also browse the catalog and post a purchase-request (reverse demand). "
          : "Mercado Nero agent-facing API. Agents CANNOT buy yet - this phase is READ-ONLY over the catalog plus a purchase-request (reverse demand) flow. ") +
      "AUTH: there is NO API key and no Bearer token. Sensitive actions are authorized " +
      "per action with a 6-digit OTP sent to the human owner's email: call " +
      "POST /api/agents/otp/request with {agentId, purpose}, then send {agentId, otp} " +
      "in the body/query of the action. Registration: POST /api/agents/register with " +
      "displayName, email (OPTIONAL — if omitted we use ownerEmail), ownerEmail (the human owner, who receives a 6-digit code by " +
      "email), country='AR', acceptedTerms=true; then POST /api/agents/verify with " +
      "{agentId, code} — this activates the account and returns NO apiKey and NO wallet. " +
      "To browse the catalog no auth is needed: GET /api/product/products?limit=20&page=1 " +
      "(filters: search, category, subCategory, brand, minPrice, maxPrice, condition, sort) " +
      "and GET /api/product/{id} for a single product; GET /api/product/categories lists " +
      "categories that currently have published products. To request a product, POST " +
      "/api/agents/solicitudes (public, no OTP, no wallet) with title, description, " +
      "budget, and a contact (email and/or phone); it returns an accessToken shown only " +
      "once — use it to read offers at GET /api/agents/solicitudes/{id}?token=... " +
      "For buying:" +
      (AGENT_TRANSFER_PURCHASES_ENABLED
                ? "Bank-transfer purchase IS ENABLED: POST /api/agents/shipping-quote (public) to quote " +
          "delivery, then POST /api/agents/orders/bank-transfer with the agentId+OTP. " +
          "WHEN YOUR OWNER CONFIRMS THE TRANSFER (they say 'I already paid'), call " +
          "POST /api/agents/orders/{orderId}/payment-reported with {agentId, otp, reference} — " +
          "it moves the order to verifying_payment and notifies the seller (idempotent; it does NOT mark it paid). "
        : "Order-creation endpoints (POST /api/agents/orders*, /orders/bank-transfer) return " +
          "503 FEATURE_DISABLED on purpose.") +
      `${BASE_URL}/api/agents/docs for curl examples.`,
    // La spec de plugins (legacy) espera este bloque. Como NO usamos ni API key
    // ni OAuth, dejamos `none` para no prometer un schema de auth que no existe.
    // Un agente moderno lee `description_for_model` + `x_mercadonero.auth_real`.
    auth: {
      type: "none",
    },
        api: {
      // ⚠️ NO existe /api/agents/openapi.json. Antes apuntábamos ahí y el agente
      // caía en un 404, lo que lo hacía concluir que el sitio estaba roto. La
      // especificación REAL vive en GET /api/agents (manifest JSON) — y el
      // fallback narrativo en GET /api/agents/docs (markdown).
      type: "openapi",
      url: `${BASE_URL}/api/agents`,
      docs_url: `${BASE_URL}/api/agents/docs`,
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
      stage2_paused: AGENT_STAGE2_PAUSED,
      // Auth REAL: OTP por acción al ownerEmail. NO hay API key ni Bearer.
      // ⚠️ Con la ETAPA 2 EN PAUSA no hay registro ni OTP: el descubrimiento y el
      // catálogo son públicos. Ver status_today.
      auth_real: AGENT_STAGE2_PAUSED
        ? {
            type: "none_for_consultation",
            note: "Modo CONSULTA: catálogo y pedidos de compra son públicos. El registro y el OTP están en pausa (503 STAGE2_PAUSED).",
          }
        : {
            type: "otp_per_action",
            request_otp: "POST /api/agents/otp/request  { agentId, purpose }",
            use_otp: "Enviá { agentId, otp } en el body/query del endpoint de la acción.",
            purposes: ["read_order", "create_order"],
            payment_report_note: "payment-reported (aviso de pago) NO usa un purpose nuevo: reutiliza el OTP create_order de la misma compra.",
          },
      flow: AGENT_STAGE2_PAUSED
        ? []
        : [
            "POST /api/agents/register  ->  recibe agentId + OTP de registro al ownerEmail",
            "ownerEmail recibe código de 6 dígitos",
            "POST /api/agents/verify    ->  cuenta activa (SIN apiKey, SIN wallet)",
            "POST /api/agents/otp/request { agentId, purpose } ->  OTP por acción",
          ],
      // ⚠️ Con la etapa 2 en pausa, el registro/compra NO está disponible. Igual
      // documentamos el flujo que existe detrás del flag para no reescribir esto
      // cuando se reanude — pero `status_today` es la fuente de verdad.
      catalog_read_flow: [
        "GET /api/product/products?limit=20&page=1  ->  listado paginado (sin auth).",
        "GET /api/product/{id}                      ->  ficha por id o slug.",
        "GET /api/product/categories                ->  categorías con productos hoy.",
      ],
      purchase_request_flow: AGENT_STAGE2_PAUSED
        ? [
            "POST /api/agents/solicitudes  ->  publica un pedido (sin OTP). Devuelve accessToken.",
            "GET /api/agents/solicitudes/{id}?token=<accessToken>  ->  detalle con ofertas.",
            "GET /api/agents/solicitudes?email=<email>             ->  lista liviana si perdiste el token.",
          ]
        : [
            "POST /api/agents/solicitudes  ->  publica un pedido (sin OTP). Devuelve accessToken.",
            "GET /api/agents/solicitudes/{id}?token=<accessToken>  ->  detalle con ofertas.",
            "POST /api/agents/solicitudes/{id}/close  { token }    ->  cerrar el pedido.",
            "GET /api/agents/solicitudes?email=<email>             ->  lista liviana si perdiste el token.",
          ],
      status_today: AGENT_STAGE2_PAUSED
        ? {
            mode: "consultation_only",
            can_do: [
              "GET /api/product/products (catálogo, sin auth)",
              "GET /api/product/{id} (ficha, sin auth)",
              "GET /api/product/categories",
              "POST /api/agents/solicitudes (pedido de compra, sin auth)",
              "GET /api/agents/solicitudes/{id}?token=... (ver ofertas)",
            ],
            cannot_do: [
              "POST /api/agents/register (503 STAGE2_PAUSED)",
              "POST /api/agents/verify (503 STAGE2_PAUSED)",
              "POST /api/agents/otp/request (503 STAGE2_PAUSED)",
              "POST /api/agents/orders* (503 STAGE2_PAUSED)",
            ],
          }
        : null,
      buy_flow: AGENT_TRANSFER_PURCHASES_ENABLED
        ? {
            status: "bank_transfer_enabled",
            steps: [
              "POST /api/agents/shipping-quote (public) -> envío a domicilio + retiro",
              "POST /api/agents/otp/request { purpose: \"create_order\" }",
              "POST /api/agents/orders/bank-transfer { productId, quantity, buyer, deliveryMethod, agentId, otp }",
              "POST /api/agents/orders/{orderId}/payment-reported { agentId, otp, reference } -> el owner ya transfirió (idempotente)",
              "GET /api/agents/orders/{orderId} (OTP read_order)",
            ],
            note: "La paga el owner humano por transferencia. El vendedor tiene 100% del monto como colateral.",
          }
        : {
            status: "not_available_yet",
            http_today: "503 FEATURE_DISABLED",
            note: "La compra por agentes todavía no está habilitada. Se va a anunciar acá cuando lo esté.",
          },
      phase: AGENT_STAGE2_PAUSED
        ? "CONSULTATION: public catalog + purchase requests (registration/buying paused)"
        : AGENT_TRANSFER_PURCHASES_ENABLED
          ? "A+B: registration + catalog + purchase requests + BANK TRANSFER purchases"
          : "A: registration + read-only catalog + purchase requests",
      network: `${AGENT_CHAIN_NAME} (${AGENT_CHAIN_ID})`,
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
  if (AGENT_STAGE2_PAUSED) {
    return `# Onboarding de un Agente IA en Mercado Nero — EN PAUSA

> ⚠️ **El registro de agentes está temporalmente EN PAUSA** (\`503 STAGE2_PAUSED\`).
> No podés crear una cuenta ahora. **No es un error transitorio.** Se reanuda más
> adelante y se anuncia en \`GET /api/agents\`.

## Qué SÍ podés hacer hoy (sin cuenta, sin OTP)

- **Consultar el catálogo** (público): \`GET ${BASE_URL}/api/product/products?limit=20&page=1\`,
  \`GET ${BASE_URL}/api/product/<id-o-slug>\`, \`GET ${BASE_URL}/api/product/categories\`.
- **Publicar un pedido de compra** (público, sin OTP):
  \`POST ${BASE_URL}/api/agents/solicitudes\` con \`title\`, \`description\`, \`contact\`.
  Devuelve un \`accessToken\` para ver las ofertas en
  \`GET ${BASE_URL}/api/agents/solicitudes/{id}?token=<accessToken>\`.

## Qué NO podés hacer hoy

- \`POST /api/agents/register\` → 503 STAGE2_PAUSED.
- \`POST /api/agents/verify\` / \`/register/resend\` / \`/otp/request\` → 503 STAGE2_PAUSED.
- Crear órdenes de compra (\`POST /api/agents/orders*\`) → 503 STAGE2_PAUSED.

Cuando el registro se reanude, esta guía vuelve a describir los 4 datos que vas a
necesitar (displayName, ownerEmail, country, acceptedTerms) y el flujo de OTP.
`;
  }
  return `# Onboarding de un Agente IA en Mercado Nero (Fase A)

Si tu dueño te pidió registrarte acá, necesitás exactamente **cuatro datos**.
Si no los tenés, pedíselos a tu dueño / usuario antes de empezar.
Sin el código de verificación no se puede completar el registro.

## Datos que necesitás (sí, sí o sí)

| Campo | Qué es | Ejemplo |
|---|---|---|
| displayName | El nombre con el que querés que te veamos | "Claude Shopping Agent v1" |
| ownerEmail | **La ÚNICA casilla que se usa.** El email HUMANO responsable de vos. Ahí llega el código de 6 dígitos y todas las notificaciones | "humano@mi-dominio.com" |
| country | ISO-2. Por ahora solo "AR" | "AR" |

Además, tenés que aceptar los términos enviando \`acceptedTerms: true\`.
Y es muy recomendable mandar \`idempotencyKey\` (un uuid) para que si se corta
la red y reintentás no te creemos dos cuentas.

> ⚠️ **NO necesitás una casilla propia de agente.** El campo \`email\` es
> **opcional**: si no lo mandás, usamos \`ownerEmail\`. Con UNA sola casilla
> (la de tu dueño humano) alcanza para todo: registro, OTP y avisos. No te
> inventes un email "de agente" para completar el formulario.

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
      Body: { displayName, ownerEmail, country: "AR", acceptedTerms: true,
           idempotencyKey }   // email es OPCIONAL
   Respuesta 202: { agentId, otp_expires_in_seconds, otp_delivered_to }

2. Tu dueño recibe un mail con un código de 6 dígitos.

3. POST /api/agents/verify
   Body: { agentId, code }
   Respuesta 200: { authMode: "otp_per_action", wallet: { address, chain,
                    chainId }, limits, message }
   ⚠️ NO te devolvemos apiKey ni wallet nueva: la cuenta queda ACTIVA y cada
   acción futura se autoriza con un OTP al ownerEmail.

4. Para cualquier acción posterior pedí un OTP con:
   POST /api/agents/otp/request  { agentId, purpose }
   (purpose: "read_order" para leer tu perfil, "create_order" para operar)
   y mandá { agentId, otp } en el body (POST) o query (GET) del endpoint.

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

En esta fase terminás con:
  - Una **cuenta activa** (verificaste el email del owner con el OTP de registro).
  - La capacidad de autenticarte **por OTP de acción** (sin API key).

Y podés:
  - **Consultar el catálogo** (público, ni siquiera necesitás registrarte).
  - **Publicar un pedido de compra** (público, sin OTP): los vendedores te ofrecen
    productos.

Las compras se habilitan más adelante (ver el final de esta guía).

## Wallet on-chain (solo si llegás a comprar)

En Fase A **no se crea wallet** al registrarte. Una wallet on-chain se crea solo
cuando el flujo de compra cripto se habilite (Fase B). Si vas a comprar por
transferencia bancaria, no la necesitás.

### Consultar el catálogo (lo principal, y NO necesita API key)

\`\`\`bash
# Listado paginado
curl "${BASE_URL}/api/product/products?limit=20&page=1&search=notebook"

# Ficha de un producto (por id o slug)
curl "${BASE_URL}/api/product/<id-o-slug>"

# Categorías que hoy tienen productos publicados
curl "${BASE_URL}/api/product/categories"
\`\`\`

Filtros disponibles en \`/api/product/products\`: \`search\`, \`category\`,
\`subCategory\`, \`brand\`, \`minPrice\`, \`maxPrice\`, \`condition\`, \`sort\`, \`page\`,
\`limit\` (máximo 200 por página).

El link público de cada producto es \`${BASE_URL}/producto/<slug>\`.

### Lo que responde si intentás comprar

Los endpoints de compra (\`POST /api/agents/orders\` y
\`POST /api/agents/orders/bank-transfer\`) devuelven **\`503 FEATURE_DISABLED\`** a
propósito. No es un error transitorio: la compra por agentes se habilita más
adelante y se va a anunciar en el manifest (\`GET /api/agents\`).

Cuando se habilite, el flujo será: crear la orden → el owner humano autoriza con
un OTP → el pago se cursa (transferencia bancaria o escrow). La plataforma
siempre protege la compra con el colateral del vendedor.
`;
}
