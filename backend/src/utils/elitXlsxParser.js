import ExcelJS from 'exceljs';

// ─────────────────────────────────────────────────────────────────────────────
// PARSER DEL XLSX "LISTADO DE PRECIOS" DE ELIT
//
// POR QUÉ EXISTE:
//   Elit ofrece dos exports:
//     a) CSV de Tiendanube (1914 filas, TODO el catálogo, sin id de Elit: hay
//        que derivarlo del prefijo del slug de la URL).
//     b) XLSX "listado de precios" (1170 filas, SOLO con stock, con el ID de
//        Elit directo, el precio en ARS ya final y la categoría/subcategoría).
//   El (b) es mejor fuente para sincronizar: matchea por id sin adivinar y
//   trae el precio real de venta del proveedor ya con IVA.
//
// COLUMNAS DEL XLSX (hoja "Catalogo"):
//   A ID                → providerRef.id  (número)
//   B DETALLE           → nombre
//   C CODIGO ALFA       → codigo_alfa
//   D CODIGO PRODUCTO   → codigo_producto (SKU)
//   E CATEGORIA
//   F SUBCATEGORIA
//   G MARCA
//   H OFERTA            → SI/NO
//   I PRECIO SIN IVA SIN OFERTA   (USD)
//   J PRECIO SIN IVA CON OFERTA   (USD)
//   K %IVA
//   L IMP. INT.
//   M MARKUP            → markup de Elit (puede venir vacío)
//   N PRECIO FINAL      (USD)
//   O COTIZACION        (USD→ARS)
//   P PRECIO EN ARS     → COSTO de referencia con IVA  ← lo usamos como costo
//   Q URI
//   R FECHA HORA
//
// IMPORTANTE: dos columnas hablan de "precio": N es USD y P es ARS. El costo
// que tenemos que usar es P (el que paga Elit en pesos).
// ─────────────────────────────────────────────────────────────────────────────

/** Normaliza el nombre de una columna (sin acentos, minúsculas, sin espacios extra). */
const normalizeHeader = (h = '') =>
  String(h ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');

/**
 * Convierte el valor de una celda de ExcelJS a number.
 * ExcelJS puede devolver number, string, null, o un objeto con la fórmula/result.
 */
const cellToNumber = (v) => {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'object') {
    // Celda con fórmula: { result: 123 }
    if ('result' in v) return cellToNumber(v.result);
    return 0;
  }
  const s = String(v).trim();
  if (!s) return 0;
  const n = Number(s.replace(/,/g, '.'));
  return Number.isFinite(n) ? n : 0;
};

/** Convierte el valor de una celda a string limpio. */
const cellToString = (v) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if ('result' in v) return cellToString(v.result);
    if ('text' in v) return cellToString(v.text);
    return '';
  }
  return String(v).trim();
};

/**
 * Parsea el XLSX de "listado de precios" de Elit.
 *
 * @param {Buffer|Uint8Array} buffer  Contenido binario del archivo.
 * @returns {Promise<{ok:boolean, error?:string, items:Object[], skipped:number}>}
 */
