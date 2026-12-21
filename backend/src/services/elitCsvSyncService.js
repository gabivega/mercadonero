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
// FUENTES (se puede usar CUALQUIERA de las dos sola, o las dos juntas):
//   - CSV de Tiendanube: catálogo COMPLETO con columna Stock. Es la verdad de
//     "existe / hay stock". Su columna Precio es el "pvp_ars" (precio de lista
//     de Tiendanube), que NO incluye IVA ni la cotización con la que Elit
//     factura → sirve de respaldo, no de costo real.
//   - XLSX "listado de precios": SOLO productos con stock, trae el ID de Elit
//     directo y el PRECIO EN ARS final (con IVA y cotización ya aplicadas) —
//     el costo REAL que paga el vendedor. NO trae columna de stock, pero como
//     lista únicamente lo disponible, su presencia equivale a stock ≥ 1.
//
//   ⚠️ MODO XLSX-SOLO (nuevo): si sólo suben el XLSX, alcanza para sincronizar
//   precio y stock. El stock se toma como "disponible" (= 1 unidad) para los
//   productos que aparecen en la lista: es la única señal que trae el archivo.
//   NO se marcan bajas de proveedor en este modo (un producto ausente del
//   XLSX puede estar sin stock, no discontinuado): sin CSV no hay forma de
//   distinguirlo, así que se deja el producto como está.
//
//   Por qué el CSV manda cuando están los dos: trae el stock EXACTO (unidades)
//   y permite detectar bajas de proveedor. El XLSX manda en el COSTO (ARS real).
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
 * Se puede llamar con CUALQUIERA de las dos fuentes, o con las dos:
 *   - sólo CSV   → stock exacto + costo de lista (pvp_ars).
 *   - sólo XLSX  → costo real en ARS + stock "disponible" (1) por presencia.
 *   - CSV + XLSX → stock exacto del CSV + costo real del XLSX (lo mejor).
 *
 * @param {string|null} csvText    Contenido del CSV de Tiendanube (opcional si hay XLSX).
 * @param {Object} [opts]
 * @param {Buffer|Uint8Array} [opts.xlsxBuffer]  XLSX de precios (opcional si hay CSV).
 * @param {number} [opts.defaultMarkup=ARCHIVE_DEFAULT_MARKUP]
 * @param {boolean} [opts.includeUnchanged=false]
 * @returns {Promise<Object>} mismo shape que buildSyncPreview
 */
