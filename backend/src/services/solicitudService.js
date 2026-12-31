// backend/src/services/solicitudService.js
//
// ════════════════════════════════════════════════════════════════════════════
// SERVICIO: SOLICITUDES (DEMANDA INVERSA) — lógica compartida humano/agente
// ────────────────────────────────────────────────────────────────────────────
// POR QUÉ UN SERVICE (y no todo en el controller):
//   El endpoint HUMANO (`/api/solicitudes`, auth Supabase) y el endpoint de
//   AGENTES (`/api/agents/solicitudes`, auth por OTP) hacen exactamente lo
//   mismo sobre el modelo `Solicitud`. Duplicar la lógica dejaría dos reglas de
//   negocio que se desincronizan.
//
//   Diferencia ÚNICA entre ambos: cómo se identifica al AUTOR. Todo lo demás
//   (validación, visibilidad del producto ofertado, notificaciones, plazos) es
//   idéntico. Por eso el service recibe un `actor` ya normalizado:
//     · { kind: "human", userId }
//     · { kind: "agent", agentId }
//
//   ⚠️ El service NO autentica. El controller/route sabe quién es y le pasa el
//   actor. NUNCA se acepta un `authorId` o `agentId` del body público.
//
// ════════════════════════════════════════════════════════════════════════════
// REGLAS DE NEGOCIO CLAVE (leer antes de tocar):
//
//  1. OFERTAS = LINK INTERNO DEL VENDEDOR. Validamos que el producto exista,
//     sea del vendedor, esté visible (status:"active", moderation:"approved") y
//     que el vendedor pueda vender públicamente (accountStatus + shop).
//     Así la compra siempre termina en el checkout con colateral/escrow.
//
//  2. UN VENDEDOR NO OFERTA SU PROPIA SOLICITUD.
//
//  3. DEDUPE: mismo vendedor + mismo producto = idempotente (no duplica).
//
//  4. Topes: MAX_OFFERS_PER_SOLICITUD (50) y MAX_OFFERS_PER_SELLER (3).
//     La solicitud es un pedido, no un catálogo.
//
//  5. PLAZO: si no hay `deadline`, se asume DEFAULT_DEADLINE_DAYS (14 días).
//     `expiresAt` = deadline + 7 días (margen para ofertar y contestar).
// ════════════════════════════════════════════════════════════════════════════

// `node:crypto` (con prefijo) es OBLIGATORIO: sin el prefijo, Node puede
// resolver el paquete `crypto` de npm (un shim viejo sin randomBytes) si está
// instalado como dependencia transitiva. Bug real detectado en este módulo.
import crypto from "node:crypto";
import mongoose from "mongoose";
import Solicitud from "../models/Solicitud.js";
import Product from "../models/Product.js";
import User from "../models/User.js";
import { createNotification } from "./notificationService.js";
import { notifyAdmin, escapeTelegramHtml as tgEsc } from "./telegramService.js";

// ── CONFIGURACIÓN ───────────────────────────────────────────────────────────
const VALID_BUDGET_CURRENCIES = new Set(["ARS", "USD"]);
const VALID_DELIVERY_MODES = new Set(["shipping", "pickup", "any"]);
const DEFAULT_DEADLINE_DAYS = (() => {
  const raw = Number(process.env.SOLICITUD_DEFAULT_DEADLINE_DAYS);
  return Number.isFinite(raw) && raw >= 1 && raw <= 60 ? Math.round(raw) : 14;
})();
// Margen extra (post-deadline) para que un vendedor que ofertó el último día
// pueda recibir respuesta.
const EXTRA_DAYS_AFTER_DEADLINE = 7;
// Tope de ofertas por una misma solicitud y por vendedor.
const MAX_OFFERS_PER_SOLICITUD = 50;
const MAX_OFFERS_PER_SELLER = 3;
// Máximo de solicitudes abiertas simultáneas por comprador (anti-spam).
// Un bot podría abrir 200 pedidos en un segundo; esto lo corta de raíz.
const MAX_OPEN_PER_USER = 5;

const fail = (code, hint, extra = {}) => ({ ok: false, code, hint, ...extra });

// ── HELPERS ─────────────────────────────────────────────────────────────────
// Escapado de texto para HTML de Telegram (el comprador escribe el título):
// reusamos el escape del servicio. Alias local por legibilidad.
const escapeTg = tgEsc;

