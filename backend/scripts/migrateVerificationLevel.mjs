// backend/scripts/migrateVerificationLevel.mjs
//
// ════════════════════════════════════════════════════════════════════════════
// MIGRACIÓN: isVerified (booleano) → verificationLevel ("none"|"blue"|"gold")
// ════════════════════════════════════════════════════════════════════════════
// Añadir `verificationLevel` con default "none" deja a TODOS en "none", incluidos
// los que ya tenían `isVerified: true`. Este script los sube a "blue" para no
// "des-verificar" a nadie que ya lo estaba.
//
// Qué hace:
//   - Usuarios con isVerified === true y verificationLevel vacío/"none"  → "blue"
//   - Usuarios con isVerified === false y verificationLevel vacío        → "none"
//   - Usuarios que YA tienen un nivel explícito                          → no se tocan
//
// ⚠️ MANUAL y de UNA SOLA VEZ (idempotente: si se corre dos veces, la segunda no
// encuentra nada que migrar). Correr PRIMERO en dry-run.
//
//   node scripts/migrateVerificationLevel.mjs           # dry-run
//   node scripts/migrateVerificationLevel.mjs --apply   # aplica
//
// ⚠️ Requiere MONGODB_URI en backend/.env.
// ════════════════════════════════════════════════════════════════════════════

import dotenv from "dotenv";
import mongoose from "mongoose";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "..", ".env") });

const apply = process.argv.includes("--apply");

const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
if (!uri) {
  console.error(
    "\n❌ No hay MONGODB_URI en backend/.env. Ese script necesita la DB a mano.\n",
  );
  process.exit(1);
}

try {
  await mongoose.connect(uri);
  const { default: User } = await import("../src/models/User.js");

  // Candidatos: niveles vacíos o "none" (los que nunca se migraron).
  // Un user con "blue"/"gold" ya está bien y no se toca.
  const sinNivel = { $or: [{ verificationLevel: { $exists: false } }, { verificationLevel: "none" }] };

  const [aAzul, yaVerificados, total] = await Promise.all([
    User.countDocuments({ isVerified: true, ...sinNivel }),
    User.countDocuments({ isVerified: true, verificationLevel: { $in: ["blue", "gold"] } }),
    User.countDocuments({}),
  ]);

  console.log("\n────────────────────────────────────────────────────────");
  console.log(`Usuarios totales en la DB: ${total}`);
  console.log(`  isVerified=true que pasarán a "blue": ${aAzul}`);
  console.log(`  isVerified=true que YA tienen nivel  : ${yaVerificados}`);
  console.log("────────────────────────────────────────────────────────");

  if (aAzul === 0) {
    console.log("\n✅ Nada que migrar. Todos los verificados ya tienen nivel.\n");
    await mongoose.disconnect();
    process.exit(0);
  }

  if (!apply) {
    console.log(
      `\n🔎 DRY-RUN. Se actualizarían ${aAzul} usuario(s) a verificationLevel="blue".\n` +
        `   Para aplicar: node scripts/migrateVerificationLevel.mjs --apply\n`,
    );
    await mongoose.disconnect();
    process.exit(0);
  }

  // updateMany es correcto ACÁ porque estamos estableciendo el nivel EXPLÍCITO
  // ("blue") en users cuyo `isVerified` ya era true: el booleano ya está bien,
  // no hay nada que el hook pre("save") tenga que corregir.
  const res = await User.updateMany(
    { isVerified: true, ...sinNivel },
    { $set: { verificationLevel: "blue" } },
  );

  console.log(
    `\n✅ MIGRADO: ${res.modifiedCount} usuario(s) → verificationLevel="blue".\n` +
      `   (isVerified ya era true; no cambió.)\n`,
  );

  await mongoose.disconnect();
  process.exit(0);
} catch (err) {
  console.error("\n❌ Error:", err.message, "\n");
  try {
    await mongoose.disconnect();
  } catch {}
  process.exit(1);
}
