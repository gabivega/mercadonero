// backend/src/services/mcpEventService.js
//
// ════════════════════════════════════════════════════════════════════════════
// SERVICIO: TELEMETRÍA DEL MCP (colección mcp_events)
// ────────────────────────────────────────────────────────────────────────────
// Dos responsabilidades:
//   1. `recordMcpEvent`  → registrar UNA llamada a una tool (best-effort).
//   2. `getMcpStats`     → agregados para el panel admin "Agentes".
//
// ⚠️ PRIVACIDAD: `recordMcpEvent` NO acepta ni persiste accessToken, email,
// teléfono, nombre ni textos del pedido. Es responsabilidad del llamador pasar
// sólo los campos permitidos; acá además hacemos una lista blanca explícita
// (si mañana alguien agrega un campo al objeto, no se filtra: se descarta).
//
// ⚠️ NO BLOQUEA: si Mongo falla, la tool responde igual. El registro se hace
// con `.catch()` silencioso desde el handler de la tool; `recordMcpEvent` nunca
// lanza hacia arriba.
// ════════════════════════════════════════════════════════════════════════════

import crypto from "node:crypto";
import McpEvent from "../models/McpEvent.js";

// ── HMAC DE IP ──────────────────────────────────────────────────────────────
// La IP no se guarda en claro: se guarda su HMAC con un secreto del servidor.
// Secreto: `MCP_IP_HMAC_SECRET` (si falta, caemos a `AGENT_API_KEY_PEPPER` y
// por último a un literal de desarrollo — en prod el secreto está seteado).
const hmacSecret = () =>
  process.env.MCP_IP_HMAC_SECRET ||
  process.env.AGENT_API_KEY_PEPPER ||
  "mercadonero-mcp-dev-secret";

export function hashIp(ip) {
  const value = String(ip || "").trim();
  if (!value) return "";
  return crypto.createHmac("sha256", hmacSecret()).update(value).digest("hex");
}

// ── LISTA BLANCA DE CAMPOS ──────────────────────────────────────────────────
// Sólo estos campos se persisten. Cualquier otro (accessToken, email, phone,
// fullName, description, title…) se descarta en silencio.
const ALLOWED_FIELDS = [
  "tool",
  "result",
  "errorCode",
  "durationMs",
  "client",
  "clientVersion",
  "userAgent",
  "ipHash",
  "search",
  "filters",
  "resultCount",
  "productId",
  "solicitudId",
  "source",
];

const ALLOWED_FILTERS = [
  "category",
  "brand",
  "condition",
  "sort",
  "page",
  "limit",
  "minPrice",
  "maxPrice",
];

/**
 * Recorta el objeto de evento a la lista blanca. Todo lo demás se descarta.
 * @param {object} event
 */
export function sanitizeEvent(event = {}) {
  const out = {};
  for (const key of ALLOWED_FIELDS) {
    if (event[key] === undefined || event[key] === null) continue;
    if (key === "filters") {
      const f = event.filters || {};
      const cleanFilters = {};
      for (const fk of ALLOWED_FILTERS) {
        if (f[fk] !== undefined && f[fk] !== null) cleanFilters[fk] = f[fk];
      }
      if (Object.keys(cleanFilters).length > 0) out.filters = cleanFilters;
      continue;
    }
    out[key] = event[key];
  }
  return out;
}

/**
 * Registra una llamada a una tool. Best-effort: nunca lanza.
 * @param {object} event
 * @returns {Promise<void>}
 */
export async function recordMcpEvent(event = {}) {
  try {
    const payload = sanitizeEvent(event);
    if (!payload.tool) return;
    await McpEvent.create(payload);
  } catch (err) {
    // El tracking NUNCA debe romper una tool. Log mínimo y seguir.
    console.warn("[mcpEventService] no se pudo registrar el evento:", err?.message || err);
  }
}

// ── AGREGADOS PARA EL PANEL ADMIN ──────────────────────────────────────────
/**
 * Devuelve los agregados del panel "Agentes". Ventana configurable (`days`).
 *
 * Métricas:
 *   · callsPerDay      → llamadas por día (últimos N días)
 *   · clients          → clientes distintos y su conteo
 *   · tools            → uso por tool
 *   · topSearches      → búsquedas más frecuentes
 *   · zeroResultSearches → búsquedas SIN resultados (oportunidad de demanda)
 *   · requests         → pedidos (solicitudes) creados por MCP
 *   · visits           → visitas (get_product + search con resultado)
 *   · orders           → órdenes por MCP (hoy 0: no tocamos Order; queda 0 hasta
 *                        que se persista el origen)
 */
