// backend/src/routes/solicitudRoutes.js
//
// ════════════════════════════════════════════════════════════════════════════
// RUTAS: /api/solicitudes — DEMANDA INVERSA (pedidos de compra abiertos)
// ────────────────────────────────────────────────────────────────────────────
// ORDEN DE RUTAS (leer antes de agregar):
//   · `/mine` va ANTES de `/:id` (si no, Express lo matchea como un id).
//   · `/mine` requiere sesión (verifyAuth + attachUser).
//   · GET / y GET /:id son SEMI-públicos: adjuntan user si hay sesión
//     (attachUser tolera la falta de token? NO: verifyAuth es obligatoria).
//     Por eso hay DOS versiones:
//       - GET /  → público (sin verifyAuth), no excluye al propio autor.
//       - GET /feed → con attachUser opcional para excluir los propios.
//     Para no agregar middleware nuevo con "auth opcional", el feed público
//     es GET / (sin sesión) y el personalizado es GET /feed (con sesión).
// ════════════════════════════════════════════════════════════════════════════

import express from "express";
const router = express.Router();

import {
  createMySolicitud,
  getMySolicitudes,
  addOffer,
  selectSolicitudOffer,
  closeMySolicitud,
  listSolicitudes,
  getSolicitud,
  clickOffer,
} from "../controllers/solicitudController.js";
import verifyAuth from "../middleware/verifyAuth.js";
import attachUser from "../middleware/attachUser.js";

// ── COMPRADOR: mis pedidos ─────────────────────────────────────────────────
// ⚠️ ANTES de '/:id': si va después, "mine" se interpreta como un id.
router.get("/mine", verifyAuth, attachUser, getMySolicitudes);

// ── FEED Y DETALLE ─────────────────────────────────────────────────────────
// GET /api/solicitudes → pedidos abiertos (público, para que un vendedor
// prospecte). Sin sesión no se excluye ningún autor propio (no hay "propio").
router.get("/", listSolicitudes);
// GET /api/solicitudes/:id → detalle con ofertas (abierto = público; cerrado
// = solo autor/admin/ofertante; el service valida esa regla).
router.get("/:id", getSolicitud);

// ── CREAR PEDIDO ───────────────────────────────────────────────────────────
// Requiere sesión: el autor humano es req.user._id (attachUser). Un agente NO
// usa esta ruta: usa POST /api/agents/solicitudes (API key).
router.post("/", verifyAuth, attachUser, createMySolicitud);

// ── OFERTAS DEL VENDEDOR ───────────────────────────────────────────────────
// POST /api/solicitudes/:id/offers → ofrecer un producto propio.
// Body: { productId: "ObjectId", message?: "..." }.
router.post("/:id/offers", verifyAuth, attachUser, addOffer);

// PATCH /api/solicitudes/:id/select-offer → el comprador elige una oferta.
// Body: { offerId: "ObjectId" }.
router.patch("/:id/select-offer", verifyAuth, attachUser, selectSolicitudOffer);

// PATCH /api/solicitudes/:id/close → el comprador cierra el pedido.
// Body: { reason?: "..." }.
router.patch("/:id/close", verifyAuth, attachUser, closeMySolicitud);

// POST /api/solicitudes/:id/offers/:offerId/clicked → métrica (no auth, el
// link lo puede abrir cualquiera que vea la solicitud). Fire-and-forget.
router.post("/:id/offers/:offerId/clicked", clickOffer);

export default router;