export async function buildCsvSyncPreview(csvText, opts = {}) {
  const defaultMarkup = Number(opts.defaultMarkup ?? ARCHIVE_DEFAULT_MARKUP);
  const includeUnchanged = Boolean(opts.includeUnchanged);
  const xlsxBuffer = opts.xlsxBuffer || null;
  const hasCsv = typeof csvText === 'string' && csvText.trim() !== '';

  if (!hasCsv && !xlsxBuffer) {
    const err = new Error(
      'Necesito al menos un archivo: el CSV de Tiendanube o el XLSX de precios.'
    );
    err.status = 400;
    throw err;
  }

  // ── Fuente CSV (opcional) ──
  let items = [];
  let skipped = 0;
  if (hasCsv) {
    const parsed = parseElitCsv(csvText);
    if (!parsed.ok) {
      const err = new Error(parsed.error || 'No se pudo leer el archivo CSV.');
      err.status = 400;
      throw err;
    }
    items = parsed.items;
    skipped = parsed.skipped;
  }

  // ── Fuente XLSX (opcional) ──
  const xlsxById = new Map();
  const xlsxBySku = new Map();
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
      if (it.sku) xlsxBySku.set(it.sku.toUpperCase(), it);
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
  const usedXlsxIds = new Set(); // ídem para el XLSX

  for (const local of localProducts) {
    const providerId = Number(local?.providerRef?.id);
    const sku = String(local?.providerRef?.codigo_producto || local?.sku || '').trim();
    const productSku = String(local?.sku || '').trim();

    // Matcheo CSV: primero por id de Elit, sino por SKU.
    let csvItem = Number.isFinite(providerId) ? csvById.get(providerId) : null;
    if (!csvItem && sku) csvItem = csvBySku.get(sku.toUpperCase());
    if (!csvItem && productSku) csvItem = csvBySku.get(productSku.toUpperCase());

    // Matcheo XLSX: id directo, si no por SKU (codigo_producto).
    let xlsxItem = Number.isFinite(providerId) ? xlsxById.get(providerId) : null;
    if (!xlsxItem && sku) xlsxItem = xlsxBySku.get(sku.toUpperCase());
    if (!xlsxItem && productSku) xlsxItem = xlsxBySku.get(productSku.toUpperCase());

    const localStock = Math.max(0, Number(local.stock) || 0);
    const reserved = Math.max(0, Number(local.reservedStock) || 0);
    const localPrice = Number(local.price) || 0;
    const costRecorded = Number(local?.providerRef?.costPvpArs) || 0;

    // ── El producto no aparece en NINGUNA de las fuentes subidas ──
    // Con CSV eso significa "dio de baja en el proveedor". Con XLSX-solo NO
    // podemos concluir eso (el XLSX lista sólo lo disponible), así que no
    // marcamos nada: la fila sólo aparece si piden ver los sin cambios.
    if (!csvItem && !xlsxItem) {
      if (hasCsv) {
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
      } else if (includeUnchanged) {
        rows.push({
          productId: String(local._id),
          name: local.name,
          image: local?.images?.[0]?.url || '',
          providerRefId: Number.isFinite(providerId) ? providerId : null,
          status: 'unchanged',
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

    if (csvItem) {
      if (csvItem.sku) usedCsvKeys.add(csvItem.sku.toUpperCase());
      else usedCsvKeys.add(`id:${csvItem.providerId}`);
    }
    if (xlsxItem) usedXlsxIds.add(xlsxItem.providerId);

    // ── STOCK ──
    // Con CSV manda su columna Stock (unidades EXACTAS).
    //
    // ⚠️ Con XLSX-solo el archivo NO trae cantidades: sólo dice "está
    // disponible". Poner 1 a secas DESTRUIRÍA el stock real (un producto con
    // 289 unidades pasaría a 1). La regla correcta es:
    //   - si aparece en la lista y está sin stock local → 1 (reingresa);
    //   - si aparece y ya tiene stock → se DEJA el stock local como está;
    //   - si NO tiene stock local (0) → sigue 0 (no lo resucitamos, no hay
    //     evidencia de que haya vuelto: el XLSX puede listar 0 también).
    // Es decir: en modo XLSX-solo el stock NUNCA baja, sólo normaliza a 1 los
    // que estaban en 0 y figuran en la lista.
    const elitStock = csvItem ? csvItem.stock : localStock === 0 ? 1 : localStock;
    const stockSource = csvItem ? 'csv' : 'xlsx';

    // ── COSTO ──
    // El PRECIO EN ARS del XLSX es el costo real (IVA + cotización aplicada
    // por Elit). Si no hay XLSX para este ítem, cae al Precio del CSV (lista).
    const elitCost = xlsxItem?.price > 0 ? xlsxItem.price : (csvItem?.price || 0);
    const costSource = xlsxItem?.price > 0 ? 'xlsx' : csvItem ? 'csv' : null;

    const markupAtual = inferMarkup(localPrice, costRecorded || elitCost);
    const suggestedPrice = priceWithMarkup(elitCost, defaultMarkup);

    const stockChanged = elitStock !== localStock;
    const costChanged = elitCost > 0 && Math.abs(elitCost - costRecorded) > 0.01;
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
      name: local.name || csvItem?.name || xlsxItem?.name,
      image: local?.images?.[0]?.url || '',
      providerRefId: Number.isFinite(providerId)
        ? providerId
        : csvItem?.providerId ?? xlsxItem?.providerId ?? null,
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
      matchedBy: csvById.get(providerId) || xlsxById.get(providerId) ? 'id' : 'sku',
      costSource,
      stockSource,
    });
  }

  // ── Ítems del CSV que no están en la base ──
  // Son productos presentes en el export que NO tenemos vinculados a Elit.
  // Se reporta el conteo (el importador masivo no se toca en esta fase).
  const unmatchedCsv = items.filter((it) => {
    const key = it.sku ? it.sku.toUpperCase() : `id:${it.providerId}`;
    return !usedCsvKeys.has(key);
  });

  // ── Ítems del XLSX que no están en la base ──
  // El XLSX no trae SKU de forma confiable en todos los exports, así que el
  // conteo se hace por id de Elit (que sí es directo).
  const xlsxUnmatched = xlsxMeta
    ? [...xlsxById.values()].filter((it) => !usedXlsxIds.has(it.providerId)).length
    : 0;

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
    xlsxSkipped: xlsxMeta?.skipped ?? 0,
    xlsxUnmatched,
    xlsxUsed: xlsxMeta ? true : false,
    csvUsed: hasCsv,
    // Modo de la fuente: define qué puede y qué no puede hacer el sync.
    //   'csv+xlsx' → stock exacto + costo real + detección de bajas
    //   'csv'      → stock exacto + costo de lista + detección de bajas
    //   'xlsx'     → costo real + stock "disponible" (1) – sin detección de bajas
    sourceMode: hasCsv ? (xlsxMeta ? 'csv+xlsx' : 'csv') : 'xlsx',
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
