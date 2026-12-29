// ══════════════════════════════════════════════════════════════════════════
//  RUTAS DE PRERENDER (solo para bots / agentes de IA)
// ══════════════════════════════════════════════════════════════════════════
// Estas rutas NO las llama el frontend: las llama Nginx cuando detecta que
// el User-Agent es un bot (ver el bloque `if ($is_bot)` del server block).
//
// Se montan en el MISMO namespace que las URLs públicas del sitio:
//   GET /producto/:slug   → HTML con JSON-LD del producto
//   GET /c/:slug          → HTML con la lista de la categoría
//   GET /__prerender/...  → home (Nginx reescribe "/" aquí)
//
// ⚠️ CONFLICTO DE RUTAS: `/producto/:slug` no choca con nada del backend
// (el API vive todo bajo /api/*), así que es seguro. Pero el orden del
// montaje en index.js importa: hay que montarlo ANTES del catch-all del SPA.
//
// ⚠️ LÍMITE DE ABUSO: un bot malicioso podría pedir 10.000 fichas seguidas y
// cada una es una query a Mongo con populate. Por eso cada ruta pasa por
// `rateLimit` (el mismo middleware en memoria que usa shipping). Es una
// defensa básica; el blindaje real es el cache de Nginx (proxy_cache) que se
// configura del lado del server para no golpear Node por cada crawler.
import express from "express";
import { rateLimit } from "../middleware/rateLimit.js";
import {
  prerenderProduct,
  prerenderHome,
  prerenderCategory,
  prerenderShop,
} from "../services/prerenderService.js";
import {
  prerenderVender,
  prerenderAyuda,
  prerenderAyudaVender,
  prerenderAyudaComprar,
} from "../services/prerenderContentPages.js";
// Landings de afiliados / dropshipping (captación). Texto compartido con el
// React (frontend/src/data/afiliadosContent.js) para no divergir del copy.
import {
  prerenderAfiliados,
  prerenderDropshipping,
} from "../services/prerenderAfiliadosPages.js";
// Nuevas landings SEO: tienda gratis (cluster "tienda online gratis") y
// marketing de afiliados (cluster "marketing de afiliados").
import {
  prerenderTiendaGratis,
  prerenderMarketingAfiliados,
} from "../services/prerenderTiendaGratisPages.js";
// Landing de AGENTIC COMMERCE (captación del término en inglés "agentic
// commerce" + explicación honesta del estado de la Agent API).
import { prerenderAgenticCommerce } from "../services/prerenderAgenticPages.js";

const router = express.Router();

// Cuota pensada para crawlers legítimos: Google/Bing piden lento y con
// backoff; los scrapers agresivos piden en ráfaga. 60/min por IP permite
// indexar miles de URLs en un rato sin que un solo host nos coma la DB.
const botLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  message: "Demasiadas solicitudes.",
  // Sin auth no hay `req.user`: la clave es la IP real (trust proxy = 1).
  keyGenerator: (req) => `prerender:${req.ip || "unknown"}`,
});

router.get("/producto/:slug", botLimit, prerenderProduct);
router.get("/c/:slug", botLimit, prerenderCategory);
// Página de TIENDA / PERFIL PÚBLICO (mercadonero.com/tienda/<username>).
// Mismo criterio de visibilidad que el catálogo: tienda no habilitada → 404.
router.get("/tienda/:slug", botLimit, prerenderShop);
// Home. Nginx la menciona como `/__prerender/home`; también se expone en
// `/__prerender/` por comodidad al testear a mano.
router.get("/__prerender/home", botLimit, prerenderHome);
router.get("/__prerender/", botLimit, prerenderHome);

// ── PÁGINAS DE CONTENIDO (captación: vendedor / comprador) ──────────────
// Mismo HTML + JSON-LD para bots que la SPA muestra al humano. La fuente del
// texto vive en services/contentPageData.js (compartida, ver comentario ahí).
router.get("/vender", botLimit, prerenderVender);
router.get("/ayuda", botLimit, prerenderAyuda);
router.get("/ayuda/vender", botLimit, prerenderAyudaVender);
router.get("/ayuda/comprar", botLimit, prerenderAyudaComprar);
// AFILIADOS / DROPSHIPPING: captura del término + redirección al programa real.
router.get("/afiliados", botLimit, prerenderAfiliados);
router.get("/dropshipping-en-argentina", botLimit, prerenderDropshipping);
// TIENDA GRATIS / MARKETING DE AFILIADOS: captura de los clusters de busqueda
// "tienda online gratis" y "marketing de afiliados" (ver datos en frontend).
router.get("/tienda-online-gratis", botLimit, prerenderTiendaGratis);
router.get("/marketing-de-afiliados", botLimit, prerenderMarketingAfiliados);
// /referidos y /afiliados/panel son la MISMA vista (el panel del programa,
// gateada tras login). /afiliados/panel no tiene HTML indexable; a los bots se
// les responde 301 a /afiliados para que no indexen una vista privada.
router.get("/referidos", (req, res) => res.redirect(301, "/afiliados"));

export default router;

