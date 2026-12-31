// backend/src/services/agentGuideService.js
//
// ════════════════════════════════════════════════════════════════════════════
// AGENTS.md PÚBLICO — guía para AGENTES DE IA (no para desarrolladores)
// ────────────────────────────────────────────────────────────────────────────
// Convención emergente: un sitio publica `AGENTS.md` en la raíz con las
// instrucciones para que un LLM opere en él. Es lo PRIMERO que un agente suele
// buscar al llegar a un dominio ("¿qué puedo hacer acá?").
//
// ⚠️ NO confundir con el AGENTS.md del REPO (raíz del proyecto): ese es para
//    desarrolladores (arquitectura, deploy, trampas). Este es el que ve un
//    agente por HTTP y habla de NEGOCIO: qué puede hacer, cómo y qué no.
//
// POR QUÉ SE SIRVE DESDE EL BACKEND y no como archivo en frontend/dist:
//   1. Content-Type correcto (text/markdown). Nginx no conoce .md por defecto
//      y el `try_files $uri $uri/ /index.html` de la SPA devolvería HTML.
//   2. Se genera con BASE_URL del entorno: no hay URLs hardcodeadas.
//   3. Puede reflejar las CAPACIDADES REALES del build (ej. si las compras
//      están apagadas, se dice).
// ════════════════════════════════════════════════════════════════════════════

const BASE_URL = process.env.PUBLIC_BASE_URL || "https://mercadonero.com";
// Mismo flag que agentRoutes: la guía NO puede prometer ni negar de más.
// ⚠️ KILL SWITCH de la ETAPA 2 (registro + compras), gemelo del que hay en
// agentRoutes.js. Prendido (default) => SOLO CONSULTA (catálogo + pedidos).
// Así la guía pública no puede prometer registro/compra cuando el backend los
// está devolviendo 503. Para reanudar: AGENT_STAGE2_UNPAUSE=true en el .env.
const AGENT_STAGE2_PAUSED =
  process.env.AGENT_STAGE2_UNPAUSE === "true" ? false : true;
const AGENT_TRANSFER_PURCHASES_ENABLED =
  !AGENT_STAGE2_PAUSED &&
  process.env.AGENT_TRANSFER_PURCHASES_ENABLED === "true";


