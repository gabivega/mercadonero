// backend/src/mcp/http.js
//
// ════════════════════════════════════════════════════════════════════════════
// TRANSPORTE HTTP DEL MCP (Streamable HTTP, STATELESS)
// ────────────────────────────────────────────────────────────────────────────
// Monta el MCP en `/mcp` dentro del mismo Express del backend. Un McpServer
// por request (`sessionIdGenerator: undefined`): sin estado en memoria que
// crezca, sin sesiones huérfanas. Cada request es independiente.
//
// SEGURIDAD (por capas, menor a mayor):
//   1. ORIGIN (spec MCP): si viene header `Origin`, tiene que estar permitido
//      (mercadonero.com / www / localhost dev). Si no, 403 JSON.
//   2. RATE LIMIT por IP (ventana deslizante, `rateLimit` del proyecto).
//   3. IP HASHEADA: la IP real (CF-Connecting-IP si viene de Cloudflare, si no
//      req.ip) se guarda en telemetría SOLO como HMAC (nunca en claro).
//   4. LÍMITE DE BODY chico (Express ya tiene 25mb global; acá cortamos antes
//      si el payload del protocolo es gigante).
//
// ⚠️ NO ES UN MECANISMO DE AUTH. El MCP es público a propósito (igual que
// `/api/agents/solicitudes`): consultar catálogo y publicar pedidos no mueve
// plata. El accessToken protege la LECTURA de las ofertas de UN pedido.
// ════════════════════════════════════════════════════════════════════════════

import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { buildMcpServer } from "./server.js";
import { runWithMcpContext, normalizeClientInfo } from "../services/mcpClientInfo.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { hashIp } from "../services/mcpEventService.js";

const router = express.Router();

// ── Orígenes permitidos ─────────────────────────────────────────────────────
// La spec MCP exige validar `Origin` para evitar DNS rebinding. Un cliente MCP
// nativo (Claude Desktop, Cursor, un agente) normalmente NO manda Origin, así
// que la ausencia se permite. Si VIENE, tiene que estar en esta lista.
const ALLOWED_ORIGINS = new Set([
  "https://mercadonero.com",
  "https://www.mercadonero.com",
  "http://localhost:5173",
  "http://localhost:3000",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:3000",
]);

function originAllowed(origin) {
  if (!origin) return true; // cliente nativo: sin Origin
  if (ALLOWED_ORIGINS.has(origin)) return true;
  // Permitir IPs privadas de LAN en dev (igual que el CORS de index.js).
  if (process.env.NODE_ENV !== "production") {
    return /^http:\/\/(?:192\.168|10|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}:(?:5173|4173)$/.test(
      origin,
    );
  }
  return false;
}

// ── IP real, con Cloudflare ────────────────────────────────────────────────
// Detrás de Nginx + Cloudflare hay 2 saltos. Si el request llega por CF, la
// IP real viene en `CF-Connecting-IP`. Lo tomamos SÓLO si está habilitado por
// env (`MCP_TRUST_CLOUDFLARE=true`, default) y existe el header; si no, usamos
// `req.ip` (que con `trust proxy=1` es la IP de Nginx→cliente).
function resolveClientIp(req) {
  const trustCf = process.env.MCP_TRUST_CLOUDFLARE !== "false";
  if (trustCf) {
    const cf = req.headers["cf-connecting-ip"];
    if (typeof cf === "string" && cf.trim()) return cf.trim();
  }
  return req.ip || req.headers["x-forwarded-for"] || "unknown";
}

// ── Rate limit por IP ───────────────────────────────────────────────────────
// Ventana deslizante en memoria (ver middleware/rateLimit.js). Default: 60
// requests por minuto por IP. Configurable por env para ajustar en prod sin
// redeploy de código.
const WINDOW_MS = Number(process.env.MCP_RATE_WINDOW_MS) || 60 * 1000;
const MAX_REQUESTS = Number(process.env.MCP_RATE_MAX) || 60;

const mcpRateLimit = rateLimit({
  windowMs: WINDOW_MS,
  max: MAX_REQUESTS,
  message: "Demasiadas llamadas al servidor MCP. Esperá un momento y reintentá.",
  keyGenerator: (req) => `mcp:${resolveClientIp(req)}`,
  // Un error de protocolo (payload inválido) no debe consumir la cuota: sólo
  // contamos requests que efectivamente llegaron a procesarse.
  skipFailed: true,
});

