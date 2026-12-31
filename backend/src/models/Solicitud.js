// backend/src/models/Solicitud.js
//
// ════════════════════════════════════════════════════════════════════════════
// SOLICITUDES — "DEMANDA INVERSA" (pedidos de compra abiertos a vendedores)
// ────────────────────────────────────────────────────────────────────────────
// QUÉ ES (el concepto de negocio):
//   El catálogo normal funciona al revés: el vendedor publica y el comprador
//   busca. Acá es al revés. Un COMPRADOR (humano o agente IA) publica un pedido
//   con los requisitos del producto que necesita (descripción, características,
//   presupuesto, plazo, zona de envío, datos de contacto) y esa solicitud queda
//   visible para los VENDEDORES habilitados, que se postulan respondiendo con
//   un ENLACE a uno de sus productos dentro de la plataforma.
//
//   Es una mecánica de "request for proposal" (RFP) aplicada al marketplace.
//
//   Regla de oro: las OFERTAS son LINKS INTERNOS. Un vendedor NO puede ofertar
//   un link externo: se valida que el `productId` exista, sea del vendedor y
//   esté visible (status active + moderación approved + tienda habilitada).
//   Así la operación siempre termina en una compra con colateral/escrow.
//
// ⚠️ COMERCIAL FUERA DE ALCANCE EN ESTA FASE:
//   El incentivo para que un vendedor oferte es que, si el comprador contacta
//   por teléfono/WhatsApp, el comprador puede cerrar por fuera de la
//   plataforma. Eso se acepta a propósito en esta etapa: la solicitud es una
//   vidriera de demanda (lead-gen) y NO un contrato con comisión. El modelo
//   guarda la oferta igual, así más adelante se puede medir conversión (vista /
//   click / mensaje) sin migrar nada.
// ════════════════════════════════════════════════════════════════════════════
// SEPARACIÓN HUMANO / AGENTE (mismo patrón que Order):
//   · `author`          → ObjectId de User (solicitud hecha por un humano).
//   · `createdByAgent`  → agentId de AgentAccount (solicitud hecha por un bot).
//   EXACTAMENTE UNO de los dos está presente. Se valida con el hook pre-validate.
//   Así un agente NO "es" un usuario del marketplace y jamás se mezcla la
//   identidad (misma decisión del modelo AgentAccount, ver AGENTS.md §7c).
//
//   Cuando es un agente, el humano que ven los vendedores es el `authorSnapshot`
//   (nombre/teléfono/email que cargó el agente al publicar), igual que
//   `Order.buyerSnapshot` en la compra.
// ════════════════════════════════════════════════════════════════════════════

import mongoose from "mongoose";
const { Schema } = mongoose;

// Estados del ciclo de vida de una solicitud:
//   · open        → visible, acepta ofertas.
//   · fulfilled   → un vendedor contestó y el comprador cerró el pedido.
//   · closed      → el comprador (o el admin) la cerró sin concretar.
//   · expired     → pasó `expiresAt` sin recibir atención (marcado por cron).
//   · removed     → borrada por su autor / admin (soft delete).
// Solo las "open" y no vencidas se muestran en el feed de vendedores.
const STATUSES = ["open", "fulfilled", "closed", "expired", "removed"];

// ── Snapshot del comprador ─────────────────────────────────────────────────
// Se guarda al publicar para que la solicitud sea autosuficiente:
//   1. Un usuario puede borrar su cuenta sin romper las solicitudes.
//   2. El vendedor lee los datos de contacto sin un populate del User (que en
//      el caso de un agente ni existe).
// El campo `phone`/`email` es lo que el vendedor va a usar para contactarlo:
// es el punto donde se cierra la venta (por fuera de la plataforma o por un
// link al producto).
const authorSnapshotSchema = new Schema(
  {
    fullName: { type: String, trim: true, maxlength: 120, default: "" },
    email: { type: String, lowercase: true, trim: true, default: "" },
    phone: { type: String, trim: true, maxlength: 40, default: "" },
    city: { type: String, trim: true, maxlength: 80, default: "" },
    province: { type: String, trim: true, maxlength: 80, default: "" },
    // Clave de dedupe del canal MCP: hash corto de contenido+contacto para
    // evitar pedidos duplicados si un agente reintenta la tool. No es
    // seguridad, sólo idempotencia. Ver `solicitudMcpService`.
    mcpDedupeKey: { type: String, trim: true, default: "", index: true },
  },
  { _id: false },
);

