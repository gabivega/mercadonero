// backend/src/controllers/solicitudController.js

//
// ════════════════════════════════════════════════════════════════════════════
// CONTROLLER: SOLICITUDES (DEMANDA INVERSA)
// ────────────────────────────────────────────────────────────────────────────
// El controller es DELGADO a propósito: TODA la regla de negocio vive en
// `services/solicitudService.js` (validación, topes, visibilidad del producto
// ofertado, notificaciones). Acá solo:
//   1. Se arma el `actor` desde la identidad autenticada (req.user / req.agent).
//   2. Se llama al service.
//   3. Se traduce el resultado a la respuesta de la API `{ success, ... }`.
//
// ⚠️ NUNCA se acepta el autor desde el body. El `actor` sale SOLO de
// `req.user._id` (Supabase + attachUser) o de `req.agent.agentId` (verifyAgentAuth).
// ════════════════════════════════════════════════════════════════════════════

import crypto from "node:crypto";
import Solicitud from "../models/Solicitud.js";
import {
  createSolicitud,
  createOffer,
  selectOffer,
  closeSolicitud,
  markOfferClicked,
  listOpenSolicitudes,
  listMySolicitudes,
  getSolicitudDetail,
  getSolicitudDetailByToken,
  closeSolicitudByToken,
} from "../services/solicitudService.js";

// ── helper: responde el resultado del service de forma uniforme ─────────────
// El service devuelve { ok, code, hint, status } o { ok, ...data }. Si el
// resultado trae un `status` definido, lo respetamos (401/404/409/429/400).
// Si no, todo lo demás es `success: true` con el dato correspondiente.
function respondError(res, result) {
  const status = result.status || 400;
  return res.status(status).json({
    success: false,
    error: result.code,
    message: result.hint || "No pudimos completar la operación.",
  });
}

// ── helper: actor humano ────────────────────────────────────────────────────
// `req.user._id` lo inyecta `attachUser` (búsqueda por supabaseId). Si no está,
// el usuario no está en la BD: error explícito en vez de un 500 de cast.
function humanActor(req, res) {
  const userId = req.user?._id;
  if (!userId) {
    res.status(401).json({
      success: false,
      error: "USER_NOT_SYNCED",
      message: "Tu cuenta no está sincronizada. Volvé a iniciar sesión.",
    });
    return null;
  }
  return { kind: "human", userId: String(userId) };
}

// ════════════════════════════════════════════════════════════════════════════
// COMPRADOR HUMANO (rutas protegidas con verifyAuth + attachUser)
// ════════════════════════════════════════════════════════════════════════════

// POST /api/solicitudes
// Crea un pedido (demanda inversa) como COMPRADOR HUMANO.
export const createMySolicitud = async (req, res) => {
  try {
    const actor = humanActor(req, res);
    if (!actor) return;

    const result = await createSolicitud({ actor, body: req.body || {} });
    if (!result.ok) return respondError(res, result);

    return res.status(201).json({
      success: true,
      message: "¡Tu pedido quedó publicado! Los vendedores habilitados ya pueden ofertarte.",
      solicitud: result.solicitud,
    });
  } catch (error) {
    console.error("[solicitudController.createMySolicitud]", error);
    return res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "No pudimos publicar el pedido. Reintentá en un momento.",
    });
  }
};

// GET /api/solicitudes/mine?page=&limit=&status=
// Lista los pedidos publicados por el comprador logueado.
export const getMySolicitudes = async (req, res) => {
  try {
    const actor = humanActor(req, res);
    if (!actor) return;

    const { page, limit, status } = req.query;
    const result = await listMySolicitudes({ actor, page, limit, status });
    if (!result.ok) return respondError(res, result);

    return res.json({ success: true, ...result, ok: undefined });
  } catch (error) {
    console.error("[solicitudController.getMySolicitudes]", error);
    return res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "No pudimos cargar tus pedidos.",
    });
  }
};