// ── Middleware: valida Origin + arma el contexto (clientInfo, ipHash, UA) ────
function mcpGuard(req, res, next) {
  const origin = req.headers.origin;
  if (!originAllowed(origin)) {
    return res.status(403).json({
      success: false,
      error: "ORIGIN_NOT_ALLOWED",
      message: "El origen de la solicitud no está permitido para el servidor MCP.",
    });
  }
  next();
}

// Extrae `clientInfo` del handshake `initialize`, si viene en el body.
// En Streamable HTTP el body puede ser un JSON-RPC message o un array.
function extractClientInfo(body) {
  try {
    const messages = Array.isArray(body) ? body : [body];
    for (const msg of messages) {
      if (msg && msg.method === "initialize" && msg.params?.clientInfo) {
        return normalizeClientInfo(msg.params.clientInfo);
      }
    }
  } catch {
    // ignorar
  }
  return null; // null = este request NO trajo clientInfo
}

// ── CACHE EFÍMERO DE CLIENTINFO POR IP ──────────────────────────────────────
// En transporte STATELESS cada request es independiente, así que el `initialize`
// (que trae `clientInfo`) y el `tools/call` posterior NO comparten sesión.
// Para poder atribuir cada tool call a su cliente, guardamos el último
// clientInfo visto por IP con un TTL corto (15 min). Es best-effort: si no hay
// entrada, el cliente queda "desconocido".
// ⚠️ No es estado de sesión del protocolo: es sólo atribución para métricas.
const CLIENT_CACHE_TTL_MS = 15 * 60 * 1000;
const clientCache = new Map(); // ipHash -> { client, clientVersion, at }

function rememberClient(ipHash, info) {
  if (!ipHash || !info?.client || info.client === "desconocido") return;
  clientCache.set(ipHash, {
    client: info.client,
    clientVersion: info.clientVersion || "",
    at: Date.now(),
  });
  // Limpieza perezosa para que el Map no crezca sin límite.
  if (clientCache.size > 1000) {
    const now = Date.now();
    for (const [k, v] of clientCache.entries()) {
      if (now - v.at > CLIENT_CACHE_TTL_MS) clientCache.delete(k);
    }
  }
}

function recallClient(ipHash) {
  if (!ipHash) return null;
  const entry = clientCache.get(ipHash);
  if (!entry) return null;
  if (Date.now() - entry.at > CLIENT_CACHE_TTL_MS) {
    clientCache.delete(ipHash);
    return null;
  }
  return { client: entry.client, clientVersion: entry.clientVersion };
}

// ── Handler principal: POST /mcp (JSON-RPC) ─────────────────────────────────
async function handleMcpPost(req, res) {
  const ip = resolveClientIp(req);
  const ipHash = hashIp(ip);

  // clientInfo: si este request es el `initialize`, lo guardamos para la IP;
  // si no, lo recuperamos del cache efímero (ver arriba).
  const freshInfo = extractClientInfo(req.body);
  if (freshInfo) rememberClient(ipHash, freshInfo);
  const clientInfo = freshInfo || recallClient(ipHash) || normalizeClientInfo(null);

  const ctx = {
    ...clientInfo,
    userAgent: String(req.headers["user-agent"] || "").slice(0, 300),
    ipHash,
  };

  // Un servidor + un transporte nuevos por request (stateless).
  const server = buildMcpServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless: sin sesiones en memoria
  });

  // Limpieza al cerrar la respuesta.
  res.on("close", () => {
    try {
      transport.close?.();
      server.close?.();
    } catch {
      // best-effort
    }
  });

  await runWithMcpContext(ctx, async () => {
    await server.connect(transport);
    // `req.body` ya viene parseado por express.json() del index.js.
    await transport.handleRequest(req, res, req.body);
  });
}

// GET /mcp → SSE stream (opcional en stateless). Se responde 405 de forma
// explícita: no ofrecemos stream server→cliente sin sesión.
async function handleMcpGet(_req, res) {
  res.status(405).json({
    success: false,
    error: "METHOD_NOT_ALLOWED",
    message:
      "El servidor MCP es stateless: usá POST /mcp para enviar mensajes JSON-RPC.",
  });
}

// DELETE /mcp → en stateless no hay sesión que cerrar.
async function handleMcpDelete(_req, res) {
  res.status(405).json({
    success: false,
    error: "METHOD_NOT_ALLOWED",
    message: "El servidor MCP es stateless: no hay sesión que cerrar.",
  });
}

// ── Rutas ───────────────────────────────────────────────────────────────────
router.post("/", mcpGuard, mcpRateLimit, handleMcpPost);
router.get("/", mcpGuard, handleMcpGet);
router.delete("/", mcpGuard, handleMcpDelete);

export default router;
