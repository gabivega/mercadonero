// backend/src/models/McpEvent.js
//
// ════════════════════════════════════════════════════════════════════════════
// MCP_EVENTS — telemetría de las llamadas al servidor MCP
// ────────────────────────────────────────────────────────────────────────────
// Un documento por llamada a una tool. Sirve para el panel admin "Agentes":
// llamadas por día, clientes, tools usadas, búsquedas frecuentes / SIN
// resultados, pedidos y visitas.
//
// ⚠️ REGLA DE PRIVACIDAD (dura): acá NUNCA se guarda
//    · el `accessToken` de un pedido (es la credencial),
//    · email, teléfono, nombre ni ningún texto del pedido,
//    · la IP en claro (sólo su HMAC).
// Si esos datos se filtran a esta colección, el tracking pasa a ser un
// problema de privacidad y no una métrica. Ver `mcpEventService.redactForEvent`.
//
// Retención: TTL de 180 días sobre `createdAt` (Mongo borra solo).
// ════════════════════════════════════════════════════════════════════════════

import mongoose from "mongoose";
const { Schema } = mongoose;

// Resultado de la llamada. "error" cubre tanto validaciones como fallos.
const RESULTS = ["ok", "error"];

const mcpEventSchema = new Schema(
  {
    // ── QUÉ SE LLAMÓ ────────────────────────────────────────────────────
    tool: { type: String, required: true, trim: true, maxlength: 60, index: true },
    result: { type: String, enum: RESULTS, default: "ok", index: true },
    // Código de error propio (ej. CONTACT_REQUIRED, INVALID_INPUT). Vacío si ok.
    errorCode: { type: String, trim: true, default: "", maxlength: 60 },
    // Duración de la tool en milisegundos (para detectar queries lentas).
    durationMs: { type: Number, default: 0, min: 0 },

    // ── CLIENTE ─────────────────────────────────────────────────────────
    // Lo que el protocolo informa en el handshake (clientInfo). Si el cliente
    // no lo manda, queda "desconocido" (NUNCA inventamos un nombre).
    client: { type: String, trim: true, default: "desconocido", maxlength: 80, index: true },
    clientVersion: { type: String, trim: true, default: "", maxlength: 40 },
    userAgent: { type: String, trim: true, default: "", maxlength: 300 },
    // IP anonimizada: HMAC-SHA256 con secreto del servidor. NO se guarda la IP.
    ipHash: { type: String, trim: true, default: "", maxlength: 64, index: true },

    // ── PARÁMETROS (sólo los no sensibles) ──────────────────────────────
    // Término de búsqueda normalizado (para "búsquedas frecuentes").
    search: { type: String, trim: true, default: "", maxlength: 200 },
    // Filtros de búsqueda aplicados (category/brand/condition/sort/page/limit).
    filters: {
      category: { type: String, trim: true, default: "", maxlength: 80 },
      brand: { type: String, trim: true, default: "", maxlength: 80 },
      condition: { type: String, trim: true, default: "", maxlength: 40 },
      sort: { type: String, trim: true, default: "", maxlength: 40 },
      page: { type: Number, default: 0 },
      limit: { type: Number, default: 0 },
      minPrice: { type: Number, default: 0 },
      maxPrice: { type: Number, default: 0 },
    },
    // Cantidad de resultados devueltos (para "búsquedas SIN resultados").
    resultCount: { type: Number, default: 0, min: 0 },
    // Referencias al objeto que tocó la tool (si aplica).
    productId: { type: String, trim: true, default: "", maxlength: 64 },
    solicitudId: { type: String, trim: true, default: "", maxlength: 64 },
    // Origen declarado (para distinguir MCP de web en métricas).
    source: { type: String, trim: true, default: "mcp", maxlength: 20 },

    // ── CUÁNDO ──────────────────────────────────────────────────────────
    // ⚠️ sin `index: true`: el índice sobre createdAt se declara UNA sola vez
    // abajo (con expireAfterSeconds). Poner ambos duplica el índice.
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false },
);

// ── ÍNDICES ────────────────────────────────────────────────────────────────
// 1) BORRADO AUTOMÁTICO A LOS 180 DÍAS (TTL). `expireAfterSeconds` cuenta desde
//    `createdAt`: Mongo borra el documento solo, sin cron ni script.
mcpEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 24 * 60 * 60 });

// 2) Panel: llamadas por día y por tool.
mcpEventSchema.index({ tool: 1, createdAt: -1 });
// 3) Panel: clientes y su última actividad.
mcpEventSchema.index({ client: 1, createdAt: -1 });
// 4) Panel: búsquedas sin resultados.
mcpEventSchema.index({ tool: 1, resultCount: 1, createdAt: -1 });

const McpEvent = mongoose.model("McpEvent", mcpEventSchema);

export default McpEvent;
