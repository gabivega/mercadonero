import Product from '../models/Product.js';
import { parseElitCsv } from '../utils/elitCsvParser.js';
import { parseElitXlsx } from '../utils/elitXlsxParser.js';
import { applySyncChanges } from './elitSyncService.js';
import { priceWithMarkup, DEFAULT_ELIT_MARKUP } from './elitService.js';

// ─────────────────────────────────────────────────────────────────────────────
// SINCRONIZACIÓN POR ARCHIVO DE ELIT
//
// POR QUÉ EXISTE:
//   El sync por API (elitSyncService.buildSyncPreview) consulta Elit id por id:
//   ~1 request HTTP por producto. Con el catálogo importado son ~200 llamadas
//   al proveedor. Si el catálogo se sincroniza seguido, satura la API.
//
//   Este servicio usa el MISMO motor de aplicación (`applySyncChanges`) pero la
//   fuente de los datos son los archivos que Elit exporta. Cero llamadas a la
//   API: todo el catálogo viene en el archivo.
//
// FUENTES (la de EXISTENCIA es siempre el CSV; el XLSX es opcional):
//   - CSV de Tiendanube (obligatorio): catálogo COMPLETO con columna Stock.
//     Es la verdad de "existe / hay stock". Además trae precio (pvp_ars).
//   - XLSX "listado de precios" (opcional): SOLO productos con stock, trae el
//     ID de Elit directo y el PRECIO EN ARS final (con IVA y cotización ya
//     aplicadas). Se usa para corregir el costo si está presente.
//
//   Por qué el CSV manda: el XLSX viene filtrado a los que tienen stock, así
//   que NO puede usarse para bajar stock (un producto que falta en el XLSX
//   podría estar sin stock, no dado de baja). El CSV sí tiene la columna.
//
// POLÍTICA DE ENVÍO (default de negocios para productos Elit):
//   Los productos Elit se venden SOLO CON RETIRO EN SUCURSAL (central de Elit
//   en Capital). Motivo: despachar ida y vuelta entre Elit y el comprador come
//   el margen (dos fletes + 4-5 días). Al aplicar un sync por archivo, los
//   productos quedan con homeDelivery=false, pickup=true.
//
// MATCHEO por proveedor:
//   - CSV: el id de Elit sale del prefijo del identificador de URL
//     ("21049-aio-hp-…" → 21049) o por SKU.
//   - XLSX: la columna ID trae el id directo.
// ─────────────────────────────────────────────────────────────────────────────

const DIFF_STATUS = {
  OUT_OF_STOCK: 'out_of_stock',
  STOCK_DOWN: 'stock_down',
  STOCK_UP: 'stock_up',
  COST_UP: 'cost_up',
  COST_DOWN: 'cost_down',
  REMOVED: 'removed',
};

// Markup por defecto para el sync por archivo. 15% es el piso del negocio:
// 3% de comisión de plataforma + embalaje + impuestos se comen un 10%.
export const ARCHIVE_DEFAULT_MARKUP = Number(process.env.ELIT_ARCHIVE_MARKUP) || 0.15;

/** Markup implícito en el precio de venta actual. */
const inferMarkup = (salePrice, cost) => {
  const p = Number(salePrice) || 0;
  const c = Number(cost) || 0;
  if (c <= 0 || p <= 0) return null;
  return (p - c) / c;
};

/**
 * Construye la TABLA DE DIFERENCIAS comparando los archivos de Elit contra
 * nuestra base. NO escribe nada.
 *
 * @param {string} csvText           Contenido del CSV de Tiendanube (obligatorio).
 * @param {Object} [opts]
 * @param {Buffer|Uint8Array} [opts.xlsxBuffer]  XLSX de precios (opcional).
 * @param {number} [opts.defaultMarkup=ARCHIVE_DEFAULT_MARKUP]
 * @param {boolean} [opts.includeUnchanged=false]
 * @returns {Promise<Object>} mismo shape que buildSyncPreview
 */
