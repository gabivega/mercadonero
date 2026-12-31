// backend/src/services/solicitudMcpService.js
//
// ════════════════════════════════════════════════════════════════════════════
// SERVICIO: SOLICITUDES VÍA MCP (fachada sobre solicitudService)
// ────────────────────────────────────────────────────────────────────────────
// El MCP NO duplica la regla de negocio de solicitudes: llama a los MISMOS
// services que usa el endpoint HTTP `/api/agents/solicitudes` (público, sin
// OTP, con accessToken). Este archivo sólo agrega lo específico del canal MCP:
//
//   1. DEDUPE de creación: un agente que reintenta el POST en <10 min recibe
//      la MISMA solicitud y el MISMO accessToken en vez de crear 5 pedidos
//      duplicados. Se guarda un hash corto del contenido + contact (sólo para
//      comparar; NO se persiste el token).
//   2. NO filtra la existencia: `list_offers` con token inválido devuelve
//      siempre el mismo error (404 uniforme), igual que el servicio.
//   3. Traduce errores del service a códigos/MCP-friendly.
//
// ⚠️ PRIVACIDAD: el `accessToken` se devuelve UNA vez al crear y NUNCA se
// guarda en la telemetría (`mcp_events`). Ver `mcpEventService.sanitizeEvent`.
// ════════════════════════════════════════════════════════════════════════════

import crypto from "node:crypto";
import mongoose from "mongoose";
import Solicitud from "../models/Solicitud.js";
import {
  createSolicitud,
  getSolicitudDetailByToken,
} from "./solicitudService.js";

// Ventana de dedupe (el pedido es de un agente: reintentos de red son usuales).
const DEDUPE_WINDOW_MS = 10 * 60 * 1000;

/**
 * Hash corto del contenido del pedido + contacto: dos requests equivalentes
 * tienen el mismo hash. NO se usa como seguridad, sólo para dedupe.
 */
function requestFingerprint(body = {}) {
  const contact = body.contact || {};
  const material = JSON.stringify({
    title: String(body.title || "").trim().toLowerCase(),
    description: String(body.description || "").trim().toLowerCase(),
    email: String(contact.email || "").toLowerCase(),
    phone: String(contact.phone || "").replace(/\D/g, ""),
  });
  return crypto.createHash("sha256").update(material).digest("hex").slice(0, 32);
}

/**
 * Crea un pedido (demanda inversa) desde el MCP.
 * Reusa `solicitudService.createSolicitud` con actor `agent_anon`.
 *
 * @param {object} body  Payload público (title, description, budget, contact…).
 * @returns {Promise<object>} resultado del service.
 */
export async function createMcpRequest(body = {}) {
  const fingerprint = requestFingerprint(body);

  // ── DEDUPE: ¿este mismo agente mandó esto hace <10 min? ─────────────
  // Buscamos por fingerprint guardado en el snapshot del pedido (campo
  // `authorSnapshot.mcpDedupeKey`). Si existe y NO está cerrado, devolvemos
  // el mismo pedido con un token NUEVO (no guardamos el token original).
  try {
    const since = new Date(Date.now() - DEDUPE_WINDOW_MS);
    const existing = await Solicitud.findOne({
      "authorSnapshot.mcpDedupeKey": fingerprint,
      createdAt: { $gte: since },
      status: "open",
    })
      .select("+accessTokenHash")
      .lean();

    if (existing) {
      // ⚠️ NO re-emitimos token: el que tiene el agente (de la 1ra creación)
      // sigue válido. Si pisáramos el hash, invalidaríamos el token que el
      // agente YA guardó — y un reintento de red rompería su propio acceso.
      // Entonces: devolvemos el pedido existente SIN accessToken y decimos
      // explícitamente que es un duplicado (el agente reusa el token que tiene).
      return {
        ok: true,
        solicitud: existing,
        accessToken: null,
        deduped: true,
      };
    }
  } catch (err) {
    // El dedupe es best-effort: si falla, seguimos con la creación normal.
    console.warn("[solicitudMcpService] dedupe fallo:", err?.message || err);
  }

  // ── Creación real (misma regla que el endpoint HTTP) ─────────────────
  // Inyectamos el fingerprint en el snapshot para poder deduplicar luego.
  const bodyWithDedupe = {
    ...body,
    contact: { ...(body.contact || {}), mcpDedupeKey: fingerprint },
  };

  const result = await createSolicitud({
    actor: { kind: "agent_anon" },
    body: bodyWithDedupe,
  });

  // `createSolicitud` arma el snapshot a partir de `contact` en `buildSnapshot`,
  // que NO copia `mcpDedupeKey`. Lo persistimos aparte si la creación fue ok.
  if (result.ok && result.solicitud?._id) {
    try {
      await Solicitud.updateOne(
        { _id: result.solicitud._id },
        { $set: { "authorSnapshot.mcpDedupeKey": fingerprint } },
      );
    } catch {
      // best-effort
    }
  }

  return result;
}

/**
 * Detalle de un pedido + sus ofertas, por `accessToken`.
 * Devuelve siempre 404 uniforme si el token no coincide (no filtra existencia).
 *
 * @param {object} params
 * @param {string} params.solicitudId
 * @param {string} params.accessToken
 */
export async function getMcpRequestOffers({ solicitudId, accessToken }) {
  if (!mongoose.Types.ObjectId.isValid(String(solicitudId || ""))) {
    return {
      ok: false,
      code: "INVALID_ID",
      hint: "El identificador del pedido no es válido.",
      status: 400,
    };
  }

  const result = await getSolicitudDetailByToken({
    solicitudId,
    accessToken: String(accessToken || "").trim(),
  });

  if (!result.ok) {
    // 404 uniforme: no confirmamos existencia.
    return {
      ok: false,
      code: "SOLICITUD_NOT_FOUND",
      hint: "El pedido no existe o el token no es válido.",
      status: 404,
    };
  }

  return { ok: true, solicitud: result.solicitud };
}
