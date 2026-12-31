// backend/src/services/productQueryService.js
//
// ════════════════════════════════════════════════════════════════════════════
// SERVICIO: BÚSQUEDA / LISTADO DE PRODUCTOS PÚBLICOS (compartido web + API + MCP)
// ────────────────────────────────────────────────────────────────────────────
// EXTRAÍDO DE `productController.getProducts` SIN CAMBIOS DE COMPORTAMIENTO.
//
// POR QUÉ: el MCP no puede duplicar la regla de visibilidad ni la búsqueda.
// Si la web y el MCP armaran queries distintas, un producto podría sor
// visible en la web y oculto en el MCP (o peor: al revés, saltándose la
// moderación o el bloqueo de tienda). La lógica vive acá una sola vez y los
// dos (controller HTTP y tools MCP) la llaman.
//
// ⚠️ CONTRATO: `searchProducts(params)` recibe el MISMO shape que `req.query`
// de `/api/product/products` (strings) y devuelve el MISMO objeto que
// `getProducts` serializaba (`{ products, total, hasMore, filters }`).
// La web NO cambia: el controller ahora sólo llama a este service.
//
// ⚠️ EXTRACCIÓN LITERAL: este archivo replica la lógica del controller tal
// cual estaba (secciones especiales, paginación, facetas, visibilidad). No se
// agregó ni se quitó ninguna regla. Si querés cambiar una regla de catálogo,
// cambiala ACÁ y las tres superficies (web, API, MCP) la verán.
// ════════════════════════════════════════════════════════════════════════════

import Product from "../models/Product.js";
import mongoose from "mongoose";
import { accentInsensitivePattern } from "../utils/slugify.js";

const NERO_CATEGORY_MAP = {
  "vehiculos": "autos-motos-y-otros",
  "propiedades": "inmuebles",
  "inmuebles": "inmuebles",  // Direct mapping for inmuebles
  "televisores": { cat: "electronica-audio-y-video", sub: "televisores" },
  "celulares": { cat: "celulares-y-telefonos", sub: "celulares" },
  "supermercado": "alimentos-y-bebidas",
};

// ── VISIBILIDAD PÚBLICA: ¿este vendedor puede tener cosas visibles? ─────────
// Regla dura (§5 del AGENTS.md): para que una publicación SE VEA al público,
// el vendedor no alcanza con estar "aprobado por moderación": su TIENDA tiene
// que estar habilitada. Concretamente:
//   - shop.active   === true  → completó el onboarding (muro de entrada).
//   - shop.approved === true  → un admin lo habilitó para vender.
// Si a un vendedor se le DESACTIVA la tienda, sus productos deben desaparecer
// del catálogo INMEDIATAMENTE, aunque sigan con status:"active" y
// moderation.status:"approved".
//
// ⚠️ ¿Por qué se revalida acá y no sólo al crear? `PATCH /api/admin/users/:id/shop`
// YA pausa sus productos (active→paused) al desactivar la tienda, así que en el
// camino normal alcanzaría. Pero eso es "defensa en un solo punto": cualquier
// cambio de estado hecho por otra vía (script, migración, import masivo, bug
// futuro) dejaría productos visibles de una tienda no habilitada. Este chequeo
// es la segunda barrera: no depende de que nadie se acuerde de pausar.
//
// Acepta tanto un seller populado (objeto con `shop`) como un seller crudo
// (ObjectId, cuando no se hizo populate — ahí no podemos validar, ver abajo).
export const sellerCanSellPublicly = (seller) => {
  // Seller no populado (sólo el ObjectId): no hay datos de tienda para validar.
  // Devolvemos true para NO romper consultas internas que usan este helper; el
  // filtro público siempre hace populate, así que ahí SÍ se valida.
  if (!seller || typeof seller !== "object" || seller instanceof mongoose.Types.ObjectId) {
    return true;
  }
  // Cuenta no activa (suspendida/desactivada/eliminada) ⇒ nunca visible.
  if ((seller.accountStatus || "active") !== "active") return false;
  // Tienda no habilitada para vender ⇒ no visible. Cubre los dos casos de
  // bloqueo: sin onboarding (active=false) y en lista de espera (approved=false).
  return seller.shop?.active === true && seller.shop?.approved === true;
};

