import mongoose from "mongoose";

/**
 * Modelo de Notificaciones In-App.
 * Guarda las notificaciones por usuario para alimentar el badge de la campanita
 * y el historial del panel de notificaciones.
 */
const notificationSchema = new mongoose.Schema(
  {
    // Usuario destinatario de la notificación
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    // Tipo de evento (sirve para que el frontend pueda renderizar cada una distinta)
    type: {
      type: String,
      enum: [
        "order_created", // Se creó una nueva orden
        "payment_confirmed", // El comprador notificó un pago
        "order_shipped", // El vendedor envió el producto
        "order_completed", // La orden se completó (recepción confirmada)
        "order_cancelled", // La orden fue cancelada
        "general", // Cualquier otro aviso
        "new_message", // Llegó un mensaje en una conversación
        "new_question", // Alguien preguntó en una publicación
        "question_answered", // El vendedor respondió una pregunta
        // ── Flujo de retiro en sucursal (deliveryMethod === "pickup") ──
        "order_ready_for_pickup", // El vendedor marcó el pedido listo para retirar
        "order_picked_up", // El vendedor registró la entrega → el comprador debe confirmar el retiro
        // ── Flujo de garantías / cancelaciones / reembolsos ──
        "order_reception_confirmed", // El comprador confirmó la recepción (arranca el buffer)
        "order_pending_release", // Recordatorio interno al admin: hay una orden lista para liberar
        "rating_reminder", // Recordatorio de calificar (producto/vendedor/comprador)
        "collateral_hold_requested", // El vendedor debe depositar garantía (orden en espera)
        "order_activated", // La orden pasó de "awaiting_collateral" a activa (vendedor depositó)
        "order_reminder", // Recordatorio genérico al comprador sobre su orden (ej. confirmar recepción)
        "order_disputed", // El comprador reportó un problema y se abrió una disputa
        "order_refund_requested", // Comprador pidió cancelar con reembolso
        "order_refund_paid_by_vendor", // Vendedor confirmó que reembolsó
        "order_refund_received", // Comprador confirmó recibir el reintegro
        "order_release_requested_to_admin", // Vendedor solicitó liberación al admin
        "order_admin_release_request", // Notificación interna para el admin
        "order_guarantee_released", // La garantía del vendedor fue liberada
        "review_received", // A alguien lo calificaron (producto/usuario)
        // ── Compra en Grupo (aviso al vendedor) ──
        "pool_created", // Un comprador creó un grupo para un producto del vendedor
        "pool_joined", // Un comprador se sumó a un grupo de un producto del vendedor
        // ── Disputas de pago no recibido (transferencia bancaria) ──
        "order_dispute_evidence", // El comprador adjuntó el comprobante ante un reporte de pago no recibido
        "order_dispute_resolved", // El admin resolvió una disputa de pago no recibido
        "order_issue_reported", // Un usuario reportó un problema en una orden (aviso al admin)
        // ── Moderación de publicaciones (aviso al vendedor) ──
        "product_approved", // El admin aprobó una publicación del vendedor
        "product_rejected", // El admin rechazó una publicación del vendedor
      ],
      default: "general",
    },

    // Título corto y mensaje (el front puede caer a datos complementarios si quiere)
    title: { type: String, required: true },
    message: { type: String, required: true },

    // Datos de contexto linkeados al evento (opcional). Ej: { orderId: "..." }
    data: { type: mongoose.Schema.Types.Mixed, default: {} },

    // Si la notificación ya fue leída o no (para el badge)
    read: { type: Boolean, default: false },
    readAt: { type: Date },
  },
  {
    // createdAt / updatedAt
    timestamps: true,
  },
);

// Índice compuesto para traer las no leídas del usuario de forma eficiente
notificationSchema.index({ recipient: 1, read: 1, createdAt: -1 });

const Notification = mongoose.model("Notification", notificationSchema);

export default Notification;