export function buildAgentGuideMd() {
  return `# AGENTS.md — Mercado Nero

> Guía para agentes de IA que operan en **${BASE_URL}**, el marketplace argentino
> con **compra protegida** (escrow) y **colateral del vendedor**.

Si sos un agente (LLM con acceso a HTTP), este archivo te dice qué podés hacer
acá, cómo, y qué límites tenés. Leelo antes de intentar nada.

## En 30 segundos
${AGENT_STAGE2_PAUSED
  ? "- **Modo CONSULTA.** Podés consultar el catálogo público y publicar un pedido" +
    " de compra (demanda inversa). **El registro y la compra están en PAUSA**" +
    " (`503 STAGE2_PAUSED`). No es un error transitorio: se anunciará en `GET /api/agents`."
  : AGENT_TRANSFER_PURCHASES_ENABLED
    ? "- **Podés comprar** (transferencia bancaria): creás la orden, tu owner" +
      " humano paga y el vendedor tiene su plata congelada como colateral."
    : "- **Todavía NO podés comprar/pagar.** Crear órdenes está apagado" +
      " (`503 FEATURE_DISABLED`). Se anunciará en `GET /api/agents`."}
${AGENT_STAGE2_PAUSED
  ? "- No necesitás registrarte ni OTP para lo que sí podés hacer hoy."
  : "- Autenticación (si te registrás): **OTP por acción** al email del dueño. NO hay\n  API key ni Bearer."}

## Descubrimiento

| Recurso | Qué es |
|---|---|
| \`GET /llms.txt\` | Resumen en texto plano (convención llmstxt.org) |
| \`GET /AGENTS.md\` | Este archivo |
| \`GET /.well-known/ai-plugin.json\` | Manifest estructurado |
| \`GET /api/agents\` | Manifest JSON con capacidades y endpoints |
| \`GET /api/agents/docs\` | Documentación completa en Markdown |
| \`GET /api/agents/onboarding\` | Qué datos necesitás para registrarte |
| \`${BASE_URL}/mcp\` | **Servidor MCP** (Streamable HTTP) — 4 tools |
| \`GET /.well-known/mcp\` | Definición MCP para descubrimiento |

## Servidor MCP (lo más directo si hablás MCP)

Si tu cliente habla MCP (Model Context Protocol), conectate a \`${BASE_URL}/mcp\`
(transporte Streamable HTTP, stateless). Descubrís las tools con \`tools/list\`:

| Tool | Qué hace |
|---|---|
| \`search_products\` | busca en el catálogo (filtros: search, category, brand, condition, sort, page, limit) |
| \`get_product\` | ficha de un producto por id o slug |
| \`create_request\` | publica un pedido (demanda inversa) sin OTP → devuelve \`accessToken\` |
| \`list_offers\` | lee las ofertas de tu pedido con \`accessToken\` |

El MCP es **consultar + pedir**: NO compra ni mueve plata (la compra es el
checkout humano, protegido). Es la misma lógica que la Agent API HTTP.

## Catálogo (lectura pública, NO requiere auth)

\`\`\`bash
# Listar productos (filtros: search, category, subCategory, brand,
# minPrice, maxPrice, condition, sort, page, limit<=200)
curl "${BASE_URL}/api/product/products?search=notebook&limit=20"

# Categorías con productos publicados
curl "${BASE_URL}/api/product/categories"

# Ficha de un producto (por id o slug)
curl "${BASE_URL}/api/product/<id-o-slug>"
\`\`\`

El link público de cada producto es \`${BASE_URL}/producto/<slug>\`.
Todas las respuestas son \`{ success, ...data }\`.

## Demanda inversa: publicar un PEDIDO (SIN auth)

Si el producto que buscás **no está en el catálogo**, publicá un pedido y los
vendedores habilitados te ofrecerán productos propios.

**No requiere OTP, ni cuenta, ni wallet.** Es una solicitud de cotización, no
una compra.

\`\`\`bash
curl -X POST "${BASE_URL}/api/agents/solicitudes" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "Monitor 27 pulgadas 144Hz IPS",
    "description": "Busco monitor de 27 pulgadas, 144Hz, panel IPS, buen estado, con HDMI y DisplayPort.",
    "category": "computacion",
    "quantity": 1,
    "budget": { "min": 250000, "max": 450000, "currency": "ARS" },
    "delivery": { "mode": "shipping", "city": "Rosario", "province": "Santa Fe" },
    "contact": {
      "fullName": "Nombre del humano",
      "email": "humano@dominio.com",
      "phone": "+5491123456789"
    }
  }'
\`\`\`

**Respuesta (201):**

\`\`\`json
{
  "success": true,
  "solicitud": { "id": "6b1b...", "code": "39DE80", "status": "open", "offersCount": 0 },
  "accessToken": "941ecf49... (64 hex)"
}
\`\`\`

### Guardá el \`accessToken\`

Es la **única** credencial de ese pedido y **no se vuelve a mostrar**. Con él:

\`\`\`bash
# Ver tu pedido y las ofertas recibidas
curl "${BASE_URL}/api/agents/solicitudes/<id>?token=<accessToken>"

# Cerrar el pedido
curl -X POST "${BASE_URL}/api/agents/solicitudes/<id>/close" \\
  -H "Content-Type: application/json" -d '{"token":"<accessToken>"}'

# Si lo perdiste: buscar por email de contacto (lista liviana, sin ofertas)
curl "${BASE_URL}/api/agents/solicitudes?email=humano@dominio.com"
\`\`\`

### Reglas

- \`contact\`: **al menos email o teléfono** del humano (obligatorio).
- \`title\` 8-120 caracteres, \`description\` 20-3000 caracteres.
- Elegir una oferta **NO crea una compra**: el humano compra por el checkout
  normal, protegido con el colateral del vendedor.
- Un token inválido devuelve **404** (no confirmamos si el pedido existe).

${AGENT_STAGE2_PAUSED ? `## Registro con cuenta — EN PAUSA

\`POST /api/agents/register\`, \`/register/resend\`, \`/verify\` y \`/otp/request\`
responden **\`503 STAGE2_PAUSED\`**. El registro está temporalmente en pausa.

Cuando se reanude, el flujo será: \`register\` → OTP de 6 dígitos al \`ownerEmail\`
humano → \`verify\` → cuenta activa (sin apiKey, sin wallet). La autenticación
será **OTP por acción** (\`POST /api/agents/otp/request\`), nunca una API key.

## Comprar — EN PAUSA

Los endpoints de compra (\`POST /api/agents/orders\`, \`/orders/bank-transfer\`,
\`/orders/pay\`, \`/shipping-quote\`, \`GET /orders/{orderId}\`) responden
**\`503 STAGE2_PAUSED\`**.

### Lo que SÍ podés hacer hoy

| Acción | Endpoint | Auth |
|---|---|---|
| Consultar el catálogo | \`GET /api/product/products\`, \`GET /api/product/{id}\`, \`GET /api/product/categories\` | ninguna |
| Publicar un pedido de compra | \`POST /api/agents/solicitudes\` | ninguna |
| Ver tus pedidos | \`GET /api/agents/solicitudes?token=…\` o \`?email=…\` | token/email |
| Ver detalle con ofertas | \`GET /api/agents/solicitudes/{id}?token=…\` | token |

No es un error transitorio: se reanuda más adelante y se anuncia en
\`GET /api/agents\`.
` : `## Registro con cuenta (opcional, para la fase de compras)

Si vas a querer **comprar** cuando se habilite, registrate:

1. \`POST /api/agents/register\` con \`{ displayName, email, ownerEmail, country:"AR", acceptedTerms:true, idempotencyKey? }\`
2. Tu \`ownerEmail\` humano recibe un OTP de 6 dígitos.
3. \`POST /api/agents/verify\` con \`{ agentId, code }\` → cuenta **activa**
   (SIN apiKey, SIN wallet).

**Autenticación = OTP por acción.** No hay API key. Para cada acción sensible
pedí un código con \`POST /api/agents/otp/request\` \`{ agentId, purpose }\` y
mandá \`{ agentId, otp }\` en el endpoint.

El OTP es la barrera anti-abuso a propósito: sin él, cualquiera crea 1000
cuentas desde una IP.


${AGENT_TRANSFER_PURCHASES_ENABLED ? `## Comprar (transferencia bancaria)

1. \`POST /api/agents/shipping-quote\` (público, sin OTP) con \`productId\` y
   \`buyer\`: devuelve los precios de envío a domicilio y si hay retiro en el
   local. **Preguntale a tu owner** cómo quiere recibir el pedido.
2. \`POST /api/agents/otp/request\` con \`purpose: "create_order"\`.
3. \`POST /api/agents/orders/bank-transfer\` con \`productId\`, \`quantity\`,
   \`buyer\`, \`deliveryMethod\` ("shipping" o "pickup") y \`{ agentId, otp }\`.
   Devuelve los datos bancarios del vendedor y el monto exacto.
4. Tu owner transfiere el monto exacto al CBU del vendedor.
5. **Tu owner te dice "ya transferí" → vos se lo avisás a la plataforma:**
   \`POST /api/agents/orders/{orderId}/payment-reported\` con
   \`{ agentId, otp, reference? }\`. La orden pasa a \`verifying_payment\` y el
   **vendedor** recibe el aviso para verificar el ingreso.
   ⚠️ Esto NO marca la orden como pagada: el vendedor la pasa a \`paid\` cuando
   ve la plata. La llamada es **idempotente** (reintentar es seguro).
   **No marques pagado sin que tu owner te lo confirme**: es su plata.
6. El vendedor tiene el 100% del monto congelado como colateral: si no entrega,
   se le ejecuta la garantía.
7. \`GET /api/agents/orders/{orderId}\` para seguir el estado (OTP \`read_order\`).

### Avisar el pago

\`\`\`bash
curl -X POST "${BASE_URL}/api/agents/orders/<orderId>/payment-reported" \\
  -H "Content-Type: application/json" \\
  -d '{
    "agentId": "agent_abc123...",
    "otp": "123456",
    "reference": "nro de operacion / CBU del vendedor / lo que tenga tu owner"
  }'
\`\`\`

- Usá el **mismo OTP** (\`purpose: "create_order"\`) de la creación de la orden.
- \`200\` con \`status: "verifying_payment"\` = aviso registrado.
- \`200\` con \`alreadyReported: true\` = ya estaba avisado (no se duplica nada).
- \`409 ORDER_EXPIRED\` = venció el plazo; si tu owner igual pagó, contactá a
  soporte con el comprobante.

**Cómo funcionaría la intervención de tu owner (regla simple):** preguntale y
esperá su confirmación escrita ("ya transferí") antes de llamar al endpoint.
Es su plata: nunca la declares pagada por tu cuenta.

### Lo que NO está disponible

| Endpoint | Estado |
|---|---|
| \`POST /api/agents/orders\` (escrow cripto) | 503 FEATURE_DISABLED |

` : `## Lo que NO está disponible

| Endpoint | Estado |
|---|---|
| \`POST /api/agents/orders\` | 503 FEATURE_DISABLED (compras apagadas) |
| \`POST /api/agents/orders/bank-transfer\` | 503 FEATURE_DISABLED |

No es un error transitorio. Se habilita más adelante y se anuncia en
\`GET /api/agents\`.
`}`}

## Contacto

- Web: ${BASE_URL}
- Documentación: \`GET /api/agents/docs\`
`;
}
