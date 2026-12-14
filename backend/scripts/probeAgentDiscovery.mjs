/**
 * PROBE DE CONSISTENCIA DEL DISCOVERY PARA AGENTES IA.
 *
 * Uso (desde backend/):
 *   node scripts/probeAgentDiscovery.mjs                       # local (localhost:3000)
 *   node scripts/probeAgentDiscovery.mjs --base=http://127.0.0.1:4000
 *
 * Qué hace: le pega a TODOS los canales que un agente puede leer y verifica
 * que:
 *   1. Todos respondan 200 (excepto openapi.json, que hoy deliberadamente NO
 *      existe y el ai-plugin.json NO debe referenciar — ver abajo).
 *   2. Ninguno prometa una API key/Bearer (la auth real es OTP por acción).
 *   3. No haya contradicciones de estado: si el manifest dice que la compra
 *      por transferencia está habilitada, docs/llms.txt/AGENTS.md no pueden
 *      decir "503 FEATURE_DISABLED" para bank-transfer.
 *   4. La red anunciada sea la misma en todos (testnet vs mainnet).
 *
 * Por qué existe: un agente (Claude, GPT) lee el manifest, después llms.txt,
 * después /docs y AGENTS.md. Si se contradicen, el agente concluye que el
 * sitio está roto y no compra. Fue exactamente el bug reportado 2026-12.
 *
 * Solo LEE. No crea órdenes ni modifica datos.
 */
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const argBase = process.argv.find((a) => a.startsWith("--base="));
const BASE = (
  argBase ? argBase.split("=")[1] : `http://localhost:${process.env.PORT || 3000}`
).replace(/\/$/, "");

const PATHS = [
  "/api/agents",
  "/api/agents/docs",
  "/api/agents/onboarding",
  "/AGENTS.md",
  "/llms.txt",
  "/.well-known/ai-plugin.json",
];

const results = [];
let failures = 0;

function ok(label) {
  console.log(`  ✅ ${label}`);
}
function bad(label) {
  console.log(`  ❌ ${label}`);
  failures += 1;
}

async function get(p) {
  const res = await fetch(`${BASE}${p}`, { headers: { Accept: "*/*" } });
  const text = await res.text();
  return { status: res.status, text, contentType: res.headers.get("content-type") || "" };
}

console.log(`\n▶ Probe de discovery de agentes contra: ${BASE}\n`);

for (const p of PATHS) {
  try {
    const r = await get(p);
    results.push({ path: p, ...r });
    console.log(`• ${p} → ${r.status} (${r.contentType.split(";")[0]})`);
    if (r.status !== 200) bad(`${p} devuelve ${r.status} (debería ser 200)`);
  } catch (err) {
    console.log(`• ${p} → ERROR ${err.message}`);
    bad(`${p}: ${err.message}`);
    results.push({ path: p, status: 0, text: "", contentType: "" });
  }
}

const byPath = Object.fromEntries(results.map((r) => [r.path, r]));
const manifest = byPath["/api/agents"];
let manifestJson = null;
if (manifest?.status === 200) {
  try {
    manifestJson = JSON.parse(manifest.text);
  } catch {
    bad("/api/agents no es JSON parseable");
  }
}

console.log("\n── 1) ¿Promete API key / Bearer? ──");
// La auth real es OTP por acción. Un "Bearer nero_sk" acá rompe el agente.
for (const r of results) {
  if (!r.text) continue;
  if (/nero_sk_|Authorization:\s*Bearer/i.test(r.text)) {
    bad(`${r.path} menciona API key / Bearer (la auth real es OTP por acción)`);
  }
}
if (failures === 0) ok("ningún canal promete API key");

console.log("\n── 2) Estado de la compra por transferencia (coherencia) ──");
const transferOn = manifestJson?.purchasing?.method === "bank_transfer"
  && !String(JSON.stringify(manifestJson?.purchasing?.status || "")).includes("not_enabled");

const mentionsDisabled = (text) =>
  /bank-transfer[^\n]{0,120}503|503 FEATURE_DISABLED[^\n]{0,120}bank-transfer/i.test(text || "");

if (transferOn) {
  ok("el manifest anuncia la compra por transferencia como habilitada");
  for (const p of ["/api/agents/docs", "/AGENTS.md", "/llms.txt"]) {
    const r = byPath[p];
    if (!r?.text) continue;
    if (mentionsDisabled(r.text)) {
      bad(`${p} dice que bank-transfer responde 503 (contradice el manifest)`);
    } else if (/\bno (pod[eé]s|puede|est[aá] habilitada)\b[^\n]{0,80}(compr)/i.test(r.text)) {
      bad(`${p} afirma que la compra NO está habilitada (contradice el manifest)`);
    }
  }
} else {
  ok("el manifest NO anuncia compra por transferencia (consistente con el flag apagado)");
}

console.log("\n── 3) Red anunciada (testnet vs mainnet) ──");
const chainMentions = results
  .filter((r) => r.text)
  .flatMap((r) => [...r.text.matchAll(/"(base-sepolia|base)"|`(base-sepolia|base)`/g)]
    .map((m) => ({ path: r.path, chain: m[1] || m[2] })));
const chains = [...new Set(chainMentions.map((c) => c.chain))];
console.log(`  redes mencionadas: ${chains.join(", ") || "(ninguna)"}`);
if (chains.length > 1) {
  bad(`se anuncian varias redes a la vez (${chains.join(", ")}): un agente no sabe cuál usar`);
  for (const m of chainMentions) console.log(`     ${m.path}: ${m.chain}`);
} else if (chains.length === 1) {
  ok(`una sola red anunciada: ${chains[0]}`);
}

// Coherencia del TEXTO con la red activa: si el server corre en MAINNET, ningún
// canal puede decir "es testnet / no hay fondos reales" (y al revés). Este es
// el caso real que confundía a los agentes: manifest `base` (8453) + docs
// "solo base-sepolia / es testnet".
const activeChain = manifestJson?.wallet?.chain || chains[0] || "";
const isMainnet = ["base", "ethereum", "polygon", "bsc"].includes(activeChain);
if (activeChain) {
  for (const r of results) {
    if (!r.text) continue;
    if (isMainnet && /solo testnet|no hay fondos reales|es testnet/i.test(r.text)) {
      bad(`${r.path} dice "testnet / no hay fondos reales" pero la red activa es ${activeChain}`);
    }
    if (!isMainnet && /mainnet\./i.test(r.text)) {
      bad(`${r.path} dice "mainnet" pero la red activa es ${activeChain}`);
    }
  }
  if (!isMainnet) console.log(`  (info) red activa: ${activeChain} (testnet)`);
}

console.log("\n── 4) openapi.json (referencia vs existencia) ──");
try {
  const r = await get("/api/agents/openapi.json");
  const referenced = results.some((x) => x.text && x.text.includes("/api/agents/openapi.json"));
  if (r.status === 200) {
    ok("existe y responde 200");
  } else if (referenced) {
    bad(`NO existe (${r.status}) pero ai-plugin.json lo referencia (api.url) → el agente ve un 404 roto`);
  } else {
    ok(`no existe (${r.status}) y nadie lo referencia`);
  }
} catch (err) {
  bad(`openapi.json: ${err.message}`);
}

console.log("\n══════════════════════════════════════════");
if (failures === 0) {
  console.log("✅ Discovery CONSISTENTE (0 problemas).");
} else {
  console.log(`❌ ${failures} problema(s) de consistencia.`);
}
process.exit(failures === 0 ? 0 : 1);
