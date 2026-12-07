// backend/scripts/setCollateralBypass.mjs
//
// ════════════════════════════════════════════════════════════════════════════
// PRENDE / APAGA el bypass de colateral al crear la orden, POR VENDEDOR.
// ════════════════════════════════════════════════════════════════════════════
// Qué hace: setea `user.shop.collateral.bypassOnCreate` en true/false.
//
// ⚠️ Es MANUAL A PROPÓSITO (no hay endpoint admin). Lo corre el dueño desde su
// máquina, con consciencia de qué código está tocando. El deploy NO lo ejecuta.
//
// Uso (SIEMPRE primero en dry-run, sin --apply):
//   node scripts/setCollateralBypass.mjs --email=vendedor@mail.com
//       → muestra el estado actual, no cambia nada.
//
//   node scripts/setCollateralBypass.mjs --email=vendedor@mail.com --apply
//       → PRENDE el bypass (true).
//
//   node scripts/setCollateralBypass.mjs --email=vendedor@mail.com --off --apply
//       → APAGA el bypass (false = colateral 100%, comportamiento normal).
//
// También acepta --id=<ObjectId> en lugar de --email.
//
// ⚠️ Requiere MONGODB_URI en backend/.env (el script lo carga solo).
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
const apply = args.includes("--apply");
const turnOff = args.includes("--off");

if (!email && !id) {
  console.error(
    "\n❌ Falta indicar el vendedor.\n" +
      "   node scripts/setCollateralBypass.mjs --email=tu@mail.com [--apply] [--off]\n" +
      "   node scripts/setCollateralBypass.mjs --id=<ObjectId>  [--apply] [--off]\n",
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
const target = turnOff ? false : true; // --off → false; default → true

try {
  await mongoose.connect(uri);
  // Import tardío: el modelo se resuelve recién después de conectar y cargar el .env.
  const { default: User } = await import("../src/models/User.js");

  const query = id ? { _id: id } : { email: String(email).toLowerCase().trim() };
  const user = await User.findOne(query).select(
    "email username shop.name shop.active shop.approved shop.collateral",
  );

  if (!user) {
    console.error(`\n❌ No se encontró un usuario con ${id ? `_id=${id}` : `email=${email}`}.\n`);
    await mongoose.disconnect();
    process.exit(1);
  }

  const current = user.shop?.collateral?.bypassOnCreate === true;

  console.log("\n────────────────────────────────────────────────────────");
  console.log("Vendedor:");
  console.log(`  email   : ${user.email}`);
  console.log(`  username: ${user.username || "—"}`);
  console.log(`  tienda  : ${user.shop?.name || "—"}`);
  console.log(`  active  : ${user.shop?.active === true}`);
  console.log(`  approved: ${user.shop?.approved === true}`);
  console.log("Estado actual:");
  console.log(
    `  shop.collateral.bypassOnCreate = ${current}  (${current ? "SALTEAR al crear" : "colateral 100%"})`,
  );
  console.log("────────────────────────────────────────────────────────");

  if (current === target) {
    console.log(
      `\n⏭️  Nada que hacer: ya está en ${target}. (No requiere --apply).\n`,
    );
    await mongoose.disconnect();
    process.exit(0);
  }

  if (!apply) {
    console.log(
      `\n🔎 DRY-RUN. Se cambiaría a bypassOnCreate = ${target}.\n` +
        `   Para aplicar de verdad, volvé a correr con --apply.\n`,
    );
    await mongoose.disconnect();
    process.exit(0);
  }

  user.shop = user.shop || {};
  user.shop.collateral = user.shop.collateral || {};
  user.shop.collateral.bypassOnCreate = target;
  user.shop.collateral.updatedAt = new Date();
  user.shop.collateral.updatedBy = null; // acción manual; no hay admin de sesión
  await user.save();

  console.log(
    `\n✅ APLICADO: ${user.email} → shop.collateral.bypassOnCreate = ${target}.\n` +
      (target
        ? "   Las próximas órdenes por transferencia de esta tienda NO exigirán colateral al crearse.\n" +
          "   El resto del flujo (liberación, cancelación, disputa) sigue igual.\n"
        : "   Vuelve al comportamiento normal: colateral al 100% exigido al crear.\n"),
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
