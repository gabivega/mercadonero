/**
 * TEST de la lógica PURA de reportAgentPayment (sin DB, sin mails).
 *
 * Valida las guardas que evitan que un agente mueva órdenes que no le
 * corresponden o que rompan la semántica del flujo de pago.
 *
 * Uso: cd backend && node scripts/testAgentPaymentReport.mjs
 */
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY || "re_test";

import mongoose from "mongoose";
import Order from "../src/models/Order.js";

let fails = 0;
const ok = (l) => console.log(`  ✅ ${l}`);
const bad = (l) => { console.log(`  ❌ ${l}`); fails += 1; };

// ── Construimos documentos Order REALES (del schema) en memoria ──
const agentId = "agent_test_001";
const otherAgentId = "agent_test_002";

function makeOrder({ status = "pending_payment", method = "bank_transfer", agent = agentId, expiresInMin = 30 } = {}) {
  return new Order({
    _id: new mongoose.Types.ObjectId(),
    seller: new mongoose.Types.ObjectId(),
    createdByAgent: agent,
    buyerSnapshot: { fullName: "Buyer Test" },
    status,
    totalAmount: 37200,
    productsAmount: 37200,
    payment: { method },
    financials: { usdRate: 1240, totalUsd: 30, platformFeeUsd: 1, sellerNetReleaseUsd: 29, collateralAmountUsd: 31 },
    expiresAt: new Date(Date.now() + expiresInMin * 60 * 1000),
  });
}

// Reproducimos las guardas del service en el mismo orden que el código real.
function guards(order, agent) {
  if (!order.createdByAgent || String(order.createdByAgent) !== String(agent.agentId))
    return { code: "FORBIDDEN", status: 403 };
  if (order.payment?.method === "crypto") return { code: "CRYPTO_ORDER", status: 400 };
  if (["verifying_payment", "paid"].includes(order.status)) return { alreadyReported: true };
  if (order.status === "awaiting_collateral") return { code: "ORDER_AWAITING_COLLATERAL", status: 409 };
  if (order.status !== "pending_payment") return { code: "INVALID_STATE", status: 409 };
  if (order.expiresAt && new Date(order.expiresAt) < new Date()) return { code: "ORDER_EXPIRED", status: 409 };
  return { ok: true };
}

const agent = { agentId, displayName: "Test Agent", ownerEmail: "owner@test.com" };

console.log("\n── Guardas de reportAgentPayment ──");

const o1 = guards(makeOrder(), agent);
o1.ok ? ok("pending_payment + agente dueño → permite avisar") : bad(`debería permitir, dio ${JSON.stringify(o1)}`);

const o2 = guards(makeOrder({ agent: otherAgentId }), agent);
o2.code === "FORBIDDEN" ? ok("orden de OTRO agente → 403 FORBIDDEN") : bad(`esperaba FORBIDDEN, dio ${JSON.stringify(o2)}`);

const o3 = guards(makeOrder({ method: "crypto" }), agent);
o3.code === "CRYPTO_ORDER" ? ok("orden crypto → 400 CRYPTO_ORDER (el escrow se acredita solo)") : bad(`esperaba CRYPTO_ORDER, dio ${JSON.stringify(o3)}`);

const o4 = guards(makeOrder({ status: "verifying_payment" }), agent);
o4.alreadyReported ? ok("ya en verifying_payment → idempotente (alreadyReported)") : bad(`esperaba idempotencia, dio ${JSON.stringify(o4)}`);

const o5 = guards(makeOrder({ status: "awaiting_collateral" }), agent);
o5.code === "ORDER_AWAITING_COLLATERAL" ? ok("awaiting_collateral → 409 (no pagar todavía)") : bad(`esperaba ORDER_AWAITING_COLLATERAL, dio ${JSON.stringify(o5)}`);

const o6 = guards(makeOrder({ status: "shipped" }), agent);
o6.code === "INVALID_STATE" ? ok("estado avanzado (shipped) → 409 INVALID_STATE") : bad(`esperaba INVALID_STATE, dio ${JSON.stringify(o6)}`);

const o7 = guards(makeOrder({ expiresInMin: -5 }), agent);
o7.code === "ORDER_EXPIRED" ? ok("plazo vencido → 409 ORDER_EXPIRED") : bad(`esperaba ORDER_EXPIRED, dio ${JSON.stringify(o7)}`);

// ── El schema debe PERSISTIR los campos de auditoría (trampa §9) ──
console.log("\n── Schema de Order (los campos deben existir o Mongoose los descarta) ──");
const s = Order.schema;
s.path("paymentNotifiedBy") ? ok("paymentNotifiedBy declarado") : bad("paymentNotifiedBy NO está en el schema");
s.path("agentPaymentReport.reference") ? ok("agentPaymentReport.reference declarado") : bad("agentPaymentReport.reference NO está en el schema");
s.path("agentPaymentReport.reportedAt") ? ok("agentPaymentReport.reportedAt declarado") : bad("agentPaymentReport.reportedAt NO está en el schema");
s.path("agentPaymentReport.agentId") ? ok("agentPaymentReport.agentId declarado") : bad("agentPaymentReport.agentId NO está en el schema");

// ── El enum no debe aceptar valores basura ──
const doc = makeOrder();
doc.paymentNotifiedBy = "agent";
const err = doc.validateSync();
err ? bad(`el doc válido no debería fallar: ${err.message}`) : ok("paymentNotifiedBy='agent' valida OK");

const doc2 = makeOrder();
doc2.paymentNotifiedBy = "hacker";
doc2.validateSync() ? ok("paymentNotifiedBy='hacker' es rechazado por el enum") : bad("el enum aceptó un valor inválido");

console.log("\n══════════════════════════════════════════");
if (fails === 0) console.log("✅ Todas las guardas OK.");
else console.log(`❌ ${fails} fallo(s).`);
process.exit(fails === 0 ? 0 : 1);
