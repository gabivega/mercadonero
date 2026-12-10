// backend/scripts/probeSolicitudesAnon.mjs
//
// Smoke test del flujo de AGENTE ANÓNIMO (demanda inversa SIN OTP ni cuenta).
// NO se corre en deploy: se ejecuta a mano y BORRA lo que crea.
//
// Verifica:
//   1) El modelo RECHAZA una solicitud sin identidad NI accessTokenHash.
//   2) El service rechaza un pedido sin contacto (email/teléfono).
//   3) `agent_anon` crea el pedido y devuelve un accessToken.
//   4) El token correcto ABRE el detalle (con isMine:true).
//   5) Un token incorrecto NO abre (404, no filtra existencia).
//   6) La búsqueda por email de contacto lo encuentra.
//   7) El token cierra el pedido.
//   8) Limpieza.
//
// Uso: cd backend && node scripts/probeSolicitudesAnon.mjs
import "dotenv/config";
import mongoose from "mongoose";
import connectDB from "../src/config/database.js";
import Solicitud from "../src/models/Solicitud.js";
import {
  createSolicitud,
  getSolicitudDetailByToken,
  closeSolicitudByToken,
} from "../src/services/solicitudService.js";

const log = (...a) => console.log(...a);

async function main() {
  await connectDB();

  // ── 1) Sin identidad y sin token → el modelo debe rechazar ─────────────
  const orphan = new Solicitud({
    title: "Pedido huérfano de prueba",
    description: "x".repeat(30),
  });
  let orphanOk = false;
  try {
    await orphan.save();
    orphanOk = true;
    await Solicitud.deleteOne({ _id: orphan._id });
  } catch {
    orphanOk = false;
  }
  log("1) sin identidad ni token →", orphanOk ? "ACEPTADO ❌ (mal)" : "RECHAZADO ✅");

  // ── 2) Sin contacto → el service rechaza ───────────────────────────────
  const noContact = await createSolicitud({
    actor: { kind: "agent_anon" },
    body: {
      title: "Notebook Ryzen 5 16GB para diseño",
      description: "Busco una notebook usada en buen estado con mínimo 16GB de RAM.",
    },
  });
  log(
    "2) sin contacto →",
    noContact.ok ? "ACEPTADO ❌" : `RECHAZADO ✅ (${noContact.code})`,
  );

  // ── 3) Crear con contacto válido ───────────────────────────────────────
  const contactEmail = `anon_probe_${Date.now()}@mercadonero.test`;
  const created = await createSolicitud({
    actor: { kind: "agent_anon" },
    body: {
      title: "Monitor 27 pulgadas 144Hz IPS",
      description:
        "Busco un monitor de 27 pulgadas, 144Hz, panel IPS, en buen estado. Uso para diseño.",
      category: "computacion",
      quantity: 1,
      budget: { min: 200000, max: 400000, currency: "ARS" },
      delivery: { mode: "shipping", city: "Córdoba", province: "Córdoba" },
      contact: { fullName: "Probe Humano", email: contactEmail, phone: "+5491100000000" },
    },
  });
  log("3) crear anónimo →", created.ok ? "OK ✅" : `FALLA ❌ (${created.code})`);
  if (!created.ok) return;

  const solicitudId = String(created.solicitud._id);
  const token = created.accessToken;
  log(
    "   accessToken emitido:",
    token ? `${token.slice(0, 12)}… (${token.length} chars) ✅` : "NO EMITIDO ❌",
  );
  log(
    "   guardado hasheado (no en claro):",
    created.solicitud.accessTokenHash && !created.solicitud.accessTokenHash.includes(token)
      ? "✅"
      : "REVISAR ❌",
  );

  // ── 4) El token correcto abre el detalle ───────────────────────────────
  const okDetail = await getSolicitudDetailByToken({ solicitudId, accessToken: token });
  log(
    "4) detalle con token correcto →",
    okDetail.ok && okDetail.solicitud.isMine === true ? "OK ✅" : "FALLA ❌",
  );
  log(
    "   el detalle NO expone el hash →",
    okDetail.ok && okDetail.solicitud.accessTokenHash === undefined ? "OK ✅" : "FUGA ❌",
  );

  // ── 5) Un token incorrecto NO abre ─────────────────────────────────────
  const badDetail = await getSolicitudDetailByToken({
    solicitudId,
    accessToken: "f".repeat(64),
  });
  log(
    "5) detalle con token inválido →",
    badDetail.ok ? "ACEPTADO ❌ (mal)" : "RECHAZADO ✅ (404)",
  );

  // ── 6) Búsqueda por email de contacto ──────────────────────────────────
  const found = await Solicitud.findOne({
    "authorSnapshot.email": contactEmail,
    author: null,
    createdByAgent: "",
  }).lean();
  log("6) búsqueda por email de contacto →", found ? "LO ENCUENTRA ✅" : "NO ✅❌");

  // ── 7) Cerrar con el token ─────────────────────────────────────────────
  const closed = await closeSolicitudByToken({
    solicitudId,
    accessToken: token,
    reason: "Prueba de cierre",
  });
  log(
    "7) cerrar con token →",
    closed.ok && closed.solicitud.status === "closed" ? "OK ✅" : "FALLA ❌",
  );

  // ── Limpieza ───────────────────────────────────────────────────────────
  await Solicitud.deleteMany({ "authorSnapshot.email": contactEmail });
  log("🧹 limpieza: pedidos de prueba borrados");
}

main()
  .catch((e) => {
    console.error("⛔ FALLO:", e?.message || e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.connection.close().catch(() => {});
  });
