import Product from "../models/Product.js";
import User from "../models/User.js";
import mongoose from "mongoose";
import Pool from "../models/Pool.js";
import { buildProductSlug, accentInsensitivePattern } from "../utils/slugify.js";
import {
  resolveProductReferral,
  getReferralConfig,
} from "../services/referralService.js";
import { notifyAdmin, escapeTelegramHtml as tgEsc } from "../services/telegramService.js";
// DESTACADOS: la curaduria vive en Mongo (SiteConfig) y la logica en el
// service, que comparten este endpoint publico y el panel de admin.
import { getFeaturedProducts } from "../services/featuredService.js";

// Acepta un id (ObjectId) o un slug SEO. Devuelve el filtro de búsqueda
// adecuado para Mongo. Los slugs siempre contienen guiones y letras, por lo
// que se distinguen trivialmente de un ObjectId de 24 hex.
const buildProductLookup = (idOrSlug = "") => {
  const value = String(idOrSlug).trim();
  if (mongoose.Types.ObjectId.isValid(value) && value.length === 24) {
    return { _id: value };
  }
  return { slug: value };
};

export const createProduct = async (req, res) => {
  try {
    const userId = req.user._id;
    console.log("req.user:", req.user);
        const {
          name,
          price,
          currency,
          sale,
          stock,
          images,
          description,
          category,
          subCategory,
          brand,


                    sku,
          condition,
          warranty,
          shipping,
                    listingType,
          specifications,
                    location,
          socialSelling,
          referral,
          providerRef,
          payment,
        } = req.body;

    console.log("req.body", req.body);

    // 1. Obtenemos el DID que inyectó tu middleware de Privy
    // const privyDid = req.user.did;


    // 2. Buscamos al usuario en nuestra DB por su DID de Privy
    // Es vital para obtener el _id de objeto de Mongo
    // const user = await User.findOne({ privyDid: privyDid });
    // 2. Buscamos la data extendida del usuario (incluyendo location)
  // 1. Buscamos el username en la BD (Query rápido por ID)
        const userProfile = await User.findById(userId).select('username shop isVerified addresses');
    console.log("userProfile", userProfile)
    if (!userProfile) {
      return res.status(404).json({ message: "Usuario no encontrado" });
    }

    // ── UBICACIÓN POR DEFECTO ──
    // El formulario de publicación no envía `location`, así que si llega vacío
    // tomamos la ubicación del vendedor para poder mostrar "Ciudad, Provincia"
    // (ej: "Rosario, Santa Fe") en el detalle y en las tarjetas.
    // Prioridad: lo que venga en el body → shop.location (despacho) →
    // dirección por defecto → primera dirección cargada.
    const shopLocation = userProfile?.shop?.location || {};
    const defaultAddress =
      userProfile?.addresses?.find((a) => a.isDefault) ||
      userProfile?.addresses?.[0] ||
      {};
    const finalLocation = {
      city: location?.city || shopLocation.city || defaultAddress.city || "",
      province:
        location?.province ||
        location?.state ||
        shopLocation.province ||
        defaultAddress.province ||
        "",
    };
  // Definimos las categorías que NO requieren marca
const categoriesWithoutBrand = ['inmuebles', 'servicios'];

// 1. Validaciones de Existencia
// Verificamos si la categoría actual requiere marca
const needsBrand = !categoriesWithoutBrand.includes(category);

if (!name || !price || !category || !description || (needsBrand && !brand)) {
  return res.status(400).json({
    success: false,
    message: needsBrand 
      ? "Todos los campos obligatorios deben estar presentes."
      : "Nombre, precio, categoría y descripción son obligatorios.",
  });
}

    // 2. Validación de Imágenes (Mínimo 1)
    if (!Array.isArray(images) || images.length === 0) {
      return res.status(400).json({
        success: false,
        message: "El producto debe tener al menos una imagen.",
      });
    }

    // 3. Validación de Negativos (Seguridad Crítica)
    if (Number(price) <= 0) {
      return res.status(400).json({
        success: false,
        message: "El precio debe ser un número mayor a cero.",
      });
    }

    if (Number(stock) < 1) {
      return res.status(400).json({
        success: false,
        message: "El stock mínimo permitido es 1 unidad.",
      });
    }

    // 4. Validación de longitud de texto
    if (name.trim().length < 5) {
      return res.status(400).json({
        success: false,
        message: "El título es demasiado corto (mínimo 5 caracteres).",
      });
    }

    // --- VALIDACIONES DE LOGÍSTICA ---
    let finalShippingCost = 0;

    if (shipping.isDigital || shipping.free) {
      finalShippingCost = 0;
    } else {
      finalShippingCost = Number(shipping.cost) || 0;
    }

    let saleData = { active: false, price: 0 };
// definimos un estandar para shipping
    let finalShipping = {
  isDigital: false,
  free: false,
  cost: 0,
  dimensions: { weight: 0, height: 0, width: 0, length: 0 },
  shippingTime: "24h"
};
// Solo procesamos dimensiones si NO es un clasificado y si viene el objeto shipping
if (listingType !== 'classified' && shipping) {
    // ── MÉTODOS DE ENTREGA ──
  // homeDelivery: envío a domicilio. Default true.
  // pickup: retiro en local del vendedor ($0). Default false.
  // pickupLocationIds: sucursales elegidas (solo si pickup=true).
  // homeDeliveryMode: QUIÉN gestiona el envío a domicilio:
  //   "zipnova" (default) → cotización de la plataforma.
  //   "fixed"             → precio fijo propio (shipping.cost).
  //   "arrange"           → a convenir (Fase 2).
  const deliveryInput = shipping.delivery || {};
  const pickupEnabled = deliveryInput.pickup === true;
  const pickupLocationIds = pickupEnabled && Array.isArray(deliveryInput.pickupLocationIds)
    ? deliveryInput.pickupLocationIds.filter((id) => id)
    : [];
  // Normalizamos el modo al enum permitido (nunca guardamos un valor inválido).
  const ALLOWED_DELIVERY_MODES = ["zipnova", "fixed", "arrange"];
  const homeDeliveryMode = ALLOWED_DELIVERY_MODES.includes(deliveryInput.homeDeliveryMode)
    ? deliveryInput.homeDeliveryMode
    : "zipnova";

  finalShipping = {
    isDigital: !!shipping.isDigital,
    free: shipping.isDigital ? false : (shipping.free || false),
    cost: Number(shipping.cost) || 0,
    dimensions: {
      weight: Number(shipping.dimensions?.weight) || 0,
      height: Number(shipping.dimensions?.height) || 0,
      width: Number(shipping.dimensions?.width) || 0,
      length: Number(shipping.dimensions?.length) || 0,
    },
    shippingTime: shipping.shippingTime || "24h",
    // Un producto digital no tiene métodos de entrega físicos.
    delivery: {
      homeDelivery: shipping.isDigital ? false : (deliveryInput.homeDelivery !== false),
      pickup: shipping.isDigital ? false : pickupEnabled,
      pickupLocationIds,
      // Modo de cotización del envío a domicilio (persistirlo es CLAVE: sin
      // esto, el checkout y el detalle siempre caían a la cotización Zipnova).
      homeDeliveryMode,
    },
  };
}

    // VALIDACION DE PRECIO DE OFERTA

    if (sale.price && Number(sale.price) > 0) {
      if (Number(sale.price) >= Number(price)) {
        return res.status(400).json({
          success: false,
          message: "El precio de oferta debe ser menor al precio original.",
        });
      }
            saleData = {
        active: true,
        price: Number(sale.price),
      };
    }

    // --- SOCIAL SELLING (Compra en grupo / Pools) ---
    // Solo aplica a productos de pago (no clasificados). Es EXCLUYENTE con
    // el precio de oferta: si está habilitado, desactivamos sale.
    let socialSellingData = { enabled: false };
    const wantsSocialSelling =
      listingType !== "classified" && socialSelling?.enabled === true;

    if (wantsSocialSelling) {
      // Normalizamos los tiers: mapeamos cantidades 2..5 -> precio > 0.
      const rawTiers = socialSelling.tiers || {};
      const tiers = {};
      for (const buyers of [2, 3, 4, 5]) {
        const value = Number(rawTiers[buyers]);
        if (value > 0) tiers[buyers] = value;
      }

      // Si no completó los 4 tiers, lo tratamos como no habilitado.
      if (Object.keys(tiers).length === 4) {
        // Validación: precios decrecientes y menores al precio base.
        const prices = [tiers[2], tiers[3], tiers[4], tiers[5]];
        const isDecreasing = prices.every(
          (p, i) => i === 0 || prices[i - 1] > p,
        );

        if (!isDecreasing) {
          return res.status(400).json({
            success: false,
            message:
              "Los precios de compra en grupo deben disminuir al sumar compradores.",
          });
        }
        if (prices[0] >= Number(price)) {
          return res.status(400).json({
            success: false,
            message:
              "El precio de compra en grupo debe ser menor al precio base del producto.",
          });
        }

        socialSellingData = {
          enabled: true,
          durationHours: [24, 48, 72].includes(Number(socialSelling.durationHours))
            ? Number(socialSelling.durationHours)
            : 48,
          tiers,
        };

                // Excluyente: no puede haber oferta si hay compra en grupo.
        saleData = { active: false, price: 0 };
      }
    }

        // --- REFERIDOS (reintegros por compartir) ---
    // El vendedor ofrece un % de reintegro por producto. Solo aplica a
    // productos de pago (no clasificados). Validamos contra el tope global.
    const referralResult = await resolveProductReferral(referral, {
      listingType,
    });
    if (referralResult.error) {
      return res.status(400).json({
        success: false,
        message: referralResult.error,
      });
    }
    const referralData = {
      enabled: referralResult.enabled,
      percent: referralResult.percent,
    };

    // ── EXCLUSIÓN: Compra en Grupo ↔ Referidos ──
    // Son mecánicas mutuamente excluyentes (ambas compiten por el margen del
    // vendedor y complican el cálculo de fee/reward). El front ya lo bloquea,
    // pero acá lo validamos de nuevo (nunca confiar solo en el cliente) y
    // devolvemos un error EXPLÍCITO en vez de apagar una silenciosamente.
    if (socialSellingData.enabled && referralData.enabled) {
      return res.status(400).json({
        success: false,
        message:
          "La Compra en Grupo y el Programa de Referidos son excluyentes. Desactivá uno para continuar.",
      });
    }

    //  Creación del objeto sanitizado
    // --- CONSTRUCCIÓN DEL PRODUCTO ---
        const newProduct = new Product({
      name: name.trim(),
      description: description.trim(),
            price: Number(price),
      currency: currency,
      // SKU: código interno / de proveedor (opcional). Se prellena al importar.
      sku: (sku || "").trim(),
            category,
      subCategory: subCategory || "",
      condition: condition || "new",
      images,
      stock: Number(stock),
      // Precio de oferta (excluyente con compra en grupo; ver socialSellingData).
      sale: saleData,
      // ── SOCIAL SELLING (Compra en grupo / Pools) ──
      // Se calcula más arriba en `socialSellingData`. Sin esta asignación, el
      // flag `enabled` y los tiers se perdían al CREAR el producto (al editar
      // sí se guardaba porque updateProduct pasa el body completo).
            socialSelling: socialSellingData,
      // ── REFERIDOS (reintegros por compartir) ──
      // Se calcula más arriba en `referralData` (con tope global).
      referral: referralData,
            // Logística Centralizada
      shipping:finalShipping,
      specifications: specifications || [],
      // ── MÉTODOS DE PAGO ACEPTADOS POR EL VENDEDOR ──
      // acceptsTransfer (default true) / acceptsCrypto (default false).
      // Sin este mapeo, el flag de cripto se perdía al CREAR (en update sí
      // se guardaba porque updateProduct pasa el body completo).
            payment: {
        // Un producto publicado en USD NO puede cobrarse por transferencia
        // bancaria: el comprador transferiría ARS por el "número del dólar".
        // El unico medio valido para USD es cripto (USDC). Se fuerza aca, sin
        // confiar en el flag que mande el cliente.
        acceptsTransfer:
          String(currency || "").toUpperCase() === "USD"
            ? false
            : payment?.acceptsTransfer !== false,
        acceptsCrypto: payment?.acceptsCrypto === true,
      },
            seller: userId,
            sellerName: userProfile?.shop?.name || userProfile?.username,
      sellerIsVerified: userProfile?.isVerified || false,
            location: finalLocation,
      status: "active",
      listingType: listingType,
    });

    // ── TRAZABILIDAD CON PROVEEDOR (Elit, etc.) ──
    // Sólo lo guardamos si viene con un provider válido (productos importados).
    if (providerRef && providerRef.provider) {
      newProduct.providerRef = {
        provider: providerRef.provider,
        id: providerRef.id ?? null,
        codigo_producto: providerRef.codigo_producto || "",
        codigo_alfa: providerRef.codigo_alfa || "",
        costPvpArs: Number(providerRef.costPvpArs) || 0,
        lastSyncAt: new Date(),
      };
      // Fuente marcada como importada de proveedor.
      newProduct.source = "provider";
      newProduct.sourceUrl = providerRef.sourceUrl || "";
    }

        // Solo agregamos la propiedad brand si la categoría lo requiere
    if (!['inmuebles', 'servicios'].includes(category)) {
      newProduct.brand = brand.trim();
    }

    // SKU: código de producto propio o del proveedor (opcional).
    if (sku && String(sku).trim()) {
      newProduct.sku = String(sku).trim();
    }
    const savedProduct = await newProduct.save();

        // 4. Actualizamos el array de productos del vendedor
    await User.findByIdAndUpdate(userId, {
      $push: { products: savedProduct._id },
    });

    // ── Aviso al ADMIN por TELEGRAM: publicación pendiente de moderación ──
    // El producto nace en moderation.status="pending" y NO se ve en el catálogo
    // hasta que el admin lo apruebe, así que este aviso es el disparador del
    // flujo de moderación. No bloquea la respuesta (fire-and-forget).
    try {
      const seller = await User.findById(userId).select("username shop.name email");
      notifyAdmin("product_created", {
        header: "📝 <b>Publicación pendiente de aprobación</b>",
        lines: [
          `${tgEsc(savedProduct.name || "")}`,
          `Vendedor: ${tgEsc(seller?.shop?.name || seller?.username || seller?.email || "")}`,
          `Categoría: ${tgEsc(savedProduct.category || "—")} · ID: ${savedProduct._id}`,
        ],
        data: { productId: savedProduct._id },
      }).catch(() => {});
    } catch (notifyErr) {
      // El aviso nunca debe romper la publicación.
      console.warn("[Telegram] product_created:", notifyErr?.message);
    }


    res.status(201).json({
      success: true,
      message: "¡Producto publicado con éxito!",
      product: savedProduct,
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ success: false, message: "Error al crear el producto en la DB" });
  }
};

