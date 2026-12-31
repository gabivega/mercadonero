// backend/scripts/probeMcp.mjs
//
// ════════════════════════════════════════════════════════════════════════════
// SMOKE TEST DEL SERVIDOR MCP (local, a mano — NO se corre en deploy)
// ────────────────────────────────────────────────────────────────────────────
// Levanta el Express real con el router MCP montado en /mcp y habla el
// protocolo JSON-RPC (Streamable HTTP) como lo haría un cliente MCP:
//
//   1) initialize            → handshake + capabilities
//   2) tools/list            → exactamente 4 tools
//   3) tools/call search_products  → devuelve productos (o lista vacía) + schema ok
//   4) tools/call get_product       → 404 controlado para un id inexistente
//   5) tools/call create_request    → crea pedido + accessToken (sin contacto → error)
//   6) tools/call create_request en serio → crea + token
//   7) tools/call list_offers       → con token correcto / token inválido (404)
//   8) validación de Origin (403 JSON)
//   9) rate limit (header) y limpieza de lo creado en Mongo.
//
// Uso:  cd backend && node scripts/probeMcp.mjs
// ════════════════════════════════════════════════════════════════════════════

import "dotenv/config";
import express from "express";
import mongoose from "mongoose";
import connectDB from "../src/config/database.js";
import mcpRoutes from "../src/mcp/http.js";
import Solicitud from "../src/models/Solicitud.js";
import McpEvent from "../src/models/McpEvent.js";

const log = (...a) => console.log(...a);
let pass = 0;
let fail = 0;
function check(name, cond, extra = "") {
  if (cond) {
    pass++;
    log(`  ✓ ${name} ${extra}`);
  } else {
    fail++;
    log(`  ✗ ${name} ${extra}`);
  }
}

// Cliente JSON-RPC mínimo sobre fetch. El transporte Streamable HTTP de MCP
// acepta un POST con un mensaje JSON-RPC y responde JSON (application/json) o
// un stream SSE (text/event-stream). Nuestro caso (respuestas rápidas) devuelve
// JSON, pero parseamos ambos por las dudas.
async function rpc(url, body, { headers = {} } = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const ct = res.headers.get("content-type") || "";
  let payload = null;
  if (ct.includes("text/event-stream")) {
    const txt = await res.text();
    // Buscamos la línea "data: {...}"
    const m = txt.match(/data:\s*(\{.*\})/s);
    payload = m ? JSON.parse(m[1]) : null;
  } else {
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }
  }
  return { res, payload };
}

function toolCall(id, name, args) {
  return {
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name, arguments: args },
  };
}

function toolPayload(payload) {
  try {
    const sc = payload?.result?.structuredContent;
    if (sc) return sc;
    const txt = payload?.result?.content?.[0]?.text;
    return txt ? JSON.parse(txt) : null;
  } catch {
    return null;
  }
}