// POST /api/solicitudes/:id/offers
// Agrega una oferta (link a un producto del vendedor logueado).
export const addOffer = async (req, res) => {
  try {
    const actor = humanActor(req, res);
    if (!actor) return;
    const { id } = req.params;
    const { productId, message } = req.body || {};

    const result = await createOffer({
      solicitudId: id,
      actor,
      productId,
      message,
    });
    if (!result.ok) return respondError(res, result);

    // `duplicate: true` significa "el vendedor ya ofertó este producto"; no es
    // un error (evita doble click), pero conviene avisarle para no dejarlo
    // pensando que la oferta se duplicó.
    return res.status(result.duplicate ? 200 : 201).json({
      success: true,
      duplicate: Boolean(result.duplicate),
      message: result.duplicate
        ? "Ya habías ofertado ese producto en este pedido."
        : "¡Oferta enviada! El comprador va a poder verla.",
      solicitud: result.solicitud,
    });
  } catch (error) {
    console.error("[solicitudController.addOffer]", error);
    return res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "No pudimos registrar tu oferta.",
    });
  }
};

// PATCH /api/solicitudes/:id/select-offer
// El comprador marca una oferta como la elegida (la solicitud pasa a fulfilled).
export const selectSolicitudOffer = async (req, res) => {
  try {
    const actor = humanActor(req, res);
    if (!actor) return;
    const { id } = req.params;
    const { offerId } = req.body || {};

    if (!offerId) {
      return res.status(400).json({
        success: false,
        error: "OFFER_ID_REQUIRED",
        message: "Falta indicar qué oferta elegiste.",
      });
    }

    const result = await selectOffer({ solicitudId: id, actor, offerId });
    if (!result.ok) return respondError(res, result);

    return res.json({
      success: true,
      message: "¡Oferta seleccionada! Ya podés comprar el producto desde la plataforma.",
      solicitud: result.solicitud,
    });
  } catch (error) {
    console.error("[solicitudController.selectSolicitudOffer]", error);
    return res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "No pudimos registrar tu elección.",
    });
  }
};

// PATCH /api/solicitudes/:id/close
// Cierra el pedido (sin borrarlo). Body: { reason? }.
export const closeMySolicitud = async (req, res) => {
  try {
    const actor = humanActor(req, res);
    if (!actor) return;
    const { id } = req.params;

    const result = await closeSolicitud({
      solicitudId: id,
      actor,
      reason: req.body?.reason,
    });
    if (!result.ok) return respondError(res, result);

    return res.json({
      success: true,
      message: "Pedido cerrado.",
      solicitud: result.solicitud,
    });
  } catch (error) {
    console.error("[solicitudController.closeMySolicitud]", error);
    return res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "No pudimos cerrar el pedido.",
    });
  }
};

// ════════════════════════════════════════════════════════════════════════════
// FEED Y DETALLE (público o semi-público)
// ════════════════════════════════════════════════════════════════════════════

// GET /api/solicitudes?page=&limit=&category=&search=
// Feed público de pedidos abiertos (para vendedores). Si el que mira está
// logueado, se excluyen los suyos propios (mirror de excludeSellerId en
// getProducts). `attachUser` es OPCIONAL en la ruta (se puede leer sin sesión).
export const listSolicitudes = async (req, res) => {
  try {
    const { page, limit, category, search } = req.query;
    // req.user puede venir (ruta con attachUser) o no (ruta pública).
    const excludeUserId = req.user?._id ? String(req.user._id) : undefined;

    const result = await listOpenSolicitudes({
      page,
      limit,
      category,
      search,
      excludeUserId,
    });
    if (!result.ok) return respondError(res, result);

    return res.json({ success: true, ...result, ok: undefined });
  } catch (error) {
    console.error("[solicitudController.listSolicitudes]", error);
    return res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "No pudimos cargar los pedidos.",
    });
  }
};

