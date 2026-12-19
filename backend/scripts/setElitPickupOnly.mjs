// Fija "SOLO RETIRO EN SUCURSAL" en TODOS los productos vinculados a Elit.
//
// POR QUÉ EXISTE:
//   Decisión de negocio: los productos importados de Elit se retiran en la
//   central de Elit (Capital). Ofrecer envío a domicilio come el margen: el
//   flujo es Elit → vendedor → comprador (dos fletes + 4-5 días).
//   Si un producto Elit queda con `homeDelivery: true`, el comprador puede
//   elegir envío y la venta se hace a pérdida.
//
// QUÉ CAMBIA (solo productos con providerRef.provider == 'elit'):
//   shipping.delivery.homeDelivery = false
//   shipping.delivery.pickup       = true
//   shipping.free                  = false   (con retiro no se muestra 'envío gratis')
//
// QUÉ NO TOCA: price, stock, images, categorías, moderación, etc.
//
// USO:
//   node scripts/setElitPickupOnly.mjs            → dry-run (cuenta)
//   node scripts/setElitPickupOnly.mjs --apply    → escribe en la base
//
// ⚠️ Si corrés scripts/repriceElitProducts.mjs DESPUÉS de esto, ese script
//    vuelve a poner homeDelivery:true (ver la nota en su encabezado). Corré
//    este de nuevo después de un re-pricing, o editá PRICING_ELIT para que
//    respete la política de solo-retiro.
import 'dotenv/config';
import mongoose from 'mongoose';
import Product from '../src/models/Product.js';

const APPLY = process.argv.includes('--apply');
const URI = process.env.MONGO_URI || process.env.MONGODB_URI;

if (!URI) {
  console.error('Falta MONGO_URI / MONGODB_URI en el entorno.');
  process.exit(1);
}

await mongoose.connect(URI);
console.log('MongoDB conectada');

const filter = {
  'providerRef.provider': 'elit',
  status: { $ne: 'deleted' },
};

const total = await Product.countDocuments(filter);
const pending = await Product.countDocuments({
  ...filter,
  $or: [
    { 'shipping.delivery.homeDelivery': { $ne: false } },
    { 'shipping.delivery.pickup': { $ne: true } },
    { 'shipping.free': true },
  ],
});

console.log(`Productos Elit: ${total}`);
console.log(`A corregir (aún con domicilio o sin retiro): ${pending}`);

if (!APPLY) {
  console.log('\nDRY-RUN. Volvé a correr con --apply para escribir.');
  await mongoose.disconnect();
  process.exit(0);
}

const res = await Product.updateMany(filter, {
  $set: {
    'shipping.delivery.homeDelivery': false,
    'shipping.delivery.pickup': true,
    'shipping.free': false,
  },
});

console.log(`✓ Actualizados: ${res.modifiedCount} (matched ${res.matchedCount})`);

await mongoose.disconnect();
process.exit(0);