export const getMyProducts = async (req, res) => {
  try {
    // El `_id` de Mongo lo inyecta `attachUser` (que resuelve por supabaseId). Es el identificador estable que guardamos en Product.seller.
    const userId = req.user._id;

    // ── PAGINACIÓN + BÚSQUEDA SERVER-SIDE ──────────────────────────────
    // Un vendedor puede tener miles de publicaciones (ej. import masivo de
    // un proveedor). Traerlas todas de una cuelga la request (payload
    // gigante + serialización). Por eso paginamos en el server:
    //   ?page=1&limit=100&search=term
    // Si `limit` no viene, mantenemos compatibilidad devolviendo TODO
    // (pero limitamos a un tope de seguridad para no colgar la API).
    const { page, limit, search } = req.query;

    const hasPagination = limit !== undefined && limit !== null && limit !== "";
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    // Tope duro: evita que un limit absurdo (o la ausencia de limit) vuelva a
    // traer 9k documentos de una. 100 por defecto, 200 como máximo.
    const perPage = hasPagination
      ? Math.min(200, Math.max(1, parseInt(limit, 10) || 100))
      : 200;

        // Filtro base: productos del vendedor no eliminados.
    // Usamos $in de los estados VÁLIDOS en vez de $ne:"deleted": es mucho más
    // selectivo para el índice { seller, status, createdAt } y evita que Mongo
    // recorra claves "abiertas" (el $ne es un rango sin borde).
    const VALID_STATUSES = ["active", "paused", "out_of_stock"];
    const query = {
      seller: userId,
      status: { $in: VALID_STATUSES },
    };

            // Búsqueda por nombre / categoría / marca / SKU (case-insensitive).
    // Escapamos el término para que un regex malicioso no rompa la query.
    const term = String(search || "").trim();
    if (term) {
      const safe = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rx = new RegExp(safe, "i");
      query.$or = [
        { name: rx },
        { category: rx },
        { subCategory: rx },
        { brand: rx },
        { sku: rx },
      ];
    }

        // Proyección LIGERA: el listado del panel NO necesita description ni
    // specs (son los campos más pesados). Traerlos multiplica el payload x N.
    // Excluimos description y specifications para que pese mucho menos.
    const projection = "-description -specifications";

    // NOTA: NO hacemos populate del seller. El panel muestra solo datos del
    // propio producto (el dueño es el usuario logueado). El populate costaba
    // ~800ms para 100 filas — innecesario acá. Si algún día se necesita, se
    // puede agregar un populate PUNTUAL sin afectar el listing.
    const [products, total] = await Promise.all([
      Product.find(query, projection)
        .sort({ createdAt: -1 })
        .skip((pageNum - 1) * perPage)
        .limit(perPage)
        .lean(),
      Product.countDocuments(query),
    ]);

    const totalPages = Math.ceil(total / perPage) || 1;

    res.status(200).json({
      success: true,
      count: products.length, // cuántos vienen en ESTA página
      total, // cuántos hay en total (con el filtro aplicado)
      page: pageNum,
      limit: perPage,
      totalPages,
      hasMore: pageNum < totalPages,
      products,
    });
  } catch (error) {
    console.error("Error en getMyProducts:", error);
    res
      .status(500)
      .json({ success: false, message: "Error al obtener tus productos" });
  }
};

