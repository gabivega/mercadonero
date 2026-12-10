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

import {
  createSolicitud,
  createOffer,
  selectOffer,
  closeSolicitud,
  markOfferClicked,
  listOpenSolicitudes,
  listMySolicitudes,
  getSolicitudDetail,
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
// AGENTE IA (rutas protegidas con verifyAgentAuth)
// ════════════════════════════════════════════════════════════════════════════
// En este endpoint `req.user` NO existe. La identidad del agente está en
// `req.agent` (ver verifyAgentAuth). El service lo acepta como actor "agent".
// El agente puede:
//   1. Publicar pedidos (con los datos de contacto del humano que lo usa).
//   2. Ver SUS pedidos y su estado.
//   3. Ver el detalle de una solicitud (incluyendo las ofertas de vendedores).
// El AGENTE NO PUEDE:
//   - Ofertar (esa es la función del vendedor).
//   - Ver los datos de contacto del COMPRADOR de otras solicitudes.
//   - Ofertar productos de otros, etc. (las mismas reglas del service).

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