// Código "corto" de una solicitud (para UI y notificaciones).
const shortCode = (id) => String(id).slice(-6).toUpperCase();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// ── VALIDACIÓN DEL PAYLOAD ──────────────────────────────────────────────────
// Valida y normaliza el payload público de creación. NADA viene "de confianza".
function validateCreatePayload(body = {}) {
  const title = String(body.title || "").trim();
  const description = String(body.description || "").trim();

  if (title.length < 8) {
    return fail(
      "TITLE_TOO_SHORT",
      "El título debe tener al menos 8 caracteres (ej. 'Notebook Ryzen 5 16GB').",
    );
  }
  if (title.length > 120) {
    return fail("TITLE_TOO_LONG", "El título puede tener hasta 120 caracteres.");
  }
  if (description.length < 20) {
    return fail(
      "DESCRIPTION_TOO_SHORT",
      "Contá un poco más de lo que buscás (mínimo 20 caracteres).",
    );
  }
  if (description.length > 3000) {
    return fail("DESCRIPTION_TOO_LONG", "La descripción puede tener hasta 3000 caracteres.");
  }

  // Enlace de referencia externo: SOLO http(s). Un link con javascript: o data:
  // sería un vector de XSS en el panel del vendedor.
  const referenceUrlRaw = String(body.referenceUrl || "").trim();
  let referenceUrl = "";
  if (referenceUrlRaw) {
    if (!/^https?:\/\//i.test(referenceUrlRaw)) {
      return fail(
        "INVALID_REFERENCE_URL",
        "El enlace de referencia debe empezar con http:// o https://.",
      );
    }
    if (referenceUrlRaw.length > 500) {
      return fail("INVALID_REFERENCE_URL", "El enlace de referencia es demasiado largo.");
    }
    referenceUrl = referenceUrlRaw;
  }

  // Presupuesto: min/max opcionales, ambos >= 0. Si hay max, debe ser >= min.
  const budgetRaw = body.budget || {};
  const budgetMin = Number(budgetRaw.min) || 0;
  const budgetMax = Number(budgetRaw.max) || 0;
  const currencyRaw = String(budgetRaw.currency || "ARS").toUpperCase();
  const currency = VALID_BUDGET_CURRENCIES.has(currencyRaw) ? currencyRaw : "ARS";

  if (budgetMin < 0 || budgetMax < 0) {
    return fail("INVALID_BUDGET", "El presupuesto no puede ser negativo.");
  }
  if (budgetMax > 0 && budgetMin > 0 && budgetMax < budgetMin) {
    return fail("INVALID_BUDGET", "El presupuesto máximo no puede ser menor que el mínimo.");
  }

  // Cantidad: entero 1..999 (mismo tope que el carrito, ver AGENTS.md §9b C6).
  const quantity = Number(body.quantity ?? 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
    return fail("INVALID_QUANTITY", "La cantidad debe ser un entero entre 1 y 999.");
  }

  // Delivery: modo + texto libre. Todo opcional.
  const deliveryRaw = body.delivery || {};
  const deliveryMode = VALID_DELIVERY_MODES.has(deliveryRaw.mode)
    ? deliveryRaw.mode
    : "shipping";
  const delivery = {
    mode: deliveryMode,
    city: String(deliveryRaw.city || "").trim().slice(0, 80),
    province: String(deliveryRaw.province || "").trim().slice(0, 80),
    postalCode: String(deliveryRaw.postalCode || "").trim().slice(0, 20),
    notes: String(deliveryRaw.notes || "").trim().slice(0, 300),
  };

  // Deadline: ISO. Si no viene, default (DEFAULT_DEADLINE_DAYS).
  let deadline = null;
  if (body.deadline) {
    const parsed = new Date(body.deadline);
    if (Number.isNaN(parsed.getTime())) {
      return fail("INVALID_DEADLINE", "La fecha límite no es válida (formato ISO).");
    }
    // Si el comprador pone un deadline de "hoy" nadie llega a ofertar.
    if (parsed.getTime() < Date.now() + 60 * 60 * 1000) {
      return fail(
        "DEADLINE_TOO_SOON",
        "La fecha límite debe estar al menos 1 hora en el futuro.",
      );
    }
    deadline = parsed;
  } else {
    deadline = new Date(Date.now() + DEFAULT_DEADLINE_DAYS * 24 * 60 * 60 * 1000);
  }

  // expiresAt = deadline + margen (ver arriba).
  const expiresAt = new Date(
    deadline.getTime() + EXTRA_DAYS_AFTER_DEADLINE * 24 * 60 * 60 * 1000,
  );

  // Imágenes: URLs externas públicas (Cloudinary). Solo http(s).
  const images = Array.isArray(body.images)
    ? body.images
        .filter((img) => img && typeof img.url === "string" && /^https?:\/\//i.test(img.url))
        .slice(0, 5)
        .map((img, i) => ({ url: img.url, isMain: i === 0 ? true : Boolean(img.isMain) }))
    : [];

  // Especificaciones: pares key/value opcionales (máximo 20).
  const specifications = Array.isArray(body.specifications)
    ? body.specifications
        .filter((s) => s && String(s.key || "").trim() && String(s.value || "").trim())
        .slice(0, 20)
        .map((s) => ({
          key: String(s.key).trim().slice(0, 40),
          value: String(s.value).trim().slice(0, 200),
        }))
    : [];

  return {
    ok: true,
    data: {
      title,
      description,
      referenceUrl,
      specifications,
      category: String(body.category || "").trim().slice(0, 60),
      images,
      budget: { min: budgetMin, max: budgetMax, currency },
      quantity,
      delivery,
      deadline,
      expiresAt,
    },
  };
}

// ── VALIDACIÓN DEL COMPRADOR (contacto) ────────────────────────────────────
// Sin teléfono o email, el vendedor no puede cerrar la venta.
function validateContact(raw = {}) {
  const fullName = String(raw.fullName || "").trim().slice(0, 120);
  const email = String(raw.email || "").toLowerCase().trim();
  // Normalizamos el teléfono: quitamos espacios/puntos/guiones. Acepta +54...
  const phone = String(raw.phone || "").replace(/[\s.\-()]/g, "").trim();
  const city = String(raw.city || "").trim().slice(0, 80);
  const province = String(raw.province || "").trim().slice(0, 80);

  if (!email && !phone) {
    return fail(
      "CONTACT_REQUIRED",
      "Necesitamos al menos un email o un teléfono de contacto para que los vendedores puedan responderte.",
    );
  }
  if (email && !EMAIL_RE.test(email)) {
    return fail("INVALID_EMAIL", "El email de contacto no tiene un formato válido.");
  }
  if (phone && phone.replace(/\D/g, "").length < 6) {
    return fail("INVALID_PHONE", "El teléfono de contacto es demasiado corto.");
  }

  return { ok: true, data: { fullName, email, phone, city, province } };
}

// ── ARMADO DEL SNAPSHOT ────────────────────────────────────────────────────
// El actor tiene identidad; el snapshot tiene contacto. Para un HUMANO, lo que
// falte del body se rellena desde su perfil. Para un AGENTE el contacto DEBE
// venir en el body (la cuenta de agente no tiene nombre/teléfono del humano).
async function buildSnapshot({ actor, contact }) {
  if (actor?.kind === "human" && actor.userId) {
    const user = await User.findById(actor.userId).select(
      "firstName lastName email phone addresses",
    );
    if (!user) return fail("USER_NOT_FOUND", "No encontramos tu cuenta.");
    const defaultAddress =
      user.addresses?.find((a) => a.isDefault) || user.addresses?.[0] || {};
    const fullName =
      contact.fullName || [user.firstName, user.lastName].filter(Boolean).join(" ") || "";
    return {
      ok: true,
      data: {
        fullName,
        email: contact.email || (user.email || "").toLowerCase(),
        phone: contact.phone || user.phone || "",
        city: contact.city || defaultAddress.city || "",
        province: contact.province || defaultAddress.province || "",
        ...(contact.mcpDedupeKey ? { mcpDedupeKey: contact.mcpDedupeKey } : {}),
      },
    };
  }

  // Agente: usamos SOLO el body (ya validado por validateContact).
  return {
    ok: true,
    data: {
      fullName: contact.fullName || "",
      email: contact.email || "",
      phone: contact.phone || "",
      city: contact.city || "",
      province: contact.province || "",
      // Clave de dedupe del canal MCP (si viene). Opcional: los pedidos
      // humanos/agentes con OTP no la traen y queda "".
      ...(contact.mcpDedupeKey ? { mcpDedupeKey: contact.mcpDedupeKey } : {}),
    },
  };
}

// ── TOKEN DE ACCESO PARA AGENTES ANÓNIMOS ─────────────────────────────────
// Un agente sin cuenta no tiene identidad estable. Le damos un token aleatorio
// que devuelve UNA vez al crear el pedido; con él consulta su pedido y sus
// ofertas. Se guarda hasheado con el MISMO pepper que la API key.
//
// ⚠️ Sin `AGENT_API_KEY_PEPPER` configurado caemos a un hash sin pepper: es
// aceptable porque el token es de alta entropía (32 bytes) y solo da acceso a
// UN pedido propio (lectura + cierre). En prod el pepper está seteado.
const hashAccessToken = (token) => {
  const pepper = process.env.AGENT_API_KEY_PEPPER || "";
  return crypto.createHash("sha256").update(`${token}${pepper}`).digest("hex");
};

// ── VISIBILIDAD DEL PRODUCTO OFERTADO ──────────────────────────────────────
// Misma regla que `sellerCanSellPublicly` de productController (AGENTS.md §5).
// Se duplica para no arrastrar el controller entero; si cambia la regla, hay
// que tocar los dos lugares.
function sellerCanSellPublicly(seller) {
  if (!seller || typeof seller !== "object") return false;
  if ((seller.accountStatus || "active") !== "active") return false;
  return seller.shop?.active === true && seller.shop?.approved === true;
}

// ── CREAR SOLICITUD ────────────────────────────────────────────────────────
/**
 * Crea una solicitud de compra (demanda inversa).
 *
 * Actores posibles:
 *  · { kind:"human", userId }           → comprador logueado (JWT Supabase).
 *  · { kind:"agent", agentId }          → agente con cuenta (OTP).
 *  · { kind:"agent_anon" }              → agente SIN cuenta ni OTP (etapa de
 *    captación). No tiene identidad; se le devuelve un `accessToken` para que
 *    consulte SU pedido y sus ofertas. Ver AGENTS.md §7d.
 *
 * @param {object} params
 * @param {object} params.actor   Identidad YA resuelta por el controller.
 * @param {object} params.body    Payload público (title, description, contact…).
 * @returns {Promise<{ok:true, solicitud:object, accessToken?:string} | {ok:false, code:string, hint:string, status?:number}>}
 */
export async function createSolicitud({ actor, body = {} }) {
  const isAnon = actor?.kind === "agent_anon";
  if (!actor || !["human", "agent", "agent_anon"].includes(actor.kind)) {
    return fail("ACTOR_REQUIRED", "Identidad no válida para crear la solicitud.", {
      status: 401,
    });
  }

  // 1) Validar contenido.
  const content = validateCreatePayload(body);
  if (!content.ok) return { ...content, status: 400 };

  // 2) Validar contacto (email/phone). El body lo manda dentro de `contact`.
  const contact = validateContact(body.contact || {});
  if (!contact.ok) return { ...contact, status: 400 };

  // 3) Tope de solicitudes abiertas.
  //    · humano  → por userId.
  //    · agente  → por agentId.
  //    · anónimo → SIN identidad: no hay a quién contar. El freno pasa a ser el
  //      rate limit por IP de la ruta (rlOrder) + el tope por email de contacto.
  //      ⚠️ Es deliberadamente más laxo: en esta etapa queremos ver cuántos
  //      agentes llegan. Revisar si aparece abuso (ver AGENTS.md §7d).
  const ownerFilter =
    actor.kind === "human"
      ? { author: actor.userId, status: "open" }
      : actor.kind === "agent"
        ? { createdByAgent: actor.agentId, status: "open" }
        : contact.data.email
          ? { "authorSnapshot.email": contact.data.email, status: "open" }
          : null;
  if (ownerFilter) {
    const openCount = await Solicitud.countDocuments(ownerFilter);
    if (openCount >= MAX_OPEN_PER_USER) {
      return fail(
        "TOO_MANY_OPEN_SOLICITUDES",
        `Tenés ${MAX_OPEN_PER_USER} pedidos abiertos. Cerrá alguno antes de publicar otro.`,
        { status: 429 },
      );
    }
  }

  // 4) Snapshot de contacto (perfil para humano, body para agente).
  const snap = await buildSnapshot({ actor, contact: contact.data });
  if (!snap.ok) return { ...snap, status: 404 };

  // 5) Token de acceso para agentes ANÓNIMOS (se devuelve en claro UNA vez).
  //    Para humanos/agentes con cuenta NO se emite: ya tienen identidad.
  let accessToken = "";
  let accessTokenHash = "";
  if (isAnon) {
    accessToken = crypto.randomBytes(32).toString("hex");
    accessTokenHash = hashAccessToken(accessToken);
  }

  // 6) Crear el documento. El hook pre-validate valida:
  //    · author XOR createdByAgent, y
  //    · si no hay ninguno → debe haber accessTokenHash.
  const doc = new Solicitud({
    author: actor.kind === "human" ? actor.userId : null,
    createdByAgent: actor.kind === "agent" ? actor.agentId : "",
    accessTokenHash,
    authorSnapshot: snap.data,
    title: content.data.title,
    description: content.data.description,
    referenceUrl: content.data.referenceUrl,
    specifications: content.data.specifications,
    category: content.data.category,
    images: content.data.images,
    budget: content.data.budget,
    quantity: content.data.quantity,
    delivery: content.data.delivery,
    deadline: content.data.deadline,
    expiresAt: content.data.expiresAt,
    status: "open",
  });

  try {
    await doc.save();
  } catch (err) {
    console.error("[solicitudService.createSolicitud] Error guardando:", err?.message);
    return fail("CREATE_FAILED", "No pudimos publicar el pedido. Reintentá en un momento.", {
      status: 500,
    });
  }

  // 7) Notificación al ADMIN (Telegram, fire-and-forget). El evento se controla
  // desde el catálogo de telegramService; si está apagado no se envía nada.
  const whoLabel =
    actor.kind === "human"
      ? escapeTg(snap.data.fullName || snap.data.email || "humano")
      : actor.kind === "agent"
        ? "AGENTE IA (cuenta verificada)"
        : "AGENTE IA (anónimo, sin OTP)";
  notifyAdmin("solicitud_created", {
    header: "📣 <b>Nuevo pedido (demanda inversa)</b>",
    lines: [
      `${escapeTg(doc.title)}`,
      `Publica: ${whoLabel}`,
      `Contacto: ${escapeTg(snap.data.email || snap.data.phone || "-")}`,
      `Presupuesto: ${
        doc.budget?.max > 0 ? `$ ${doc.budget.max} ${doc.budget.currency}` : "a convenir"
      }`,
      `Vence: ${new Date(doc.deadline).toISOString()}`,
    ],
    data: { solicitudId: doc._id, actorKind: actor.kind },
  }).catch(() => {});

  return { ok: true, solicitud: doc, accessToken };
}

// ── CREAR OFERTA (vendedor) ────────────────────────────────────────────────
/**
 * Agrega una oferta (link a un producto del vendedor) a una solicitud.
 *
 * @param {object} params
 * @param {string} params.solicitudId
 * @param {object} params.actor  { kind:'human', userId }  (solo humanos ofertan)
 * @param {string} params.productId  ObjectId del producto OFERTADO.
 * @param {string} [params.message]  Mensaje opcional.
 * @returns {Promise<{ok:true, solicitud:object, duplicate?:boolean} | {ok:false, code:string, hint:string, status?:number}>}
 */
export async function createOffer({ solicitudId, actor, productId, message }) {
  if (!actor || actor.kind !== "human" || !actor.userId) {
    return fail("SELLER_REQUIRED", "Solo un vendedor logueado puede ofertar.", {
      status: 401,
    });
  }
  if (!mongoose.Types.ObjectId.isValid(String(productId || ""))) {
    return fail("INVALID_PRODUCT_ID", "'productId' debe ser un ObjectId válido.", {
      status: 400,
    });
  }
  if (!mongoose.Types.ObjectId.isValid(String(solicitudId || ""))) {
    return fail("INVALID_SOLICITUD_ID", "Identificador de solicitud inválido.", {
      status: 400,
    });
  }

  const solicitud = await Solicitud.findById(solicitudId);
  if (!solicitud) {
    return fail("SOLICITUD_NOT_FOUND", "La solicitud no existe o fue eliminada.", {
      status: 404,
    });
  }

  // ¿Sigue aceptando ofertas? (estado + plazos).
  if (!solicitud.isAcceptingOffers()) {
    return fail(
      "SOLICITUD_NOT_ACCEPTING",
      "Esta solicitud ya no acepta ofertas (está cerrada, vencida o completada).",
      { status: 409 },
    );
  }

  // El comprador NO oferta su propia solicitud (solo si es humana: un agente
  // no tiene User que comparar y no puede ofertar por definición).
  if (solicitud.author && String(solicitud.author) === String(actor.userId)) {
    return fail("CANNOT_OFFER_OWN_SOLICITUD", "No podés ofertar tu propio pedido.", {
      status: 403,
    });
  }

  // ── PRODUCTO OFERTADO: debe ser del vendedor y estar visible ────────────
  const product = await Product.findById(productId).populate(
    "seller",
    "username name shop verificationLevel walletAddress accountStatus",
  );
  if (!product) {
    return fail("PRODUCT_NOT_FOUND", "El producto ofertado no existe.", { status: 404 });
  }
  if (String(product.seller?._id || product.seller) !== String(actor.userId)) {
    return fail("PRODUCT_NOT_YOURS", "Solo podés ofertar tus propios productos.", {
      status: 403,
    });
  }
  if (product.status !== "active" || product.moderation?.status !== "approved") {
    return fail(
      "PRODUCT_NOT_AVAILABLE",
      "Ese producto no está publicado o está pendiente de aprobación; no se puede ofertar.",
      { status: 409 },
    );
  }
  if (!sellerCanSellPublicly(product.seller)) {
    return fail(
      "SELLER_NOT_ENABLED",
      "Tu tienda no está habilitada para ofertar (contactá al administrador).",
      { status: 403 },
    );
  }
  // Los productos de pago requieren wallet (escrow/colateral).
  if (product.listingType === "product" && !product.seller?.walletAddress) {
    return fail(
      "SELLER_WALLET_MISSING",
      "Necesitás una wallet configurada para ofertar productos de pago.",
      { status: 403 },
    );
  }

  // ── Topes ───────────────────────────────────────────────────────────────
  if (solicitud.offers.length >= MAX_OFFERS_PER_SOLICITUD) {
    return fail("SOLICITUD_OFFER_LIMIT_REACHED", "La solicitud ya alcanzó el máximo de ofertas.", {
      status: 409,
    });
  }
  const offersByThisSeller = solicitud.offers.filter(
    (o) => String(o.seller) === String(actor.userId),
  ).length;
  if (offersByThisSeller >= MAX_OFFERS_PER_SELLER) {
    return fail(
      "SELLER_OFFER_LIMIT_REACHED",
      `Ya ofertaste ${MAX_OFFERS_PER_SELLER} productos en este pedido.`,
      { status: 409 },
    );
  }

  // ── Deduplicación: mismo vendedor + mismo producto = idempotente ────────
  // Un doble click no debe duplicar la oferta. Devolvemos "ok" para que el
  // front no muestre un error.
  if (solicitud.hasOfferFromProduct(actor.userId, product._id)) {
    return { ok: true, solicitud, duplicate: true };
  }

  // ── Guardar la oferta con un snapshot mínimo ───────────────────────────
  const mainImage =
    Array.isArray(product.images) && product.images.length > 0
      ? product.images.find((i) => i.isMain)?.url || product.images[0]?.url || ""
      : "";
  const unitPrice =
    product.sale?.active && product.sale?.price > 0 ? product.sale.price : product.price;

  solicitud.offers.push({
    seller: actor.userId,
    product: product._id,
    snapshot: {
      name: product.name || "",
      slug: product.slug || "",
      price: Number(unitPrice) || 0,
      currency: product.currency || "ARS",
      image: mainImage,
    },
    message: String(message || "").trim().slice(0, 600),
    createdAt: new Date(),
  });
  solicitud.offersCount = solicitud.offers.length;

  try {
    await solicitud.save();
  } catch (err) {
    console.error("[solicitudService.createOffer] Error guardando:", err?.message);
    return fail("SAVE_FAILED", "No pudimos registrar tu oferta. Reintentá.", {
      status: 500,
    });
  }

  // ── Notificaciones ──────────────────────────────────────────────────────
  const code = shortCode(solicitud._id);
  // 1) Al comprador HUMANO (in-app). Un agente no tiene campanita; cuando se
  //    habilite esa parte, se puede notificar por su ownerEmail.
  if (solicitud.author) {
    createNotification({
      recipient: solicitud.author,
      // `type: "general"` porque "solicitud_offer" no está en el enum de
      // Notification; agregar al enum si se quiere pintar distinto en el front.
      type: "general",
      title: "Recibiste una oferta para tu pedido",
      message: `Un vendedor ofertó un producto para tu pedido #${code}.`,
      data: { solicitudId: solicitud._id, productId: product._id },
    }).catch(() => {});
  }
  // 2) Al ADMIN (Telegram).
  notifyAdmin("solicitud_offer", {
    header: "🧾 <b>Nueva oferta en un pedido</b>",
    lines: [
      `Pedido #${code}: ${escapeTg(solicitud.title)}`,
      `Oferta: ${escapeTg(product.name || "")}`,
      `Vendedor: ${escapeTg(product.seller?.shop?.name || product.seller?.username || "")}`,
      `Precio: $ ${unitPrice} ${product.currency || "ARS"}`,
    ],
    data: { solicitudId: solicitud._id, productId: product._id },
  }).catch(() => {});

  return { ok: true, solicitud };
}

// ── SELECCIONAR OFERTA ─────────────────────────────────────────────────────
// El comprador marca una oferta como la elegida: la solicitud pasa a
// `fulfilled`. NO crea una orden por sí mismo: la compra sigue siendo un
// checkout normal del producto (con colateral/escrow), que es lo que protege
// al comprador. Así no hay un camino alternativo que se salte el flujo pagado.
export async function selectOffer({ solicitudId, actor, offerId }) {
  if (!actor || actor.kind !== "human" || !actor.userId) {
    return fail("BUYER_REQUIRED", "Solo el comprador logueado puede elegir la oferta.", {
      status: 401,
    });
  }
  const solicitud = await Solicitud.findById(solicitudId);
  if (!solicitud) {
    return fail("SOLICITUD_NOT_FOUND", "La solicitud no existe.", { status: 404 });
  }
  if (String(solicitud.author) !== String(actor.userId)) {
    return fail("FORBIDDEN", "No sos el dueño de esta solicitud.", { status: 403 });
  }
  const offer = solicitud.offers.id(offerId);
  if (!offer) return fail("OFFER_NOT_FOUND", "La oferta no existe.", { status: 404 });

  solicitud.offers.forEach((o) => {
    o.selected = String(o._id) === String(offerId);
  });
  solicitud.selectedOfferId = offer._id;
  solicitud.status = "fulfilled";
  solicitud.closedAt = new Date();
  solicitud.closedReason = "El comprador eligió una oferta.";
  try {
    await solicitud.save();
  } catch (err) {
    console.error("[solicitudService.selectOffer] Error guardando:", err?.message);
    return fail("SAVE_FAILED", "No pudimos registrar tu elección.", { status: 500 });
  }
  return { ok: true, solicitud };
}

// ── CIERRE / CANCELACIÓN ───────────────────────────────────────────────────
/**
 * Cierra una solicitud (sin borrar: los que ofertaron deben poder ver qué pasó).
 * Lo puede hacer su autor humano, su agente dueño, o un admin.
 */
export async function closeSolicitud({ solicitudId, actor, reason, isAdmin = false }) {
  const solicitud = await Solicitud.findById(solicitudId);
  if (!solicitud) {
    return fail("SOLICITUD_NOT_FOUND", "La solicitud no existe.", { status: 404 });
  }

  const isOwner =
    actor.kind === "human" && String(solicitud.author) === String(actor.userId);
  const isAgentOwner =
    actor.kind === "agent" && solicitud.createdByAgent === actor.agentId;
  if (!isOwner && !isAgentOwner && !isAdmin) {
    return fail("FORBIDDEN", "No podés cerrar esta solicitud.", { status: 403 });
  }

  solicitud.status = "closed";
  solicitud.closedAt = new Date();
  solicitud.closedReason =
    String(reason || "").trim().slice(0, 300) || "Cerrada por el comprador.";
  try {
    await solicitud.save();
  } catch (err) {
    console.error("[solicitudService.closeSolicitud] Error guardando:", err?.message);
    return fail("SAVE_FAILED", "No pudimos cerrar la solicitud.", { status: 500 });
  }
  return { ok: true, solicitud };
}

// Marca la oferta como "cliqueada" por el comprador cuando abre el link.
// Métrica para el vendedor. No bloquea (fire-and-forget).
export async function markOfferClicked({ solicitudId, offerId }) {
  try {
    await Solicitud.updateOne(
      { _id: solicitudId, "offers._id": offerId },
      { $set: { "offers.$.clickedAt": new Date() } },
    );
    return { ok: true };
  } catch {
    // Nunca romper la navegación del comprador por una métrica.
    return { ok: false };
  }
}

// ── ACCESO POR TOKEN (agente ANÓNIMO) ──────────────────────────────────────
// Un agente sin cuenta no puede autenticarse: le dimos un `accessToken` al
// crear el pedido. Con él puede:
//   · ver el detalle de SU pedido (incluidas las ofertas recibidas), y
//   · cerrarlo.
// ⚠️ El token SOLO da acceso al pedido al que está atado, y solo a lectura +
// cierre. No sirve para ofertar ni para tocar otros pedidos. Comparación con
// `crypto.timingSafeEqual` sobre el hash para no filtrar por tiempo.
function tokenMatches(solicitud, token) {
  if (!token || !solicitud?.accessTokenHash) return false;
  const provided = Buffer.from(hashAccessToken(String(token)), "hex");
  const stored = Buffer.from(String(solicitud.accessTokenHash), "hex");
  if (provided.length !== stored.length) return false;
  return crypto.timingSafeEqual(provided, stored);
}

/**
 * Detalle de un pedido para un agente anónimo, autenticado por su token.
 * Devuelve la MISMA forma que `getSolicitudDetail` con `isMine: true`.
 */
export async function getSolicitudDetailByToken({ solicitudId, accessToken }) {
  if (!mongoose.Types.ObjectId.isValid(String(solicitudId || ""))) {
    return fail("INVALID_ID", "Identificador de solicitud inválido.", { status: 400 });
  }
  // `accessTokenHash` tiene `select:false` → hay que pedirlo explícitamente.
  const doc = await Solicitud.findById(solicitudId)
    .select("+accessTokenHash")
    .populate({
      path: "offers.seller",
      select: "username name shop verificationLevel isVerified",
    });
  // Mismo 404 si no existe o si el token no coincide: no confirmamos la
  // existencia de un pedido a quien no tiene el token.
  if (!doc || !tokenMatches(doc, accessToken)) {
    return fail("SOLICITUD_NOT_FOUND", "La solicitud no existe o el token no es válido.", {
      status: 404,
    });
  }

  const plain = doc.toObject();
  delete plain.accessTokenHash;
  plain.isAgent = true;
  plain.code = shortCode(doc._id);
  plain.acceptingOffers = doc.isAcceptingOffers();
  plain.isMine = true;
  plain.offers = (plain.offers || []).map((o) => {
    const sellerObj = o.seller && typeof o.seller === "object" ? o.seller : null;
    return {
      _id: o._id,
      message: o.message || "",
      snapshot: o.snapshot || {},
      productId: o.product,
      clickedAt: o.clickedAt || null,
      selected: Boolean(o.selected),
      createdAt: o.createdAt,
      isMine: false, // el agente no es vendedor: ninguna oferta es suya
      seller: sellerObj
        ? {
            shopName: sellerObj.shop?.name || sellerObj.name || sellerObj.username || "",
            username: sellerObj.username || "",
            verificationLevel:
              sellerObj.verificationLevel || (sellerObj.isVerified ? "blue" : "none"),
          }
        : null,
    };
  });

  return { ok: true, solicitud: plain };
}

/**
 * Cierra un pedido con su accessToken (agente anónimo).
 */
export async function closeSolicitudByToken({ solicitudId, accessToken, reason }) {
  if (!mongoose.Types.ObjectId.isValid(String(solicitudId || ""))) {
    return fail("INVALID_ID", "Identificador de solicitud inválido.", { status: 400 });
  }
  const doc = await Solicitud.findById(solicitudId).select("+accessTokenHash");
  if (!doc || !tokenMatches(doc, accessToken)) {
    return fail("SOLICITUD_NOT_FOUND", "La solicitud no existe o el token no es válido.", {
      status: 404,
    });
  }
  doc.status = "closed";
  doc.closedAt = new Date();
  doc.closedReason =
    String(reason || "").trim().slice(0, 300) || "Cerrado por el agente que publicó el pedido.";
  try {
    await doc.save();
  } catch (err) {
    console.error("[solicitudService.closeSolicitudByToken] Error:", err?.message);
    return fail("SAVE_FAILED", "No pudimos cerrar la solicitud.", { status: 500 });
  }
  return { ok: true, solicitud: doc };
}

// ── FEED DE VENDEDORES ─────────────────────────────────────────────────────
/**
 * Listado de solicitudes abiertas (demanda). Paginado.
 * `excludeUserId` evita que un comprador vea sus propios pedidos en el feed.
 */
export async function listOpenSolicitudes({
  page = 1,
  limit = 20,
  category,
  search,
  excludeUserId,
} = {}) {
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));

  const query = { status: "open", visibility: "public" };
  if (category) query.category = String(category).trim().toLowerCase();
  if (excludeUserId && mongoose.Types.ObjectId.isValid(String(excludeUserId))) {
    query.author = { $ne: excludeUserId };
  }
  if (search) {
    // Escapamos el término para no romper la query con un regex malicioso.
    const safe = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rx = new RegExp(safe, "i");
    query.$or = [{ title: rx }, { description: rx }, { category: rx }];
  }

  const [docs, total] = await Promise.all([
    Solicitud.find(query)
      // Las ofertas no se necesitan en el listado (payload más liviano):
      // el detalle las trae completas.
      .select("-offers")
      .sort({ createdAt: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)
      .lean(),
    Solicitud.countDocuments(query),
  ]);

  // Filtramos por plazo en memoria (una solicitud con deadline ya vencido no
  // debe aparecer aunque su `status` siga "open": el cron la cierra después).
  const now = Date.now();
  const visible = docs.filter(
    (d) => !d.deadline || new Date(d.deadline).getTime() > now,
  );

  const totalPages = Math.ceil(total / limitNum) || 1;
  return {
    ok: true,
    solicitudes: visible,
    total,
    page: pageNum,
    limit: limitNum,
    totalPages,
    hasMore: pageNum < totalPages,
  };
}

