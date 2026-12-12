// backend/src/services/agentPaymentReportService.js
//
// ════════════════════════════════════════════════════════════════════════════
// NOTIFICACIÓN DE PAGO POR PARTE DE UN AGENTE IA
// ────────────────────────────────────────────────────────────────────────────
// EL PROBLEMA QUE RESUELVE
// El agente crea la orden por transferencia y recibe los datos bancarios del
// vendedor. Después su OWNER HUMANO hace la transferencia desde el home
// banking. Pero hasta ahora NO había forma de que el agente avisara "ya
// transferí": el único camino era que el VENDEDOR entrara a la plataforma y
// confirmara el pago a mano (se lo permitimos como parche en `markAsPaid`).
// Eso significa que el ciclo de la venta quedaba detenido en el lado del
// vendedor: si no mira la app, la orden expira a los 60 min y se libera el
// colateral de una venta que SÍ se pagó.
//
// DECISIÓN DE PRODUCTO (2026-12)
// El owner humano le dice al agente "ya hice la transferencia" y el agente
// llama a este endpoint. Es la intervención humana natural (la misma que
// autoriza el OTP) y evita que un bot pueda mover una orden a
// `verifying_payment` por su cuenta sin que nadie haya pagado.
//
// ⚠️ LO QUE ESTE ENDPOINT **NO** HACE (a propósito):
//   - NO marca la orden como `paid`. Eso solo lo hace el VENDEDOR (o el admin)
//     cuando ve la plata en su cuenta. `verifying_payment` significa
//     literalmente "el comprador dice que pagó, falta verificar".
//   - NO libera colateral, NO genera reembolsos, NO cierra la orden.
//   - NO acepta órdenes crypto (el escrow se acredita on-chain al fondear).
//
// QUÉ SÍ HACE
//   pending_payment → verifying_payment + `verifyingPaymentNotifiedAt` +
//   `paymentNotifiedBy = "agent"` + mail y notificación in-app al VENDEDOR +
//   espejo a Telegram del admin.
//
// SEGURIDAD / RATE LIMIT: el OTP (`purpose: "create_order"`) se reutiliza a
// propósito. Motivo: este aviso es el paso siguiente de la MISMA compra que el
// OTP autorizó. Pedir otro código generaría ~2 OTP por compra y el owner
// tendría que copiar códigos del mail dos veces durante una venta que dura 60
// minutos. Agregar un `purpose` nuevo queda para la próxima iteración (ver
// AGENTS.md §7c-bis-2).
// ════════════════════════════════════════════════════════════════════════════

import mongoose from "mongoose";
import Order from "../models/Order.js";
import User from "../models/User.js";
import { createNotification } from "./notificationService.js";
import { sendPaymentConfirmedToVendor } from "./sendEmail.js";
import { notifyAdmin } from "./telegramService.js";

// Ventana en la que el VENDEDOR tiene para reclamar que la plata no entró.
// Es la misma política que el flujo humano: al notificarse el pago corre el
// plazo de espera y luego el vendedor puede abrir una disputa de "pago no
// recibido" con `verifyingPaymentNotifiedAt` como punto de partida.
const MIN_REFERENCE_LEN = 0;
const MAX_REFERENCE_LEN = 120;

const fail = (code, hint, status) => ({ ok: false, code, hint, status });

/**
 * Valida y aplica el aviso de pago de un AGENTE sobre una de SUS órdenes.
 *
 * @param {object} p
 * @param {object} p.agent    - `req.agent` inyectado por verifyAgentOtp.
 * @param {string} p.orderId  - id de la orden.
 * @param {string} [p.reference] - código/operación de la transferencia (opcional).
 * @param {string} [p.note]   - mensaje libre del owner (opcional, para auditoría).
 */
