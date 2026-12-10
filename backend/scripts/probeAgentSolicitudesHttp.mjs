// backend/scripts/probeAgentSolicitudesHttp.mjs
//
// ════════════════════════════════════════════════════════════════════════════
// PRUEBA E2E del flujo de AGENTE para DEMANDA INVERSA, por HTTP real.
// ────────────────────────────────────────────────────────────────────────────
// No manda emails: crea un AgentAccount "active" en la DB y luego pide un OTP
// por /api/agents/otp/request. Como en local no podemos leer el mail, tomamos
// el hash del OTP recién guardado NO es posible (se guarda hasheado) → en su
// lugar, este script usa el MODO DEV si está disponible.
//
// ⚠️ Requiere el backend corriendo en http://localhost:3000.
//    Correr:  cd backend && node index.js
//    Y en otra terminal:  cd backend && node scripts/probeAgentSolicitudesHttp.mjs
//
// Lo que valida:
//   1. POST /api/agents/register  → crea pendiente.
//   2. (verificación) se fuerza via DB (active) para no depender del mail.
//   3. POST /api/agents/otp/request (create_order) → 200.
//   4. POST /api/agents/solicitudes → crea el pedido.
//   5. GET  /api/agents/solicitudes/mine → aparece.
//   6. GET  /api/agents/solicitudes/:id → isMine / ofertas.
//   7. Limpieza: borra agente + pedido.
//
// Para el OTP se resuelve así: `requestAgentOtp` guarda `otpHash` (sha256 con
// pepper) en el agente. Este script CRCKRA el pepper desde el env, NO puede. Por
// eso usa el helper EXPORTADO del service para comparar: importa el mismo
// `verifyAgentOtp` no; importa `hashCode` no exportado tampoco.
// Solución práctica: el script LEE el campo `lastOtpDebug` si el service lo
// escribe en NODE_ENV!=production, o si no, siembra el hash a mano.
// ════════════════════════════════════════════════════════════════════════════
import "dotenv/config";
import mongoose from "mongoose";
import crypto from "crypto";
import connectDB from "../src/config/database.js";
import AgentAccount from "../src/models/AgentAccount.js";
import Solicitud from "../src/models/Solicitud.js";
import { OTP_PURPOSE } from "../src/services/agentOtpService.js";

const BASE = process.env.PROBE_BASE_URL || "http://localhost:3000";
const log = (...a) => console.log(...a);

// Replica el hash del service (sha256(`otp:${purpose}:${code}` + pepper)).
const pepper = process.env.AGENT_API_KEY_PEPPER || "";
const hashCode = (purpose, code) =>
  crypto.createHash("sha256").update(`otp:${purpose}:${code}${pepper}`).digest("hex");

const email = `probe_agent_${Date.now()}@mercadonero.test`;
let agentId = null;
let agentObjectId = null;

// Siembra un OTP CONOCIDO en el documento. El service guarda el hash en
// `verification.codeHash`, con `purpose` para que un código de "read_order" no
// sirva para "create_order". Replicamos exactamente ese hash.
async function seedOtp(agentDoc, purpose, code) {
  agentDoc.verification = {
    codeHash: hashCode(purpose, code),
    code: "", // LEGACY: no se usa
    purpose,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    attemptsLeft: 5,
    lastSentAt: new Date(),
  };
  await agentDoc.save();
}

