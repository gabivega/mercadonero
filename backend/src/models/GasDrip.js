import mongoose from "mongoose";
const { Schema } = mongoose;

/**
 * Modelo GAS DRIP
 * ──────────────────────────────────────────────────────────────────────
 * Registra cada micro-transferencia de BNB que la PLATAFORMA le envía a un
 * comprador para cubrir el gas de sus transacciones de escrow (approve +
 * createGroup/joinGroup), SIN que el comprador tenga que fondear su wallet.
 *
 * Por qué existe:
 *   - Auditoría: saber cuánto BNB salió de la wallet admin y a quién.
 *   - Anti-abuso: limitar cuántos drips puede pedir un usuario por día.
 *
 * IMPORTANTE: la plataforma NUNCA custodia USDT. Solo regala un poco de BNB
 * (gas) just-in-time. El USDT siempre sale de la wallet del comprador al
 * contrato de escrow.
 * ──────────────────────────────────────────────────────────────────────
 */
const gasDripSchema = new Schema(
  {
        // Usuario que recibió el drip. OPCIONAL desde Fase B (agentes IA): un
    // agente NO es un User del marketplace, así que se identifica por
    // `agentId`. Se exige exactamente UNO de los dos (ver hook pre-validate).
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: false,
      index: true,
      sparse: true,
    },
    // Agente IA que recibió el drip (Fase B). Mutuamente excluyente con `user`.
    agentId: {
      type: String,
      trim: true,
      index: true,
      sparse: true,
    },
        // Wallet que recibió los BNB (la embedded del comprador).
    walletAddress: {
      type: String,
      lowercase: true,
      trim: true,
      required: true,
      index: true,
    },
    // ── RED (A8, tope global por red) ─────────────────────────────────────
    // El tope global es un PRESUPUESTO EN MONEDA NATIVA por red: no tiene
    // sentido sumar wei de Base con wei de Polygon en un mismo contador. Se
    // persiste el chainId para poder agregar por red en la ventana de 24h.
    chainId: { type: Number, index: true },
    // ── RESERVA GLOBAL (A8, anti-carrera) ─────────────────────────────────
    // true mientras la fila es sólo la "reserva" del cupo diario global, antes
    // de que el servicio sepa/clave user|agentId. Evita "contar y después
    // entregar" (dos requests verían el mismo total y ambas pasarían).
    globalReservation: { type: Boolean, default: false, index: true },
    // Monto de BNB entregado (en formato decimal legible, ej: 0.001).
    amountBnb: { type: Number, required: true },
    // Monto en wei como string (para precisión exacta).
    amountWei: { type: String, required: true },
    // txHash de la transferencia de BNB on-chain.
    txHash: { type: String, trim: true, default: "" },

        // Motivo / contexto del drip.
    reason: {
      type: String,
      enum: ["create_group", "join_group", "approve", "agent_order", "other"],
      default: "other",
      index: true,
    },
    // Referencia opcional al Pool/orden que motivó el drip.
    refId: { type: Schema.Types.ObjectId },

    // Balance de BNB que tenía el usuario ANTES del drip (para auditoría).
    balanceBeforeWei: { type: String, default: "0" },

    status: {
      type: String,
      enum: ["pending", "completed", "failed"],
      default: "pending",
      index: true,
    },
    error: { type: String, default: "" },
  },
  { timestamps: true },
);

// Índice para contar drips por usuario en una ventana de tiempo (rate-limit).
gasDripSchema.index({ user: 1, createdAt: -1 });
gasDripSchema.index({ agentId: 1, createdAt: -1 });
gasDripSchema.index({ walletAddress: 1, createdAt: -1 });

// Exigir EXACTAMENTE uno de `user` / `agentId` (una fila sin dueño quedaría
// huérfana) — SALVO una RESERVA GLOBAL: en ese momento el servicio todavía no
// sabe a quién se le entregará el gas, pero necesita crear la fila para que la
// suma de 24h la cuente y el cupo diario sea atómico. La reserva se completa con
// user|agentId (o se borra si pierde el cupo) en el mismo flujo del servicio.
// ⚠️ Mongoose 9: los hooks `pre` son SÍNCRONOS (sin callback `next`). Para
// abortar, se lanza una excepción que Mongoose envuelve como ValidationError.
gasDripSchema.pre("validate", function () {
  if (this.globalReservation === true) return; // reserva de cupo, sin dueño aún
  const hasUser = Boolean(this.user);
  const hasAgent = Boolean(this.agentId);
  if (hasUser === hasAgent) {
    throw new Error("GasDrip requiere exactamente uno de { user, agentId }.");
  }
});

export default mongoose.model("GasDrip", gasDripSchema);
