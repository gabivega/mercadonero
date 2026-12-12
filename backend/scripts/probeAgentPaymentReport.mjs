/**
 * SMOKE TEST del endpoint de aviso de pago de agentes.
 *
 * Uso: node scripts/probeAgentPaymentReport.mjs [--base=http://localhost:3000]
 *
 * NO necesita credenciales: verifica que la ruta EXISTE y que las guardas
 * responden como corresponde. Distinguir 404-vacío (la ruta NO está
 * registrada) de un error de negocio (400/403/409 con JSON) es el punto.
 *
 * Lee únicamente. No crea órdenes ni modifica datos.
 */
const argBase = process.argv.find((a) => a.startsWith("--base="));
const BASE = (argBase ? argBase.split("=")[1] : "http://localhost:3000").replace(/\/$/, "");

const FAKE_ORDER = "6b1087befe93eb753a5ff6d2";
const url = (id) => `${BASE}/api/agents/orders/${id}/payment-reported`;

async function post(u, body) {
  try {
    const res = await fetch(u, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, text };
  } catch (err) {
    return { status: 0, text: err.message };
  }
}

let fails = 0;
const ok = (l) => console.log(`  ✅ ${l}`);
const bad = (l) => { console.log(`  ❌ ${l}`); fails += 1; };

console.log(`\n▶ Probe de aviso de pago de agentes contra: ${BASE}\n`);

// 1) Sin agentId/otp: el middleware debe cortar con JSON (400/401), NO un 404 vacío.
const r1 = await post(url(FAKE_ORDER), {});
console.log(`• sin auth → ${r1.status} ${r1.text.slice(0, 120)}`);
if (r1.status === 404 && !r1.text.trim()) {
  bad("404 con body VACÍO = la ruta NO está registrada (import faltante)");
} else if ([400, 401, 403].includes(r1.status)) {
  ok("la ruta existe y exige agentId+otp");
} else {
  bad(`respuesta inesperada: ${r1.status}`);
}

// 2) Control: una ruta que SÍ no existe (para comparar runtime vs routing).
const ctl = await post(`${BASE}/api/agents/orders/${FAKE_ORDER}/payment-reportED`, {});
console.log(`• control (ruta inexistente) → ${ctl.status}`);
if (ctl.status === 404 && !ctl.text.trim()) {
  ok("el control da 404 vacío: distingue 'no existe' de 'pide auth'");
} else {
  console.log("  (info) el control no dio 404 vacío: el servidor puede tener un catch-all");
}

// 3) Formato de error uniforme (accionable por un LLM).
if (r1.text.trim().startsWith("{")) {
  try {
    const j = JSON.parse(r1.text);
    j.error ? ok(`formato de error uniforme: {success:${j.success}, error:"${j.error}"}`) : bad("el error no trae campo 'error'");
  } catch {
    bad("el body de error no es JSON parseable");
  }
}

console.log("\n══════════════════════════════════════════");
if (fails === 0) console.log("✅ Endpoint de aviso de pago OK.");
else console.log(`❌ ${fails} problema(s).`);
process.exit(fails === 0 ? 0 : 1);
