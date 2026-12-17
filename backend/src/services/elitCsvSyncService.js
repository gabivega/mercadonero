import Product from '../models/Product.js';
import { parseElitCsv } from '../utils/elitCsvParser.js';
import { applySyncChanges } from './elitSyncService.js';
import { priceWithMarkup, DEFAULT_ELIT_MARKUP } from './elitService.js';

// ─────────────────────────────────────────────────────────────────────────────
// SINCRONIZACIÓN POR CSV (export de Elit desde Tiendanube)
//
// POR QUÉ EXISTE:
//   El sync por API (elitSyncService.buildSyncPreview) consulta Elit id por id:
//   ~1 request HTTP por producto. Con el catálogo importado son ~200 llamadas
//   al proveedor. Si el catálogo se sincroniza seguido, satura la API.
//
//   Este servicio usa el MISMO motor de aplicación (`applySyncChanges`) pero la
//   fuente de los datos es el CSV que Elit exporta desde Tiendanube. Cero
//   llamadas a la API: un solo archivo trae TODO el catálogo.
//
//   La salida es la MISMA estructura de filas que usa ElitSyncPanel
//   (status, localStock, elitStock, costPvpArs, elitCost, markupAtual,
//   suggestedPrice, costChanged, costDirection, costDeltaPct, …) para que el
//   front reutilice la tabla de diff sin cambios.
//
// MATCHEO: el CSV no trae el `id` de Elit explícito, pero el identificador de
// URL de Tiendanube empieza con el id de Elit ("21049-aio-hp-…" → 21049).
//   → 1º por providerRef.id (más confiable, único en Elit)
//   → 2º por SKU (providerRef.codigo_producto / product.sku)
//   → si no matchea ninguno, no se toca (se reporta como no encontrado).
// ─────────────────────────────────────────────────────────────────────────────

const DIFF_STATUS = {
  OUT_OF_STOCK: 'out_of_stock',
  STOCK_DOWN: 'stock_down',
  STOCK_UP: 'stock_up',
  COST_UP: 'cost_up',
  COST_DOWN: 'cost_down',
  REMOVED: 'removed',
};

/** Markup implícito en el precio de venta actual. */
const inferMarkup = (salePrice, cost) => {
  const p = Number(salePrice) || 0;
  const c = Number(cost) || 0;
  if (c <= 0 || p <= 0) return null;
  return (p - c) / c;
};

/**
 * Construye la TABLA DE DIFERENCIAS comparando el CSV de Elit contra nuestra
 * base. NO escribe nada.
 *
 * @param {string} csvText           Contenido del archivo.
 * @param {Object} [opts]
 * @param {number} [opts.defaultMarkup=DEFAULT_ELIT_MARKUP]
 * @param {boolean} [opts.includeUnchanged=false]
 * @returns {Promise<Object>} mismo shape que buildSyncPreview
 */
export async function buildCsvSyncPreview(csvText, opts = {}) {
  const defaultMarkup = Number(opts.defaultMarkup ?? DEFAULT_ELIT_MARKUP);
  const includeUnchanged = Boolean(opts.includeUnchanged);

  const parsed = parseElitCsv(csvText);
  if (!parsed.ok) {
    const err = new Error(parsed.error || 'No se pudo leer el archivo CSV.');
    err.status = 400;
    throw err;
  }

  const { items, skipped } = parsed;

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
    .select('name stock reservedStock price sku status providerRef images')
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
        });
      }
      continue;
    }

    if (csvItem.sku) usedCsvKeys.add(csvItem.sku.toUpperCase());
    else usedCsvKeys.add(`id:${csvItem.providerId}`);

    const elitStock = csvItem.stock;
    const elitCost = csvItem.price;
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
  };
}

/**
 * Aplica los cambios seleccionados. Reutiliza `applySyncChanges` (el MISMO
 * motor que el sync por API), así que el guard de stock reservado, el estado
 * coherente y la trazabilidad de `costPvpArs` se mantienen idénticos.
 *
 * @param {Array<Object>} changes
 * @returns {Promise<Object>}
 */
export async function applyCsvSyncChanges(changes = []) {
  return applySyncChanges(changes);
}

export default { buildCsvSyncPreview, applyCsvSyncChanges };