// ── DETALLE CON OFERTAS ────────────────────────────────────────────────────
// Trae el detalle completo con las ofertas y datos del vendedor (nombre de la
// tienda, badge de verificación). No expone email/teléfono del vendedor: el
// vendedor YA sabe que su oferta está y el comprador lo contacta a ÉL.
export async function getSolicitudDetail({ solicitudId, actor = null, isAdmin = false }) {
  if (!mongoose.Types.ObjectId.isValid(String(solicitudId || ""))) {
    return fail("INVALID_ID", "Identificador de solicitud inválido.", { status: 400 });
  }
  const doc = await Solicitud.findById(solicitudId).populate({
    path: "offers.seller",
    select: "username name shop verificationLevel isVerified",
  });
  if (!doc) {
    return fail("SOLICITUD_NOT_FOUND", "La solicitud no existe.", { status: 404 });
  }

  // Visibilidad: abierta = pública. Cerrada/vencida = solo autor, admin o quien
  // ofertó (para ver el resultado).
  const isAuthor =
    actor && actor.kind === "human" && String(doc.author) === String(actor.userId);
  const isAgentAuthor =
    actor && actor.kind === "agent" && doc.createdByAgent === actor.agentId;
  const hasOffered =
    actor &&
    actor.kind === "human" &&
    doc.offers.some((o) => String(o.seller?._id || o.seller) === String(actor.userId));

  if (!isAdmin && !isAuthor && !isAgentAuthor && !hasOffered) {
    if (!doc.isAcceptingOffers()) {
      return fail("SOLICITUD_CLOSED", "Esta solicitud ya no está disponible.", {
        status: 404,
      });
    }
  }

  // Contar la vista SOLO cuando NO es el autor (no inflamos las métricas con el
  // propio comprador refrescando su página). Fire-and-forget.
  if (!isAuthor && !isAgentAuthor && !isAdmin) {
    Solicitud.updateOne({ _id: doc._id }, { $inc: { views: 1 } }).catch(() => {});
  }

  // Normalizamos la visibilidad de cada oferta: al vendedor se le muestran
  // nombre de tienda/badge, no el ObjectId crudo. Y al público no se le
  // "filtra" la identidad de otros vendedores más allá de lo que ofertaron.
  // `isMine` (abajo) indica si el que mira es el dueño de la solicitud: la UI
  // lo usa para mostrar "cerrar pedido / elegir oferta".
  const viewerIsAuthor = Boolean(isAuthor || isAgentAuthor);
  const plain = doc.toObject();
  plain.isAgent = Boolean(doc.createdByAgent);
  delete plain.createdByAgent;
  plain.code = shortCode(doc._id);
  plain.acceptingOffers = doc.isAcceptingOffers();
  // `isMine` marca si la solicitud es del que está mirando (comprador), para
  // que la UI muestre los controles de dueño (cerrar / elegir oferta) sin
  // tener que comparar ids de backend en el cliente.
  plain.isMine = Boolean(viewerIsAuthor);
  // `viewerUserId` permite marcar qué ofertas son del VENDEDOR que está mirando
  // sin exponer el ObjectId del vendedor en la respuesta. La UI lo usa para
  // "ya ofertaste en este pedido".
  const viewerUserId = actor && actor.kind === "human" ? String(actor.userId) : null;
  plain.offers = (plain.offers || []).map((o) => {
    const sellerObj = o.seller && typeof o.seller === "object" ? o.seller : null;
    const verificationLevel =
      sellerObj?.verificationLevel || (sellerObj?.isVerified ? "blue" : "none");
    const sellerId = String(sellerObj?._id || o.seller || "");
    return {
      _id: o._id,
      message: o.message || "",
      snapshot: o.snapshot || {},
      productId: o.product,
      clickedAt: o.clickedAt || null,
      selected: Boolean(o.selected),
      createdAt: o.createdAt,
      // ¿La oferta es del vendedor que está mirando? (no expone el id)
      isMine: Boolean(viewerUserId && sellerId === viewerUserId),
      // Data pública del vendedor (NO su objectId: en la UI no hace falta).
      seller: sellerObj
        ? {
            shopName: sellerObj.shop?.name || sellerObj.name || sellerObj.username || "",
            username: sellerObj.username || "",
            verificationLevel,
          }
        : null,
    };
  });

  return { ok: true, solicitud: plain };
}

