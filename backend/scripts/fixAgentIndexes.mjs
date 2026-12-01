// backend/scripts/fixAgentIndexes.mjs
//
// ════════════════════════════════════════════════════════════════════════════
// SCRIPT: crear/verificar índices de la colección `agentaccounts`
// ────────────────────────────────────────────────────────────────────────────
// ⚠️ Los índices `unique: true` declarados en el schema de Mongoose NO se
// crean automáticamente si la colección ya existía. Hay que correr este
// script EN CADA ENTORNO NUEVO (local, staging, prod). Es la misma regla
// que fixUserIndexes.mjs — ver §7 del AGENTS.md.
//
// IDEMPOTENTE:
//   - Si un índice ya existe con el spec correcto → no hace nada.
//   - Si existe con OTRO spec (p. ej. único vs. no único) → lo dropea y
//     recrea. ⚠️ Un drop del índice `apiKeyHash_unique` NO borra datos, solo
//     la restricción.
//
// USO:
//   cd backend
//   node scripts/fixAgentIndexes.mjs
//   # opcional --dry-run para ver qué haría
// ════════════════════════════════════════════════════════════════════════════

import "dotenv/config";
import mongoose from "mongoose";
import connectDB from "../src/config/database.js";
import AgentAccount from "../src/models/AgentAccount.js";

const DRY_RUN = process.argv.includes("--dry-run");

// Defino los índices que QUEREMOS.
// El orden importa poco, pero el spec tiene que coincidir EXACTAMENTE con lo
// que espera el schema (si no, Mongoose loguea warnings por cada save).
const DESIRED_INDEXES = [
  {
    key: { agentId: 1 },
    name: "agentId_1",
    options: { unique: true },
    why: "Búsqueda por agentId (hot path de /verify y /me).",
  },
  {
    key: { apiKeyHash: 1 },
    name: "apiKeyHash_1",
    options: { unique: true, sparse: true },
    why: "Búsqueda por hash de API key (hot path de verifyAgentAuth).",
  },
  {
    key: { email: 1, status: 1 },
    name: "email_1_status_1",
    options: {},
    why: "Detectar duplicados de email + saber si está activo.",
  },
  {
    key: { ownerEmail: 1, createdAt: -1 },
    name: "ownerEmail_1_createdAt_-1",
    options: {},
    why: "Panel admin: agentes por dueño, más recientes primero.",
  },
  {
    key: { createdAt: -1 },
    name: "createdAt_-1",
    options: {},
    why: "Panel admin: últimos agentes registrados.",
  },
  {
    key: { idempotencyKey: 1 },
    name: "idempotencyKey_1",
    options: { sparse: true },
    why: "Deduplicación de registros por idempotencyKey.",
  },
  {
    key: { status: 1 },
    name: "status_1",
    options: {},
    why: "Circuit breaker cuenta registros por estado/tiempo.",
  },
  {
    key: { country: 1 },
    name: "country_1",
    options: {},
    why: "Filtrado por país en el panel / reportes.",
  },
];

// ── Helpers ────────────────────────────────────────────────────────────────
function normalizeKeySpec(keySpec) {
  // Mongo devuelve { field: 1 } o { field: -1 }. Los comparamos como JSON
  // con claves ordenadas.
  const entries = Object.entries(keySpec || {}).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return JSON.stringify(Object.fromEntries(entries));
}

function sameKey(a, b) {
  return normalizeKeySpec(a) === normalizeKeySpec(b);
}

async function main() {
  console.log("[fixAgentIndexes] Conectando a MongoDB...");
  await connectDB();

  const collection = AgentAccount.collection;

  // 1) Índices existentes.
  console.log(`[fixAgentIndexes] Leyendo índices actuales de ${collection.collectionName}...`);
  let existing = [];
  try {
    existing = await collection.indexes();
  } catch (err) {
    // Si la colección no existe todavía, `.indexes()` puede fallar. La
    // creamos vacía para poder crear índices sobre ella.
    if (err?.codeName === "NamespaceNotFound" || /does not exist/.test(err?.message || "")) {
      console.log(`[fixAgentIndexes] Colección no existe. Creándola vacía primero...`);
      await collection.insertOne({ _probe: true, createdAt: new Date() });
      await collection.deleteOne({ _probe: true });
      existing = await collection.indexes();
    } else {
      throw err;
    }
  }

  console.log(`[fixAgentIndexes] Índices actuales: ${existing.map((i) => i.name).join(", ") || "(ninguno)"}`);

  // 2) Detectar y crear los que falten / difieran.
  const toDrop = [];
  const toCreate = [];

  for (const desired of DESIRED_INDEXES) {
    const match = existing.find((ix) => ix.name === desired.name);
    if (!match) {
      // No existe por nombre. ¿Existe con la misma key pero otro name? (ej:
      // Mongoose autogenerado).
      const sameKeyIdx = existing.find((ix) => sameKey(ix.key, desired.key));
      if (sameKeyIdx) {
        // Existe con distinto nombre o distinto spec, lo recreamos.
        if (sameKeyIdx.name !== "_id_") {
          toDrop.push(sameKeyIdx.name);
          toCreate.push(desired);
        }
      } else {
        toCreate.push(desired);
      }
      continue;
    }

    // Existe por nombre. ¿El spec es correcto?
    const desiredOpts = desired.options || {};
    const currentUnique = Boolean(match.unique);
    const currentSparse = Boolean(match.sparse);
    const wantUnique = Boolean(desiredOpts.unique);
    const wantSparse = Boolean(desiredOpts.sparse);

    if (
      !sameKey(match.key, desired.key) ||
      currentUnique !== wantUnique ||
      currentSparse !== wantSparse
    ) {
      toDrop.push(match.name);
      toCreate.push(desired);
    }
  }

  if (!toDrop.length && !toCreate.length) {
    console.log("[fixAgentIndexes] ✔ Todos los índices ya están OK. Nada para hacer.");
    await mongoose.disconnect();
    return;
  }

  if (DRY_RUN) {
    console.log("[fixAgentIndexes] DRY RUN. Se haría:");
    for (const drop of toDrop) console.log(`  DROP   ${drop}`);
    for (const create of toCreate) console.log(`  CREATE ${create.name} ${JSON.stringify(create.key)}`);
    await mongoose.disconnect();
    return;
  }

  // 3) Drops.
  for (const drop of toDrop) {
    console.log(`[fixAgentIndexes] DROP   ${drop}`);
    try {
      await collection.dropIndex(drop);
    } catch (err) {
      // Si el drop falla por "index not found" (race), no es bloqueante.
      if (!/index not found/i.test(err?.message || "")) throw err;
    }
  }

  // 4) Creates.
  // `background: true` evita bloquear la colección en Mongo 4.2+ (en 5.x+ es
  // ignorado porque ya es background por defecto, pero lo dejamos explícito
  // por compatibilidad con versiones viejas de servidor).
  for (const create of toCreate) {
    const opts = { name: create.name, background: true, ...create.options };
    console.log(`[fixAgentIndexes] CREATE ${create.name} ${JSON.stringify(create.key)} ${JSON.stringify(create.options)}`);
    console.log(`                       → ${create.why}`);
    await collection.createIndex(create.key, opts);
  }

  // 5) Verificación final.
  const final = await collection.indexes();
  console.log(`[fixAgentIndexes] ✔ Final. Índices: ${final.map((i) => i.name).join(", ")}`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error("[fixAgentIndexes] Fatal:", err);
  process.exit(1);
});
