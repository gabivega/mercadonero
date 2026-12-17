// ─────────────────────────────────────────────────────────────────────────────
// PARSER DEL EXPORT CSV DE ELIT (Tiendanube)
//
// POR QUÉ EXISTE:
//   El sync por API consulta Elit id por id (~1 request HTTP por producto).
//   Con ~1000 productos son ~200 llamadas: lento, depende de la disponibilidad
//   del proveedor y satura su API sin necesidad. El export CSV que Elit genera
//   desde Tiendanube trae TODO el catálogo (precio, stock, nombre, SKU) en un
//   solo archivo — sin tocar la API.
//
// FORMATO DEL ARCHIVO (verificado con elit-tiendanube-1712-2048.csv):
//   - Línea 0: `sep=,`  (pista de Excel; hay que saltarla)
//   - Línea 1: cabecera (23 columnas, acentos rotos/codificados)
//   - Filas: CSV con comillas dobles y comillas escapadas ("" → ")
//   - Los campos pueden traer comas dentro de comillas (nombres, tags)
//
// Es DELIBERADAMENTE tolerante: si faltan columnas o cambia el orden, usa la
// cabecera para mapear. Si el archivo es de otra tienda, devuelve error claro.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Parsea una línea CSV respetando comillas dobles y comillas escapadas.
 * @param {string} line
 * @returns {string[]}
 */
export const parseCsvLine = (line = '') => {
  const out = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1; // consumimos la segunda comilla
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
};

/** Normaliza el nombre de una columna para buscarla sin importar acentos ni mayúsculas. */
const normalizeHeader = (h = '') =>
  String(h)
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/**
 * Convierte un número del CSV a Number. Acepta "1.234,56" (es-AR) y "1,234.56".
 * Un valor vacío o no numérico devuelve 0.
 * @param {string|number} value
 * @returns {number}
 */
export const parseCsvNumber = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const s = String(value ?? '').trim();
  if (!s) return 0;

  // Si trae coma Y punto, el último separador define el decimal.
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  let normalized = s;

  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) normalized = s.replace(/\./g, '').replace(',', '.');
    else normalized = s.replace(/,/g, '');
  } else if (lastComma > -1) {
    // Solo coma: si parece decimal (1-2 dígitos al final) la tomamos como tal;
    // si hay muchos separadores (1,234,567) son miles.
    const after = s.length - lastComma - 1;
    normalized = after <= 2 && s.indexOf(',') === lastComma
      ? s.replace(',', '.')
      : s.replace(/,/g, '');
  }

  const n = Number(normalized);
  return Number.isFinite(n) ? n : 0;
};

// Mapa de columnas esperadas → clave interna. Todas obligatorias salvo las
// marcadas opcionales. Se compara con la cabecera NORMALIZADA.
const COLUMN_MAP = {
  price: ['precio'],
  stock: ['stock'],
  sku: ['sku'],
  name: ['nombre', 'titulo para seo'],
  urlId: ['identificador de url'],
  categories: ['categorias'],
  weight: ['peso (kg)'],
  brand: ['marca'],
  promoPrice: ['precio promocional'],
  mpn: ['mpn (numero de pieza del fabricante)'],
};

/**
 * Detecta, en la cabecera, el índice de cada columna relevante.
 * @param {string[]} headerRow
 * @returns {Object<string, number>} map clave interna → índice
 */
const resolveColumns = (headerRow = []) => {
  const normalized = headerRow.map(normalizeHeader);
  const idx = {};
  for (const [key, candidates] of Object.entries(COLUMN_MAP)) {
    for (const candidate of candidates) {
      const found = normalized.indexOf(candidate);
      if (found !== -1) {
        idx[key] = found;
        break;
      }
    }
  }
  return idx;
};

/**
 * Parsea el contenido completo del CSV de Elit/Tiendanube.
 *
 * @param {string} csvText  Contenido del archivo (texto).
 * @returns {{ ok: boolean, error?: string, items: Object[], skipped: number }}
 */
export function parseElitCsv(csvText = '') {
  const raw = String(csvText || '');
  if (!raw.trim()) {
    return { ok: false, error: 'El archivo está vacío.', items: [], skipped: 0 };
  }

  const lines = raw.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 2) {
    return { ok: false, error: 'El archivo no tiene datos.', items: [], skipped: 0 };
  }

  // La línea 0 puede ser `sep=,` (Excel). Si no lo es, asumimos que la
  // cabecera arranca en la línea 0.
  let headerIndex = 1;
  if (!/^sep=/i.test(lines[0].trim())) headerIndex = 0;

  const headerRow = parseCsvLine(lines[headerIndex]);
  const cols = resolveColumns(headerRow);

  // Validamos que estén las columnas mínimas para poder sincronizar.
  if (cols.price === undefined || cols.sku === undefined) {
    return {
      ok: false,
      error:
        'El archivo no parece ser el export de Elit: faltan las columnas "Precio" y/o "SKU".',
      items: [],
      skipped: 0,
    };
  }

  const items = [];
  let skipped = 0;

  for (let i = headerIndex + 1; i < lines.length; i += 1) {
    const cells = parseCsvLine(lines[i]);
    if (!cells.some((c) => String(c || '').trim() !== '')) continue;

    const pick = (key) => (cols[key] !== undefined ? cells[cols[key]] : '');

    const sku = String(pick('sku') || '').trim();
    const urlIdRaw = String(pick('urlId') || '').trim();
    const name = String(pick('name') || '').trim();
    const price = parseCsvNumber(pick('price'));
    const stock = Math.max(0, Math.floor(parseCsvNumber(pick('stock'))));

    // El `id` de Elit (el que usa `providerRef.id`) NO viene en el CSV: el
    // identificador de URL de Tiendanube ES el id de Elit al inicio
    // (ej: "21049-aio-hp-pro-one-440-g9..." → id = 21049).
    const idMatch = urlIdRaw.match(/^(\d+)/);
    const providerId = idMatch ? Number(idMatch[1]) : null;

    if (!sku && !providerId) {
      skipped += 1;
      continue;
    }

    items.push({
      sku,
      name,
      providerId,
      price,
      promoPrice: parseCsvNumber(pick('promoPrice')),
      stock,
      categories: String(pick('categories') || '').trim(),
      weight: parseCsvNumber(pick('weight')),
      brand: String(pick('brand') || '').trim(),
      mpn: String(pick('mpn') || '').trim(),
      urlId: urlIdRaw,
    });
  }

  return { ok: true, items, skipped };
}

export default { parseElitCsv, parseCsvLine, parseCsvNumber };
