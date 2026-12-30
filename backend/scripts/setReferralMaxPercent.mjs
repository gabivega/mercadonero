// scripts/setReferralMaxPercent.mjs
//
// Sube/baja el TOPE DURO del % de referido (ReferralConfig.maxPercent).
//
// Por qué existe: el tope real NO vive en el código, vive en la colección
// `referralconfigs` (singleton). Cambiar el `default` del schema NO alcanza:
// el documento ya existe y queda con el valor viejo. Este script es la única
// forma auditable de moverlo sin entrar a Mongo a mano.
//
// Es MANUAL a propósito (el deploy no lo corre): modifica una regla de negocio
// que afecta cuánto colateral se le descuenta a cada vendedor.
//
// Uso:
//   node scripts/setReferralMaxPercent.mjs --percent=40            (dry-run)
//   node scripts/setReferralMaxPercent.mjs --percent=40 --apply    (aplica)
//
// Tope de seguridad: no supera 50% (mismo límite que valida el panel admin en
// referralController.js). Por encima de 50 el vendedor cedería más de la mitad
// de su venta (3% de comisión + el % de referido), y eso no lo queremos
// habilitar ni por script.

import "dotenv/config";
import mongoose from "mongoose";
import ReferralConfig from "../src/models/ReferralConfig.js";

const MAX_SAFETY = 50;

function arg(name) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split("=").slice(1).join("=") : null;
}
const apply = process.argv.includes("--apply");

const rawPercent = arg("percent");
if (rawPercent === null) {
  console.error("Falta --percent=<n>. Ej: --percent=40");
  process.exit(1);
}
const percent = Number(rawPercent);
if (!Number.isFinite(percent) || percent <= 0) {
  console.error(`--percent inválido: ${rawPercent}`);
  process.exit(1);
}
if (percent > MAX_SAFETY) {
  console.error(`El tope no puede superar ${MAX_SAFETY}% (tope de seguridad).`);
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI);

const config = await ReferralConfig.findOne({});
if (!config) {
  console.error("No existe el documento ReferralConfig (singleton). Abortando.");
  await mongoose.disconnect();
  process.exit(1);
}

console.log(`Actual:  maxPercent=${config.maxPercent} · defaultPercent=${config.defaultPercent}`);
console.log(`Nuevo:   maxPercent=${percent}`);
if (config.defaultPercent > percent) {
  console.log(
    `ATENCIÓN: defaultPercent (${config.defaultPercent}) quedaría por encima del tope nuevo.`,
  );
  await mongoose.disconnect();
  process.exit(1);
}

if (!apply) {
  console.log("\n[DRY-RUN] No se guardó nada. Agregá --apply para aplicar.");
  await mongoose.disconnect();
  process.exit(0);
}

config.maxPercent = percent;
await config.save();
console.log(`\nOK. maxPercent guardado en ${config.maxPercent}.`);
await mongoose.disconnect();
process.exit(0);
