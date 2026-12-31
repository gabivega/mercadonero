// backend/test/mcp/mcpEventPrivacy.test.mjs
// Tests: la telemetría del MCP NO puede guardar datos sensibles.
// (unitario puro sobre el sanitizador; no toca Mongo)
import { test } from "node:test";
import assert from "node:assert/strict";
import { hashIp, sanitizeEvent } from "../../src/services/mcpEventService.js";

test("sanitizeEvent descarta accessToken, email, phone y texto del pedido", () => {
  const out = sanitizeEvent({
    tool: "create_request",
    result: "ok",
    accessToken: "SECRETO",
    email: "a@b.com",
    phone: "+5491100000000",
    description: "texto libre del pedido",
    contact: { email: "a@b.com" },
  });
  assert.equal(out.tool, "create_request");
  assert.equal(out.result, "ok");
  assert.equal(out.accessToken, undefined);
  assert.equal(out.email, undefined);
  assert.equal(out.phone, undefined);
  assert.equal(out.description, undefined);
  assert.equal(out.contact, undefined);
});

test("sanitizeEvent filtra los filtros a la lista blanca", () => {
  const out = sanitizeEvent({
    tool: "search_products",
    filters: { category: "computacion", evil: "drop", condition: "used" },
  });
  assert.deepEqual(out.filters, { category: "computacion", condition: "used" });
});

test("sanitizeEvent descarta un evento sin tool", () => {
  // recordMcpEvent no persiste si falta tool; el sanitizador deja sin tool.
  const out = sanitizeEvent({ result: "ok" });
  assert.equal(out.tool, undefined);
});

test("hashIp es determinístico y devuelve un hex de 64", () => {
  const a = hashIp("1.2.3.4");
  const b = hashIp("1.2.3.4");
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test("hashIp no contiene la IP en claro", () => {
  const h = hashIp("203.0.113.9");
  assert.ok(!h.includes("203"));
  assert.ok(!h.includes("113"));
});

test("hashIp de vacío devuelve string vacío", () => {
  assert.equal(hashIp(""), "");
  assert.equal(hashIp(null), "");
});