export async function buildCsvSyncPreview(csvText, opts = {}) {
  const defaultMarkup = Number(opts.defaultMarkup ?? ARCHIVE_DEFAULT_MARKUP);
  const includeUnchanged = Boolean(opts.includeUnchanged);
  const xlsxBuffer = opts.xlsxBuffer || null;

  const parsed = parseElitCsv(csvText);
  if (!parsed.ok) {
    const err = new Error(parsed.error || 'No se pudo leer el archivo CSV.');
    err.status = 400;
    throw err;
  }

  const { items, skipped } = parsed;

  // ── Capa opcional de costo/precio del XLSX (sólo si lo subieron) ──
  const xlsxById = new Map();
  let xlsxMeta = null;
  if (xlsxBuffer) {
    const x = await parseElitXlsx(xlsxBuffer);
    if (!x.ok) {
      const err = new Error(x.error || 'No se pudo leer el XLSX de Elit.');
      err.status = 400;
      throw err;
    }
    for (const it of x.items) {
      if (Number.isFinite(it.providerId)) xlsxById.set(it.providerId, it);
    }
    xlsxMeta = { items: x.items.length, skipped: x.skipped };
  }

  // Índices del CSV para matchear: por id de Elit y por SKU.
  const csvById = new Map();
  const csvBySku = new Map();
  for (const it of items) {
    if (Number.isFinite(it.providerId) && it.providerId > 0) {
      csvById.set(it.providerId, it);
    }
    if (it.sku) csvBySku.set(it.sku.toUpperCase(), it);
  }

  // Productos locales vinculados a Elit.
  const localProducts = await Product.find({ 'providerRef.provider': 'elit' })
    .select(
      'name stock reservedStock price sku status providerRef images shipping'
    )
    .lean();

  const rows = [];
  const usedCsvKeys = new Set(); // para reportar ítems del CSV sin producto local

  for (const local of localProducts) {
    const providerId = Number(local?.providerRef?.id);
    const sku = String(local?.providerRef?.codigo_producto || local?.sku || '').trim();
    const productSku = String(local?.sku || '').trim();

    // Matcheo: primero por id de Elit, sino por SKU (cualquiera de los dos).
    let csvItem = Number.isFinite(providerId) ? csvById.get(providerId) : null;
    if (!csvItem && sku) csvItem = csvBySku.get(sku.toUpperCase());
    if (!csvItem && productSku) csvItem = csvBySku.get(productSku.toUpperCase());

    const localStock = Math.max(0, Number(local.stock) || 0);
    const reserved = Math.max(0, Number(local.reservedStock) || 0);
    const localPrice = Number(local.price) || 0;
    const costRecorded = Number(local?.providerRef?.costPvpArs) || 0;

    // ── Producto que no aparece en el CSV ──
    if (!csvItem) {
      if (!includeUnchanged) {
        rows.push({
          productId: String(local._id),
          name: local.name,
          image: local?.images?.[0]?.url || '',
          providerRefId: Number.isFinite(providerId) ? providerId : null,
          status: DIFF_STATUS.REMOVED,
          localStock,
          localPrice,
          reservedStock: reserved,
          costPvpArs: costRecorded,
          elitStock: null,
          elitCost: null,
          stockChanged: false,
          costChanged: false,
          costDirection: null,
          markupAtual: inferMarkup(localPrice, costRecorded),
          suggestedPrice: 0,
          stockDelta: 0,
          costDelta: 0,
          costDeltaPct: null,
          matchedBy: null,
          costSource: null,
        });
      }
      continue;
    }

    if (csvItem.sku) usedCsvKeys.add(csvItem.sku.toUpperCase());
    else usedCsvKeys.add(`id:${csvItem.providerId}`);

    const elitStock = csvItem.stock;

    // Costo: si hay XLSX con este id, su PRECIO EN ARS manda (trae IVA y
    // cotización aplicada por Elit). Si no, el pvp_ars del CSV.
    const xlsxItem = Number.isFinite(providerId) ? xlsxById.get(providerId) : null;
    const elitCost = xlsxItem?.price > 0 ? xlsxItem.price : csvItem.price;
    const costSource = xlsxItem?.price > 0 ? 'xlsx' : 'csv';

    const markupAtual = inferMarkup(localPrice, costRecorded || elitCost);
    const suggestedPrice = priceWithMarkup(elitCost, defaultMarkup);

    const stockChanged = elitStock !== localStock;
    const costChanged = Math.abs(elitCost - costRecorded) > 0.01;
    const costDirection = costChanged ? (elitCost > costRecorded ? 'up' : 'down') : null;

    let status = null;
    if (elitStock === 0 && localStock > 0) status = DIFF_STATUS.OUT_OF_STOCK;
    else if (stockChanged && elitStock < localStock) status = DIFF_STATUS.STOCK_DOWN;
    else if (costChanged && costDirection === 'down') status = DIFF_STATUS.COST_DOWN;
    else if (stockChanged && elitStock > localStock) status = DIFF_STATUS.STOCK_UP;
    else if (costChanged && costDirection === 'up') status = DIFF_STATUS.COST_UP;

    if (!status && !includeUnchanged) continue;

    rows.push({
      productId: String(local._id),
      name: local.name || csvItem.name,
      image: local?.images?.[0]?.url || '',
      providerRefId: Number.isFinite(providerId) ? providerId : csvItem.providerId,
      status: status || 'unchanged',
      stockChanged,
      costChanged,
      costDirection,
      localStock,
      localPrice,
      reservedStock: reserved,
      costPvpArs: costRecorded,
      elitStock,
      elitCost,
      markupAtual,
      suggestedPrice,
      stockDelta: elitStock - localStock,
      costDelta: elitCost - costRecorded,
      costDeltaPct: costRecorded > 0 ? (elitCost - costRecorded) / costRecorded : null,
      matchedBy: csvById.get(providerId) ? 'id' : 'sku',
      costSource,
    });
  }

  // ── Ítems del CSV que no están en la base ──
  // Son productos presentes en el export que NO tenemos vinculados a Elit.
  // Se reporta el conteo (el importador masivo no se toca en esta fase).
  const unmatchedCsv = items.filter((it) => {
    const key = it.sku ? it.sku.toUpperCase() : `id:${it.providerId}`;
    return !usedCsvKeys.has(key);
  });

  const summary = rows.reduce(
    (acc, r) => {
      acc.total += 1;
      acc[r.status] = (acc[r.status] || 0) + 1;
      return acc;
    },
    { total: 0 }
  );

  const order = [
    DIFF_STATUS.OUT_OF_STOCK,
    DIFF_STATUS.STOCK_DOWN,
    DIFF_STATUS.COST_DOWN,
    DIFF_STATUS.STOCK_UP,
    DIFF_STATUS.COST_UP,
    DIFF_STATUS.REMOVED,
  ];
  rows.sort(
    (a, b) =>
      order.indexOf(a.status) - order.indexOf(b.status) ||
      String(a.name).localeCompare(String(b.name))
  );

  return {
    rows,
    summary,
    fetchedAt: new Date().toISOString(),
    localCount: localProducts.length,
    csvItems: items.length,
    csvSkipped: skipped,
    csvUnmatched: unmatchedCsv.length,
    csvUnmatchedSample: unmatchedCsv.slice(0, 10).map((it) => ({
      sku: it.sku,
      name: it.name,
      price: it.price,
      stock: it.stock,
    })),
    xlsxItems: xlsxMeta?.items ?? 0,
    xlsxUsed: xlsxMeta ? true : false,
    defaultMarkup,
    costFromXlsx: rows.filter((r) => r.costSource === 'xlsx').length,
  };
}