export async function reportAgentPayment({ agent, orderId, reference, note }) {
  // ── 1) Validación básica del id (evita un CastError de Mongoose) ──
  if (!mongoose.Types.ObjectId.isValid(String(orderId || ""))) {
    return fail("ORDER_NOT_FOUND", "El id de la orden no es válido.");
  }

  // Referencia de la transferencia: MUY útil para que el vendedor cruce el
  // CBU con el resumen bancario. Opcional, pero si viene se guarda y se muestra.
  const ref = reference == null ? "" : String(reference).trim().slice(0, MAX_REFERENCE_LEN);
  if (ref && ref.length < MIN_REFERENCE_LEN) {
    return fail("INVALID_REFERENCE", "La referencia de la transferencia es demasiado corta.");
  }

  const order = await Order.findById(orderId);
  if (!order) {
    return fail("ORDER_NOT_FOUND", "La orden no existe o fue eliminada.", 404);
  }

  // ── 2) La orden tiene que ser DE ESTE agente ──
  // Comparación estricta: si el agente A intenta notificar el pago de la orden
  // del agente B, no debe poder (movería el estado de una orden ajena).
  if (!order.createdByAgent || String(order.createdByAgent) !== String(agent.agentId)) {
    return fail(
      "FORBIDDEN",
      "Esta orden no pertenece a tu agente.",
      403,
    );
  }

  // ── 3) Solo transferencias bancarias ──
  // En crypto el pago se acredita AL FONDEAR el escrow. Notificarlo a mano
  // permitiría empujar la orden a `verifying_payment` sin haber depositado.
  if (order.payment?.method === "crypto") {
    return fail(
      "CRYPTO_ORDER",
      "Esta orden se paga con cripto: el escrow se acredita automáticamente al fondear. No hace falta notificar el pago.",
      400,
    );
  }

  // ── 4) IDEMPOTENCIA ──
  // Si el agente reintenta por un timeout de red, la orden ya está en
  // `verifying_payment`. En lugar de devolver un error (que haría pensar al
  // agente que falló y reintentaría más), respondemos 200 con
  // `alreadyReported: true`: misma semántica que el resto de la API.
  if (order.status === "verifying_payment" || order.status === "paid") {
    const isPaid = order.status === "paid" || order.status === "shipped" ||
      ["reception_confirmed", "completed"].includes(order.status);
    return {
      ok: true,
      alreadyReported: true,
      order: {
        orderId: order._id.toString(),
        status: order.status,
        paymentStatus: isPaid ? "confirmed_by_seller" : "reported_awaiting_seller",
        notifiedAt: order.verifyingPaymentNotifiedAt || null,
        note: isPaid
          ? "El vendedor ya confirmó la recepción del pago."
          : "El pago ya había sido notificado. El vendedor todavía tiene que verificarlo.",
      },
    };
  }

  // ── 5) Solo tiene sentido desde `pending_payment` ──
  // `awaiting_collateral` = la garantía del vendedor todavía no está congelada;
  // ahí el comprador NI SIQUIERA tiene los datos bancarios, así que un aviso de
  // pago en ese estado es imposible (o es un error del agente).
  if (order.status === "awaiting_collateral") {
    return fail(
      "ORDER_AWAITING_COLLATERAL",
      "La orden todavía está esperando que el vendedor deposite la garantía. No la pagues aún: consultá el estado con GET /api/agents/orders/{orderId}.",
      409,
    );
  }
  if (order.status !== "pending_payment") {
    return fail(
      "INVALID_STATE",
      `No se puede notificar el pago en el estado actual: ${order.status}.`,
      409,
    );
  }

  // ── 6) Plazo de pago vencido ──
  // El flujo humano NO bloquea esto (el vendedor igual puede conciliar), pero
  // el AGENTE sí necesita un error explícito: si transfirió fuera de plazo, lo
  // que corresponde es que el admin lo resuelva, no que la orden siga viva.
  if (order.expiresAt && new Date(order.expiresAt) < new Date()) {
    return fail(
      "ORDER_EXPIRED",
      "El plazo de pago venció. Si el owner ya transfirió, contactá a soporte con el comprobante: el reintegro se gestiona manualmente.",
      409,
    );
  }

  // ── 7) Aplicar la transición ──
  order.status = "verifying_payment";
  order.verifyingPaymentNotifiedAt = new Date();
  order.paymentNotifiedBy = "agent";
  order.agentPaymentReport = {
    reference: ref || null,
    reportedAt: new Date(),
    agentId: String(agent.agentId),
  };
  // Nota libre del owner: queda dentro del historial de estados (auditoría).
  // Recortada: es texto que viene de afuera y se muestra en el panel.
  if (note && String(note).trim()) {
    order.statusHistory.push({
      status: "verifying_payment",
      changedAt: new Date(),
      comment: `Pago notificado por el AGENTE IA ${agent.agentId}.${ref ? ` Referencia: ${ref}.` : ""} ${
        String(note).trim().slice(0, 500)
      }`,
    });
  }

  await order.save();

  // ── 8) Avisar al VENDEDOR (es quien verifica la plata en su cuenta) ──
  // Sin esto el vendedor no se enteraría: la orden es de un agente, así que no
  // hay "comprador" que lo llame por chat.
  const shortId = order._id.toString().slice(-6).toUpperCase();
  try {
    const seller = await User.findById(order.seller);
    if (seller?.email) {
      sendPaymentConfirmedToVendor({
        vendorEmail: seller.email,
        orderId: order._id,
        amount: order.totalAmount,
      }).catch((err) =>
        console.error("[agentPaymentReport] Mail al vendedor falló:", err?.message || err),
      );
    }
    if (seller?._id) {
      createNotification({
        recipient: seller._id,
        type: "payment_confirmed",
        title: "Un agente IA notificó el pago",
        message: `El owner del agente ${agent.displayName || agent.agentId} avisó que transfirió la orden #${shortId}. Verificá el ingreso en tu cuenta y confirmá el pago.${
          ref ? ` Referencia: ${ref}.` : ""
        }`,
        data: { orderId: order._id, totalAmount: order.totalAmount },
      }).catch((err) =>
        console.error("[agentPaymentReport] Notif in-app falló:", err?.message || err),
      );
    }
  } catch (err) {
    // Las notificaciones NUNCA deben romper la transición: la orden ya está
    // actualizada y el vendedor la ve igual en su panel.
    console.error("[agentPaymentReport] Error notificando al vendedor:", err?.message || err);
  }

  // ── 9) Espejo al admin (Telegram) ──
  notifyAdmin("order_paid", {
    header: "🤖 <b>Un AGENTE IA notificó un pago</b>",
    lines: [
      `#${shortId} · $${order.totalAmount} ARS`,
      `Agente: ${agent.displayName || agent.agentId}`,
      `Owner: ${agent.ownerEmail || "—"}`,
      ref ? `Referencia: ${ref}` : null,
    ].filter(Boolean),
    data: { orderId: order._id },
  }).catch(() => {});

  return {
    ok: true,
    alreadyReported: false,
    order: {
      orderId: order._id.toString(),
      status: order.status,
      paymentStatus: "reported_awaiting_seller",
      notifiedAt: order.verifyingPaymentNotifiedAt,
      paymentMethod: "bank_transfer",
      amount: { totalArs: order.totalAmount, currency: "ARS" },
      reference: ref || null,
      next:
        "El vendedor fue notificado y tiene que verificar el ingreso en su cuenta. " +
        "Consultá el estado con GET /api/agents/orders/{orderId}. " +
        "La orden pasa a 'paid' recién cuando el vendedor confirma el cobro.",
    },
  };
}