// GET /api/solicitudes/:id
// Detalle de un pedido, con sus ofertas. Abierto = público; cerrado = solo el
// autor, un vendedor que ofertó o un admin (el service valida esa regla).
export const getSolicitud = async (req, res) => {
  try {
    const { id } = req.params;

    const actor = req.user?._id
      ? { kind: "human", userId: String(req.user._id) }
      : null;
    const isAdmin = req.user?.role === "admin";

    const result = await getSolicitudDetail({ solicitudId: id, actor, isAdmin });
    if (!result.ok) return respondError(res, result);

    return res.json({ success: true, solicitud: result.solicitud });
  } catch (error) {
    console.error("[solicitudController.getSolicitud]", error);
    return res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "No pudimos cargar el pedido.",
    });
  }
};

// POST /api/solicitudes/:id/offers/:offerId/clicked
// Marca una oferta como "vista" cuando el comprador abre el link. Métrica para
// el vendedor. No devuelve error si falla (best-effort).
export const clickOffer = async (req, res) => {
  try {
    const { id, offerId } = req.params;
    await markOfferClicked({ solicitudId: id, offerId });
    return res.json({ success: true });
  } catch (error) {
    console.error("[solicitudController.clickOffer]", error);
    return res.status(500).json({ success: false });
  }
};

// ════════════════════════════════════════════════════════════════════════════
// AGENTE IA (sin OTP y sin cuenta) — DEMANDA INVERSA
// ════════════════════════════════════════════════════════════════════════════
// DECISIÓN DE PRODUCTO (etapa de captación): publicar un PEDIDO no mueve plata
// (elegir una oferta NO crea una orden; la compra es el checkout normal con
// colateral/escrow). Por eso acá NO pedimos OTP ni exigimos cuenta de agente:
// el agente manda el pedido con el `contact` del humano y listo.
//
// El OTP se sigue pidiendo donde SÍ importa: al concretar una compra
// (`/api/agents/orders/*`). Ver AGENTS.md §7c-bis.
//
// ⚠️ Consecuencia: `isAgent` en estos pedidos es una AUTODECLARACIÓN. Desde
// HTTP no se puede distinguir un agente de una persona con curl. Sirve para
// segmentar métricas, NO como control de seguridad. El único control real acá
// es el rate limit por IP de la ruta.

// POST /api/agents/solicitudes  (PÚBLICO: sin OTP)
// Crea un pedido como agente. El body es el mismo que el de un humano.
// Contacto OBLIGATORIO: `contact: { fullName?, email?, phone? }` (uno de los
// dos últimos). Devuelve `accessToken` UNA SOLA VEZ para consultar el pedido.
export const createAnonAgentSolicitud = async (req, res) => {
  try {
    const body = req.body || {};
    const contact = body.contact || {};
    if (!contact.email && !contact.phone) {
      return res.status(400).json({
        success: false,
        error: "CONTACT_REQUIRED",
        message:
          "Tenés que enviar en `contact` al menos un email o un teléfono " +
          "del humano que hace el pedido. Es la forma en que los vendedores le responden.",
      });
    }

    const result = await createSolicitud({
      actor: { kind: "agent_anon" },
      body,
    });
    if (!result.ok) return respondError(res, result);

    return res.status(201).json({
      success: true,
      message:
        "Pedido publicado. Los vendedores habilitados pueden ofertarte. " +
        "Guardá `accessToken`: es la ÚNICA forma de consultar este pedido.",
      solicitud: {
        id: result.solicitud._id,
        code: String(result.solicitud._id).slice(-6).toUpperCase(),
        status: result.solicitud.status,
        title: result.solicitud.title,
        deadline: result.solicitud.deadline,
        offersCount: result.solicitud.offersCount,
      },
      // ⚠️ Solo se devuelve ACÁ. No se vuelve a mostrar nunca.
      accessToken: result.accessToken,
      access: {
        detail: `GET /api/agents/solicitudes/${result.solicitud._id}?token=<accessToken>`,
        close: `POST /api/agents/solicitudes/${result.solicitud._id}/close`,
        listing: `GET /api/agents/solicitudes?email=<email de contacto>`,
      },
    });
  } catch (error) {
    console.error("[solicitudController.createAnonAgentSolicitud]", error);
    return res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "No pudimos publicar el pedido.",
    });
  }
};

