import axios from 'axios';

// ─────────────────────────────────────────────────────────────────────────────
// API de sincronización con Elit (lado frontend).
//
// Envuelve los endpoints de nuestro backend:
//   POST /api/elit/sync/preview  → tabla de diferencias (no escribe)
//   POST /api/elit/sync/apply    → aplica los cambios seleccionados
//
// Las credenciales de Elit nunca llegan al cliente.
// ─────────────────────────────────────────────────────────────────────────────

const serverUrl = import.meta.env.VITE_SERVER_URL;

const authHeaders = (token) => ({ Authorization: `Bearer ${token}` });

/**
 * Pide al backend la tabla de diferencias entre nuestro stock/precios y Elit.
 *
 * @param {string} token  Access token de Privy.
 * @param {{ defaultMarkup?: number, includeUnchanged?: boolean }} [opts]
 * @returns {Promise<Object>} { success, rows, summary, fetchedAt, localCount, elitMatched }
 */
export const previewElitSync = async (token, opts = {}) => {
  const { data } = await axios.post(
    `${serverUrl}/api/elit/sync/preview`,
    opts,
    { headers: authHeaders(token) }
  );
  return data;
};

/**
 * Aplica los cambios seleccionados.
 *
 * @param {string} token
 * @param {Array<Object>} changes  Cada uno: { productId, applyStock?, elitStock?,
 *                                  applyPrice?, newPrice?, markup?, elitCost?, markRemoved? }
 * @returns {Promise<Object>} { success, updated, skipped, errors, detail }
 */
export const applyElitSync = async (token, changes = []) => {
  const { data } = await axios.post(
    `${serverUrl}/api/elit/sync/apply`,
    { changes },
    { headers: authHeaders(token) }
  );
  return data;
};

/**
 * Pide la tabla de diferencias usando los archivos exportados de Elit (CSV de
 * Tiendanube y/o XLSX de precios) como fuente. NO llama a la API de Elit ni
 * escribe nada en la base.
 *
 * Cualquiera de las dos fuentes alcanza por si sola: si solo se manda el
 * XLSX, el precio sale de su PRECIO EN ARS y el stock se toma como
 * 'disponible' (=1) para los productos que aparecen en la lista.
 *
 * @param {string} token
 * @param {string|null} csv       Contenido del CSV (null si solo hay XLSX).
 * @param {{ defaultMarkup?: number, includeUnchanged?: boolean, xlsxBase64?: string }} [opts]
 * @returns {Promise<Object>}
 */
export const previewElitCsvSync = async (token, csv, opts = {}) => {
  const { data } = await axios.post(
    `${serverUrl}/api/elit/sync/csv/preview`,
    // csv es OPCIONAL: si viene vacio no lo mandamos (el backend acepta solo XLSX).
    { ...(csv ? { csv } : {}), ...opts },
    { headers: authHeaders(token) }
  );
  return data;
};

/**
 * Aplica los cambios seleccionados (mismo body que el sync por API).
 *
 * @param {string} token
 * @param {Array<Object>} changes
 * @returns {Promise<Object>}
 */
export const applyElitCsvSync = async (token, changes = []) => {
  const { data } = await axios.post(
    `${serverUrl}/api/elit/sync/csv/apply`,
    { changes },
    { headers: authHeaders(token) }
  );
  return data;
};
