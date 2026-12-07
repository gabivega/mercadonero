// backend/scripts/setVerificationLevel.mjs
//
// ════════════════════════════════════════════════════════════════════════════
// ASIGNA EL NIVEL DE VERIFICACIÓN (badge azul/dorado) A UN VENDEDOR
// ════════════════════════════════════════════════════════════════════════════
// Setea `user.verificationLevel` en "none" | "blue" | "gold" y sincroniza el
// booleano legacy `isVerified` (true si el nivel no es "none").
//
// ⚠️ Es MANUAL A PROPÓSITO (no hay endpoint admin): por ahora el verificado no
// se obtiene desde la UI, lo asigna el dueño. El deploy NO corre este script.
//
// Uso (SIEMPRE primero en dry-run, sin --apply):
//
//   # Ver el estado actual:
//   node scripts/setVerificationLevel.mjs --email=vendedor@mail.com
//
//   # Prender el dorado:
//   node scripts/setVerificationLevel.mjs --email=vendedor@mail.com --level=gold --apply
//
//   # Prender el azul:
//   node scripts/setVerificationLevel.mjs --email=vendedor@mail.com --level=blue --apply
//
//   # Quitar el badge:
//   node scripts/setVerificationLevel.mjs --email=vendedor@mail.com --level=none --apply
//
// También acepta --id=<ObjectId> en lugar de --email.
//
// ⚠️ Requiere MONGODB_URI en backend/.env (el script lo carga solo).
//
// ⚠️ IMPORTANTE: usa `save()` (NO `updateOne`) para que corra el hook
// `pre("save")` del modelo User, que es el que mantiene `isVerified` en espejo.
// Un `updateOne`/`updateMany` NO dispara el hook y dejaría los campos
// desincronizados.
// ════════════════════════════════════════════════════════════════════════════

import dotenv from "dotenv";
import mongoose from "mongoose";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Carga backend/.env sin importar desde qué carpeta se invoque el script.
dotenv.config({ path: path.resolve(__dirname, "..", ".env") });

// ── Parseo de flags ────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const getFlag = (name) => {
  const withEq = args.find((a) => a.startsWith(`--${name}=`));
  if (withEq) return withEq.slice(`--${name}=`.length);
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 ? true : undefined;
};

const email = getFlag("email");
const id = getFlag("id");
const level = getFlag("level");
const apply = args.includes("--apply");

const VALID_LEVELS = ["none", "blue", "gold"];

if (!email && !id) {
  console.error(
    "\n❌ Falta indicar el vendedor.\n" +
      "   node scripts/setVerificationLevel.mjs --email=tu@mail.com --level=gold [--apply]\n" +
      "   node scripts/setVerificationLevel.mjs --id=<ObjectId>  --level=blue [--apply]\n",
  );
  process.exit(1);
}

if (!VALID_LEVELS.includes(level)) {
  console.error(
    `\n❌ --level debe ser uno de: ${VALID_LEVELS.join(" | ")}.\n` +
      "   Ej: --level=gold\n",
  );
  process.exit(1);
}

const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
if (!uri) {
  console.error(
    "\n❌ No hay MONGODB_URI en backend/.env. Ese script necesita la DB a mano.\n",
  );
  process.exit(1);
}

// ── Ejecución ──────────────────────────────────────────────────────────────
try {
  await mongoose.connect(uri);
  const { default: User } = await import("../src/models/User.js");

  const query = id ? { _id: id } : { email: String(email).toLowerCase().trim() };
  const user = await User.findOne(query).select(
    "email username shop.name isVerified verificationLevel",
  );

  if (!user) {
    console.error(
      `\n❌ No se encontró un usuario con ${id ? `_id=${id}` : `email=${email}`}.\n`,
    );
    await mongoose.disconnect();
    process.exit(1);
  }

  const currentLevel = user.verificationLevel || "none";

  console.log("\n────────────────────────────────────────────────────────");
  console.log("Vendedor:");
  console.log(`  email   : ${user.email}`);
  console.log(`  username: ${user.username || "—"}`);
  console.log(`  tienda  : ${user.shop?.name || "—"}`);
  console.log("Estado actual:");
  console.log(`  verificationLevel = ${currentLevel}`);
  console.log(`  isVerified        = ${user.isVerified === true}`);
  console.log("────────────────────────────────────────────────────────");

  if (currentLevel === level) {
    console.log(`\n⏭️  Nada que hacer: ya está en "${level}". (No requiere --apply).\n`);
    await mongoose.disconnect();
    process.exit(0);
  }

  if (!apply) {
    console.log(
      `\n🔎 DRY-RUN. Se cambiaría: ${currentLevel} → ${level}\n` +
        `   Para aplicar de verdad, volvé a correr con --apply.\n`,
    );
    await mongoose.disconnect();
    process.exit(0);
  }

  user.verificationLevel = level;
  // ⚠️ Para APAGAR (level="none") hay que limpiar también el booleano legacy,
  // porque el hook pre("save") interpreta `isVerified=true + level="none"` como
  // "migrar a blue" (para escrituras viejas). Sin esta línea, `--level=none`
  // volvería a prender el azul.
  if (level === "none") {
    user.isVerified = false;
  }
  // `save()` dispara el hook pre("save") que sincroniza `isVerified`.
  await user.save();

  console.log(
    `\n✅ APLICADO: ${user.email} → verificationLevel = ${level}` +
      ` (isVerified = ${user.verificationLevel !== "none"}).\n`,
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
