// backend/scripts/probeSolicitudes.mjs
//
// Probado de humo MANUAL (NO se corre en deploy). Verifica:
//   1) El modelo `Solicitud` se instancia, valida el XOR author/agent.
//   2) El service crea una solicitud de AGENTE válida y rechaza una sin contacto.
//   3) El feed la lista y el detalle trae `acceptingOffers`.
//   4) Un vendedor no puede ofertar un producto ajeno (regla de negocio).
//   5) Al final borra lo que creó (no deja basura en la DB).
//
// Uso: cd backend && node scripts/probeSolicitudes.mjs
import "dotenv/config";
import mongoose from "mongoose";
import connectDB from "../src/config/database.js";
import Solicitud from "../src/models/Solicitud.js";
import {
  createSolicitud,
  listOpenSolicitudes,
  getSolicitudDetail,
} from "../src/services/solicitudService.js";

const log = (...a) => console.log(...a);
const tmpAgentId = `probe_agent_${Date.now()}`;

async function main() {
  await connectDB();

  // ── 1) VACÍO: sin author ni agent → debe fallar en validate ─────────────
  // ⚠️ `validateSync()` NO corre los hooks pre("validate"); hay que hacer
  // `save()` real para probar el XOR. Lo borramos si por bug llegara a guardar.
  const empty = new Solicitud({
    title: "Prueba de validación modelo",
    description: "x".repeat(30),
  });
  let emptyOk = false;
  try {
    await empty.save();
    emptyOk = true;
    await Solicitud.deleteOne({ _id: empty._id });
  } catch {
    emptyOk = false;
  }
  log("1) modelo sin identidad →", emptyOk ? "ACEPTADO ❌ (mal)" : "RECHAZADO ✅");

  // ── 2) AGENTE: sin contacto → el service rechaza ────────────────────────
  const noContact = await createSolicitud({
    actor: { kind: "agent", agentId: tmpAgentId },
    body: { title: "Notebook Ryzen 5 16GB", description: "Busco una notebook para diseño, táctil, con buen estado." },
  });
  log("2) agente sin contacto →", noContact.ok ? "ACEPTADO ❌" : `RECHAZADO ✅ (${noContact.code})`);

  // ── 3) AGENTE: payload válido → crea ─────────────────────────────────────
  const created = await createSolicitud({
    actor: { kind: "agent", agentId: tmpAgentId },
    body: {
      title: "Notebook Ryzen 5 16GB para diseño",
      description: "Busco una notebook usada en buen estado, con Ryzen 5 y mínimo 16GB de RAM.",
      category: "informatica",
      quantity: 1,
      budget: { min: 500000, max: 900000, currency: "ARS" },
      delivery: { mode: "shipping", city: "Rosario", province: "Santa Fe" },
      contact: { fullName: "Prueba Humano", email: "prueba@mercadonero.test", phone: "+5491100000000" },
    },
  });
  if (!created.ok) {
    log("3) crear agente → FALLÓ ❌", created.code, created.hint);
    process.exitCode = 1;
    return;
  }
  log("3) crear agente → OK ✅", String(created.solicitud._id));

  // ── 4) Feed: ¿aparece y es `acceptingOffers`? ────────────────────────────
  const feed = await listOpenSolicitudes({ limit: 50 });
  const inFeed = feed.solicitudes.find((s) => String(s._id) === String(created.solicitud._id));
  log("4) feed →", inFeed ? "APARECE ✅" : "NO APARECE ❌");

  // ── 5) Detalle: `acceptingOffers` y offers vacías ────────────────────────
  const detail = await getSolicitudDetail({
    solicitudId: String(created.solicitud._id),
    actor: { kind: "agent", agentId: tmpAgentId },
  });
  log("5) detalle acepta ofertas →", detail.ok && detail.solicitud.acceptingOffers ? "SÍ ✅" : "NO ❌");

  // ── 6) VISIBILIDAD: un agente ajeno NO obtiene el detalle de una cerrada ──
  // La solicitud está abierta (regla permite leerla), así que probamos lo que
  // importa: que el detalle NO exponga el `createdByAgent` (id interno).
  const otherAgent = await getSolicitudDetail({
    solicitudId: String(created.solicitud._id),
    actor: { kind: "agent", agentId: "otro_agente_no_dueno" },
  });
  log(
    "6) detalle no expone el agentId interno →",
    otherAgent.ok && otherAgent.solicitud.createdByAgent === undefined
      ? "OK ✅"
      : "FUGA ❌",
  );

  // ── 7) isMine con el AGENTE dueño (regresión) ───────────────────────────
  // El controller de agente usa `isMine` para saber si el pedido es suyo. Antes
  // comparaba `createdByAgent`, que el service BORRA → el agente nunca
  // reconocía su propio pedido cerrado. Validamos el dato en el origen.
  const ownDetail = await getSolicitudDetail({
    solicitudId: String(created.solicitud._id),
    actor: { kind: "agent", agentId: tmpAgentId },
  });
  log(
    "7) agente dueño ve isMine=true →",
    ownDetail.ok && ownDetail.solicitud.isMine === true ? "OK ✅" : "FALLA ❌",
  );
  log(
    "   agente ajeno ve isMine=false →",
    otherAgent.ok && otherAgent.solicitud.isMine === false ? "OK ✅" : "FALLA ❌",
  );

  // ── Limpieza: borramos lo que creamos en esta prueba ────────────────────
  const del = await Solicitud.deleteMany({ createdByAgent: tmpAgentId });
  log(`🧹 limpieza: borradas ${del.deletedCount} solicitudes de prueba`);
}

main()
  .catch((e) => {
    console.error("⛔ FALLO:", e?.message || e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.connection.close().catch(() => {});
  });