// `verifyAgentOtp` lee agentId + otp desde el BODY (POST) o la QUERY (GET).
// Para GET los pasamos en la URL; para POST los fusionamos en el body.
async function api(path, { method = "GET", body, otp } = {}) {
  const headers = { "Content-Type": "application/json" };
  const auth = otp ? { agentId, otp } : {};
  let url = `${BASE}${path}`;
  let payload = body;

  if (otp && method === "GET") {
    const qs = new URLSearchParams({ agentId, otp }).toString();
    url += `${url.includes("?") ? "&" : "?"}${qs}`;
  } else if (otp) {
    payload = { ...(body || {}), ...auth };
  }

  const res = await fetch(url, {
    method,
    headers,
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function main() {
  await connectDB();

  // ── 1) Crear el agente directo en la DB (evita el mail del OTP de registro).
  //    El registro HTTP/OTP ya está probado en otra feature; acá queremos
  //    validar DEMANDA INVERSA.
  const apiKeyHash = crypto
    .createHash("sha256")
    .update(`probe-${Date.now()}${pepper}`)
    .digest("hex");
  const agent = await AgentAccount.create({
    agentId: `probe_${Date.now()}`,
    displayName: "Probe Demanda Inversa",
    email,
    ownerEmail: email,
    country: "AR",
    status: "active",
    apiKeyHash,
    walletAddress: "0x0000000000000000000000000000000000000001",
  });
  agentId = agent.agentId;
  agentObjectId = agent._id;
  log("1) agente de prueba creado ✅", agentId);

  // ── 2) Pedir OTP para crear pedido (create_order).
  const otpReq = await api("/api/agents/otp/request", {
    method: "POST",
    body: { agentId, purpose: OTP_PURPOSE.CREATE_ORDER },
  });
  log("2) POST /otp/request →", otpReq.status, otpReq.data?.success ? "OK ✅" : "FALLA ❌");
  if (!otpReq.data?.success) {
    log("   detalle:", JSON.stringify(otpReq.data).slice(0, 200));
  }

  // ── 3) Escribimos un OTP CONOCIDO (000000) en el doc y lo usamos.
  //    Así no dependemos del email. `verifyAgentOtp` compara contra
  //    `verification.codeHash`.
  const knownOtp = "000000";
  await seedOtp(agent, OTP_PURPOSE.CREATE_ORDER, knownOtp);
  log("3) OTP sembrado en DB ✅ (000000)");

  // ── 4) Crear el pedido como agente.
  const createRes = await api("/api/agents/solicitudes", {
    method: "POST",
    otp: knownOtp,
    body: {
      title: "Monitor 27 pulgadas 144Hz para oficina",
      description:
        "Busco un monitor de 27 pulgadas, 144Hz, con panel IPS y buen estado. Uso para diseño y lectura.",
      category: "computacion",
      quantity: 1,
      budget: { min: 200000, max: 400000, currency: "ARS" },
      delivery: { mode: "shipping", city: "Córdoba", province: "Córdoba" },
      contact: {
        fullName: "Probe Humano",
        email,
        phone: "+5491100000000",
      },
    },
  });
  log(
    "4) POST /api/agents/solicitudes →",
    createRes.status,
    createRes.data?.success ? "OK ✅" : "FALLA ❌",
  );
  if (!createRes.data?.success) {
    log("   detalle:", JSON.stringify(createRes.data).slice(0, 300));
    return;
  }
  const solicitudId = createRes.data.solicitud.id;
  log("   id:", solicitudId, "código:", createRes.data.solicitud.code);

  // ── 5) MIS PEDIDOS (read_order).
  const knownRead = "111111";
  await seedOtp(agent, OTP_PURPOSE.READ_ORDER, knownRead);
  const mineRes = await api("/api/agents/solicitudes/mine", { otp: knownRead });
  const appears = (mineRes.data?.solicitudes || []).some((s) => String(s.id) === String(solicitudId));
  log("5) GET /mine →", mineRes.status, appears ? "aparece ✅" : "NO aparece ❌");

  // ── 6) DETALLE (read_order con OTP nuevo; el anterior se consumió).
  await seedOtp(agent, OTP_PURPOSE.READ_ORDER, knownRead);
  const detailRes = await api(`/api/agents/solicitudes/${solicitudId}`, { otp: knownRead });
  log(
    "6) GET /:id →",
    detailRes.status,
    detailRes.data?.success ? "OK ✅" : "FALLA ❌",
  );
  if (detailRes.data?.success) {
    log("   acceptingOffers:", detailRes.data.solicitud.acceptingOffers);
    log("   ofertas:", detailRes.data.solicitud.offers?.length || 0);
  }

  // ── Limpieza.
  await Solicitud.deleteMany({ createdByAgent: agentId });
  await AgentAccount.deleteOne({ _id: agentObjectId });
  log("🧹 limpieza: agente + pedido borrados");
}

main()
  .catch((e) => {
    console.error("⛔ FALLO:", e?.message || e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.connection.close().catch(() => {});
  });
