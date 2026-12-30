import { useState, useEffect } from "react";
// Antes importábamos `allCategories` (32 categorías heredadas). En el
// lanzamiento solo se ofrecen los rubros habilitados: la allowlist vive en
// `config/launchCategories.js` y ya viene con las subcategorías filtradas.
import { launchCategoryTree } from "../config/launchCategories.js";
import axios from "axios";
import { getUsdRate } from "../Utils/cashbackUtils";
import { usePrivy } from "../Utils/authClient";
import {
  Package,
  Image as ImageIcon,
  Plus,
  X,
  ArrowRight,
    Truck,
  Store,
  Home,
  CreditCard,
  Coins,
} from "lucide-react";
import ProductImageUploadModal from "../components/ProductImageuploader";
import ProductFinancialsSummary from "./ProductFinancialsSummary";
import { deformatMoney, formatMoney } from "../Utils/currencyFormatter";
// Flag global de Compra en Grupo / Social Selling. Si está apagado, la sección
// NO se muestra en el formulario y el producto se publica con enabled:false.
// Es el mismo flag que ya usa ProductDetail para ocultar la sección pública:
// un solo lugar de verdad (ver Utils/featureFlags.js).
import { SOCIAL_SELLING_ENABLED } from "../Utils/featureFlags";

const ProductForm = ({ handleSubmit, isSubmitting, initialData }) => {
    const [product, setProduct] = useState({
    name: "",
    brand: "",
    sku: "",
    description: "",
    price: "",
    currency: "ARS",
        sale: {
      price: "",
    },
    category: "",
    subCategory: "",
    stock: 1,
    condition: "new",
    // ── SOCIAL SELLING (Compra en grupo / Pools) ──────────────────────
    // El vendedor lo habilita. Los tiers son EXCLUYENTES con sale.price.
    // `tiers` se indexa por cantidad de compradores (2..5) y guarda el precio.
        socialSelling: {
      enabled: false,
      durationHours: 48, // 24 | 48 | 72
      tiers: {
        2: "",
        3: "",
        4: "",
        5: "",
      },
    },
    // ── REFERIDOS (reintegros por compartir) ──────────────────────────
        // El vendedor ofrece un % de reintegro que se reparte 75/25 entre quien
        // comparte el enlace (referidor, 75%) y el comprador (25%). Ese % sale de su margen
    // (se le descuenta del colateral). Default 10%, tope 40% (config global).
    referral: {
      enabled: false,
      percent: 10,
    },
        shipping: {
      isDigital: false,
      free: false,
      digitalUrl: "",
      dimensions: {
        weight: "",
        length: "",
        width: "",
        height: "",
      },
      shippingTime: "24h",
            // ── MÉTODOS DE ENTREGA HABILITADOS ──
      // homeDelivery: envío a domicilio. ON por defecto.
      // pickup: retiro en local del vendedor ($0). OFF por defecto.
      // pickupLocationIds: sucursales elegidas (solo si pickup=true).
      // homeDeliveryMode: cómo se cotiza el envío a domicilio:
      //   "zipnova" → cotización dinámica de la plataforma.
      //   "fixed"   → precio fijo propio (shipping.cost).
      //   "arrange" → a convenir con el comprador (Fase 2).
      delivery: {
        homeDelivery: true,
        pickup: false,
        pickupLocationIds: [],
        homeDeliveryMode: "zipnova",
      },
    },
                images: [],
    listingType: "product",
    // ── MÉTODOS DE PAGO ACEPTADOS (por producto) ──
    // acceptsTransfer: transferencia bancaria (default ON).
    // acceptsCrypto: pago en cripto/USDT vía escrow (default OFF).
    payment: {
      acceptsTransfer: true,
      acceptsCrypto: true,
    },
    // Características clave-valor (ej: EAN, Garantía). Se precargan al importar
    // de un proveedor. Sin UI especial: viajan tal cual al backend.
    specifications: [],
    warranty: {
      type: "none",
      duration: "",
    },
  });
  const [isImgModalOpen, setIsImgModalOpen] = useState(false);

  // Error de exclusión entre features incompatibles (Compra en Grupo ↔
  // Referidos). Se muestra de forma visible para que el vendedor NO active
  // combinaciones que rompen el modelo de negocio.
  const [exclusionError, setExclusionError] = useState("");

  // Cotización ARS→USDT (misma fuente cacheada que el cashback). La usamos en
  // el preview de referidos: la recompensa real es SIEMPRE en USDT, así que
  // mostramos el monto en USD (y el ARS como referencia secundaria).
  const [usdRate, setUsdRate] = useState(null);
  useEffect(() => {
    let active = true;
    getUsdRate()
      .then((rate) => active && setUsdRate(rate))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // ── PUNTOS DE RETIRO DEL VENDEDOR ──
  // Se traen del perfil del vendedor logueado para que pueda elegir cuáles
  // ofrece en ESTE producto. Si no tiene ninguno cargado, se muestra un aviso
  // con link al panel de configuración.
  const { getAccessToken } = usePrivy();
  const [sellerPickupLocations, setSellerPickupLocations] = useState([]);
  const [loadingPickups, setLoadingPickups] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const fetchPickups = async () => {
      try {
        setLoadingPickups(true);
        const token = await getAccessToken();
        if (!token) return;
        const { data } = await axios.get(
          `${import.meta.env.VITE_SERVER_URL}/api/user/pickup-locations`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!cancelled && data?.success) {
          setSellerPickupLocations(data.pickupLocations || []);
        }
      } catch (err) {
        console.error("Error cargando puntos de retiro:", err);
      } finally {
        if (!cancelled) setLoadingPickups(false);
      }
    };
    fetchPickups();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Toggle de un método de entrega (homeDelivery / pickup).
  const toggleDelivery = (method) => {
    setProduct((prev) => ({
      ...prev,
      shipping: {
        ...prev.shipping,
        delivery: {
          ...prev.shipping.delivery,
          [method]: !prev.shipping.delivery?.[method],
        },
      },
    }));
  };

  // Marca/desmarca una sucursal para el retiro de este producto.
  const togglePickupLocation = (id) => {
    setProduct((prev) => {
      const current = prev.shipping.delivery?.pickupLocationIds || [];
      const next = current.includes(id)
        ? current.filter((x) => x !== id)
        : [...current, id];
      return {
        ...prev,
        shipping: {
          ...prev.shipping,
          delivery: { ...prev.shipping.delivery, pickupLocationIds: next },
        },
      };
    });
  };

  useEffect(() => {
    if (initialData) {
      setProduct({
        ...product, // Mantiene la estructura base por las dudas
        ...initialData,
        // Nos aseguramos de que los objetos anidados no se rompan si no venían completos
                sale: { ...product.sale, ...initialData.sale },
                socialSelling: {
                  ...product.socialSelling,
                  ...initialData.socialSelling,
                  tiers: {
                    ...product.socialSelling.tiers,
                    ...initialData.socialSelling?.tiers,
                  },
                },
                                referral: {
                  ...product.referral,
                  ...initialData.referral,
                },
                // Métodos de pago aceptados: preserva los defaults (transfer ON,
                // cripto OFF) si el producto no trae el sub-documento.
                payment: {
                  ...product.payment,
                  ...initialData.payment,
                },
                                shipping: {  
          ...product.shipping, 
          ...initialData.shipping,
          // Digital DESHABILITADO: aunque el producto editado viniera con
          // isDigital=true, lo forzamos a false porque el checkbox está oculto
          // (si no, el vendedor vería un producto digital sin poder destildarlo).
          isDigital: false,
          dimensions: { ...product.shipping.dimensions, ...initialData.shipping?.dimensions },
                    delivery: {
            ...product.shipping.delivery,
            ...initialData.shipping?.delivery,
            pickupLocationIds: initialData.shipping?.delivery?.pickupLocationIds
              || product.shipping.delivery.pickupLocationIds,
            // Mode de cotización del envío a domicilio (default: zipnova).
            homeDeliveryMode:
              initialData.shipping?.delivery?.homeDeliveryMode ||
              product.shipping.delivery.homeDeliveryMode,
          },
        }
      });
    }
  }, [initialData]);

  const handleInputChange = (e) => {
    const { name, value, type, checked } = e.target;
    const val = type === "checkbox" ? checked : value;
    setProduct((prev) => {
      // Si el nombre no tiene puntos, es un campo simple (name, brand, etc.)
      if (!name.includes(".")) {
        const newState = { ...prev, [name]: val };
        if (name === "category") newState.subCategory = "";
        return newState;
      }

      // Si tiene puntos (ej: "shipping.dimensions.weight"), navegamos el objeto
      const keys = name.split(".");
      const newState = { ...prev };
      let current = newState;

      // Recorremos hasta el penúltimo nivel
      for (let i = 0; i < keys.length - 1; i++) {
        current[keys[i]] = { ...current[keys[i]] }; // Clonamos para mantener inmutabilidad
        current = current[keys[i]];
      }

      // Seteamos el valor en el último nivel
      current[keys[keys.length - 1]] = val;

      return newState;
    });
  };
  //Formato de moneda
  const handlePriceChange = (e) => {
    const { name, value } = e.target;

    // 1. Limpiamos el valor: dejamos solo números
    const numericValue = value.replace(/\D/g, "");

    // 2. Si no hay valor, seteamos 0 o vacío
    const finalValue = numericValue === "" ? "" : Number(numericValue);

    setProduct((prev) => {
      // Si es un campo simple (como priceARS)
      if (!name.includes(".")) {
        return { ...prev, [name]: finalValue };
      }

      // Si es anidado (como sale.price)
      const [parent, child] = name.split(".");
            return {
        ...prev,
        [parent]: {
          ...prev[parent],
          [child]: finalValue,
          // Si estamos tocando el precio de oferta, activamos el flag de 'active'
          ...(parent === "sale" ? { active: finalValue > 0 } : {}),
        },
      };
    });
  };

  // ── STOCK ──────────────────────────────────────────────────────────────
  // Antes era un `type=number` sin límites: aceptaba negativos, decimales y
  // valores absurdos (999999999). Lo normalizamos a ENTERO >= 1 con tope
  // MAX_STOCK. Si el input queda vacío, dejamos "" (el submit lo valida).
  const MAX_STOCK = 99999;
  const handleStockChange = (e) => {
    const digits = e.target.value.replace(/\D/g, "").slice(0, 5);
    let val = digits === "" ? "" : Number(digits);
    if (val !== "" && val > MAX_STOCK) val = MAX_STOCK;
    setProduct((prev) => ({ ...prev, stock: val }));
  };
      // ── SOCIAL SELLING ────────────────────────────────────────────────
  // Toggle de habilitación. Al activarlo limpia el sale.price (son excluyentes).
  // IMPORTANTE: social selling es EXCLUYENTE con referidos. Si hay referido
  // activo, no permitimos activar pools (y viceversa) → ver setExclusionError.
  const handleSocialSellingToggle = (enabled) => {
    if (enabled && product.referral.enabled) {
      setExclusionError(
        "No podés combinar Compra en Grupo con el Programa de Referidos. Elegí uno: desactivá el referido para activar la compra en grupo.",
      );
      return; // rechazamos: NO activamos ni auto-desactivamos nada
    }
    setExclusionError("");
    setProduct((prev) => ({
      ...prev,
      socialSelling: { ...prev.socialSelling, enabled },
      // Excluyentes: si activo pools, reseteo la oferta.
      ...(enabled ? { sale: { price: "", active: false } } : {}),
    }));
  };

  // Cambio de precio para un tier (cantidad de compradores: 2..5)
  const handleTierPriceChange = (buyers, rawValue) => {
    const numericValue = String(rawValue).replace(/\D/g, "");
    const finalValue = numericValue === "" ? "" : Number(numericValue);
    setProduct((prev) => ({
      ...prev,
      socialSelling: {
        ...prev.socialSelling,
        tiers: { ...prev.socialSelling.tiers, [buyers]: finalValue },
      },
    }));
  };

    // Cambio de duración del pool (24/48/72)
  const handleDurationChange = (value) => {
    setProduct((prev) => ({
      ...prev,
      socialSelling: {
        ...prev.socialSelling,
        durationHours: Number(value),
      },
    }));
  };

  // ── REFERIDOS ─────────────────────────────────────────────────────
  // Tope de % (debe coincidir con el backend: ReferralConfig.maxPercent).
  const REFERRAL_MAX_PERCENT = 40;
  const REFERRAL_DEFAULT_PERCENT = 10;

    // Toggle de habilitación. Al activar, si el % está vacío/0 lo seteamos al default.
  // EXCLUYENTE con Compra en Grupo: si ésta está activa, rechazamos (ver motivo).
  const handleReferralToggle = (enabled) => {
    if (enabled && product.socialSelling.enabled) {
      setExclusionError(
        "No podés combinar Compra en Grupo con el Programa de Referidos. Elegí uno: desactivá la compra en grupo para activar el referido.",
      );
      return; // rechazamos: NO activamos ni auto-desactivamos nada
    }
    setExclusionError("");
    setProduct((prev) => ({
      ...prev,
      referral: {
        enabled,
        percent:
          enabled && (!prev.referral.percent || prev.referral.percent <= 0)
            ? REFERRAL_DEFAULT_PERCENT
            : prev.referral.percent,
      },
    }));
  };

  // Cambio del % de referido (solo números, tope máximo).
  const handleReferralPercentChange = (rawValue) => {
    const numericValue = String(rawValue).replace(/\D/g, "");
    let finalValue = numericValue === "" ? "" : Number(numericValue);
    if (finalValue > REFERRAL_MAX_PERCENT) finalValue = REFERRAL_MAX_PERCENT;
    setProduct((prev) => ({
      ...prev,
      referral: { ...prev.referral, percent: finalValue },
    }));
  };

    // Preview informativo: no tenemos la cotización USD acá (vive en el precio
  // del producto), así que mostramos el desglose en % → 75/25.
  const referralPercent = Number(product.referral?.percent) || 0;
  const referralValid =
    !product.referral?.enabled ||
    (referralPercent > 0 && referralPercent <= REFERRAL_MAX_PERCENT);

    // ── PREVIEW EN VIVO DEL REFERIDO (mientras se ajusta el %) ──
  // Calculamos sobre el precio EFECTIVO en ARS (oferta si está activa, si no
  // el precio normal). La recompensa REAL se acredita en USDT: la mostramos
  // en USD (fuente de verdad) y, si tenemos cotización, el ARS como referencia.
  const referralBasePriceArs = Number(
    product.sale?.price && Number(product.sale.price) > 0
      ? product.sale.price
      : product.price,
  ) || 0;
  const hasUsdRate = Number(usdRate) > 0;
  // Base en USD (precio / cotización). 0 si no hay cotización aún.
  const referralBasePriceUsd = hasUsdRate ? referralBasePriceArs / usdRate : 0;
  // Monto total que se reparte (equivale al % ofrecido sobre el precio).
  const referralTotalRewardUsd = referralBasePriceUsd * (referralPercent / 100);
    // Reparto 75/25: el REFERIDOR se lleva el 75% y el COMPRADOR el 25%.
  // Debe coincidir con `ReferralConfig.referrerSharePercent` del backend.
  const REFERRER_SHARE = 0.75;
  const referralReferrerUsd = referralTotalRewardUsd * REFERRER_SHARE;
  const referralBuyerUsd = referralTotalRewardUsd * (1 - REFERRER_SHARE);
  // Equivalente en ARS (referencia) del total/reparto.
  const referralTotalRewardArs = referralTotalRewardUsd * (usdRate || 0);
  const referralReferrerArs = referralReferrerUsd * (usdRate || 0);
  const referralBuyerArs = referralBuyerUsd * (usdRate || 0);
  // Gramaje/formato en USD.
  const usd = (n) => `US$ ${Number(n).toFixed(2)}`;

  // Validaciones de negocio para el bloque de social selling.
  const socialSellingErrors = (() => {
    const ss = product.socialSelling;
    if (!ss?.enabled) return {};
    const errors = {};
    const base = Number(product.price || 0);
    const t = ss.tiers;
    const prices = [t[2], t[3], t[4], t[5]].map((p) =>
      p === "" ? null : Number(p),
    );

    // Todos los tiers son obligatorios
    if (prices.some((p) => p === null || p <= 0)) {
      errors.tiers = "Completá los 4 precios (2, 3, 4 y 5 compradores).";
      return errors;
    }
    // Deben ser decrecientes: precio(2) > precio(3) > precio(4) > precio(5)
    for (let i = 0; i < prices.length - 1; i++) {
      if (prices[i] <= prices[i + 1]) {
        errors.tiers =
          "Los precios deben disminuir a medida que se suman compradores.";
        break;
      }
    }
    // Deben ser menores al precio base
    if (!errors.tiers && base > 0 && prices[0] >= base) {
      errors.tiers =
        "El precio para 2 compradores debe ser menor al precio base del producto.";
    }
    return errors;
  })();

    const socialSellingHasErrors = Object.keys(socialSellingErrors).length > 0;

  // ── VALIDACIÓN DE LOGÍSTICA ──
  // Si el vendedor elige envío a domicilio cotizado por Zipnova (y NO es envío
  // gratis/digital), necesita cargar peso y dimensiones: sin eso la cotización
  // falla al comprar. Bloqueamos el submit con un mensaje claro.
  const shippingNeedsDimensions =
    !product.shipping.isDigital &&
    !product.shipping.free &&
    product.shipping.delivery?.homeDelivery &&
    product.shipping.delivery?.homeDeliveryMode === "zipnova";
  const dimensionsMissing = (() => {
    if (!shippingNeedsDimensions) return false;
    const d = product.shipping.dimensions || {};
    return !(
      Number(d.weight) > 0 &&
      Number(d.length) > 0 &&
      Number(d.width) > 0 &&
      Number(d.height) > 0
    );
  })();

                const internalSubmit = (e) => {
    e.preventDefault(); // Evitamos que recargue la página
    // Stock válido: entero >= 1. Antes aceptaba 0/negativo/decimal.
    if (!Number.isInteger(Number(product.stock)) || Number(product.stock) < 1) {
      setExclusionError(
        "Ingresá un stock válido (número entero mayor o igual a 1).",
      );
      return;
    }
    if (socialSellingHasErrors) {
      setProduct((prev) => prev); // fuerza re-render sin cambios
      return; // bloqueamos el submit si hay errores de social selling
    }
    if (!referralValid) {
      return; // bloqueamos el submit si el % de referido es inválido
    }
    if (product.socialSelling.enabled && product.referral.enabled) {
      setExclusionError(
        "Compra en Grupo y Programa de Referidos son excluyentes. Desactivá uno para continuar.",
      );
      return;
    }
    if (dimensionsMissing) {
      setExclusionError(
        "Para usar el envío cotizado por la plataforma (Zipnova) necesitás cargar el peso y las medidas (largo, ancho y alto) del paquete. Completalos en Logística o elegí 'Precio fijo que defino yo'.",
      );
      return;
    }
    handleSubmit(product); // Ejecutamos la función del padre pasando los datos del hijo
  };

    return (
    <form onSubmit={internalSubmit} className="space-y-2">
      {/* AVISO DE EXCLUSIÓN: Compra en Grupo ↔ Referidos no pueden coexistir.
          Se muestra bien visible y bloquea la publicación hasta resolverse. */}
      {exclusionError && (
        <div className="flex items-start gap-3 p-4 rounded-2xl border border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-red-500/10">
          <span className="text-red-500 text-lg leading-none">⛔</span>
          <div>
            <p className="text-sm font-bold text-red-700 dark:text-red-400">
              Funciones incompatibles
            </p>
            <p className="text-xs text-red-600 dark:text-red-400 mt-0.5">
              {exclusionError}
            </p>
          </div>
        </div>
      )}

      {/* SECCIÓN 2: DETALLES DEL PRODUCTO (Flex-col y ancho completo) */}
      <section className="bg-white dark:bg-[#1A1A1A] p-8 rounded-3xl border border-gray-100 dark:border-gray-800 shadow-sm space-y-2">
        <h1 className="text-2xl font-black dark:text-white">
          Detalles del Producto
        </h1>
        {/* Nombre ocupa todo el ancho */}
        <div className="space-y-2">
          <label className="text-xs font-black text-gray-400 uppercase">
            Título
          </label>
          <input
            name="name"
            type="text"
            required
            className="input-nero"
            value={product.name}
            onChange={handleInputChange}
          />
        </div>
                <div className="space-y-2">
          <label className="text-xs font-black text-gray-400 uppercase">
            Marca
          </label>
          <input
            name="brand"
            type="text"
            required
            className="input-nero"
            value={product.brand}
            onChange={handleInputChange}
          />
        </div>
        <div className="space-y-2">
          <label className="text-xs font-black text-gray-400 uppercase">
            SKU <span className="text-gray-300 normal-case font-medium">(opcional)</span>
          </label>
          <input
            name="sku"
            type="text"
            className="input-nero"
            value={product.sku}
            onChange={handleInputChange}
            placeholder="Código interno / código de proveedor"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Select de Categoría Principal */}
          <div className="space-y-2">
            <label className="text-xs font-black text-gray-400 uppercase">
              Categoría
            </label>
            <select
              name="category"
              required
              className="input-nero"
              value={product.category}
              onChange={handleInputChange}
            >
                            <option value="">Seleccionar Categoría...</option>
              {/* Catálogo de lanzamiento: computación/tecnología.
                  Vehículos, Inmuebles y Servicios no aparecen porque tienen
                  formulario propio (y están deshabilitados en CreateProduct). */}
              {launchCategoryTree.map((cat) => (
                <option key={cat.id} value={cat.slug}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          {/* Select de Sub-Categoría */}
          <div className="space-y-2">
            <label className="text-xs font-black text-gray-400 uppercase">
              Sub-Categoría
            </label>
            <select
              name="subCategory"
              required
              disabled={!product.category}
              className="input-nero"
              value={product.subCategory}
              onChange={handleInputChange}
            >
              <option value="">Seleccionar Sub-categoría...</option>
                            {/* Buscamos las subcategorías de la categoría elegida
                  (ya vienen filtradas por la allowlist de lanzamiento). */}
              {launchCategoryTree
                .find((c) => c.slug === product.category)
                ?.subcategories?.map((sub) => (
                  <option key={sub.id} value={sub.slug}>
                    {sub.name}
                  </option>
                ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="space-y-2">
            <label className="text-xs font-black text-gray-400 uppercase">
              Moneda
            </label>
            <select
              name="currency"
              className="input-nero"
              value={product.currency}
              onChange={handleInputChange}
            >
              <option value="ARS">ARS</option>
              <option value="USD">USD</option>
            </select>
          </div>
          <div className="space-y-2">
            <label className="text-xs font-black text-gray-400 uppercase">
              Precio
            </label>
            <input
              name="price"
              type="text"
              required
              className="input-nero"
              value={product.price}
              onChange={handlePriceChange}
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs font-black text-gray-400 uppercase">
              Precio de Oferta (Opcional)
            </label>
            <input
              name="sale.price"
              type="text"
              className="input-nero"
              value={product.sale.price ? formatMoney(product.sale.price) : ""}
              onChange={handlePriceChange}
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-black text-gray-400 uppercase">
              Estado
            </label>
            <select
              name="condition"
              className="input-nero"
              value={product.condition}
              onChange={handleInputChange}
            >
              <option value="new">Nuevo</option>
              <option value="used">Usado</option>
              <option value="refurbished">Reacondicionado</option>
            </select>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-black text-gray-400 uppercase">
              Stock
            </label>
                        <input
              name="stock"
              type="text"
              inputMode="numeric"
              maxLength={5}
              className="input-nero"
              value={product.stock}
              onChange={handleStockChange}
              placeholder="1"
            />
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
            Descripción Detallada
          </label>
          <textarea
            name="description"
            required
            rows="5"
            className="w-full bg-gray-50 dark:bg-[#252525] border border-gray-200 dark:border-gray-800 rounded-2xl px-5 py-4 outline-none focus:ring-2 focus:ring-blue-500 dark:text-white resize-none"
            value={product.description}
            onChange={handleInputChange}
            placeholder="Describí las características principales, fallas (si tiene) o accesorios incluidos..."
          />
        </div>

        {/* SECCIÓN LOGÍSTICA */}
        <section className="bg-white dark:bg-[#1A1A1A] p-8 rounded-[32px] border border-gray-100 dark:border-gray-800 space-y-6">
          <h2 className="text-xl font-black dark:text-white tracking-tighter uppercase italic text-blue-500">
            Logística
          </h2>

                    {/* ── PRODUCTOS DIGITALES: DESHABILITADO POR AHORA ──
              El checkbox "¿Es un producto digital / servicio?" y su campo de
              URL de descarga quedan OCULTOS a propósito: en esta etapa solo se
              publican productos físicos (todo el flujo de envío, escrow y
              colateral asume paquete físico). El estado sigue existiendo en el
              objeto (`shipping.isDigital`), pero se envía siempre en false, así
              que no hace falta tocar el payload ni el backend.
              Para reactivarlo: volver a renderizar el bloque (ver git history)
              y quitar el `isDigital: false` forzado en el estado inicial. */}


          {!product.shipping.isDigital && (
            <div className="animate-in duration-500 space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Checkbox Envío Gratis */}
                <label
                  className={`flex items-center gap-4 p-4 border rounded-2xl cursor-pointer transition-all ${
                    product.shipping.free // Cambié .free por .freeShipping para ser consistente
                      ? "bg-green-50 dark:bg-green-500/10 border-green-500"
                      : "bg-gray-50 dark:bg-[#252525] border-gray-200 dark:border-gray-800"
                  }`}
                >
                  <input
                    type="checkbox"
                    name="shipping.free" // Corregido: sin punto al final
                    className="w-5 h-5 rounded-md border-gray-300 text-green-600 focus:ring-green-500"
                    checked={product.shipping.free}
                    onChange={handleInputChange}
                  />
                  <div className="flex items-center gap-2 font-bold text-gray-700 dark:text-gray-300 uppercase text-xs">
                    <Truck
                      size={18}
                      className={
                        product.shipping.free
                          ? "text-green-500"
                          : "text-gray-400"
                      }
                    />
                    Envío Gratis
                  </div>
                </label>

                                {/* Costo Manual — solo con envío a domicilio a PRECIO FIJO.
                    Con Zipnova el costo lo define la cotización de la
                    plataforma; con envío gratis es $0. */}
                {!product.shipping.free &&
                  product.shipping.delivery?.homeDelivery &&
                  product.shipping.delivery?.homeDeliveryMode === "fixed" && (
                  <div className="animate-in zoom-in-95 duration-200">
                    <div className="relative">
                      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 font-medium">
                        $
                      </span>
                      <input
                        type="number"
                        name="shipping.cost" // Corregido el nombre para que coincida con el estado
                        className="w-full bg-white dark:bg-[#1a1a1a] border border-gray-200 dark:border-gray-800 rounded-2xl p-4 pl-8 text-sm outline-none focus:border-blue-500 transition-all"
                        value={product.shipping.cost || ""}
                        onChange={handleInputChange}
                        placeholder="Precio del envio"
                      />
                    </div>
                  </div>
                )}
              </div>

                            {/* Dimensiones — solo necesarias para la cotización Zipnova.
                  Con precio fijo propio el vendedor no necesita cotizar. */}
              {product.shipping.delivery?.homeDeliveryMode === "zipnova" && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-gray-400 uppercase">
                    Peso (kg)
                  </label>
                  <input
                    name="shipping.dimensions.weight"
                    type="number"
                    step="0.1"
                    className="input-nero"
                    value={product.shipping.dimensions.weight || ""}
                    onChange={handleInputChange}
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-gray-400 uppercase">
                    Largo (cm)
                  </label>
                  <input
                    name="shipping.dimensions.length"
                    type="number"
                    className="input-nero"
                    value={product.shipping.dimensions.length || ""}
                    onChange={handleInputChange}
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-gray-400 uppercase">
                    Ancho (cm)
                  </label>
                  <input
                    name="shipping.dimensions.width" // Corregido: shippping -> shipping
                    type="number"
                    className="input-nero"
                    value={product.shipping.dimensions.width || ""}
                    onChange={handleInputChange}
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-gray-400 uppercase">
                    Alto (cm)
                  </label>
                  <input
                    name="shipping.dimensions.height"
                    type="number"
                    className="input-nero"
                                        value={product.shipping.dimensions.height || ""}
                    onChange={handleInputChange}
                  />
                </div>
              </div>
              )}
              <div className="space-y-2">
                <label className="text-sm font-medium dark:text-gray-200">
                  Tiempo de despacho
                </label>
                <select
                  value={product.shipping.shippingTime}
                  onChange={(e) =>
                    setProduct({
                      ...product,
                      shipping: {
                        ...product.shipping,
                        shippingTime: e.target.value,
                      },
                    })
                  }
                  className="w-full p-2.5 bg-white dark:bg-zinc-800 border border-gray-300 dark:border-zinc-700 rounded-lg text-sm"
                >
                                    <option value="24h">🚀 Despacho en 24 hs</option>
                  <option value="48h">⚡ Despacho en 48 hs</option>
                  <option value="72h">🐢 Despacho en 72 hs</option>
                  <option value="more">📦 Más de 72 hs</option>
                </select>
              </div>

              {/* ── MÉTODOS DE ENTREGA ── */}
              <div className="pt-2 border-t border-gray-100 dark:border-gray-800">
                <p className="text-xs font-black text-gray-400 uppercase tracking-widest mb-3">
                  Métodos de entrega
                </p>

                <div className="space-y-3">
                                    {/* Envío a domicilio */}
                  <label
                    className={`flex items-center gap-4 p-4 border rounded-2xl cursor-pointer transition-all ${
                      product.shipping.delivery?.homeDelivery
                        ? "bg-blue-50 dark:bg-blue-500/10 border-blue-500"
                        : "bg-gray-50 dark:bg-[#252525] border-gray-200 dark:border-gray-800"
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="w-5 h-5 rounded-md border-gray-300 text-blue-600 focus:ring-blue-500"
                      checked={!!product.shipping.delivery?.homeDelivery}
                      onChange={() => toggleDelivery("homeDelivery")}
                    />
                    <div className="flex items-center gap-2 font-bold text-gray-700 dark:text-gray-300 uppercase text-xs">
                      <Home
                        size={18}
                        className={
                          product.shipping.delivery?.homeDelivery
                            ? "text-blue-500"
                            : "text-gray-400"
                        }
                      />
                      Envío a domicilio
                    </div>
                  </label>

                  {/* ── MODO DE ENVÍO A DOMICILIO ──
                      Solo si homeDelivery está activo. Define QUIÉN gestiona
                      el envío:
                        - Zipnova  → la plataforma cotiza y PAGA el envío; se
                          descuenta del neto del vendedor. Requiere dimensiones.
                        - Precio fijo → el vendedor cobra su propio envío.
                      Si el envío es GRATIS, el modo no aplica (lo absorbe el
                      vendedor), así que ocultamos el selector. */}
                  {product.shipping.delivery?.homeDelivery &&
                    !product.shipping.free && (
                      <div className="animate-in fade-in slide-in-from-top-2 duration-300 ml-2 pl-4 border-l-2 border-blue-500/40 space-y-3">
                        <p className="text-[11px] text-gray-400">
                          ¿Quién gestiona el envío a domicilio?
                        </p>

                        {/* Opción: cotizado por la plataforma (Zipnova) */}
                        <label
                          className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
                            product.shipping.delivery?.homeDeliveryMode ===
                            "zipnova"
                              ? "border-blue-500 bg-blue-50/50 dark:bg-blue-500/10"
                              : "border-gray-200 dark:border-gray-800"
                          }`}
                        >
                          <input
                            type="radio"
                            name="shipping.delivery.homeDeliveryMode"
                            value="zipnova"
                            checked={
                              product.shipping.delivery?.homeDeliveryMode ===
                              "zipnova"
                            }
                            onChange={handleInputChange}
                            className="w-4 h-4 mt-0.5 accent-blue-600"
                          />
                                                    <div className="min-w-0">
                            <p className="text-sm font-semibold dark:text-white">
                              Cotizado por la plataforma (recomendado)
                            </p>
                            <p className="text-[11px] text-gray-500">
                              Cotizamos el envío automáticamente. El costo del
                              correo lo adelanta la plataforma y se descuenta de
                              tu liquidación. Necesitás cargar peso y medidas.
                            </p>
                          </div>
                        </label>

                        {/* Opción: precio fijo propio */}
                        <label
                          className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
                            product.shipping.delivery?.homeDeliveryMode ===
                            "fixed"
                              ? "border-blue-500 bg-blue-50/50 dark:bg-blue-500/10"
                              : "border-gray-200 dark:border-gray-800"
                          }`}
                        >
                          <input
                            type="radio"
                            name="shipping.delivery.homeDeliveryMode"
                            value="fixed"
                            checked={
                              product.shipping.delivery?.homeDeliveryMode ===
                              "fixed"
                            }
                            onChange={handleInputChange}
                            className="w-4 h-4 mt-0.5 accent-blue-600"
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold dark:text-white">
                              Gestionado por mi cuenta
                            </p>
                            <p className="text-[11px] text-gray-500">
                              Cobrás vos el envío (arriba). Vos contratás el
                              correo por tu cuenta.
                            </p>
                          </div>
                        </label>
                      </div>
                    )}


                  {/* Retiro en local */}
                  <label
                    className={`flex items-center gap-4 p-4 border rounded-2xl cursor-pointer transition-all ${
                      product.shipping.delivery?.pickup
                        ? "bg-green-50 dark:bg-green-500/10 border-green-500"
                        : "bg-gray-50 dark:bg-[#252525] border-gray-200 dark:border-gray-800"
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="w-5 h-5 rounded-md border-gray-300 text-green-600 focus:ring-green-500"
                      checked={!!product.shipping.delivery?.pickup}
                      onChange={() => toggleDelivery("pickup")}
                    />
                    <div className="flex items-center gap-2 font-bold text-gray-700 dark:text-gray-300 uppercase text-xs">
                      <Store
                        size={18}
                        className={
                          product.shipping.delivery?.pickup
                            ? "text-green-500"
                            : "text-gray-400"
                        }
                      />
                      Retiro en local (sin cargo)
                    </div>
                  </label>

                  {/* Selección de sucursales (solo si pickup=true) */}
                  {product.shipping.delivery?.pickup && (
                    <div className="animate-in fade-in slide-in-from-top-2 duration-300 ml-2 pl-4 border-l-2 border-green-500/40">
                      {loadingPickups ? (
                        <p className="text-xs text-gray-400">
                          Cargando tus puntos de retiro...
                        </p>
                      ) : sellerPickupLocations.length === 0 ? (
                        <div className="text-xs text-amber-600 dark:text-amber-400">
                          Todavía no tenés puntos de retiro cargados.{" "}
                          <a
                            href="/puntos-retiro"
                            target="_blank"
                            rel="noreferrer"
                            className="underline font-semibold"
                          >
                            Configurar puntos de retiro
                          </a>
                        </div>
                      ) : (
                        <>
                          <p className="text-[11px] text-gray-400 mb-2">
                            Elegí qué sucursales ofrecés para este producto. Si no
                            marcás ninguna, se ofrecen <b>todas</b>.
                          </p>
                          <div className="space-y-2">
                            {sellerPickupLocations.map((loc) => {
                              const selected =
                                product.shipping.delivery?.pickupLocationIds?.includes(
                                  loc._id,
                                );
                              return (
                                <label
                                  key={loc._id}
                                  className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
                                    selected
                                      ? "border-green-500 bg-green-50/50 dark:bg-green-500/10"
                                      : "border-gray-200 dark:border-gray-800"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    className="w-4 h-4 mt-0.5 rounded border-gray-300 text-green-600 focus:ring-green-500"
                                    checked={!!selected}
                                    onChange={() => togglePickupLocation(loc._id)}
                                  />
                                  <div className="min-w-0">
                                    <p className="text-sm font-semibold dark:text-white">
                                      {loc.name}
                                    </p>
                                    <p className="text-[11px] text-gray-500">
                                      {[loc.street, loc.streetNumber]
                                        .filter(Boolean)
                                        .join(" ")}
                                      {loc.city ? `, ${loc.city}` : ""}
                                      {loc.state ? `, ${loc.state}` : ""}
                                    </p>
                                  </div>
                                </label>
                              );
                            })}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                                </div>
              </div>
            </div>
          )}

          {/* ── MÉTODOS DE PAGO ACEPTADOS (por producto) ── */}
          <div className="pt-4 border-t border-gray-100 dark:border-gray-800">
            <p className="text-xs font-black text-gray-400 uppercase tracking-widest mb-3">
              Métodos de pago aceptados
            </p>
            <div className="space-y-3">
              {/* Transferencia bancaria */}
              <label
                className={`flex items-center gap-4 p-4 border rounded-2xl cursor-pointer transition-all ${
                  product.payment?.acceptsTransfer !== false
                    ? "bg-blue-50 dark:bg-blue-500/10 border-blue-500"
                    : "bg-gray-50 dark:bg-[#252525] border-gray-200 dark:border-gray-800"
                }`}
              >
                <input
                  type="checkbox"
                  className="w-5 h-5 rounded-md border-gray-300 text-blue-600 focus:ring-blue-500"
                  checked={product.payment?.acceptsTransfer !== false}
                  onChange={() =>
                    setProduct((prev) => ({
                      ...prev,
                      payment: {
                        ...prev.payment,
                        acceptsTransfer: !(prev.payment?.acceptsTransfer !== false),
                      },
                    }))
                  }
                />
                <div className="flex items-center gap-2 font-bold text-gray-700 dark:text-gray-300 uppercase text-xs">
                  <CreditCard
                    size={18}
                    className={
                      product.payment?.acceptsTransfer !== false
                        ? "text-blue-500"
                        : "text-gray-400"
                    }
                  />
                  Transferencia bancaria
                </div>
              </label>
              <p className="text-[11px] text-gray-400 dark:text-gray-500">
                Si activás transferencia bancaria, cobrás por adelantado. Debes colocar USDC como garantía en tu billetera.
                Más información sobre como hacerlo <a href="ayuda/vender" target="_blank" rel="noreferrer" className="underline font-semibold">aquí</a>.
              </p>

              {/* Criptomonedas (USDC) */}
              <label
                className={`flex items-center gap-4 p-4 border rounded-2xl cursor-pointer transition-all ${
                  product.payment?.acceptsCrypto
                    ? "bg-[#F26722]/10 border-[#F26722]"
                    : "bg-gray-50 dark:bg-[#252525] border-gray-200 dark:border-gray-800"
                }`}
              >
                <input
                  type="checkbox"
                  className="w-5 h-5 rounded-md border-gray-300 text-[#F26722] focus:ring-[#F26722]"
                  checked={!!product.payment?.acceptsCrypto}
                  onChange={() =>
                    setProduct((prev) => ({
                      ...prev,
                      payment: {
                        ...prev.payment,
                        acceptsCrypto: !prev.payment?.acceptsCrypto,
                      },
                    }))
                  }
                />
                <div className="flex items-center gap-2 font-bold text-gray-700 dark:text-gray-300 uppercase text-xs">
                  <Coins
                    size={18}
                    className={
                      product.payment?.acceptsCrypto
                        ? "text-[#F26722]"
                        : "text-gray-400"
                    }
                  />
                  Criptomonedas (USDC)
                </div>
              </label>
              <p className="text-[11px] text-gray-400 dark:text-gray-500">
                Si activás criptomonedas, el comprador podrá pagar en USDC. Los
                fondos quedan retenidos en el contrato escrow hasta que confirmes
                que recibió el pedido.
              </p>
            </div>
          </div>
        </section>

        {/* ── FOTOS DEL PRODUCTO ──
            Se ubica ANTES de Compra en Grupo/Referidos para que el flujo quede:
            … Logística → Fotos → Referidos → Liquidación final, y así el
            vendedor ve la sección de referidos y el resumen de liquidación
            consecutivos. */}
        <div className="bg-white dark:bg-[#1A1A1A] p-8 rounded-3xl border border-gray-100 dark:border-gray-800 shadow-sm flex flex-col items-center">
          <label className="block text-xs font-black text-gray-400 uppercase tracking-widest mb-6 text-center">
            Fotos del producto ({product.images.length}/5)
          </label>
          {/* CARGA DE IMAGENES */}
          <div
            onClick={() => setIsImgModalOpen(true)}
            className="w-full max-w-md aspect-video md:aspect-[21/9] rounded-2xl border-2 border-dashed border-gray-200 dark:border-gray-800 flex flex-col items-center justify-center cursor-pointer hover:bg-blue-50/50 dark:hover:bg-blue-900/10 hover:border-blue-500 transition-all group overflow-hidden relative"
          >
            {product.images.length > 0 ? (
              <>
                <img
                  src={
                    product.images.find((img) => img.isMain)?.url ||
                    product.images[0].url
                  }
                  className="w-full h-full object-cover"
                  alt="Preview"
                />
                <div className="absolute inset-0 bg-black/20 group-hover:bg-black/40 flex items-center justify-center transition-all">
                  <span className="bg-white/90 dark:bg-black/60 px-4 py-2 rounded-xl text-xs font-bold dark:text-white backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity">
                    Editar Galería
                  </span>
                </div>
              </>
            ) : (
              <div className="flex flex-col items-center">
                <div className="p-4 bg-gray-50 dark:bg-[#252525] rounded-full mb-3 group-hover:scale-110 transition-transform">
                  <ImageIcon
                    className="text-gray-400 group-hover:text-blue-500"
                    size={32}
                  />
                </div>
                <span className="text-sm font-bold text-gray-500">
                  Cargar imágenes
                </span>
              </div>
            )}
          </div>

          {/* Miniaturas horizontales para no ocupar espacio vertical extra */}
          {product.images.length > 0 && (
            <div className="flex gap-2 mt-4 overflow-x-auto pb-2">
              {product.images.map((img, i) => (
                <div
                  key={i}
                  className={`w-14 h-14 rounded-lg border-2 overflow-hidden flex-shrink-0 ${img.isMain ? "border-blue-500" : "border-transparent"}`}
                >
                  <img src={img.url} className="w-full h-full object-cover" />
                </div>
              ))}
            </div>
          )}
        </div>
        {/* Modal de Imágenes (Placeholder) */}
        <ProductImageUploadModal
          isOpen={isImgModalOpen}
          onClose={() => setIsImgModalOpen(false)}
          onUploadComplete={(images) => {
            setProduct((prev) => ({ ...prev, images }));
            // 'images' ahora es un array de objetos {url, isMain}
          }}
        />

                                {/* SECCIÓN SOCIAL SELLING (COMPRA EN GRUPO / POOLS) —
            Gateada por el flag global: con SOCIAL_SELLING_ENABLED=false la
            sección NO se renderiza (el vendedor no puede habilitarla) y el
            producto se envía con socialSelling.enabled = false por defecto. */}
        {SOCIAL_SELLING_ENABLED && (
        <section className="bg-white dark:bg-[#1A1A1A] p-8 rounded-[32px] border border-gray-100 dark:border-gray-800 space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-black dark:text-white tracking-tighter uppercase italic text-blue-500">
                Compra en Grupo
              </h2>
                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                Permití que los compradores se agrupen (hasta 5) y accedan a
                precios por cantidad.
                <br />
                <span className="text-amber-500">
                  Excluyente con el Programa de Referidos.
                </span>
              </p>
            </div>
            {/* Toggle habilitar */}
            <button
              type="button"
              onClick={() =>
                handleSocialSellingToggle(!product.socialSelling.enabled)
              }
              className={`relative w-14 h-8 rounded-full transition-colors shrink-0 ${
                product.socialSelling.enabled
                  ? "bg-blue-600"
                  : "bg-gray-300 dark:bg-gray-700"
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-6 h-6 bg-white rounded-full shadow transition-transform ${
                  product.socialSelling.enabled
                    ? "translate-x-6"
                    : "translate-x-0"
                }`}
              />
            </button>
          </div>

          {product.socialSelling.enabled && (
            <div className="animate-in fade-in slide-in-from-top-2 duration-300 space-y-6">
              {/* Aviso: excluyente con precio de oferta */}
              <div className="flex items-start gap-3 p-4 bg-amber-500/5 rounded-2xl border border-amber-500/20">
                <span className="text-amber-500 text-lg leading-none">ℹ️</span>
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  La compra en grupo es <b>excluyente con el Precio de Oferta</b>
                  . Al habilitarla, se desactivó la oferta de este producto.
                </p>
              </div>

              {/* Tiers de precio por cantidad */}
              <div>
                <label className="block text-xs font-black text-gray-400 uppercase tracking-widest mb-3">
                  Precio por cantidad de compradores
                </label>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  {[2, 3, 4, 5].map((buyers) => (
                    <div key={buyers} className="space-y-2">
                      <label className="text-[10px] font-black text-gray-400 uppercase">
                        {buyers} compradores
                      </label>
                      <div className="relative">
                        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 font-medium">
                          $
                        </span>
                        <input
                          type="text"
                          inputMode="numeric"
                          className="w-full bg-gray-50 dark:bg-[#252525] border border-gray-200 dark:border-gray-800 rounded-2xl p-4 pl-8 text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
                          value={
                            product.socialSelling.tiers[buyers] === ""
                              ? ""
                              : formatMoney(
                                  product.socialSelling.tiers[buyers],
                                )
                          }
                          onChange={(e) =>
                            handleTierPriceChange(buyers, e.target.value)
                          }
                          placeholder="0"
                        />
                      </div>
                    </div>
                  ))}
                </div>
                {socialSellingErrors.tiers && (
                  <p className="text-xs text-red-500 mt-2 font-medium">
                    {socialSellingErrors.tiers}
                  </p>
                )}
              </div>

              {/* Duración del pool */}
              <div className="space-y-2">
                <label className="block text-xs font-black text-gray-400 uppercase tracking-widest">
                  Duración del pool
                </label>
                <select
                  value={product.socialSelling.durationHours}
                  onChange={(e) => handleDurationChange(e.target.value)}
                  className="w-full md:w-64 p-2.5 bg-white dark:bg-zinc-800 border border-gray-300 dark:border-zinc-700 rounded-lg text-sm dark:text-white"
                >
                  <option value="24">⏱️ 24 hs</option>
                  <option value="48">⏱️ 48 hs</option>
                  <option value="72">⏱️ 72 hs</option>
                </select>
                <p className="text-[11px] text-gray-400">
                  Tiempo que tiene el grupo para completarse antes de expirar.
                </p>
              </div>
                        </div>
                    )}
        </section>
        )}

        {/* SECCIÓN REFERIDOS (REINTEGROS POR COMPARTIR) */}
        <section className="bg-white dark:bg-[#1A1A1A] p-8 rounded-[32px] border border-gray-100 dark:border-gray-800 space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-black dark:text-white tracking-tighter uppercase italic text-emerald-500">
                Programa de Afiliados
              </h2>
                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                Ofrecé un % de reintegro y que tus clientes te traigan nuevos
                                compradores. Se reparte <b>75/25</b>: el 75% para quien comparte el
                enlace y el 25% para el comprador.
                <br />
                <span className="text-amber-500">
                  Excluyente con la Compra en Grupo.
                </span>
              </p>
            </div>
            {/* Toggle habilitar */}
            <button
              type="button"
              onClick={() => handleReferralToggle(!product.referral.enabled)}
              className={`relative w-14 h-8 rounded-full transition-colors shrink-0 ${
                product.referral.enabled
                  ? "bg-emerald-600"
                  : "bg-gray-300 dark:bg-gray-700"
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-6 h-6 bg-white rounded-full shadow transition-transform ${
                  product.referral.enabled
                    ? "translate-x-6"
                    : "translate-x-0"
                }`}
              />
            </button>
          </div>

          {product.referral.enabled && (
            <div className="animate-in fade-in slide-in-from-top-2 duration-300 space-y-6">
              {/* Aviso explicativo del modelo 75/25 */}
              <div className="flex items-start gap-3 p-4 bg-emerald-500/5 rounded-2xl border border-emerald-500/20">
                <span className="text-emerald-500 text-lg leading-none">💸</span>
                <p className="text-xs text-emerald-700 dark:text-emerald-400">
                  El reintegro sale de <b>tu margen</b>: se descuenta de tu
                  garantía (colateral) al liberarse la orden. Configurá un % que
                  puedas sostener.
                </p>
              </div>

              {/* Input del % */}
              <div className="space-y-2">
                <label className="block text-xs font-black text-gray-400 uppercase tracking-widest">
                  Porcentaje de reintegro (máx. {REFERRAL_MAX_PERCENT}%)
                </label>
                <div className="relative w-full md:w-64">
                  <input
                    type="text"
                    inputMode="numeric"
                    className="w-full bg-gray-50 dark:bg-[#252525] border border-gray-200 dark:border-gray-800 rounded-2xl p-4 pr-12 text-sm outline-none focus:ring-2 focus:ring-emerald-500 dark:text-white"
                    value={product.referral.percent}
                    onChange={(e) =>
                      handleReferralPercentChange(e.target.value)
                    }
                    placeholder={REFERRAL_DEFAULT_PERCENT}
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 font-black">
                    %
                  </span>
                </div>
                {!referralValid && (
                  <p className="text-xs text-red-500 font-medium">
                    Ingresá un porcentaje entre 1 y {REFERRAL_MAX_PERCENT}.
                  </p>
                )}
              </div>

                                                        {/* ── PREVIEW EN VIVO (dinero real, sin scrollear) ──
                  La recompensa se acredita SIEMPRE en USDT. Mostramos el monto
                  en USD (fuente de verdad) y el ARS como referencia. */}
              {referralBasePriceArs > 0 && referralPercent > 0 && (
                <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
                    <span>Precio sobre el que se calcula</span>
                    <span className="font-bold text-gray-700 dark:text-gray-200">
                      ${formatMoney(referralBasePriceArs)}
                      {hasUsdRate && (
                        <span className="ml-1 text-gray-400 font-normal">
                          ({usd(referralBasePriceUsd)})
                        </span>
                      )}
                      {product.sale?.price > 0 && (
                        <span className="ml-1.5 text-[10px] font-black uppercase text-amber-500">
                          oferta
                        </span>
                      )}
                    </span>
                  </div>

                  <div className="flex items-center justify-between border-t border-emerald-500/20 pt-3">
                    <span className="text-sm font-bold dark:text-white">
                      Reintegro total ({referralPercent}%)
                    </span>
                    <span className="text-base font-black text-emerald-600 dark:text-emerald-400">
                      {hasUsdRate ? usd(referralTotalRewardUsd) : "—"}
                      {hasUsdRate && (
                        <span className="ml-1.5 text-[11px] font-normal text-gray-400">
                          ≈ ${formatMoney(Math.round(referralTotalRewardArs))}
                        </span>
                      )}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 rounded-xl bg-white dark:bg-[#252525] border border-gray-100 dark:border-gray-800">
                      <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
                                                Para quien comparte
                      </p>
                      <p className="text-sm font-black text-emerald-500">
                        {hasUsdRate ? usd(referralReferrerUsd) : "—"}
                        <span className="ml-1 text-[10px] font-bold text-gray-400">
                          75%
                        </span>
                      </p>
                      {hasUsdRate && (
                        <p className="text-[10px] text-gray-400">
                          ≈ ${formatMoney(Math.round(referralReferrerArs))}
                        </p>
                      )}
                    </div>
                    <div className="p-3 rounded-xl bg-white dark:bg-[#252525] border border-gray-100 dark:border-gray-800">
                      <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
                        Para el comprador
                      </p>
                      <p className="text-sm font-black text-emerald-500">
                        {hasUsdRate ? usd(referralBuyerUsd) : "—"}
                        <span className="ml-1 text-[10px] font-bold text-gray-400">
                          25%
                        </span>
                      </p>
                      {hasUsdRate && (
                        <p className="text-[10px] text-gray-400">
                          ≈ ${formatMoney(Math.round(referralBuyerArs))}
                        </p>
                      )}
                    </div>
                  </div>

                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                    De cada venta,{" "}
                    <b>{hasUsdRate ? usd(referralTotalRewardUsd) : "ese %"}</b>{" "}
                    salen de tu margen y se reparten 75/25 en USDC. Se descuenta
                    de tu garantía (colateral) al liberarse la orden.
                  </p>
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                    Este precio en USD es calculado en base al tipo de cambio del momento, 
                    y puede variar según la cotización del dólar.
                  </p>
                  
                </div>
              )}

              {!hasUsdRate && referralBasePriceArs > 0 && referralPercent > 0 && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  Calculando cotización del dólar para mostrar el monto en USDC…
                </p>
              )}

              {referralBasePriceArs === 0 && referralPercent > 0 && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  Cargá un precio en el producto para ver cuánto representa este
                  porcentaje en dinero.
                </p>
              )}
            </div>
          )}
                </section>

                {/* RESUMEN DE LIQUIDACIÓN (financials) — solo productos de pago.
            Colapsado por defecto; el seller lo despliega para ver en limpio
            cuánto recibe y qué se congela, con el TDC del momento. */}
        <ProductFinancialsSummary
          product={product}
          isClassified={product.listingType === "classified"}
        />

        {/* BOTÓN FINAL */}
        <button
          type="submit"
          className="w-full bg-blue-600 hover:bg-blue-700 text-white font-black py-5 rounded-2xl transition-all shadow-xl shadow-blue-500/20 flex items-center justify-center gap-3 uppercase tracking-widest text-sm"
        >
          {isSubmitting ? "Procesando..." : "Publicar"}
        </button>
      </section>
    </form>
  );
};

export default ProductForm;