// GET /api/agents/solicitudes?token=&email=&page=&limit=&status=
// Lista los pedidos del agente SIN OTP. Dos formas de identificarse:
//   · ?token=<accessToken> → TODOS los pedidos creados bajo ese token (1).
//   · ?email=<contactEmail> → pedidos cuyo contacto coincide con ese email.
//     Es el "buscador" para el agente que perdió el token: le devolvemos una
//     lista liviana (sin ofertas). El email no es secreto y no da acceso a
//     datos sensibles; para ver ofertas hace falta el token.
export const listAnonAgentSolicitudes = async (req, res) => {
  try {
    const token = String(req.query.token || "").trim();
    const email = String(req.query.email || "").trim().toLowerCase();
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));

    if (!token && !email) {
      return res.status(400).json({
        success: false,
        error: "TOKEN_OR_EMAIL_REQUIRED",
        message:
          "Indicá `token` (el accessToken que te dimos al publicar) o " +
          "`email` (el email de contacto del pedido).",
      });
    }

    const query = {};
    if (token) {
      query.accessTokenHash = hashAccessTokenServer(token);
    } else {
      query["authorSnapshot.email"] = email;
      // Solo pedidos sin identidad (agentes anónimos): un humano o un agente
      // con cuenta se gestiona por su propia ruta autenticada.
      query.author = null;
      query.createdByAgent = "";
    }
    if (req.query.status) query.status = String(req.query.status);

    const [docs, total] = await Promise.all([
      Solicitud.find(query)
        .select("-offers +accessTokenHash")
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Solicitud.countDocuments(query),
    ]);

    return res.json({
      success: true,
      solicitudes: docs.map((d) => ({
        id: d._id,
        code: String(d._id).slice(-6).toUpperCase(),
        title: d.title,
        status: d.status,
        deadline: d.deadline,
        offersCount: d.offersCount || 0,
        category: d.category || "",
        budget: d.budget,
        createdAt: d.createdAt,
        // Si el pedido se creó con token y el agente consulta por email, NO
        // le devolvemos un token (es el que perdió): le avisamos que para ver
        // ofertas tiene que usar el token original.
        hasAccessToken: Boolean(d.accessTokenHash),
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    });
  } catch (error) {
    console.error("[solicitudController.listAnonAgentSolicitudes]", error);
    return res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "No pudimos cargar los pedidos.",
    });
  }
};

// GET /api/agents/solicitudes/:id?token=<accessToken>
// Detalle de UN pedido propio, con las OFERTAS recibidas.
// ⚠️ También acepta una sesión de agente CON cuenta (OTP) para compatibilidad:
// si viene `agentId`+`otp`, se usa el flujo autenticado de siempre.
export const getAnonAgentSolicitud = async (req, res) => {
  try {
    const token = String(req.query.token || "").trim();
    if (!token) {
      return res.status(400).json({
        success: false,
        error: "TOKEN_REQUIRED",
        message:
          "Falta `token` (el accessToken que te dimos al publicar el pedido). " +
          "Sin él no podemos saber que el pedido es tuyo.",
      });
    }
    const result = await getSolicitudDetailByToken({
      solicitudId: req.params.id,
      accessToken: token,
    });
    if (!result.ok) return respondError(res, result);

    return res.json({
      success: true,
      solicitud: toAgentDetailShape(result.solicitud),
    });
  } catch (error) {
    console.error("[solicitudController.getAnonAgentSolicitud]", error);
    return res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "No pudimos cargar el pedido.",
    });
  }
};

