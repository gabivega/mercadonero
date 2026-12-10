// backend/scripts/listActiveAgents.mjs
//
// Utilidad de inspección: lista los agentes ACTIVOS (sin exponer apiKeyHash).
// Sirve para saber a qué agentId/ownerEmail pedir un OTP cuando se quiere
// probar el flujo de agente a mano (registro, pedidos de compra, etc.).
//
// Uso:  cd backend && node scripts/listActiveAgents.mjs
import "dotenv/config";
import mongoose from "mongoose";
import connectDB from "../src/config/database.js";
import AgentAccount from "../src/models/AgentAccount.js";

async function main() {
  await connectDB();
  const agents = await AgentAccount.find({ status: "active" })
    .select("agentId displayName email ownerEmail status country wallet.address createdAt")
    .sort({ createdAt: -1 })
    .lean();

  if (agents.length === 0) {
    console.log("No hay agentes activos.");
  } else {
    console.log(`Agentes activos: ${agents.length}\n`);
    for (const a of agents) {
      console.log(`- agentId : ${a.agentId}`);
      console.log(`  nombre  : ${a.displayName || "(sin nombre)"}`);
      console.log(`  email   : ${a.email}`);
      console.log(`  owner   : ${a.ownerEmail}`);
      console.log(`  pais    : ${a.country}`);
      console.log(`  wallet  : ${a.wallet?.address || "(sin wallet)"}`);
      console.log(`  creado  : ${a.createdAt}`);
      console.log("");
    }
  }
  await mongoose.connection.close();
}

main().catch(async (e) => {
  console.error("Error:", e?.message || e);
  await mongoose.connection.close().catch(() => {});
  process.exitCode = 1;
});
