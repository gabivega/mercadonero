// frontend/src/Utils/solicitudesApi.js
//
// ════════════════════════════════════════════════════════════════════════════
// CLIENTE DE LA API DE SOLICITUDES (DEMANDA INVERSA)
// ────────────────────────────────────────────────────────────────────────────
// Encapsula las llamadas a `/api/solicitudes` para que las páginas no repitan
// el armado de headers ni el manejo del formato `{ success, message, error }`.
//
// POR QUÉ USA `authFetch` y no `axios` directo:
//   `authFetch` (Utils/axiosAuth.js) adjunta el token de Supabase, reintenta
//   una vez con refresh si el token venció, y dispara el logout global ante un
//   401 definitivo. Así no repito ese comportamiento (que está fino) en cada
//   endpoint de esta feature.
//
// NOTA: todos los errores salen como Error con `.code` y `.status` para que
// la UI muestre el mensaje del backend (en español) en vez de un genérico.
// ════════════════════════════════════════════════════════════════════════════
import { authFetch } from "./axiosAuth";

const SERVER = import.meta.env.VITE_SERVER_URL;
const BASE = `${SERVER}/api/solicitudes`;

// Ejecuta un authFetch y devuelve el JSON, convirtiendo el error del backend
// en un Error accionable (sale por `throw`). Si no hay `getToken`, el backend
// responde 401 para las rutas protegidas y cae al catch.
const request = async (path, { method = "GET", body, getToken } = {}) => {
  const options = {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  };

  const res = await authFetch(`${BASE}${path}`, options, getToken);
  const data = await res.json().catch(() => ({}));

  if (!res.ok || data?.success === false) {
    const e = new Error(
      data?.message || "No pudimos conectar con el servidor. Reintentá.",
    );
    e.code = data?.error || "REQUEST_FAILED";
    e.status = res.status;
    throw e;
  }
  return data;
};

// ── LECTURA ─────────────────────────────────────────────────────────────────

// Feed de pedidos abiertos. Público: no requiere token.
export const fetchSolicitudes = ({ page = 1, limit = 20, category, search } = {}) => {
  const params = new URLSearchParams();
  params.set("page", String(page));
  params.set("limit", String(limit));
  if (category) params.set("category", category);
  if (search) params.set("search", search);
  return request(`?${params.toString()}`);
};

// Detalle de un pedido con ofertas. `getToken` es opcional: sin sesión solo
// funcionan los abiertos (el backend valida visibilidad).
export const fetchSolicitud = (id, getToken) => request(`/${id}`, { getToken });

// Mis pedidos (los que publiqué como comprador). Requiere sesión.
export const fetchMySolicitudes = (getToken, { page = 1, limit = 20, status } = {}) => {
  const params = new URLSearchParams();
  params.set("page", String(page));
  params.set("limit", String(limit));
  if (status) params.set("status", status);
  return request(`/mine?${params.toString()}`, { getToken });
};

// ── ESCRITURA ───────────────────────────────────────────────────────────────

// Crear un pedido. Requiere sesión.
export const createSolicitud = (getToken, body) =>
  request("", { method: "POST", body, getToken });

// Ofertar un producto propio en un pedido.
export const makeOffer = (getToken, solicitudId, { productId, message }) =>
  request(`/${solicitudId}/offers`, {
    method: "POST",
    body: { productId, message },
    getToken,
  });

// El comprador elige una oferta.
export const selectOffer = (getToken, solicitudId, offerId) =>
  request(`/${solicitudId}/select-offer`, {
    method: "PATCH",
    body: { offerId },
    getToken,
  });

// El comprador cierra su pedido.
export const closeSolicitud = (getToken, solicitudId, reason) =>
  request(`/${solicitudId}/close`, {
    method: "PATCH",
    body: { reason },
    getToken,
  });

// Métrica: el link de la oferta se abrió. Fire-and-forget: nunca rompe la UI.
export const trackOfferClick = (solicitudId, offerId) => {
  fetch(`${BASE}/${solicitudId}/offers/${offerId}/clicked`, { method: "POST" }).catch(
    () => {},
  );
};