export async function getMcpStats({ days = 30 } = {}) {
  const parsedDays = Math.min(365, Math.max(1, parseInt(days, 10) || 30));
  const since = new Date(Date.now() - parsedDays * 24 * 60 * 60 * 1000);

  const match = { createdAt: { $gte: since } };

  const [
    callsPerDay,
    clients,
    tools,
    topSearches,
    zeroResultSearches,
    totals,
    uniqueIps,
  ] = await Promise.all([
    // Llamadas por día (YYYY-MM-DD).
    McpEvent.aggregate([
      { $match: match },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    McpEvent.aggregate([
      { $match: match },
      { $group: { _id: "$client", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 20 },
    ]),
    McpEvent.aggregate([
      { $match: match },
      { $group: { _id: "$tool", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]),
    // Búsquedas más frecuentes (sólo search_products con término).
    McpEvent.aggregate([
      {
        $match: {
          ...match,
          tool: "search_products",
          search: { $nin: ["", null] },
        },
      },
      { $group: { _id: "$search", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 20 },
    ]),
    // Búsquedas SIN resultados (resultCount === 0 y con término).
    McpEvent.aggregate([
      {
        $match: {
          ...match,
          tool: "search_products",
          search: { $nin: ["", null] },
          resultCount: 0,
        },
      },
      {
        $group: {
          _id: "$search",
          count: { $sum: 1 },
          lastAt: { $max: "$createdAt" },
        },
      },
      { $sort: { count: -1 } },
      { $limit: 30 },
    ]),
    McpEvent.aggregate([
      { $match: match },
      {
        $group: {
          _id: null,
          calls: { $sum: 1 },
          ok: { $sum: { $cond: [{ $eq: ["$result", "ok"] }, 1, 0] } },
          errors: { $sum: { $cond: [{ $eq: ["$result", "error"] }, 1, 0] } },
          requestsCreated: {
            $sum: {
              $cond: [
                { $and: [{ $eq: ["$tool", "create_request"] }, { $eq: ["$result", "ok"] }] },
                1,
                0,
              ],
            },
          },
          productViews: {
            $sum: {
              $cond: [
                { $and: [{ $eq: ["$tool", "get_product"] }, { $eq: ["$result", "ok"] }] },
                1,
                0,
              ],
            },
          },
          searches: {
            $sum: { $cond: [{ $eq: ["$tool", "search_products"] }, 1, 0] },
          },
          avgDurationMs: { $avg: "$durationMs" },
        },
      },
    ]),
    // IPs únicas (hash) = una aproximación de usuarios únicos.
    McpEvent.distinct("ipHash", {
      ...match,
      ipHash: { $nin: ["", null] },
    }),
  ]);

  const totalDoc = totals[0] || {};
  const totalCalls = totalDoc.calls || 0;
  const requestsCreated = totalDoc.requestsCreated || 0;

  return {
    windowDays: parsedDays,
    since,
    totals: {
      calls: totalCalls,
      ok: totalDoc.ok || 0,
      errors: totalDoc.errors || 0,
      requests: requestsCreated,
      // "visitas": aperturas de ficha de producto + búsquedas con resultado.
      visits: (totalDoc.productViews || 0) + (totalDoc.searches || 0),
      avgDurationMs: Math.round(totalDoc.avgDurationMs || 0),
      uniqueIps: uniqueIps.length,
      // Órdenes por MCP: 0 a propósito. El MCP no toca Order en esta entrega.
      orders: 0,
    },
    callsPerDay: callsPerDay.map((d) => ({ date: d._id, count: d.count })),
    clients: clients.map((c) => ({ client: c._id || "desconocido", count: c.count })),
    tools: tools.map((t) => ({ tool: t._id || "desconocido", count: t.count })),
    topSearches: topSearches.map((s) => ({ search: s._id, count: s.count })),
    zeroResultSearches: zeroResultSearches.map((s) => ({
      search: s._id,
      count: s.count,
      lastAt: s.lastAt,
    })),
  };
}