// ── Oferta de un vendedor ──────────────────────────────────────────────────
// Una oferta ES un link a un producto propio dentro de la plataforma. NO
// guardamos una copia de precio libre: el producto YA trae su precio y su stock
// en tiempo real. Guardamos un snapshot mínimo SOLO para que el vendedor (y el
// comprador) vean qué se ofertó aunque el producto luego se pause/borre.
const offerSchema = new Schema(
  {
    seller: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    // Enlace interno: obligatorio. Se valida en el service (existe, es del
    // vendedor, está visible). NO se aceptan URLs externas.
    product: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    // Snapshot legible: si el producto se pausa/borra, el vendedor ve qué
    // ofertó en vez de un link roto. El precio es de referencia (puede cambiar).
    snapshot: {
      name: { type: String, default: "" },
      slug: { type: String, default: "" },
      price: { type: Number, default: 0 },
      currency: { type: String, default: "ARS" },
      image: { type: String, default: "" },
    },
    // Mensaje opcional del vendedor ("este es el ideal, tengo stock").
    message: { type: String, trim: true, maxlength: 600, default: "" },
    // Trazabilidad de lectura: el comprador ve cuántas ofertas hay y cuáles ya
    // miró. `clickedAt` es el momento en que el comprador (o su agente) abrió
    // el link. Lo usa el vendedor como señal (no bloquea nada).
    clickedAt: { type: Date, default: null },
    // Si el comprador marcó esta oferta como la elegida.
    selected: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

const solicitudSchema = new Schema(
  {
    // ── IDENTIDAD DEL AUTOR ───────────────────────────────────────────────
    // Humano (User) XOR Agente (AgentAccount.agentId). Ver hook pre-validate.
    author: {
      type: Schema.Types.ObjectId,
      ref: "User",
      // NO required: puede ser una solicitud de agente (createdByAgent).
      default: null,
      index: true,
    },
    // Cuando la solicitud la crea un agente, acá va su agentId (string).
    // ⚠️ Un agente ANÓNIMO (sin cuenta, ver accessToken abajo) deja este campo
    // VACÍO a propósito: no tiene identidad de AgentAccount.
    createdByAgent: {
      type: String,
      trim: true,
      default: "",
      index: true,
    },
    // ── TOKEN DE ACCESO (pedidos de agentes ANÓNIMOS) ────────────────────
    // Un agente que publica SIN OTP y SIN cuenta no tiene identidad, así que no
    // puede identificarse en `/mine` ni en el detalle. Le devolvemos un token
    // aleatorio UNA SOLA VEZ en el POST; con él consulta SU pedido (y ve las
    // ofertas) sin volver a autenticarse. Se guarda hasheado (sha256 + pepper),
    // igual que la API key: si la DB se filtra no se pueden leer tokens válidos.
    // `select: false` para que nunca salga en un .find() accidental.
    accessTokenHash: {
      type: String,
      default: "",
      select: false,
      index: true,
      sparse: true,
    },
    // Snapshot de contacto (nombre/email/teléfono/zona). En el caso humano el
    // controller lo arma desde el perfil; en el de agente lo manda el agente.
    authorSnapshot: { type: authorSnapshotSchema, default: () => ({}) },

    // ── CONTENIDO DEL PEDIDO ─────────────────────────────────────────────
    title: { type: String, required: true, trim: true, maxlength: 120 },
    // Descripción libre: qué necesita, para qué, detalles, marca, talles, etc.
    description: { type: String, required: true, trim: true, maxlength: 3000 },
    // Enlace de referencia EXTERNO/PÚBLICO (ej. una publicación de Mercado
    // Libre que vio el comprador). Es INFORMATIVO, no es un enlace de oferta.
    referenceUrl: { type: String, trim: true, default: "" },
    // Atributos libres key/value (color, talle, modelo, capacidad...).
    specifications: [
      {
        key: { type: String, trim: true, maxlength: 40 },
        value: { type: String, trim: true, maxlength: 200 },
      },
    ],
    // Categoría aproximada (opcional). Sirve para que el feed de vendedores
    // filtre por lo que saben vender.
    category: { type: String, trim: true, default: "" },
    // Imágenes del pedido (referencia visual o foto real del producto que
    // busca). URLs de Cloudinary (mismo uploader que el resto de la app).
    images: [{ url: { type: String, trim: true }, isMain: { type: Boolean, default: false } }],

    // ── CONDICIONES DE COMPRA ────────────────────────────────────────────
    // Rango de precio y moneda. Ambos opcionales: "presupuesto disponible" es
    // una guía, no un filtro duro. El service valida max >= min.
    budget: {
      min: { type: Number, default: 0, min: 0 },
      max: { type: Number, default: 0, min: 0 },
      currency: { type: String, enum: ["ARS", "USD"], default: "ARS" },
    },
    quantity: { type: Number, default: 1, min: 1, max: 999 },
    // Zona de destino del envío (texto libre) o retiro en persona.
    delivery: {
      mode: { type: String, enum: ["shipping", "pickup", "any"], default: "shipping" },
      city: { type: String, trim: true, maxlength: 80, default: "" },
      province: { type: String, trim: true, maxlength: 80, default: "" },
      postalCode: { type: String, trim: true, maxlength: 20, default: "" },
      notes: { type: String, trim: true, maxlength: 300, default: "" },
    },
    // Fecha límite del pedido. Una vez superada, la solicitud NO se muestra
    // como "abierta" (ver isAcceptingOffers).
    deadline: { type: Date, default: null },

    // ── VISIBILIDAD ──────────────────────────────────────────────────────
    // "public": la ven TODOS los vendedores habilitados.
    // "invited" queda reservado para una etapa futura. Hoy solo public.
    visibility: { type: String, enum: ["public", "invited"], default: "public" },

    // ── ESTADO ───────────────────────────────────────────────────────────
    status: {
      type: String,
      enum: STATUSES,
      default: "open",
      index: true,
    },
    // `expiresAt` es cuándo el cron la da de baja. El service lo deduce de
    // `deadline + 7 días` para que el vendedor tenga margen de ofertar.
    expiresAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    closedReason: { type: String, trim: true, maxlength: 300, default: "" },
    // Oferta elegida (cuando el comprador marca la que usó).
    selectedOfferId: { type: Schema.Types.ObjectId, default: null },

    // ── OFERTAS (links de producto de los vendedores) ────────────────────
    offers: {
      type: [offerSchema],
      default: [],
      validate: {
        // Tope defensivo: una solicitud es un pedido, no un catálogo.
        validator: (v) => Array.isArray(v) && v.length <= 50,
        message: "Una solicitud no puede superar las 50 ofertas.",
      },
    },

    // ── MÉTRICAS ─────────────────────────────────────────────────────────
    views: { type: Number, default: 0 },
    // Copia denormalizada de offers.length para mostrar sin cargar el array.
    offersCount: { type: Number, default: 0 },
  },
  { timestamps: true },
);

// ════════════════════════════════════════════════════════════════════════════
// ÍNDICES
// ════════════════════════════════════════════════════════════════════════════
// 1) Feed de vendedores: "solicitudes abiertas y vigentes, más nuevas primero".
solicitudSchema.index({ status: 1, createdAt: -1 });
// 2) "Mis pedidos" de un comprador humano.
solicitudSchema.index({ author: 1, createdAt: -1 });
// 3) "Mis pedidos" de un agente.
solicitudSchema.index({ createdByAgent: 1, createdAt: -1 });
// 4) Indexar la oferta por vendedor (para "mis ofertas" del panel del vendedor).
solicitudSchema.index({ "offers.seller": 1, createdAt: -1 });
// 5) Expiración lazy (cron de limpieza).
solicitudSchema.index({ status: 1, expiresAt: 1 });

// ════════════════════════════════════════════════════════════════════════════
// HOOKS Y MÉTODOS
// ════════════════════════════════════════════════════════════════════════════
// Identidad del autor: HUMANO (author) XOR AGENTE CON CUENTA (createdByAgent).
// ⚠️ CAMBIO (demanda inversa, etapa de captación): se permite una TERCERA
// forma, el AGENTE ANÓNIMO: ninguno de los dos campos seteado, pero con
// `accessTokenHash` presente (fue creada por un agente sin OTP ni cuenta).
// Por qué: publicar un pedido NO mueve plata (elegir una oferta no crea una
// orden; la compra es el checkout normal con colateral/escrow). El OTP se pide
// donde sí importa: al concretar. Sin esto el agente tiene que tener una
// cuenta + inbox para algo que es información pública.
//
// Reglas:
//   · author y createdByAgent son EXCLUYENTES.
//   · Si no hay ninguno, DEBE haber un accessTokenHash (si no, es una
//     solicitud huérfana: nadie podría consultar sus ofertas).
solicitudSchema.pre("validate", function () {
  const hasAuthor = Boolean(this.author);
  const hasAgent = Boolean(this.createdByAgent);
  if (hasAuthor && hasAgent) {
    throw new Error(
      "Solicitud no puede tener author y createdByAgent a la vez.",
    );
  }
  if (!hasAuthor && !hasAgent && !this.accessTokenHash) {
    throw new Error(
      "Solicitud requiere autor humano, agente con cuenta, o accessTokenHash (agente anónimo).",
    );
  }
});

// ¿Ya existe una oferta de este vendedor con este producto? La usan el
// controller y el service para no duplicar (la deduplicación se hace acá y no
// con un índice único porque `offers` es un array de subdocumentos).
solicitudSchema.methods.hasOfferFromProduct = function (sellerId, productId) {
  return this.offers.some(
    (o) =>
      String(o.seller) === String(sellerId) &&
      String(o.product) === String(productId),
  );
};

// ¿La solicitud sigue aceptando ofertas? La usan el listado y el endpoint de
// crear oferta. `expiresAt` puede ser null (se calculó en el service).
solicitudSchema.methods.isAcceptingOffers = function () {
  if (this.status !== "open") return false;
  const now = Date.now();
  if (this.expiresAt && new Date(this.expiresAt).getTime() <= now) return false;
  if (this.deadline && new Date(this.deadline).getTime() <= now) return false;
  return true;
};

// Nunca exponer `createdByAgent` al vendedor: el agente tiene su propio
// identificador interno. Exponemos `isAgent` como boolean para UI.
solicitudSchema.set("toJSON", {
  transform: (doc, ret) => {
    ret.code = String(ret._id).slice(-6).toUpperCase();
    ret.isAgent = Boolean(ret.createdByAgent);
    delete ret.createdByAgent;
    return ret;
  },
});

const Solicitud = mongoose.model("Solicitud", solicitudSchema);

export default Solicitud;
