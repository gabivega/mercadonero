// backend/scripts/setSellerZipnovaOrigin.mjs
//
// ════════════════════════════════════════════════════════════════════════
// CARGA EL ORIGEN DE ZIPNOVA DE UN VENDEDOR (envíos multiorigen)
// ════════════════════════════════════════════════════════════════════════
// Qué hace: setea `user.shop.location.zipnovaOriginId` con el ID de un origen
// del address book de NUESTRA cuenta de Zipnova.
//
// ¿POR QUÉ EXISTE?
//   Zipnova NO cotiza por par de CPs (origen→destino): cotiza contra un
//   `origin_id` registrado en la cuenta. Hoy todos los envíos salen del
//   depósito de la tienda propia (ZIPNOVA_ORIGIN_ID del .env). Cuando entre un
//   vendedor de OTRA ciudad, hay que crearle su origen en el panel de Zipnova y
//   cargar acá el ID; si no, el comprador pagaría un flete que no corresponde.
//
// PASOS:
//   1. Entrar al panel/API de Zipnova y crear una dirección de ORIGEN para el
//      vendedor (ciudad/CP del depósito desde donde despacha).
//   2. Anotar el `id` que devuelve (es el `origin_id`).
//   3. Correr este script (siempre primero en dry-run, sin --apply).
//
// Uso:
//   node scripts/setSellerZipnovaOrigin.mjs --email=vendedor@mail.com --origin=381301
//       → muestra el estado actual y qué cambiaría (no guarda nada).
//
//   node scripts/setSellerZipnovaOrigin.mjs --email=vendedor@mail.com --origin=381301 --apply
//       → guarda shop.location.zipnovaOriginId = 381301.
//
//   node scripts/setSellerZipnovaOrigin.mjs --email=vendedor@mail.com --off --apply
//       → lo borra (vuelve a usar el ZIPNOVA_ORIGIN_ID del .env).
//
// También acepta --id=<ObjectId> en lugar de --email.
//
// ⚠️ Es MANUAL A PROPÓSITO (no hay endpoint admin). El deploy NO lo ejecuta.
// ⚠️ Requiere MONGODB_URI en backend/.env (el script lo carga solo).
// ════════════════════════════════════════════════════════════════════════

import dotenv from "dotenv";
import mongoose from "mongoose";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Carga backend/.env sin importar desde qué carpeta se invoque el script.
dotenv.config({ path: path.resolve(__dirname, "..", ".env") });

// ── Parseo de flags ──
const args = process.argv.slice(2);
const getFlag = (name) => {
  const withEq = args.find((a) => a.startsWith(`--${name}=`));
  if (withEq) return withEq.slice(`--${name}=`.length);
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 ? true : undefined;
};

const email = getFlag("email");
const id = getFlag("id");
const originRaw = getFlag("origin");
const apply = args.includes("--apply");
const turnOff = args.includes("--off");

if (!email && !id) {
  console.error(
    "\n✗ Falta indicar el vendedor.\n" +
      "   node scripts/setSellerZipnovaOrigin.mjs --email=tu@mail.com --origin=381301 [--apply]\n" +
      "   node scripts/setSellerZipnovaOrigin.mjs --email=tu@mail.com --off --apply\n" +
      "   node scripts/setSellerZipnovaOrigin.mjs --id=<ObjectId> --origin=381301 [--apply]\n",
  );
  process.exit(1);
}

if (!turnOff && originRaw === undefined) {
  console.error(
    "\n✗ Falta --origin=<id>. Indicá el origin_id de Zipnova del vendedor\n" +
      "   (lo devuelve el panel/API al crear la dirección de origen) o usá --off.\n",
  );
  process.exit(1);
}

let originValue = null;
if (!turnOff) {
  originValue = Number(originRaw);
  if (!Number.isFinite(originValue) || originValue <= 0) {
    console.error(
      `\n✗ --origin inválido: "${originRaw}". Debe ser un entero positivo (el origin_id).\n`,
    );
    process.exit(1);
  }
}

const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
if (!uri) {
  console.error(
    "\n✗ No hay MONGODB_URI en backend/.env. Ese script necesita la DB a mano.\n",
  );
  process.exit(1);
}

// ── Ejecución ──
try {
  await mongoose.connect(uri);
  // Import tardío: el modelo se resuelve recién después de conectar y cargar el .env.
  const { default: User } = await import("../src/models/User.js");

  const query = id ? { _id: id } : { email: String(email).toLowerCase().trim() };
  const user = await User.findOne(query).select(
    "email username shop.name shop.active shop.approved shop.location",
  );

  if (!user) {
    console.error(
      `\n✗ No se encontró un usuario con ${id ? `_id=${id}` : `email=${email}`}.\n`,
    );
    await mongoose.disconnect();
    process.exit(1);
  }

  const current = user.shop?.location?.zipnovaOriginId ?? null;
  const envDefault = Number(process.env.ZIPNOVA_ORIGIN_ID) || null;

  console.log("\n──────────────────────────────────────────────");
  console.log("Vendedor:");
  console.log(`  email   : ${user.email}`);
  console.log(`  username: ${user.username || "-"}`);
  console.log(`  tienda  : ${user.shop?.name || "-"}`);
  console.log(`  active  : ${user.shop?.active === true}`);
  console.log(`  approved: ${user.shop?.approved === true}`);
  console.log("Estado actual:");
  console.log(
    `  shop.location.zipnovaOriginId = ${current ?? "null"}  (${
      current ? "origen propio" : "usa el default del .env"
    })`,
  );
  console.log(`  ZIPNOVA_ORIGIN_ID del .env    = ${envDefault ?? "no definido"}`);
  console.log("──────────────────────────────────────────────");

  if (current === originValue) {
    console.log(
      `\nℹ️  Nada que hacer: ya está en ${originValue ?? "null"}. (No requiere --apply).\n`,
    );
    await mongoose.disconnect();
    process.exit(0);
  }

  if (!apply) {
    console.log(
      `\n⚠️  DRY-RUN. Se cambiaría zipnovaOriginId a ${originValue ?? "null"}` +
        ` (antes: ${current ?? "null"}).\n` +
        `   Verificá que ese origin_id exista en la cuenta de Zipnova.\n` +
        `   Para aplicar de verdad, volvé a correr con --apply.\n`,
    );
    await mongoose.disconnect();
    process.exit(0);
  }

  user.shop = user.shop || {};
  user.shop.location = user.shop.location || {};
  user.shop.location.zipnovaOriginId = originValue;
  await user.save();

  console.log(
    `\n✓ APLICADO: ${user.email} → shop.location.zipnovaOriginId = ${originValue ?? "null"}.\n` +
      (originValue
        ? "   Los envíos de esta tienda se cotizarán desde SU origen.\n"
        : `   Vuelve al origen por defecto (ZIPNOVA_ORIGIN_ID = ${envDefault ?? "no definido"}).\n`),
  );

  await mongoose.disconnect();
  process.exit(0);
} catch (err) {
  console.error("\n✗ Error:", err.message, "\n");
  try {
    await mongoose.disconnect();
  } catch {}
  process.exit(1);
}
