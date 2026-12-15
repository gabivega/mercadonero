// ══════════════════════════════════════════════════════════════════════════
//  HELPERS DE SEO PARA LA SPA
// ══════════════════════════════════════════════════════════════════════════
// La app es una SPA: el HTML que manda Nginx es siempre el mismo y el <head>
// se edita desde el cliente. Estos helpers centralizan esa edición para que
// cada página pueda fijar su title/description/canonical (y, si corresponde,
// su noindex) sin repetir el boilerplate en cada componente.
//
// ⚠️ IMPORTANTE: esto NO reemplaza al prerender del backend. Un crawler que
// no ejecuta JS (o que lee el HTML antes de que cargue React) no ve estas
// etiquetas. Para las rutas con prerender (producto, categoría, home) el
// backend manda el HTML ya completo; acá solo trabajamos el caso "el usuario
// navega dentro de la SPA", que es lo que Google usa para renderizar.
// ══════════════════════════════════════════════════════════════════════════

/** Dominio público del sitio (sin barra final). */
export const SITE_ORIGIN =
  (typeof window !== "undefined" && window.location?.origin) ||
  "https://mercadonero.com";

/**
 * Crea o actualiza una <meta> por atributo (name o property).
 */
export const setMetaTag = (attr, key, content) => {
  if (!content) return;
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
};

/**
 * Fija el <link rel="canonical"> (lo crea si no existe).
 * @param {string} href - URL absoluta.
 */
export const setCanonical = (href) => {
  if (!href) return;
  let link = document.head.querySelector('link[rel="canonical"]');
  if (!link) {
    link = document.createElement("link");
    link.setAttribute("rel", "canonical");
    document.head.appendChild(link);
  }
  link.setAttribute("href", href);
};

/**
 * Activa o desactiva el `noindex` de la página actual.
 *
 * Por qué existe: el `index.html` ahora trae `index, follow` global. Algunas
 * pantallas NO deberían estar en el índice (resultados de búsqueda, páginas de
 * error, vistas internas). Si no se les pone noindex, Google termina
 * indexando miles de URLs facetadas y gastando el crawl budget del catálogo.
 *
 * ⚠️ Es un noindex SOLO en runtime (JS). Por eso las mismas rutas están
 * también en `robots.txt` (Disallow): el `Disallow` frena el rastreo y este
 * `noindex` evita que, si igual entra por un enlace, se indexe la página.
 *
 * @param {boolean} shouldNoindex
 */
export const setNoindex = (shouldNoindex = true) => {
  const TAGS = [
    ["name", "robots"],
    ["name", "googlebot"],
  ];
  TAGS.forEach(([attr, key]) => {
    if (shouldNoindex) {
      setMetaTag(attr, key, "noindex, follow");
    } else {
      // Volver al estado "indexable" que deja el index.html. No alcanza con
      // borrar la etiqueta: si se borrase y la página siguiente no la vuelve
      // a crear, queda el meta de la página anterior.
      setMetaTag(attr, key, "index, follow, max-image-preview:large, max-snippet:-1");
    }
  });
};

/**
 * Aplica un bloque completo de metadatos de página (title, description,
 * canonical, Open Graph y, opcionalmente, noindex).
 *
 * @param {object} opts
 * @param {string} opts.title
 * @param {string} [opts.description]
 * @param {string} [opts.canonical]   - URL absoluta. Si no se pasa, se omite.
 * @param {string} [opts.image]       - URL absoluta de la imagen social.
 * @param {boolean} [opts.noindex]    - true = no indexar esta vista.
 */
export const applyPageSeo = ({ title, description, canonical, image, noindex = false }) => {
  if (title) document.title = title;
  if (description) {
    setMetaTag("name", "description", description);
    setMetaTag("property", "og:description", description);
    setMetaTag("name", "twitter:description", description);
  }
  if (title) {
    setMetaTag("property", "og:title", title);
    setMetaTag("name", "twitter:title", title);
  }
  if (canonical) {
    setCanonical(canonical);
    setMetaTag("property", "og:url", canonical);
  }
  if (image) {
    setMetaTag("property", "og:image", image);
    setMetaTag("name", "twitter:image", image);
  }
  setMetaTag("name", "twitter:card", "summary_large_image");
  setNoindex(noindex);
};
