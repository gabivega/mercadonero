// Utils/authReturnTo.js
// ─────────────────────────────────────────────────────────────────────────────
// "Volver a donde estaba" después del login con magic link / OAuth.
//
// PROBLEMA (2026-12):
//   El comprador entra a /checkout/:sellerId sin sesión. Checkout monta
//   AuthOnboarding (paso 1 = login). El magic link que se envía lleva
//   `emailRedirectTo = window.location.origin` (SupabaseLogin), es decir la
//   HOME. Cuando el usuario hace clic en el mail, Supabase lo autentica y lo
//   deja en "/" → perdió el checkout y tiene que volver a buscar el producto.
//   El carrito sí sobrevive (Zustand persistido), pero la navegación se pierde.
//
// SOLUCIÓN:
//   Guardamos en sessionStorage la ruta en la que estaba el usuario al pedir
//   el login (`rememberReturnTo()`), la incluimos en el `emailRedirectTo`
//   (`/auth/return?to=<ruta>`), y una vez que la app detecta sesión activa
//   navegamos a esa ruta (`consumeReturnTo()`).
//
//   Se usa sessionStorage (no localStorage) a propósito: la intención de
//   "volver al checkout" muere con la pestaña. Un login desde otra pestaña no
//   arrastra una ruta vieja.
//
//   ⚠️ Requisito en Supabase: la URL de callback `/auth/return` tiene que estar
//   permitida en "Redirect URLs" del proyecto (Authentication → URL
//   Configuration), junto al dominio. Sin eso Supabase cae al Site URL (la
//   home) y `to` se pierde.
// ─────────────────────────────────────────────────────────────────────────────

const STORAGE_KEY = "mn_auth_return_to";

// Rutas donde NO tiene sentido "volver": volver a /login no aporta nada.
const IGNORE_PREFIXES = ["/auth/", "/login", "/auth-test"];

/** ¿La ruta es un destino válido para volver después del login? */
export function isReturnablePath(path) {
  if (!path || typeof path !== "string") return false;
  // Sólo rutas internas (evita open-redirect a otro dominio).
  if (!path.startsWith("/")) return false;
  // No volvemos a la home: es el default de todos modos.
  if (path === "/" || path === "") return false;
  return !IGNORE_PREFIXES.some((p) => path.startsWith(p));
}

/**
 * Guarda la ruta actual (pathname + search) como destino post-login.
 * Se llama al ABRIR el modal de login / al pedir el magic link.
 * No pisa un destino ya guardado si el actual no es "volvable".
 */
export function rememberReturnTo(path) {
  try {
    const target =
      path ?? `${window.location.pathname}${window.location.search}`;
    if (!isReturnablePath(target)) return;
    window.sessionStorage.setItem(STORAGE_KEY, target);
  } catch {
    // sessionStorage puede fallar (modo incógnito restringido). No es crítico.
  }
}

/**
 * Devuelve la ruta guardada (y la borra) para navegar después del login.
 * Devuelve null si no hay nada válido guardado.
 */
export function consumeReturnTo() {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    window.sessionStorage.removeItem(STORAGE_KEY);
    if (!raw) return null;
    // Sólo aceptamos rutas internas (defensa ante manipulación del storage).
    if (!raw.startsWith("/") || raw.startsWith("//")) return null;
    return raw;
  } catch {
    return null;
  }
}

/** Limpia el destino guardado (p. ej. si el usuario cancela el login). */
export function clearReturnTo() {
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* noop */
  }
}

/**
 * Arma la URL de callback que le pasamos a Supabase como `emailRedirectTo`.
 * Si hay una ruta "volvable" actual, devuelve `<origin>/auth/return?to=<ruta>`;
 * si no, `fallback` (normalmente el origin).
 *
 * El componente `/auth/return` (ver AuthReturnRedirect) lee `?to` y navega.
 */
export function buildAuthRedirectUrl(fallback = window.location.origin) {
  try {
    const target = `${window.location.pathname}${window.location.search}`;
    if (!isReturnablePath(target)) return fallback;
    rememberReturnTo(target);
    return `${window.location.origin}/auth/return?to=${encodeURIComponent(target)}`;
  } catch {
    return fallback;
  }
}