/**
 * Listado/búsqueda pública de productos.
 *
 * @param {object} params  Mismo shape que `req.query` (valores string).
 * @returns {Promise<{products:Array, total:number, hasMore:boolean, filters:object}>}
 */
export async function searchProducts(params = {}) {
  const {
    search,
    category,
    subCategory,
    brand,
    minPrice,
    maxPrice,
    sort,
    sellerId,
    page,
    limit,
    excludeSellerId,
    freeShipping,
    nameIn,
  } = params;

  // ── VISIBILIDAD PÚBLICA ──
  // Un producto se muestra solo si está ACTIVO (ciclo de venta) Y APROBADO
  // por el admin (moderación). El catálogo público NUNCA expone productos
  // pending/rejected. Los productos existentes sin campo `moderation` NO se
  // muestran (decisión deliberada: el catálogo arranca limpio desde 0).
  let query = { status: "active", "moderation.status": "approved" };

  // ── FILTRO POR VENDEDOR ──
  // Usado por la página de perfil ("Ver todos sus productos"): devuelve
  // solo las publicaciones activas de un vendedor determinado.
  if (sellerId) {
    query.seller = sellerId;
  }

  // ── ANTI-AUTOCOMPRA: EXCLUIR AL PROPIO VENDEDOR ──
  // El front (buscador, home, categorías) manda el `_id` del usuario
  // logueado para que NO aparezcan sus propias publicaciones en el
  // catálogo. Se filtra en la DB (no en el front) para que `total`,
  // la paginación y las facetas queden coherentes al excluir productos.
  // Es opcional: si no viene, se comporta como siempre.
  if (
    excludeSellerId &&
    mongoose.Types.ObjectId.isValid(String(excludeSellerId)) &&
    String(excludeSellerId).length === 24
  ) {
    // Si además se pidió un `sellerId` y coincide, no hay nada que mostrar.
    if (sellerId && String(sellerId) === String(excludeSellerId)) {
      return {
        products: [],
        total: 0,
        hasMore: false,
        filters: { categories: [], subCategories: [], brands: [] },
      };
    }
    query.seller = { $ne: excludeSellerId };
  }

  // Configuración de ordenamiento por defecto (Del más nuevo al más viejo)
  let sortOptions = { createdAt: -1 };

  // --- MANEJO DE CASOS ESPECIALES DE CAROUSELS GLOBALES ---
  let isSpecialSection = false;
  let isRandom = false; // 🔥 Flag para activar el mezclado aleatorio al final

  if (category) {
    const lowerCategory = category.toLowerCase().trim();

    if (lowerCategory === 'recently-added' || lowerCategory === 'undefined') {
      // Recién agregados: NO mostramos productos usados. Queremos que lo
      // primero que ve el usuario sean productos nuevos. Los usados quedan
      // accesibles por búsqueda (y más adelante, carousel/página exclusiva).
      // Usamos $ne (en vez de 'new') para no excluir productos viejos con
      // `condition` vacío/ausente: sólo filtramos los explícitamente "used".
      query.condition = { $ne: 'used' };
      sortOptions = { createdAt: -1 };
      // ── POR QUÉ ALEATORIO (2026-12) ──
      // Antes esto devolvía SOLO los N más recientes y el front los barajaba.
      // Problema: una carga masiva (ej. importar TODO un catálogo de proveedor
      // como Elit) deja el tope de la lista lleno de productos casi idénticos
      // (todos los water coolers, todas las mismas notebooks...), así que el
      // carrusel "Novedades" abundaba en publicaciones repetidas: barajar un
      // pool homogéneo sigue dando un resultado homogéneo.
      //
      // Con `isRandom = true` el pool pasa a ser los N más recientes Y se
      // baraja (Fisher-Yates en el bloque `if (isRandom)` de abajo). Eso da
      // variedad de categorías sin perder el "son los últimos" — y el tamaño
      // del pool se controla con `poolSize` (ver abajo).
      //
      // ── VENTANA DE DÍAS (2026-12) ──
      // Barajar SOLO "los últimos N" no alcanza cuando una carga masiva
      // (import de proveedor) deja 300 water coolers cargados el mismo día:
      // el carrusel queda monotemático igual (la mayoría del pool es del
      // mismo rubro). Ahora el pool son los productos agregados en los
      // últimos N días: al abarcar varias tandas de carga, entran más
      // categorías. Si en la ventana hay pocos productos, se sigue usando
      // el (pequeño) total disponible: no queda vacío.
      // Se puede afinar por env sin tocar código.
      const RECENT_WINDOW_DAYS = Math.max(
        1,
        parseInt(process.env.RECENTLY_ADDED_WINDOW_DAYS || "30", 10) || 30,
      );
      query.createdAt = {
        $gte: new Date(Date.now() - RECENT_WINDOW_DAYS * 24 * 3600 * 1000),
      };
      isRandom = true;
      isSpecialSection = true;

    } else if (lowerCategory === 'used') {
      // ── USADOS (carrusel del Home) ──
      // Productos usados o refurbished (ver enum de `condition` en el
      // modelo). Sección transversal: NO filtra por categoría.
      // `isRandom` + sortOptions={} → trae un pool rápido y se baraja, igual
      // que "ofertas"/"social-selling". Mismo patrón: si todavía no hay
      // usados el carrusel se auto-oculta (`return null` en el front).
      query.condition = { $in: ['used', 'refurbished'] };
      sortOptions = {};
      isRandom = true;
      isSpecialSection = true;
    } else if (lowerCategory === 'offers') {
      // Caso Ofertas: Filtramos usando la estructura real de tu modelo sale
      query["sale.active"] = true;
      query["sale.price"] = { $gt: 0 };

      query.$or = [
        { "sale.expiresAt": { $exists: false } },
        { "sale.expiresAt": { $eq: null } },
        { "sale.expiresAt": { $gt: new Date() } }
      ];

      // 🔥 En lugar de ordenar por fecha, anulamos sortOptions para que Mongo traiga los primeros 50 que encuentre rápido
      sortOptions = {};
      isRandom = true; // 🔥 Activamos la aleatoriedad
      isSpecialSection = true;
    } else if (lowerCategory === 'social-selling') {
      // Caso Compra en Grupo (Social Selling): productos de pago que tienen
      // habilitada la compra grupal (tiers de precio), sin importar si hay
      // pools activos. Sección especial: NO aplica filtro de categoría.
      query["socialSelling.enabled"] = true;
      query.listingType = "product"; // los clasificados no tienen pools

      // 🔥 Igual que "ofertas": barajamos para que cada carga del carousel
      // muestre una selección distinta de productos con compra en grupo.
      // Anulamos sortOptions para que Mongo traiga rápido y no ordenemos por
      // fecha (el orden final lo define el shuffle Fisher-Yates de abajo).
      sortOptions = {};
      isRandom = true;
      isSpecialSection = true;
    } else if (lowerCategory === 'referral') {
      // Caso Programa de Referidos: productos que ofrecen reintegro por
      // compartir. Sección especial: NO aplica filtro de categoría (vista
      // transversal).
      //
      // NOTA: filtramos sólo por `referral.enabled = true`. NO exigimos
      // `percent > 0` porque hay productos viejos que quedaron con enabled
      // pero percent 0 (cuando aún no existía el input del %), y queremos
      // que igual aparezcan. `enabled` ya es la intención explícita del
      // vendedor. Tampoco forzamos `listingType` porque documentos viejos
      // podrían no tenerlo seteado explícitamente; excluimos los clasificados
      // sólo si el campo está presente.
      query["referral.enabled"] = true;
      query.listingType = { $ne: "classified" };

      sortOptions = { createdAt: -1 };
      isSpecialSection = true;
    }
  }

  // --- 1. Construcción de la Query de Búsqueda de Texto ---
  // Búsqueda ACCENT-INSENSITIVE: el patrón de cada término tolera acentos,
  // así "bujia" matchea "Bujía", "BUJIA", "Bujia", etc. Funciona directo
  // sobre los campos crudos, sin campos extra ni migraciones.
  if (search) {
    const term = search.trim().toLowerCase();

    if (term) {
      const rx = accentInsensitivePattern(term);

      query.$or = [
        { subCategory: { $regex: `^${rx}$`, $options: 'i' } },
        { name: { $regex: rx, $options: 'i' } },
        { brand: { $regex: rx, $options: 'i' } },
        { category: { $regex: rx, $options: 'i' } }
      ];

      if (term.length > 5) {
        const root = accentInsensitivePattern(term.substring(0, term.length - 2));
        query.$or.push({ name: { $regex: root, $options: 'i' } });
      }
    }
  }

  // ── FILTRO POR NOMBRE (nameIn) ─────────────────────────────────────
  // Carruseles TEMÁTICOS que no coinciden con una categoría exacta: p.ej.
  // "Placas de Video y Motherboards" — las placas y las mothers viven en
  // `computacion/componentes-de-pc`, mezcladas con water coolers, gabinetes,
  // etc. Antes ese carrusel usaba `/search?q=placa de video`, que:
  //   (a) aplica el matcher difuso de búsqueda (accent-insensitive + raíz),
  //   (b) NO restringe a la categoría → trae cualquier cosa con "placa".
  // `nameIn` es una lista de términos (separados por coma) y deja SOLO los
  // productos cuyo `name` contenga ALGUNO (regex case-insensitive escapado).
  // Se combina con category/subCategory vía AND, igual que el resto.
  // Uso: /api/product/products?category=computacion&nameIn=placa%20de%20video,motherboard
  const nameTerms = String(nameIn || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (nameTerms.length > 0) {
    const nameRegexes = nameTerms.map(
      (t) =>
        new RegExp(
          t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"),
          "i",
        ),
    );
    // $or de `name`: cada término es una condición independiente. Si el
    // caller además mandó `search` (que ya puso un $or), se combinan con
    // $and para no pisar el $or anterior.
    const nameCond = { $or: nameRegexes.map((rx) => ({ name: { $regex: rx } })) };
    if (query.$or) {
      query.$and = [...(query.$and || []), nameCond];
    } else {
      query.$or = nameCond.$or;
    }
  }

  // --- 2. Aplicar filtros de Categorías Comunes (Solo si NO es sección especial) ---
  if (category && !isSpecialSection) {
    const mapping = NERO_CATEGORY_MAP[category.toLowerCase()];

    if (mapping) {
      if (typeof mapping === 'object') {
        query.category = mapping.cat;
        query.subCategory = mapping.sub;
      } else {
        query.category = mapping;
      }
    } else {
      query.category = category.toLowerCase();
    }
  }

  // Si el front manda subCategory explícitamente, ésta siempre manda
  if (subCategory) {
    query.subCategory = subCategory.toLowerCase();
  }
  if (brand) query.brand = brand;

  // ── FILTRO: SOLO ENVÍO GRATIS ──────────────────────────────────────
  // El toggle del sidebar manda `freeShipping=true` (al apagarlo no manda
  // nada, porque el front borra los params falsy/undefined).
  // ⚠️ El campo del modelo es `shipping.free` (NO un `freeShipping` de raíz:
  // ese era el shape viejo / del mock). Si no traducimos acá, el filtro se
  // ignora en silencio y el backend devuelve TODO — el bug reportado.
  // Aceptamos "true"/"1" por los distintos callers.
  if (
    freeShipping === true ||
    freeShipping === "true" ||
    freeShipping === "1"
  ) {
    query["shipping.free"] = true;
  }

  // Filtros de precio tradicionales
  if (minPrice || maxPrice) {
    query.price = query.price || {};
    if (minPrice) query.price.$gte = Number(minPrice);
    if (maxPrice) query.price.$lte = Number(maxPrice);
  }

  // ── Lógica de ordenamiento manual del front (select "Ordenar por") ──
  // ⚠️ Se aplica DESPUÉS del bloque de secciones especiales a propósito: si no,
  // "recently-added" pisaba `price_asc` y ordenaba por fecha sin avisar.
  //
  // El orden se resuelve en MONGO (no en el front) porque recién así la
  // paginación con "Cargar más" es correcta: ordenar la página ya recortada
  // daría "los 48 más baratos de los últimos 48".
  //
  // En los criterios "por popularidad/calidad" agrego `createdAt: -1` como
  // desempate: sin él, miles de productos con `sold: 0` (o `rating: 0`)
  // quedarían en un orden arbitrario e inestable entre requests.
  //
  // "relevance" NO se resuelve acá: el backend devuelve por fecha y el front
  // reordena por score textual (ver SearchResults.jsx). Con un `sort`
  // desconocido simplemente se ignora y queda el orden por defecto.
  if (sort) {
    if (sort === 'price_asc') sortOptions = { price: 1 };
    if (sort === 'price_desc') sortOptions = { price: -1 };
    if (sort === 'newest') sortOptions = { createdAt: -1 };
    if (sort === 'sold_desc') sortOptions = { sold: -1, createdAt: -1 };
    if (sort === 'rating_desc') sortOptions = { rating: -1, createdAt: -1 };
  }

  // --- 3. Ejecutar la Query con el orden dinámico ---
  // ── PAGINACIÓN SERVER-SIDE ──────────────────────────────────────────
  // ANTES traíamos TODOS los documentos que matcheaban + populate y recién
  // al final recortábamos en memoria (`products.slice`). Con el catálogo
  // actual (~9.700 productos) y la sección "recently-added", eso tardaba
  // ~160s → la request quedaba colgada y el carrusel no cargaba nunca.
  //
  // AHORA paginamos EN LA BASE DE DATOS:
  //   - Secciones NORMALES con `limit`  → skip/limit/sort en Mongo + count.
  //   - Secciones ALEATORIAS (ofertas, social-selling) → no se puede paginar
  //     por fecha; pedimos un POOL acotado y barajamos en memoria.
  //   - Sin `limit` (carousels/categorías) → tope de seguridad para no colgar.
  const hasLimit = limit !== undefined && limit !== null && limit !== '';
  const perPage = hasLimit ? Math.max(1, parseInt(limit, 10) || 20) : 0;
  const parsedPage = parseInt(page, 10);
  const currentPage = Number.isNaN(parsedPage) || parsedPage < 1 ? 1 : parsedPage;
  const startIndex = hasLimit ? (currentPage - 1) * perPage : 0;

  // Tope de seguridad para NO colgar la API con catálogos gigantes:
  //   - Con `limit`  → devolvemos solo la página pedida (perPage).
  //   - Sin `limit`  → listados "completos" (CategoryResults, etc.). Estos
  //     pueden superar 9k productos en una sola categoría, así que:
  //       · si el total es chico (≤ 300) devolvemos TODO (comportamiento
  //         legacy intacto para categorías normales).
  //       · si es grande, devolvemos hasta 300 + `hasMore: true` para que el
  //         front sepa que debe paginar (evita el timeout de 160s de antes).
  const HARD_CAP_NO_LIMIT = 300;
  const cap = hasLimit ? perPage : HARD_CAP_NO_LIMIT;
  // Sin limit no necesitamos los campos pesados ni el populate cargado.
  const lightProjection = hasLimit ? {} : { description: 0, specifications: 0 };

  const buildBaseQuery = () => {
    const q = Product.find(query, lightProjection);
    if (Object.keys(sortOptions).length > 0) q.sort(sortOptions);
    return q;
  };

  let products;
  let total;

  if (isRandom) {
    // Aleatorio: no hay orden estable para paginar. Traemos un pool acotado
    // (cap * 5, máx 200) para tener variedad al barajar, y paginamos sobre
    // ese pool. No es paginación "Real" pero estas secciones son carousels
    // cortos, no listados navegables.
    //
    // Excepción "recently-added": el pool ES "los últimos N agregados", no
    // "los primeros N de un orden arbitrario". El tope se agranda a 300 para
    // que una carga masiva de ~400 productos parecidos no tape todo el
    // carrusel: barajar 300 recientes mezcla bastante más que barajar 20.
    // (300 y no 200 para no repetir el timeout de ~160s documentado arriba.)
    const isRecentlyAdded =
      String(category || '').toLowerCase().trim() === 'recently-added';
    const poolSize = isRecentlyAdded ? 300 : Math.min(200, cap * 5);
    let pool = await buildBaseQuery().limit(poolSize).lean();

    // ── FALLBACK DE LA VENTANA DE DÍAS ──
    // La ventana de días (ver arriba) acota el pool para MULTIPLICAR las
    // categorías. Pero si en ese plazo hay muy pocos productos (p.ej. recién
    // arrancamos y lo último cargado es de hace 45 días), el carrusel no
    // debe quedar vacío NI mostrar 2 productos. En ese caso volvemos al
    // criterio histórico: los N más recientes SIN ventana.
    // Umbral chico (12 = lo que entra en una vista del carrusel): si la
    // ventana no alcanza para llenarlo, no vale la pena castear por variedad.
    if (isRecentlyAdded && pool.length < 12) {
      const { createdAt: _drop, ...noWindowQuery } = query;
      const fallback = Product.find(noWindowQuery, lightProjection);
      if (Object.keys(sortOptions).length > 0) fallback.sort(sortOptions);
      pool = await fallback.limit(poolSize).lean();
    }
    // 🔥 Fisher-Yates sobre el pool.
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    // Populate manual del seller solo de los elegidos (barato).
    products = await Product.populate(pool, {
      path: 'seller',
      select: 'username name shop isVerified verificationLevel walletAddress accountStatus',
    });
  } else {
    // Orden estable: paginamos en Mongo. Traemos SOLO la página + total.
    // Siempre calculamos el total (barato con índice) para saber si hay más
    // allá del cap de seguridad, incluso cuando no vino `limit`.
    const [pageDocs, count] = await Promise.all([
      buildBaseQuery().skip(startIndex).limit(cap).lean(),
      Product.countDocuments(query),
    ]);
    products = await Product.populate(pageDocs, {
      path: 'seller',
      select: 'username name shop isVerified verificationLevel walletAddress accountStatus',
    });
    total = count;
  }

  // 🔒 OCULTAR PRODUCTOS DE PAGO DE VENDEDORES SIN WALLET: el escrow/colateral
  // necesita la wallet del vendedor. Los clasificados no usan escrow.
  products = products.filter(
    (p) => p.listingType !== "product" || (p.seller && p.seller.walletAddress),
  );

  // 🔒 OCULTAR PRODUCTOS DE CUENTAS NO ACTIVAS O DE TIENDAS NO HABILITADAS.
  // Ver `sellerCanSellPublicly`: exige (a) cuenta "active", (b) shop.active
  // (onboarding hecho) y (c) shop.approved (habilitado por un admin). Si el
  // vendedor no existe → seller null → oculto. Incluye a los clasificados:
  // un vendedor suspendido o con la tienda desactivada no debe aparecer.
  products = products.filter((p) => p.seller && sellerCanSellPublicly(p.seller));

  // ── Facetas ──
  // Sin `limit` (listados con filtros) calculamos las facetas reales con
  // distinct (barato, no trae documentos). Con `limit` (carousels) las
  // facetas no se usan; devolvemos las de la página para no escanear todo.
  let availableFilters;
  if (!hasLimit && !isRandom) {
    const [cats, subs, brands] = await Promise.all([
      Product.distinct('category', query),
      Product.distinct('subCategory', query),
      Product.distinct('brand', query),
    ]);
    availableFilters = {
      categories: cats.filter(Boolean),
      subCategories: subs.filter(Boolean),
      brands: brands.filter(Boolean),
    };
  } else {
    availableFilters = {
      categories: [...new Set(products.map(p => p.category))].filter(Boolean),
      subCategories: [...new Set(products.map(p => p.subCategory))].filter(Boolean),
      brands: [...new Set(products.map(p => p.brand))].filter(Boolean),
    };
  }

  // `total` real (count de la DB). `hasMore`: hay más por debajo del cap.
  const totalForResponse = total != null ? total : products.length;
  const hasMore = startIndex + products.length < totalForResponse;

  return {
    // ═══ NIVEL DE VERIFICACIÓN DEL VENDEDOR (badge azul/dorado) ═══
    // El catálogo necesita el color del check, pero `Product.sellerIsVerified`
    // es un SNAPSHOT booleano que se desactualiza cuando cambia el vendedor.
    // Lo DERIVAMOS en tiempo real desde el `User` ya populado (traemos
    // `verificationLevel` + `isVerified` en el `select` de arriba).
    //
    // Regla: si el populate trajo el usuario, manda su `verificationLevel`
    // (fuente de verdad). Si el producto viejo no quedó populado, caemos al
    // snapshot `sellerIsVerified` → "blue" (nunca "gold", que es explícito).
    //
    // El front usa `sellerVerificationLevel` para pintar el check; el campo
    // `sellerIsVerified` se deja intacto para no romper componentes viejos.
    products: (products || []).map((p) => {
      const sellerObj = p.seller && typeof p.seller === "object" ? p.seller : null;
      const level =
        sellerObj?.verificationLevel ||
        (sellerObj?.isVerified || p.sellerIsVerified ? "blue" : "none");
      return {
        ...p,
        sellerVerificationLevel: level,
      };
    }),
    total: totalForResponse,
    hasMore,
    filters: availableFilters,
  };
}