async function main() {
  await connectDB();

  // ── Montamos SOLO lo necesario en un Express efímero (puerto random) ─────
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use("/mcp", mcpRoutes);
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const port = srv.address().port;
  const url = `http://127.0.0.1:${port}/mcp`;
  log(`MCP de prueba en ${url}\n`);

  const createdIds = [];

  try {
    // ── 1) initialize ────────────────────────────────────────────────────
    const init = await rpc(url, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "probeMcp", version: "0.1.0" },
      },
    });
    check(
      "initialize responde result con serverInfo",
      init.res.ok && init.payload?.result?.serverInfo?.name === "mercadonero",
      `(status ${init.res.status})`,
    );

    // ── 2) tools/list ────────────────────────────────────────────────────
    const list = await rpc(url, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    });
    const tools = list.payload?.result?.tools || [];
    const names = tools.map((t) => t.name).sort();
    check(
      "tools/list devuelve exactamente 4 tools",
      tools.length === 4 &&
        JSON.stringify(names) ===
          JSON.stringify([
            "create_request",
            "get_product",
            "list_offers",
            "search_products",
          ]),
      `(${names.join(",")})`,
    );
    check(
      "cada tool trae description + inputSchema",
      tools.every((t) => t.description && t.inputSchema),
    );

    // ── 3) search_products ───────────────────────────────────────────────
    const search = await rpc(url, toolCall(3, "search_products", { limit: 5 }));
    const searchData = toolPayload(search.payload);
    check(
      "search_products responde success (sin explotar)",
      search.payload?.result && !search.payload.result.isError,
      `(total=${searchData?.total})`,
    );
    check(
      "search_products NO filtra campos internos (providerRef/moderation)",
      !searchData?.products?.some(
        (p) =>
          p.providerRef !== undefined ||
          p.moderation !== undefined ||
          p.__v !== undefined,
      ),
    );

    // ── 4) get_product inexistente → error controlado (no 500) ───────────
    const missing = await rpc(
      url,
      toolCall(4, "get_product", { id: "000000000000000000000000" }),
    );
    const missingData = toolPayload(missing.payload);
    check(
      "get_product inexistente → isError true con code PRODUCT_NOT_FOUND",
      missing.payload?.result?.isError === true &&
        missingData?.error === "PRODUCT_NOT_FOUND",
    );

    // ── 5) create_request sin contacto → error CONTACT_REQUIRED ──────────
    const noContact = await rpc(
      url,
      toolCall(5, "create_request", {
        title: "Pedido de prueba MCP sin contacto",
        description: "Busco una notebook usada en buen estado con 16GB de RAM.",
        contact: {},
      }),
    );
    const noContactData = toolPayload(noContact.payload);
    check(
      "create_request sin contacto → isError + CONTACT_REQUIRED",
      noContact.payload?.result?.isError === true &&
        noContactData?.error === "CONTACT_REQUIRED",
    );

    // ── 6) create_request real ───────────────────────────────────────────
    const title = `Pedido MCP prueba ${Date.now()}`;
    const create = await rpc(
      url,
      toolCall(6, "create_request", {
        title,
        description:
          "Busco una notebook usada en buen estado con minimo 16GB de RAM y SSD.",
        category: "computacion",
        budget: { min: 100000, max: 300000, currency: "ARS" },
        contact: { fullName: "Probe MCP", email: "probe-mcp@example.com" },
      }),
    );
    const createData = toolPayload(create.payload);
    const solicitudId = createData?.solicitud?.id;
    const accessToken = createData?.accessToken;
    if (solicitudId) createdIds.push(solicitudId);
    check(
      "create_request crea el pedido y devuelve accessToken",
      create.payload?.result && !create.payload.result.isError &&
        Boolean(solicitudId) && Boolean(accessToken),
      `(id=${solicitudId || "?"})`,
    );

    // ── 7) create_request duplicado (mismo contenido) → dedupe ───────────
    const create2 = await rpc(
      url,
      toolCall(7, "create_request", {
        title,
        description:
          "Busco una notebook usada en buen estado con minimo 16GB de RAM y SSD.",
        category: "computacion",
        budget: { min: 100000, max: 300000, currency: "ARS" },
        contact: { fullName: "Probe MCP", email: "probe-mcp@example.com" },
      }),
    );
    const create2Data = toolPayload(create2.payload);
    check(
      "create_request duplicado → deduped true, mismo id",
      create2Data?.deduped === true &&
        String(create2Data?.solicitud?.id) === String(solicitudId),
    );

    // ── 8) list_offers con token correcto ────────────────────────────────
    const offers = await rpc(
      url,
      toolCall(8, "list_offers", {
        solicitudId: String(solicitudId),
        accessToken: String(accessToken),
      }),
    );
    const offersData = toolPayload(offers.payload);
    check(
      "list_offers con token correcto devuelve el pedido",
      offers.payload?.result &&
        !offers.payload.result.isError &&
        offersData?.solicitud?.id === String(solicitudId),
    );

    // ── 9) list_offers con token inválido → 404 uniforme ─────────────────
    const badOffers = await rpc(
      url,
      toolCall(9, "list_offers", {
        solicitudId: String(solicitudId),
        accessToken: "deadbeefdeadbeefdeadbeef",
      }),
    );
    const badOffersData = toolPayload(badOffers.payload);
    check(
      "list_offers con token inválido → error 404 uniforme",
      badOffers.payload?.result?.isError === true &&
        badOffersData?.error === "SOLICITUD_NOT_FOUND",
    );

    // ── 10) Origin no permitido → 403 JSON ───────────────────────────────
    const badOrigin = await rpc(
      url,
      { jsonrpc: "2.0", id: 10, method: "tools/list", params: {} },
      { headers: { Origin: "https://evil.example" } },
    );
    check(
      "Origin no permitido → 403 JSON",
      badOrigin.res.status === 403,
      `(status ${badOrigin.res.status})`,
    );

    // ── 11) telemetría registrada ────────────────────────────────────────
    const evts = await McpEvent.find({ tool: { $in: ["search_products", "create_request"] } })
      .sort({ createdAt: -1 })
      .limit(5)
      .lean();
    check(
      "mcp_events registra las llamadas (sin accessToken en el doc)",
      evts.length > 0 &&
        evts.every(
          (e) =>
            e.accessToken === undefined &&
            e.email === undefined &&
            e.phone === undefined,
        ),
    );
  } finally {
    // limpieza
    if (createdIds.length) {
      await Solicitud.deleteMany({ _id: { $in: createdIds } });
    }
    await McpEvent.deleteMany({
      $or: [
        { search: "probe" },
        { solicitudId: { $in: createdIds } },
        { productId: "000000000000000000000000" },
      ],
    });
    srv.close();
    await mongoose.connection.close();
  }

  log(`\nRESULTADO: ${pass} ok, ${fail} fallos`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error("probeMcp fallo:", err);
  try {
    await mongoose.connection.close();
  } catch {}
  process.exit(1);
});