// ── MIS SOLICITUDES (autor) ────────────────────────────────────────────────
// Lo que publicó el comprador (humano o agente). Muestra el estado y cuántas
// ofertas recibió. NO trae el array completo `offers` (pesado): solo el conteo
// y la oferta seleccionada, si hay.
export async function listMySolicitudes({ actor, page = 1, limit = 20, status } = {}) {
  if (!actor || !["human", "agent"].includes(actor.kind)) {
    return fail("ACTOR_REQUIRED", "Identidad requerida.", { status: 401 });
  }
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));

  const query =
    actor.kind === "human"
      ? { author: actor.userId }
      : { createdByAgent: actor.agentId };

  if (status && ["open", "fulfilled", "closed", "expired", "removed"].includes(status)) {
    query.status = status;
  }

  const [docs, total] = await Promise.all([
    Solicitud.find(query)
      .select("-offers")
      .sort({ createdAt: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)
      .lean(),
    Solicitud.countDocuments(query),
  ]);

  const totalPages = Math.ceil(total / limitNum) || 1;
  return {
    ok: true,
    solicitudes: docs.map((d) => ({
      ...d,
      code: shortCode(d._id),
      isAgent: Boolean(d.createdByAgent),
      createdByAgent: undefined,
      acceptingOffers:
        d.status === "open" && (!d.deadline || new Date(d.deadline).getTime() > Date.now()),
    })),
    total,
    page: pageNum,
    limit: limitNum,
    totalPages,
    hasMore: pageNum < totalPages,
  };
}

export {
  MAX_OFFERS_PER_SOLICITUD,
  MAX_OFFERS_PER_SELLER,
  MAX_OPEN_PER_USER,
  DEFAULT_DEADLINE_DAYS,
  EXTRA_DAYS_AFTER_DEADLINE,
};