export async function parseElitXlsx(buffer) {
  if (!buffer || !buffer.length) {
    return { ok: false, error: 'El archivo está vacío.', items: [], skipped: 0 };
  }

  let workbook;
  try {
    workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
  } catch (err) {
    return {
      ok: false,
      error: `No se pudo leer el archivo XLSX: ${err?.message || 'formato inválido'}.`,
      items: [],
      skipped: 0,
    };
  }

  // Tomamos la primera hoja con datos (el export se llama "Catalogo").
  const sheet =
    workbook.worksheets.find((ws) => ws.actualRowCount > 1) || workbook.worksheets[0];

  if (!sheet) {
    return { ok: false, error: 'El archivo no tiene hojas con datos.', items: [], skipped: 0 };
  }

  // Buscamos la Fila de cabecera (la que tiene "ID" y "DETALLE").
  // Normalmente es la fila 1; si hay títulos arriba, la buscamos.
  let headerRowNumber = 1;
  let headerIndex = null; // map nombre-normalizado → columnIndex (1-based)

  const maxScan = Math.min(sheet.rowCount, 10);
  for (let r = 1; r <= maxScan; r += 1) {
    const row = sheet.getRow(r);
    const values = row.values; // array 1-based
    const idx = {};
    for (let c = 1; c < values.length; c += 1) {
      const key = normalizeHeader(cellToString(values[c]));
      if (key) idx[key] = c;
    }
    if (idx['id'] !== undefined && (idx['detalle'] !== undefined || idx['precio en ars'] !== undefined)) {
      headerRowNumber = r;
      headerIndex = idx;
      break;
    }
  }

  if (!headerIndex) {
    return {
      ok: false,
      error:
        'El archivo no parece el "listado de precios" de Elit: no encontré las columnas ID / DETALLE / PRECIO EN ARS.',
      items: [],
      skipped: 0,
    };
  }

  // Resolvemos los índices de las columnas que nos interesan.
  const col = (name) => headerIndex[normalizeHeader(name)];
  const C = {
    id: col('ID'),
    name: col('DETALLE'),
    codigoAlfa: col('CODIGO ALFA'),
    codigoProducto: col('CODIGO PRODUCTO'),
    categoria: col('CATEGORIA'),
    subcategoria: col('SUBCATEGORIA'),
    marca: col('MARCA'),
    oferta: col('OFERTA'),
    priceSinIva: col('PRECIO SIN IVA SIN OFERTA'),
    priceSinIvaOferta: col('PRECIO SIN IVA CON OFERTA'),
    ivaPct: col('%IVA'),
    markup: col('MARKUP'),
    priceFinalUsd: col('PRECIO FINAL'),
    cotizacion: col('COTIZACION'),
    priceArs: col('PRECIO EN ARS'),
    uri: col('URI'),
    fecha: col('FECHA HORA'),
  };

  if (C.id === undefined || C.priceArs === undefined) {
    return {
      ok: false,
      error: 'Faltan las columnas "ID" y/o "PRECIO EN ARS" en el archivo.',
      items: [],
      skipped: 0,
    };
  }

  const items = [];
  let skipped = 0;

  for (let r = headerRowNumber + 1; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    const get = (c) => (c !== undefined ? row.getCell(c).value : null);

    const providerId = Number(cellToNumber(get(C.id)));
    const priceArs = cellToNumber(get(C.priceArs));
    const sku = cellToString(get(C.codigoProducto));
    const name = cellToString(get(C.name));

    if (!Number.isFinite(providerId) || providerId <= 0) {
      skipped += 1;
      continue;
    }

    items.push({
      providerId,
      name,
      sku,
      codigoAlfa: cellToString(get(C.codigoAlfa)),
      price: priceArs, // costo en ARS (lo usamos como costo de referencia)
      priceUsd: cellToNumber(get(C.priceFinalUsd)),
      priceNoIvaUsd: cellToNumber(get(C.priceSinIva)),
      ivaPct: cellToNumber(get(C.ivaPct)),
      cotizacion: cellToNumber(get(C.cotizacion)),
      markupElit: C.markup !== undefined ? cellToNumber(get(C.markup)) : 0,
      oferta: cellToString(get(C.oferta)).toUpperCase() === 'SI',
      categories: [cellToString(get(C.categoria)), cellToString(get(C.subcategoria))]
        .filter(Boolean)
        .join(' > '),
      brand: cellToString(get(C.marca)),
      uri: cellToString(get(C.uri)),
      // El listado NO trae stock: sólo vienen productos disponibles. Tomamos
      // stock = 1 como "disponible" cuando aparece en la lista (ver service).
      stock: 1,
    });
  }

  return { ok: true, items, skipped };
}

export default { parseElitXlsx };