/**
 * Aplica los cambios seleccionados. Reutiliza `applySyncChanges` (el MISMO
 * motor que el sync por API), así que el guard de stock reservado, el estado
 * coherente y la trazabilidad de `costPvpArs` se mantienen idénticos.
 *
 * Además, si `opts.pickupOnly` es true (default: TRUE), fuerza en cada
 * producto que se actualiza la política de "solo retiro en sucursal":
 *   shipping.delivery.homeDelivery = false
 *   shipping.delivery.pickup = true
 * Esto responde a la decisión de negocio: los productos Elit se retiran en la
 * central de Elit; ofrecer envío a domicilio come el margen.
 *
 * @param {Array<Object>} changes
 * @param {{ pickupOnly?: boolean }} [opts]
 * @returns {Promise<Object>}
 */
export async function applyCsvSyncChanges(changes = [], opts = {}) {
  const pickupOnly = opts.pickupOnly !== false; // default true

  const result = await applySyncChanges(changes);

  if (pickupOnly && result.updated.length > 0) {
    // Aplicamos la política de envío a los productos actualizados en un solo
    // bulkWrite (más barato que uno por uno) y sin tocar price/stock.
    const ids = result.updated.map((u) => u.productId).filter(Boolean);
    if (ids.length) {
      try {
        await Product.updateMany(
          { _id: { $in: ids } },
          {
            $set: {
              'shipping.delivery.homeDelivery': false,
              'shipping.delivery.pickup': true,
              // Con retiro en sucursal no aplica el tag de 'envío gratis'
              // (si algún día se habilita envío se vuelve a evaluar por margen).
              'shipping.free': false,
            },
          }
        );
      } catch (err) {
        // No rompemos el apply si esto falla: el precio/stock ya se aplicó.
        result.pickupOnlyError = err?.message || 'error al fijar solo-retiro';
      }
    }
  }

  return result;
}

export default { buildCsvSyncPreview, applyCsvSyncChanges, ARCHIVE_DEFAULT_MARKUP };
