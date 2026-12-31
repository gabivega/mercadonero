// backend/src/services/mcpClientInfo.js
//
// ════════════════════════════════════════════════════════════════════════════
// CLIENT INFO DEL MCP — quién nos está hablando
// ────────────────────────────────────────────────────────────────────────────
// El protocolo MCP manda `clientInfo` en el handshake `initialize`. En
// transporte STATELESS no hay sesión persistente donde guardarlo, así que lo
// propagamos por request vía un AsyncLocalStorage (o un Map efímero).
//
// Regla: si el cliente NO informa `clientInfo`, queda "desconocido". NO
// inventamos un nombre ni derivamos uno del User-Agent (hay bots que se
// camuflan de navegador; preferimos "desconocido" honesto).
// ════════════════════════════════════════════════════════════════════════════

import { AsyncLocalStorage } from "node:async_hooks";

const als = new AsyncLocalStorage();

/**
 * Envuelve un handler para que el contexto (clientInfo) esté disponible en la
 * cadena de llamadas (ej. dentro de las tools).
 */
export function runWithMcpContext(ctx, fn) {
  return als.run(ctx || {}, fn);
}

/** Devuelve el contexto actual (o `{}`). */
export function getMcpContext() {
  return als.getStore() || {};
}

/**
 * Normaliza un `clientInfo` del protocolo a los campos que guardamos.
 * @param {object} info  { name, version } (puede venir undefined)
 */
export function normalizeClientInfo(info) {
  if (!info || typeof info !== "object") {
    return { client: "desconocido", clientVersion: "" };
  }
  const name = String(info.name || "").trim().slice(0, 80);
  const version = String(info.version || "").trim().slice(0, 40);
  return {
    client: name || "desconocido",
    clientVersion: version,
  };
}