export const toggleProductStatus = async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);
    console.log("Product:", product);
    if (!product)
      return res.status(404).json({ message: "Producto no encontrado" });

    // SEGURIDAD: Comparamos directamente con el ID que inyectó attachUser
    if (product.seller.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: "No tienes permiso" });
    }

    product.status = product.status === "active" ? "paused" : "active";
    await product.save();

    res.json({ success: true, status: product.status });
  } catch (error) {
    res.status(500).json({ message: "Error al cambiar estado" });
  }
};

// ELIMINAR (Lógico o Físico)
// Sugiero borrado lógico (cambiar status a 'deleted') para no romper el historial de ventas
export const deleteProduct = async (req, res) => {
  try {
    // ⛔ AUDITORÍA A1: el borrado NO filtraba por dueño. Cualquier usuario
    // logueado podía borrar la publicación de otro con solo conocer el id
    // (`findByIdAndUpdate(id, {status:"deleted"})`). Ahora el filtro incluye
    // `seller: req.user._id`: si el producto es de otro, no matchea y
    // devolvemos 404 (mismo mensaje que "no existe", para no filtrar ids).
    // Un admin puede borrar cualquiera (necesario para moderación).
    const isAdmin = req.user?.role === "admin";
    const filter = isAdmin
      ? { _id: req.params.id }
      : { _id: req.params.id, seller: req.user._id };

    const updated = await Product.findOneAndUpdate(filter, {
      status: "deleted",
    });
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Producto no encontrado." });
    }
    res.json({ success: true, message: "Producto eliminado" });
  } catch (error) {
    res.status(500).json({ message: "Error al eliminar" });
  }
};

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
const sellerCanSellPublicly = (seller) => {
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

// OBTENER PRODUCTOS POR CATEGORIA O GENERAL
export const getProducts = async (req, res) => {
  try {
                                                                const { search, category, subCategory, brand, minPrice, maxPrice, sort, sellerId, page, limit, excludeSellerId, freeShipping, nameIn } = req.query;
    // ── VISIBILIDAD PÚBLICA ──
    // Un producto se muestra solo si está ACTIVO (ciclo de venta) Y APROBADO
    // por el admin (moderación). El catálogo público NUNCA expone productos
    // pending/rejected. Los productos existentes sin campo `moderation` NO se
    // muestran (decisión deliberada: el catálogo arranca limpio desde 0).
    let query = { status: "active", "moderation.status": "approved" };
    console.log("req.query: ",req.query)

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
        return res.json({
          products: [],
          total: 0,
          hasMore: false,
          filters: { categories: [], subCategories: [], brands: [] },
        });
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

        res.json({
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
        });

  } catch (error) {
    res.status(500).json({ message: "Error", error: error.message || error });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORÍAS CON PRODUCTOS VISIBLES (para el menú de navegación)
// ═══════════════════════════════════════════════════════════════════════════
// Regla de producto: si NO hay productos de la categoría X, X no se muestra en
// el menú. No tiene sentido dejar navegar a una página que dice "todavía no hay
// productos". Por eso el menú se DERIVA de los productos existentes y no de una
// lista fija: cuando un vendedor publica la primera notebook, "Computación"
// aparece sola, sin tocar código.
//
// ⚠️ La visibilidad debe ser la MISMA que `getProducts`, o el menú miente:
//   status:"active" + moderation.status:"approved" (catálogo público)
//   + vendedor con cuenta activa y tienda habilitada (sellerCanSellPublicly)
//   + wallet en productos de pago (escrow) o clasificado.
// Si no replicáramos esa regla, aparecerían categorías cuyo click rebota a la
// pantalla de "Sin resultados".
//
// Devuelve SOLO slugs: los nombres legibles viven en el front
// (`data/allCategories.js`), que es donde se traducen a texto para mostrar.
export const getVisibleCategories = async (req, res) => {
  try {
    // ── PASO 1 (barato): qué categorías tienen productos "candidatos" ──
    // Usamos distinct: Mongo resuelve esto con índice, sin traer documentos
    // completos. Da un conjunto CHICO de categorías (≤32), así el paso 2
    // consulta poco en vez de recorrer todo el catálogo.
    const candidateCategories = (
      await Product.distinct("category", {
        status: "active",
        "moderation.status": "approved",
      })
    ).filter(Boolean);

    if (candidateCategories.length === 0) {
      return res.json({ success: true, categories: [] });
    }

    // ── PASO 2 (por categoría): ¿queda al menos 1 producto VISIBLE? ──
    // Necesitamos el seller populado para validar tienda/cuenta/wallet, y eso
    // no se puede hacer en un distinct (el filtro depende de campos del
    // vendedor). Traemos SOLO los campos mínimos y cortamos en cuanto
    // encontramos un producto visible por categoría: como el resultado final
    // es "esta categoría sí/no", no hace falta contar el resto.
    const visibleCategories = [];

    for (const category of candidateCategories) {
      const candidates = await Product.find(
        {
          category,
          status: "active",
          "moderation.status": "approved",
        },
        { listingType: 1, seller: 1 }, // proyección mínima
      )
        .populate({
          path: "seller",
          select: "shop accountStatus walletAddress",
        })
        .lean();

      const hasVisibleProduct = candidates.some((p) => {
        // Misma regla que getProducts (ver comentario arriba).
        if (!p.seller || !sellerCanSellPublicly(p.seller)) return false;
        if (p.listingType === "product" && !p.seller.walletAddress) return false;
        return true;
      });

      if (hasVisibleProduct) visibleCategories.push(category);
    }

    res.json({ success: true, categories: visibleCategories });
  } catch (error) {
    console.error("Error en getVisibleCategories:", error);
    res
      .status(500)
      .json({ success: false, message: "Error al obtener las categorías" });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// PRODUCTOS DESTACADOS (carousel del Home) — curaduria manual (Mongo)
// ═══════════════════════════════════════════════════════════════════════════
// Decisión de producto: el "destacado" NO es un campo del modelo. Es una lista
// de IDs elegida a mano desde el front (`config/featuredProducts.js`), sin
// tocar el flujo del vendedor ni el panel de admin. Cuando la monetización
// madure, este endpoint puede pasar a leer un flag `featured` en Product sin
// que el Home cambie: la interface de la respuesta es la misma.
//
// Recibe los IDs por query (`ids=a,b,c`) y devuelve los productos EN ESE ORDEN
// (el orden es la curaduría: lo primero de la lista sale primero en el carousel).
//
// ⚠️ Se aplica la MISMA visibilidad que getProducts: si un ID elegido a mano se
// despublica, se pausa o su vendedor pierde la tienda, simplemente no aparece.
// La curaduría no debe ser una puerta trasera para mostrar algo que ya no
// debería verse (una publicación eliminada daría 404 al hacer click).
export const getProductsByIds = async (req, res) => {
  try {
    // Dos formas de llamar al endpoint:
    //   - `?ids=a,b,c` -> curaduria explicita en el query (compatibilidad:
    //     el orden del query es el orden del carrusel).
    //   - sin `ids`    -> usa la lista guardada en Mongo (el caso NORMAL:
    //     el admin la maneja desde el panel).
    const raw = String(req.query.ids || "").trim();
    const ids = raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : null;

    // La logica (normalizacion, orden, visibilidad publica y badge del
    // vendedor) vive en el service: la comparte con el panel de admin.
    const products = await getFeaturedProducts(ids);

    res.json({ success: true, products });
  } catch (error) {
    console.error("Error en getProductsByIds:", error);
    res
      .status(500)
      .json({ success: false, message: "Error al obtener los destacados" });
  }
};

// Obtener un producto por ID o por slug SEO
export const getProductById = async (req, res) => {
  try {
    const { id } = req.params;
    console.log("GetproductbyId id/slug: ", id);

    // Resolvemos tanto por ObjectId (compatibilidad con links viejos)
    // como por el slug SEO (/producto/consola-gaming-rog-ally-20ky5u).
    const lookup = buildProductLookup(id);

        const product = await Product.findOne(lookup).populate(
      "seller",
      "username name shop isVerified verificationLevel shopName walletAddress accountStatus",
    ); // Traemos data del vendedor

        // Validamos que el producto exista, esté activo Y aprobado por moderación.
        // Un producto pending/rejected no es visible al público (mismo mensaje
        // genérico para no filtrar el motivo de moderación).
        // También ocultamos el producto si el vendedor NO está activo (cuenta
        // suspendida/desactivada/eliminada), si ya no existe, o si su TIENDA no está
        // habilitada para vender (ver `sellerCanSellPublicly`).
        if (
          !product ||
          product.status !== "active" ||
          product.moderation?.status !== "approved" ||
          !product.seller ||
          !sellerCanSellPublicly(product.seller)
        ) {
      return res.status(404).json({
        message: "Esta publicación ya no está disponible o ha sido pausada.",
      });
    }

    // 🔒 Un producto de pago (escrow) cuyo vendedor no tiene wallet Web3 NO
    // puede venderse: lo tratamos como no disponible para el comprador.
    if (product.listingType === "product" && !product.seller?.walletAddress) {
      return res.status(404).json({
        message: "Esta publicación no está disponible por el momento.",
      });
    }

    await Product.updateOne({ _id: product._id }, { $inc: { views: 1 } });

    // Opcional: Para que el frontend que hace la petición vea la visita actual reflejada de una,
    // le sumamos 1 manualmente al objeto en memoria antes de mandarlo.
    product.views = (product.views || 0) + 1;

    // ── UBICACIÓN FALLBACK PARA PRODUCTOS VIEJOS ──
    // Los productos publicados antes de que guardáramos la ubicación por
    // defecto pueden no tenerla. En ese caso, la completamos en la respuesta
    // con la ubicación de despacho del vendedor (shop.location) para mostrar
    // "Ciudad, Provincia" (ej: "Rosario, Santa Fe") sin migrar la base.
        if (!product.location?.city && product.seller?.shop?.location?.city) {
      product.location = {
        city: product.seller.shop.location.city,
        province: product.seller.shop.location.province || "",
      };
    }

    // ── REPARTO DEL REFERIDO (dato público de la config) ──
    // El comprador necesita saber CUÁNTO de su reintegro le corresponde a él
    // cuando llega por un enlace (?ref=). Ese reparto vive en la config global
    // (`ReferralConfig.referrerSharePercent`, ej. 75/25) y NO en el producto,
    // así que lo exponemos acá SOLO cuando el producto ofrece referido. Lo
    // devolvemos en el mismo lugar que `referral` para que el front lo use sin
    // un request extra. Es un número público (no hay secretos).
    if (product.referral?.enabled && product.referral?.percent > 0) {
      try {
        const config = await getReferralConfig();
        product.referral = {
          ...(typeof product.referral.toObject === "function"
            ? product.referral.toObject()
            : product.referral),
          referrerSharePercent: Number.isFinite(
            Number(config?.referrerSharePercent),
          )
            ? Number(config.referrerSharePercent)
            : 75,
          // Activa/desactiva global: si están apagados, el front NO debe
          // mostrar la caja de referidos aunque el producto la tenga prendida.
          programEnabled: config?.enabled !== false,
        };
      } catch (e) {
        console.error("[Referral] No se pudo leer la config global:", e.message);
      }
    }


    // ── GRUPOS ACTIVOS (SOCIAL SELLING) ──────────────────────────────
    // El front (SocialSellingBanner / SocialSellingSection) lee
    // `product.socialSelling.activePoolsCount` para avisar "hay N grupos
    // abiertos". Ese campo NUNCA existía en el backend, así que siempre
    // llegaba undefined → el banner mostraba 0 aunque hubiera grupos. Lo
    // computamos acá (un solo count, indexado por product+status) para no
    // forzar al front a un request extra por producto.
    //
    // Solo contamos grupos con al menos un member fondeado y aún abiertos:
    // los "open" sin fondeo no son visibles porque el Pool nace recién al
    // confirmarse el pago on-chain (ver materializeGroupBuyOrder).
    try {
      const now = new Date();
      const activePoolsCount = await Pool.countDocuments({
        product: product._id,
        status: "open",
        expiresAt: { $gt: now }, // ignora los vencidos (expiración lazy)
      });
      const socialSelling =
        typeof product.socialSelling?.toObject === "function"
          ? product.socialSelling.toObject()
          : product.socialSelling || {};
      product.socialSelling = { ...socialSelling, activePoolsCount };
    } catch (poolErr) {
      // Best-effort: si falla el conteo, el producto igual se devuelve.
      console.error("[Product] No se pudo contar pools activos:", poolErr.message);
      product.socialSelling = {
        ...(product.socialSelling || {}),
        activePoolsCount: 0,
      };
    }

        // ═══ NIVEL DE VERIFICACIÓN DEL VENDEDOR (badge azul/dorado) ═══
        // Igual que en `getProducts`: derivamos en tiempo real el color del check
        // desde el `User` ya populado (fuente de verdad `verificationLevel`), sin
        // confiar en el snapshot `sellerIsVerified`.
        //   - Si el seller vino populado: manda su `verificationLevel`; si no lo
        //     tiene (user viejo), `isVerified` → "blue".
        //   - Si no vino populado: caemos al snapshot → "blue" (nunca "gold").
        //
        // ⚠️ `product` acá es un DOCUMENTO de Mongoose (no lleva `.lean()`), y
        // asignarle una propiedad que NO está en el schema se descarta al
        // serializar: `res.json(product)` la dropea y el campo nunca llega al
        // front. Por eso convertimos a objeto plano ANTES de inyectar.
        const productObj =
          typeof product.toObject === "function" ? product.toObject() : product;
        const sellerIsObj =
          productObj.seller && typeof productObj.seller === "object";
        let verificationLevel = "none";
        if (sellerIsObj) {
          verificationLevel =
            productObj.seller.verificationLevel ||
            (productObj.seller.isVerified ? "blue" : "none");
        } else if (productObj.sellerIsVerified) {
          verificationLevel = "blue";
        }
        productObj.sellerVerificationLevel = verificationLevel;

        res.json(productObj);
  } catch (error) {
    console.error("Error en getProductById:", error);
    res.status(500).json({ message: "Error al obtener el producto" });
  }
};

// EDITAR PRODUCTO 

export const updateProduct = async (req, res) => {
  console.log("en update product")
  try {
        const { id } = req.params;

    // ⛔ AUDITORÍA A2: MASS ASSIGNMENT al editar.
    // Antes se pasaba `req.body` ENTERO a `findByIdAndUpdate`, quitando solo
    // `slug` y `moderation` (clave plana). Como Mongo/Mongoose aceptan claves
    // con punto, un vendedor podía mandar `{"moderation.status":"approved"}` y
    // AUTO-APROBARSE la publicación, o reescribir `sellerIsVerified`, `rating`,
    // `sold`, `views`, `seller` (dueño) y precios arbitrarios.
    //
    // Ahora: (a) rechazamos claves con "." o que empiecen con "$" (path
    // traversal / operadores de Mongo) y (b) dejamos pasar solo los campos de
    // negocio editables por el vendedor. Lo que no esté permitido se descarta
    // en silencio, y el resto del handler (referral, shipping, slug, moderación)
    // trabaja sobre este objeto YA filtrado: nada de lo que el cliente mande
    // puede tocar moderación, dueño, métricas ni verificación.
    const EDITABLE_FIELDS = new Set([
      "name", "description", "price", "currency", "category", "subCategory",
      "subcategory", "condition", "brand", "model", "listingType", "images",
      "stock", "sku", "specifications", "location", "shipping", "payment",
      "sale", "socialSelling", "referral", "providerRef",
    ]);

    const hasUnsafeKey = (obj) => {
      if (!obj || typeof obj !== "object") return false;
      if (Array.isArray(obj)) return obj.some(hasUnsafeKey);
      return Object.keys(obj).some((k) => {
        if (k.includes(".") || k.startsWith("$")) return true;
        return hasUnsafeKey(obj[k]);
      });
    };

    if (hasUnsafeKey(req.body)) {
      return res.status(400).json({
        success: false,
        message: "La actualización contiene campos no permitidos.",
      });
    }

    const updateData = {};
    for (const key of Object.keys(req.body || {})) {
      if (EDITABLE_FIELDS.has(key)) updateData[key] = req.body[key];
    }

    // 1. Buscamos el producto
    const product = await Product.findById(id);
    if (!product) {
      return res.status(404).json({ success: false, message: "Producto no encontrado." });
    }

    // 2. Control de Seguridad: ¿El que edita es el dueño de la publicación?
    // req.user._id viene de tu middleware de autenticación
    if (product.seller.toString() !== req.user._id.toString()) {
      return res.status(403).json({ 
        success: false, 
        message: "No tenés permisos para editar este producto." 
      });
    }

    // ⛔ AUDITORÍA A2 (defensa en profundidad): el dueño NUNCA debería poder
    // reasignar el producto a otro usuario. Ya está fuera de EDITABLE_FIELDS,
    // pero dejamos el chequeo explícito por si alguien lo re-agrega.
    if (
      req.body?.seller !== undefined &&
      String(req.body.seller) !== String(product.seller)
    ) {
      return res.status(403).json({
        success: false,
        message: "No puedes reasignar la publicacion a otro usuario.",
      });
    }

        // 3. Actualizamos en MongoDB
        // { new: true } devuelve el producto ya modificado; runValidators aplica los checks del esquema
        // findByIdAndUpdate NO dispara el hook pre-save, así que:
        //   - Nunca dejamos que el cliente setee/corrompa el slug (lo quitamos).
        //   - Si cambió el nombre, lo regeneramos (mantiene SEO alineado y la
        //     unicidad vía el sufijo derivado del _id).
                                delete updateData.slug;
                if (typeof updateData.name === "string" && updateData.name.trim() !== product.name) {
                  updateData.slug = buildProductSlug(updateData.name.trim(), product._id);
                }

        // ── REFERIDOS (reintegros por compartir) ──
        // Si viene `referral` en el body, lo validamos/normalizamos contra el
        // tope global antes de guardar. Usamos el listingType del producto
        // existente (no confiamos en que el cliente lo mande bien).
        if (updateData.referral !== undefined) {
          const referralResult = await resolveProductReferral(updateData.referral, {
            listingType: updateData.listingType || product.listingType,
          });
          if (referralResult.error) {
            return res.status(400).json({
              success: false,
              message: referralResult.error,
            });
          }
                    updateData.referral = {
            enabled: referralResult.enabled,
            percent: referralResult.percent,
          };
        }

        // ── EXCLUSIÓN: Compra en Grupo ↔ Referidos (al EDITAR) ──
        // Comparamos el estado RESULTANTE (lo que quedaría guardado): tomamos
        // el valor nuevo si viene en el body, o el actual del producto si no.
        // Así detectamos la combinación aunque solo editen uno de los dos.
        const resultingSocialSelling =
          updateData.socialSelling !== undefined
            ? updateData.socialSelling
            : product.socialSelling;
        const resultingReferral =
          updateData.referral !== undefined
            ? updateData.referral
            : product.referral;

                if (resultingSocialSelling?.enabled && resultingReferral?.enabled) {
          return res.status(400).json({
            success: false,
            message:
              "La Compra en Grupo y el Programa de Referidos son excluyentes. Desactivá uno para continuar.",
          });
        }

        // ── NORMALIZACIÓN DEL MODO DE ENVÍO A DOMICILIO (AL EDITAR) ──
        // El modo (`homeDeliveryMode`) define QUIÉN gestiona el envío a
        // domicilio. Como el checkout y el detalle dependen de este campo para
        // decidir entre cotizar con Zipnova o usar un precio fijo, lo
        // normalizamos al enum permitido (y a "zipnova" si llega vacío/ inválido)
        // para que NUNCA quede un valor ausente que arrastre un default
        // inesperado. Solo tocamos `delivery` si el cliente mandó `shipping`.
        // ── MÉTODOS DE PAGO (AL EDITAR) ──
        // Misma regla que al CREAR: un producto en USD no puede cobrarse por
        // transferencia bancaria (el comprador transferiría ARS por el número
        // del dólar). Recomponemos el `payment` resultante: si el producto
        // queda en USD, forzamos acceptsTransfer=false.
        const resultingCurrency = updateData.currency ?? product.currency;
        if (
          String(resultingCurrency || "").toUpperCase() === "USD" ||
          updateData.payment !== undefined
        ) {
          const incomingPayment = updateData.payment || {};
          const currentPayment = product.payment || {};
          const isUsdProduct =
            String(resultingCurrency || "").toUpperCase() === "USD";
          updateData.payment = {
            acceptsTransfer: isUsdProduct
              ? false
              : incomingPayment.acceptsTransfer !== undefined
                ? incomingPayment.acceptsTransfer !== false
                : currentPayment.acceptsTransfer !== false,
            acceptsCrypto:
              incomingPayment.acceptsCrypto !== undefined
                ? incomingPayment.acceptsCrypto === true
                : currentPayment.acceptsCrypto === true,
          };
        }

        if (updateData.shipping && typeof updateData.shipping === "object") {
          const ALLOWED_DELIVERY_MODES = ["zipnova", "fixed", "arrange"];
          const deliveryInput = updateData.shipping.delivery || {};
          const homeDeliveryMode = ALLOWED_DELIVERY_MODES.includes(
            deliveryInput.homeDeliveryMode,
          )
            ? deliveryInput.homeDeliveryMode
            : "zipnova";
          updateData.shipping.delivery = {
            ...deliveryInput,
            homeDeliveryMode,
          };
        }

                // ── RE-ABRIR REVISIÓN AL EDITAR ──
        // Si el producto ya estaba APROBADO y el vendedor lo edita, vuelve a
        // "pending": la aprobación previa deja de ser válida porque el
        // contenido cambió. Así la aprobación del admin significa algo real
                // (se revisó ESTA versión) y se evita aprobar algo y luego verlo
        // modificado. EDITAR un rejected tambien lo devuelve a "pending": el
        // vendedor corrigio lo observado y debe revisarse de nuevo (ver abajo).
        // NO permitimos que el cliente setee/override de la moderación.
                delete updateData.moderation;
                // true si esta edicion devuelve el producto a la cola de moderacion.
        // Es el disparador del aviso a Telegram de mas abajo.
        // ⚠️ TAMBIEN aplica a los REJECTED: si el vendedor corrige lo que le
        // observaron, la publicacion debe volver a revisarse. Antes quedo
        // en "rejected" para siempre y el admin no se enteraba (ni Telegram):
        // el vendedor no tenia forma de recuperar el producto.
        const reopenedModeration = ["approved", "rejected"].includes(
          product.moderation?.status,
        );
        if (reopenedModeration) {
          updateData["moderation.status"] = "pending";
          updateData["moderation.reason"] = "";
          updateData["moderation.reviewedBy"] = null;
          updateData["moderation.reviewedAt"] = null;
        }

        const updatedProduct = await Product.findByIdAndUpdate(
          id,
          updateData,
          { new: true, runValidators: true },
                );

    // -- Aviso al ADMIN por TELEGRAM: publicacion EDITADA vuelve a moderacion --
    // Editar un producto ya aprobado lo devuelve a "pending" y deja de verse en
    // el catalogo. Sin este aviso el admin no se entera del trabajo pendiente
    // (product_created solo cubria las publicaciones NUEVAS).
    // Fire-and-forget: la edicion ya quedo guardada, el aviso nunca la rompe.
    if (reopenedModeration) {
      try {
        const seller = await User.findById(req.user._id).select("username shop.name email");
        notifyAdmin("product_created", {
          header: "\u270f\ufe0f <b>Publicacion EDITADA - vuelve a aprobacion</b>",
          lines: [
            tgEsc(updatedProduct?.name || product.name || ""),
            "Vendedor: " + tgEsc(seller?.shop?.name || seller?.username || seller?.email || ""),
            "Categoria: " + tgEsc(updatedProduct?.category || "-") + " - ID: " + (updatedProduct?._id || id),
          ],
          data: { productId: updatedProduct?._id || id, edited: true },
        }).catch(() => {});
      } catch (notifyErr) {
        console.warn("[Telegram] product_edited:", notifyErr?.message);
      }
    }

    res.json({ 
      success: true, 
      message: "¡Producto actualizado con éxito!", 
      product: updatedProduct 
    });

  } catch (err) {
    console.error("Error al editar producto:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};
// ----------------------------------------------------------------------------
// getMyProductById - detalle COMPLETO de un producto propio (para EDITAR)
// ----------------------------------------------------------------------------
// Por qué existe si ya hay `getProductById`?
//
//  1. `getProducts`/`getMyProducts` usan la proyeccion `-description
//     -specifications` para aligerar el listado (100 filas con descripción
//     completa inflan el payload). Consecuencia: el objeto que el panel tiene en
//     memoria NO trae `description`, y como el textarea es `required`, el
//     navegador BLOQUEA el guardado de cualquier edición ("la descripción está
//     vacía"). El bug NO era del formulario: era del origen de los datos.
//
//  2. `getProductById` (público) exige status "active" + moderation
//     "approved" + vendedor habilitado. Un producto `pending`, `paused` o
//     `out_of_stock` - justo los que más se quieren editar - devolvería 404.
//
// Este endpoint devuelve el documento TAL CUAL (sin proyectar) y solo al DUEÑO.
// El front lo llama al abrir el modal de edición, así el formulario se precarga
// con lo que realmente está en la base.
export const getMyProductById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "ID inválido." });
    }

    // Sin proyección: necesitamos description/specifications completas.
    const product = await Product.findById(id).lean();

    if (!product) {
      return res.status(404).json({ success: false, message: "Producto no encontrado." });
    }

    // SEGURIDAD: solo el dueño puede leer su producto completo (incluye datos
    // internos como costos/markup que NO deben salir al público).
    if (String(product.seller) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: "No tenés permiso sobre esta publicación." });
    }

    res.status(200).json({ success: true, product });
  } catch (error) {
    console.error("Error en getMyProductById:", error);
    res.status(500).json({ success: false, message: "Error al obtener la publicación." });
  }
};