// POST /api/agents/solicitudes/:id/close   Body: { token, reason? }
// El agente cierra su pedido. No borra: los que ofertaron ven que se cerró.
export const closeAnonAgentSolicitud = async (req, res) => {
  try {
    const token = String(req.body?.token || req.query.token || "").trim();
    if (!token) {
      return res.status(400).json({
        success: false,
        error: "TOKEN_REQUIRED",
        message: "Falta `token` (el accessToken del pedido).",
      });
    }
    const result = await closeSolicitudByToken({
      solicitudId: req.params.id,
      accessToken: token,
      reason: req.body?.reason,
    });
    if (!result.ok) return respondError(res, result);
    return res.json({ success: true, message: "Pedido cerrado.", status: "closed" });
  } catch (error) {
    console.error("[solicitudController.closeAnonAgentSolicitud]", error);
    return res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "No pudimos cerrar el pedido.",
    });
  }
};

// ── helpers internos del bloque de agentes ──────────────────────────────────
// El hash del accessToken se calcula igual que en el service (sha256 + pepper).
// Lo replicamos acá para poder filtrar por `accessTokenHash` en una query.
function hashAccessTokenServer(token) {
  const pepper = process.env.AGENT_API_KEY_PEPPER || "";
  return crypto
    .createHash("sha256")
    .update(`${token}${pepper}`)
    .digest("hex");
}

// Forma "de agente" del detalle: la misma que ya consumían los agentes.
function toAgentDetailShape(solicitud) {
  return {
    id: solicitud._id,
    code: solicitud.code,
    title: solicitud.title,
    description: solicitud.description,
    status: solicitud.status,
    acceptingOffers: solicitud.acceptingOffers,
    deadline: solicitud.deadline,
    budget: solicitud.budget,
    quantity: solicitud.quantity,
    offersCount: solicitud.offersCount,
    offers: (solicitud.offers || []).map((o) => ({
      id: o._id,
      productId: o.productId,
      snapshot: o.snapshot,
      message: o.message,
      seller: o.seller,
      selected: o.selected,
      createdAt: o.createdAt,
    })),
  };
}

// ════════════════════════════════════════════════════════════════════════════
// AGENTE IA CON CUENTA (compatibilidad — flujo con OTP)
// ════════════════════════════════════════════════════════════════════════════

// POST /api/agents/solicitudes
// Crea un pedido como AGENTE. El body es el mismo que el de un humano.
// Contacto OBLIGATORIO en el body: `contact: { fullName, email, phone }`.
export const createAgentSolicitud = async (req, res) => {
  try {
    if (!req.agent?.agentId) {
      return res.status(401).json({
        success: false,
        error: "AGENT_AUTH_REQUIRED",
        message: "Necesitás autenticarte con tu API key.",
      });
    }

    // El actor "agent" no tiene perfil: el contacto debe venir en el body.
    // Lo validamos a mano acá para dar un error EXPLÍCITO (el service también
    // lo valida, pero acá le decimos al agente exactamente qué falta).
    const contact = req.body?.contact || {};
    if (!contact.email && !contact.phone) {
      return res.status(400).json({
        success: false,
        error: "CONTACT_REQUIRED",
        message:
          "Como agente, tenés que enviar en `contact` al menos un email o un teléfono " +
          "del humano que hace el pedido. Es la forma en que los vendedores le responden.",
      });
    }

    const result = await createSolicitud({
      actor: { kind: "agent", agentId: req.agent.agentId },
      body: req.body || {},
    });
    if (!result.ok) return respondError(res, result);

    return res.status(201).json({
      success: true,
      message: "Pedido publicado. Los vendedores habilitados pueden ofertarte.",
      solicitud: {
        id: result.solicitud._id,
        code: String(result.solicitud._id).slice(-6).toUpperCase(),
        status: result.solicitud.status,
        title: result.solicitud.title,
        deadline: result.solicitud.deadline,
        offersCount: result.solicitud.offersCount,
      },
    });
  } catch (error) {
    console.error("[solicitudController.createAgentSolicitud]", error);
    return res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "No pudimos publicar el pedido.",
    });
  }
};

// GET /api/agents/solicitudes/mine
// Lista los pedidos hechos por el agente logueado.
export const getAgentSolicitudes = async (req, res) => {
  try {
    if (!req.agent?.agentId) {
      return res.status(401).json({
        success: false,
        error: "AGENT_AUTH_REQUIRED",
        message: "Necesitás autenticarte con tu API key.",
      });
    }
    const { page, limit, status } = req.query;
    const result = await listMySolicitudes({
      actor: { kind: "agent", agentId: req.agent.agentId },
      page,
      limit,
      status,
    });
    if (!result.ok) return respondError(res, result);

    // Para el agente, la respuesta es más liviana: no le sirve la maquinaria
    // de la UI humana (snapshot con email etc. lo sabe él mismo).
    return res.json({
      success: true,
      solicitudes: result.solicitudes.map((s) => ({
        id: s._id,
        code: s.code,
        title: s.title,
        status: s.status,
        deadline: s.deadline,
        offersCount: s.offersCount,
        createdAt: s.createdAt,
      })),
      total: result.total,
      page: result.page,
      totalPages: result.totalPages,
      hasMore: result.hasMore,
    });
  } catch (error) {
    console.error("[solicitudController.getAgentSolicitudes]", error);
    return res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "No pudimos cargar tus pedidos.",
    });
  }
};

// GET /api/agents/solicitudes/:id
// Detalle de UN pedido propio del agente, con las OFERTAS recibidas.
// El agente es quien "explota" esta feature: su dueño humano no está online,
// así que el agente VE las ofertas y le informa al humano.
export const getAgentSolicitud = async (req, res) => {
  try {
    if (!req.agent?.agentId) {
      return res.status(401).json({
        success: false,
        error: "AGENT_AUTH_REQUIRED",
        message: "Necesitás autenticarte con tu API key.",
      });
    }
    const result = await getSolicitudDetail({
      solicitudId: req.params.id,
      actor: { kind: "agent", agentId: req.agent.agentId },
      isAdmin: false,
    });
    if (!result.ok) return respondError(res, result);

    // ⚠️ `getSolicitudDetail` NO devuelve `createdByAgent`: el service lo
    // borra a propósito para no filtrar el id interno y expone `isMine` (que
    // el service calculó contra el actor). Antes comparábamos
    // `solicitud.createdByAgent` —siempre `undefined`— y el agente NUNCA
    // reconocía su propio pedido cerrado (respondía 404). Usamos `isMine`.
    const solicitud = result.solicitud;
    const isOwn = Boolean(solicitud.isMine);
    if (!isOwn && solicitud.status !== "open") {
      return res.status(404).json({
        success: false,
        error: "SOLICITUD_NOT_FOUND",
        message: "La solicitud no existe o no tenés acceso.",
      });
    }

    return res.json({
      success: true,
      solicitud: {
        id: solicitud._id,
        code: solicitud.code,
        title: solicitud.title,
        description: solicitud.description,
        status: solicitud.status,
        acceptingOffers: solicitud.acceptingOffers,
        deadline: solicitud.deadline,
        budget: solicitud.budget,
        quantity: solicitud.quantity,
        offersCount: solicitud.offersCount,
        offers: (solicitud.offers || []).map((o) => ({
          id: o._id,
          productId: o.productId,
          snapshot: o.snapshot,
          message: o.message,
          seller: o.seller,
          selected: o.selected,
          createdAt: o.createdAt,
        })),
      },
    });
  } catch (error) {
    console.error("[solicitudController.getAgentSolicitud]", error);
    return res.status(500).json({
      success: false,
      error: "SERVER_ERROR",
      message: "No pudimos cargar el pedido.",
    });
  }
};
