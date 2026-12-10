// frontend/src/pages/SolicitudDetail.jsx
//
// ════════════════════════════════════════════════════════════════════════════
// PÁGINA: detalle de un PEDIDO (demanda inversa)
// ────────────────────────────────────────────────────────────────────────────
// Dos roles la usan con distinta cara:
//   · VENDEDOR logueado (no dueño): puede OFRECER uno de sus productos. La
//     oferta es un LINK A UN PRODUCTO PROPIO: el vendedor NO escribe un precio
//     (el producto ya tiene el suyo en el catálogo) y la compra termina en el
//     checkout normal, protegida por colateral/escrow.
//   · COMPRADOR dueño del pedido: puede ELEGIR una oferta (marca el pedido
//     como cumplido) y CERRARLO. Es el único que ve esos botones; el backend
//     lo revalida igual, así que esto es solo UX.
//
// ⚠️ El `productId` de la oferta se valida también en el backend: acá solo
// mostramos un selector cómodo. Si alguien manda un id ajeno, el backend
// responde PRODUCT_NOT_YOURS.
// ════════════════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock,
  AlertCircle,
  MapPin,
  Package,
  Send,
  Star,
  Tag,
  User,
  Wallet,
  X,
} from "lucide-react";
import { usePrivy } from "../Utils/authClient";
import { useUserStore } from "../store/useUserStore";
import { authFetch } from "../Utils/axiosAuth";
import {
  fetchSolicitud,
  makeOffer,
  selectOffer,
  closeSolicitud,
  trackOfferClick,
} from "../Utils/solicitudesApi";

const fmtMoney = (amount, currency = "ARS") => {
  const n = Number(amount) || 0;
  const formatted = n.toLocaleString("es-AR", {
    minimumFractionDigits: currency === "USD" ? 2 : 0,
    maximumFractionDigits: currency === "USD" ? 2 : 0,
  });
  return currency === "USD" ? `US$ ${formatted}` : `$ ${formatted}`;
};

const budgetLabel = (budget) => {
  if (!budget) return "Presupuesto a convenir";
  const { min = 0, max = 0, currency = "ARS" } = budget;
  if (!min && !max) return "Presupuesto a convenir";
  if (min && max) return `${fmtMoney(min, currency)} – ${fmtMoney(max, currency)}`;
  if (max) return `Hasta ${fmtMoney(max, currency)}`;
  return `Desde ${fmtMoney(min, currency)}`;
};

const deadlineLabel = (deadline) => {
  if (!deadline) return "Sin fecha límite";
  const ts = new Date(deadline).getTime();
  if (ts <= Date.now()) return "Vencido";
  return new Date(deadline).toLocaleDateString("es-AR", { dateStyle: "long" });
};

const statusBadge = (status) => {
  const map = {
    open: { label: "Abierto", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
    fulfilled: { label: "Completado", cls: "bg-sky-50 text-sky-700 border-sky-200" },
    closed: { label: "Cerrado", cls: "bg-zinc-100 text-zinc-600 border-zinc-200" },
    expired: { label: "Vencido", cls: "bg-amber-50 text-amber-700 border-amber-200" },
    removed: { label: "Eliminado", cls: "bg-red-50 text-red-600 border-red-200" },
  };
  return map[status] || map.open;
};

export default function SolicitudDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { authenticated, getAccessToken } = usePrivy();
  const dbUser = useUserStore((s) => s.dbUser);
  const isSeller = Boolean(dbUser?.shop?.active && dbUser?.shop?.approved);

  const [solicitud, setSolicitud] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // ── Formulario de oferta (vendedor) ──────────────────────────────────────
  const [selectedProductId, setSelectedProductId] = useState("");
  // Etiqueta legible del producto elegido (viene del select o de la URL pegada).
  const [selectedProductLabel, setSelectedProductLabel] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [ofertaMsg, setOfertaMsg] = useState("");

  const [acting, setActing] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await fetchSolicitud(id, authenticated ? getAccessToken : undefined);
      if (!data?.success) {
        setError(data?.message || "No encontramos este pedido.");
        return;
      }
      setSolicitud(data.solicitud);
    } catch (e) {
      setError(e.message || "No pudimos cargar el pedido.");
    } finally {
      setLoading(false);
    }
  }, [id, getAccessToken, authenticated]);

  useEffect(() => {
    loadDetail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // ── SELECTOR DE PRODUCTO (dos modos) ─────────────────────────────────────
  // Un vendedor puede tener MILES de publicaciones (import masivo de un
  // proveedor). Un <select> con todo no sirve: no se puede scrollear ni buscar
  // cómodo. Solución:
  //   · Modo BUSCADOR (default): escribe y se consulta my-products (server-side
  //     con ?search=, que YA existe y está paginado).
  //   · Modo PEGAR URL: pega el link público (/producto/<slug> o /product/<id>)
  //     y lo resolvemos a un producto PROPIO. Es el atajo para quien ya sabe
  //     qué quiere ofrecer.
  const [pickMode, setPickMode] = useState("search"); // "search" | "url"
  const [productQuery, setProductQuery] = useState("");
  const [productResults, setProductResults] = useState([]);
  const [searchingProducts, setSearchingProducts] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [urlError, setUrlError] = useState("");
  const [resolvingUrl, setResolvingUrl] = useState(false);

  // Busca productos del vendedor con debounce (300ms). Cancelable: si la
  // consulta vieja vuelve tarde, no pisa los resultados de la nueva.
  useEffect(() => {
    if (!isSeller || pickMode !== "search") return;
    let cancelled = false;
    const t = setTimeout(async () => {
      setSearchingProducts(true);
      try {
        const params = new URLSearchParams({ page: "1", limit: "20" });
        if (productQuery.trim()) params.set("search", productQuery.trim());
        const res = await authFetch(
          `${import.meta.env.VITE_SERVER_URL}/api/product/my-products?${params.toString()}`,
          {},
          getAccessToken,
        );
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        // Solo productos VISIBLES: el service de oferta exige exactamente eso.
        setProductResults(
          (data.products || []).filter(
            (p) => p.status === "active" && p.moderation?.status === "approved",
          ),
        );
      } catch {
        if (!cancelled) setProductResults([]);
      } finally {
        if (!cancelled) setSearchingProducts(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [isSeller, pickMode, productQuery, getAccessToken]);

  // Resuelve una URL pegada a un producto.
  // Acepta: https://mercadonero.com/producto/<slug>, /product/<id>, o el
  // id/slug pelado. Usa el endpoint PÚBLICO /api/product/{idOrSlug} (resuelve
  // por id o por slug).
  //
  // ⚠️ Ese endpoint NO valida dueño (es público). Por eso acá solo mostramos
  // el producto si el que mira es vendedor habilitado, y el backend revalida
  // la propiedad en `createOffer` (si es de otro → PRODUCT_NOT_YOURS). Es una
  // comodidad de UX, no una barrera de seguridad.
  const resolveUrl = async () => {
    setUrlError("");
    const raw = urlInput.trim();
    if (!raw) {
      setUrlError("Pegá el link del producto.");
      return;
    }
    // Extraemos el segmento final del path (funciona con URL completa o parcial).
    const cleaned = raw.split(/[?#]/)[0].replace(/\/+$/, "");
    const segments = cleaned.split("/").filter(Boolean);
    const idOrSlug = decodeURIComponent(segments[segments.length - 1] || "");
    if (!idOrSlug) {
      setUrlError("No pudimos leer el link. Pegá la URL completa del producto.");
      return;
    }
    setResolvingUrl(true);
    try {
      const res = await authFetch(
        `${import.meta.env.VITE_SERVER_URL}/api/product/${encodeURIComponent(idOrSlug)}`,
        {},
        getAccessToken,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setUrlError(
          "No encontramos ese producto. Verificá que sea tuyo y esté publicado.",
        );
        return;
      }
      const p = data.product;
      const visible = p.status === "active" && p.moderation?.status === "approved";
      if (!visible) {
        setUrlError(
          "Ese producto tuyo no está publicado/aprobado, así que no se puede ofertar todavía.",
        );
        return;
      }
      // El backend recalcula la propiedad igual; si el producto es de otro,
      // createOffer responde PRODUCT_NOT_YOURS. Acá solo informamos antes.
      setSelectedProductId(p._id);
      setSelectedProductLabel(`${p.name} — ${fmtMoney(p.price, p.currency)}`);
    } catch (e) {
      setUrlError(e.message || "No pudimos verificar el producto.");
    } finally {
      setResolvingUrl(false);
    }
  };

  // `isMine` (solicitud y ofertas) viene del backend: no comparamos ids acá.
  const isOwner = Boolean(solicitud?.isMine);
  const myOffers = (solicitud?.offers || []).filter((o) => o.isMine);
  const accepting = Boolean(solicitud?.acceptingOffers);

  const handleEnviarOferta = async (e) => {
    e.preventDefault();
    setOfertaMsg("");
    if (!selectedProductId) {
      setOfertaMsg("Elegí uno de tus productos para ofrecer.");
      return;
    }
    setSending(true);
    try {
      const data = await makeOffer(getAccessToken, id, {
        productId: selectedProductId,
        message,
      });
      setOfertaMsg(
        data?.duplicate
          ? "Ya habías ofertado ese producto en este pedido."
          : "¡Oferta enviada! El comprador va a poder verla.",
      );
      await loadDetail();
    } catch (err) {
      setOfertaMsg(err.message || "No pudimos enviar tu oferta.");
    } finally {
      setSending(false);
    }
  };

  const handleSelect = async (offerId) => {
    setActing(true);
    setError("");
    try {
      await selectOffer(getAccessToken, id, offerId);
      await loadDetail();
    } catch (err) {
      setError(err.message || "No pudimos seleccionar la oferta.");
    } finally {
      setActing(false);
    }
  };

  const handleClose = async () => {
    setActing(true);
    setError("");
    try {
      await closeSolicitud(getAccessToken, id, "Cerrado por el comprador.");
      await loadDetail();
    } catch (err) {
      setError(err.message || "No pudimos cerrar el pedido.");
    } finally {
      setActing(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-10">
        <div className="animate-pulse h-8 w-2/3 bg-zinc-200 dark:bg-zinc-800 rounded mb-4" />
        <div className="animate-pulse h-40 bg-zinc-200 dark:bg-zinc-800 rounded-xl" />
      </div>
    );
  }

  if (!solicitud) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-20 text-center">
        <AlertCircle className="mx-auto mb-4 text-red-500" size={40} />
        <h1 className="text-xl font-bold mb-2">No encontramos el pedido</h1>
        <p className="text-sm text-zinc-500">{error || "Puede haber sido cerrado."}</p>
        <button
          onClick={() => navigate("/pedidos-buscados")}
          className="mt-6 inline-flex items-center gap-2 rounded-full border border-zinc-300 dark:border-zinc-700 px-5 py-2 text-sm font-semibold"
        >
          <ArrowLeft size={16} /> Volver a los pedidos
        </button>
      </div>
    );
  }

  const badge = statusBadge(solicitud.status);

  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      <button
        onClick={() => navigate("/pedidos-buscados")}
        className="inline-flex items-center gap-2 text-sm text-zinc-500 hover:text-[#FB6002] mb-4"
      >
        <ArrowLeft size={16} /> Pedidos buscados
      </button>

      {error && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 text-red-700 px-4 py-3 text-sm">
          <AlertCircle size={16} /> {error}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* ── Columna principal: el pedido ─────────────────────────────── */}
        <div className="lg:col-span-2 space-y-4">
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h1 className="text-2xl font-extrabold text-zinc-900 dark:text-white">
                  {solicitud.title}
                </h1>
                <p className="text-xs text-zinc-400 mt-1">
                  Pedido #{solicitud.code}
                  {solicitud.category ? ` · ${solicitud.category}` : ""}
                </p>
              </div>
              <span className={`shrink-0 text-xs font-semibold border rounded-full px-3 py-1 ${badge.cls}`}>
                {badge.label}
              </span>
            </div>

            <p className="mt-4 text-sm text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
              {solicitud.description}
            </p>

            {Array.isArray(solicitud.specifications) && solicitud.specifications.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {solicitud.specifications.map((s, i) => (
                  <span
                    key={`${s.key}-${i}`}
                    className="text-xs rounded-full bg-zinc-100 dark:bg-zinc-800 px-3 py-1 text-zinc-600 dark:text-zinc-300"
                  >
                    <strong>{s.key}:</strong> {s.value}
                  </span>
                ))}
              </div>
            )}

            {solicitud.referenceUrl && (
              <a
                href={solicitud.referenceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-4 inline-flex items-center gap-1 text-sm text-[#FB6002] hover:underline break-all"
              >
                <Tag size={14} /> Ver referencia del comprador
              </a>
            )}

            <div className="mt-5 grid gap-3 sm:grid-cols-2 text-sm">
              <div className="flex items-center gap-2 text-zinc-600 dark:text-zinc-300">
                <Wallet size={16} className="text-[#FB6002]" />
                <span className="font-semibold">{budgetLabel(solicitud.budget)}</span>
              </div>
              <div className="flex items-center gap-2 text-zinc-600 dark:text-zinc-300">
                <Package size={16} className="text-[#FB6002]" />
                {solicitud.quantity || 1} unidad(es)
              </div>
              {(solicitud.delivery?.city || solicitud.delivery?.province) && (
                <div className="flex items-center gap-2 text-zinc-600 dark:text-zinc-300">
                  <MapPin size={16} className="text-[#FB6002]" />
                  {[solicitud.delivery.city, solicitud.delivery.province]
                    .filter(Boolean)
                    .join(", ")}
                </div>
              )}
              <div className="flex items-center gap-2 text-zinc-600 dark:text-zinc-300">
                <CalendarDays size={16} className="text-[#FB6002]" />
                {deadlineLabel(solicitud.deadline)}
              </div>
            </div>
            {solicitud.delivery?.notes && (
              <p className="mt-3 text-xs text-zinc-500">
                <strong>Notas de entrega:</strong> {solicitud.delivery.notes}
              </p>
            )}
          </div>

          {/* ── Ofertas recibidas ──────────────────────────────────────── */}
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6">
            <h2 className="font-bold text-zinc-900 dark:text-white mb-3">
              Ofertas recibidas ({solicitud.offers?.length || 0})
            </h2>
            {(!solicitud.offers || solicitud.offers.length === 0) && (
              <p className="text-sm text-zinc-500">
                Todavía nadie ofertó. Podés ser el primero.
              </p>
            )}
            <div className="space-y-3">
              {(solicitud.offers || []).map((o) => {
                const prod = o.snapshot || {};
                return (
                  <div
                    key={o._id}
                    className={`flex items-center gap-3 rounded-xl border p-3 ${
                      o.selected
                        ? "border-emerald-300 bg-emerald-50/50"
                        : "border-zinc-200 dark:border-zinc-800"
                    }`}
                  >
                    {prod.image ? (
                      <img
                        src={prod.image}
                        alt={prod.name}
                        className="h-14 w-14 rounded-lg object-cover"
                      />
                    ) : (
                      <div className="h-14 w-14 rounded-lg bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center">
                        <Package size={20} className="text-zinc-400" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-sm text-zinc-900 dark:text-white truncate">
                        {prod.name || "Producto"}
                      </p>
                      <p className="text-xs text-zinc-500">
                        {prod.slug ? (
                          <Link
                            to={`/producto/${prod.slug}`}
                            onClick={() => trackOfferClick(solicitud._id, o._id)}
                            className="text-[#FB6002] hover:underline"
                          >
                            Ver producto
                          </Link>
                        ) : (
                          "Producto"
                        )}
                        {o.seller?.shopName ? ` · ${o.seller.shopName}` : ""}
                        {o.seller?.verificationLevel && o.seller.verificationLevel !== "none"
                          ? " · verificado"
                          : ""}
                      </p>
                      {o.message && (
                        <p className="text-xs text-zinc-500 mt-0.5 line-clamp-1">
                          “{o.message}”
                        </p>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-bold text-sm text-zinc-900 dark:text-white">
                        {fmtMoney(prod.price, prod.currency)}
                      </p>
                      {o.selected ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                          <CheckCircle2 size={12} /> Elegida
                        </span>
                      ) : (
                        // Solo el COMPRADOR dueño puede elegir la oferta. Para
                        // el resto no mostramos el botón (el backend lo
                        // rechazaría igual).
                        isOwner &&
                        solicitud.status === "open" && (
                          <button
                            onClick={() => handleSelect(o._id)}
                            disabled={acting}
                            className="text-[10px] font-semibold text-[#FB6002] hover:underline disabled:opacity-50"
                          >
                            Elegir esta
                          </button>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* ── Columna lateral ───────────────────────────────────────────── */}
        <aside className="lg:col-span-1">
          <div className="sticky top-24 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5">
            {/* Si soy el DUEÑO: controles de gestión, no de oferta. */}
            {isOwner ? (
              <>
                <h2 className="font-bold text-zinc-900 dark:text-white">Tu pedido</h2>
                <p className="text-xs text-zinc-500 mt-1 mb-4">
                  Mirá las ofertas que recibiste a la izquierda. Cuando elijas una,
                  el pedido se marca como completado y podés comprar el producto
                  desde la plataforma (con garantía).
                </p>
                {solicitud.status === "open" && (
                  <button
                    onClick={handleClose}
                    disabled={acting}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-full border border-zinc-300 dark:border-zinc-700 px-5 py-2.5 font-semibold text-sm text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50"
                  >
                    <X size={15} /> Cerrar pedido
                  </button>
                )}
              </>
            ) : (
              <>
                <h2 className="font-bold text-zinc-900 dark:text-white flex items-center gap-2">
                  <Send size={16} className="text-[#FB6002]" /> Ofrecer un producto
                </h2>
                <p className="text-xs text-zinc-500 mt-1 mb-4">
                  Elegí uno de tus productos y avisale al comprador. La oferta es un
                  link a tu publicación: la compra y el pago se hacen acá mismo, con
                  garantía.
                </p>

                {!accepting ? (
                  <p className="text-sm text-zinc-500">
                    Este pedido ya no acepta ofertas.
                  </p>
                ) : !authenticated ? (
                  <p className="text-sm text-zinc-500">
                    Tenés que iniciar sesión para ofertar.
                  </p>
                ) : !isSeller ? (
                  <p className="text-sm text-zinc-500">
                    Solo los vendedores habilitados pueden ofertar. Si querés vender,
                    activá tu tienda desde el panel de ventas.
                  </p>
                ) : (
                  <form onSubmit={handleEnviarOferta} className="space-y-3">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-300">
                          Tu producto
                        </label>
                        {/* Switch de modo: buscar (default) vs pegar URL. */}
                        <div className="flex rounded-full border border-zinc-200 dark:border-zinc-700 overflow-hidden text-[10px] font-semibold">
                          <button
                            type="button"
                            onClick={() => setPickMode("search")}
                            className={`px-2.5 py-1 ${
                              pickMode === "search"
                                ? "bg-[#FB6002] text-white"
                                : "text-zinc-500"
                            }`}
                          >
                            Buscar
                          </button>
                          <button
                            type="button"
                            onClick={() => setPickMode("url")}
                            className={`px-2.5 py-1 ${
                              pickMode === "url"
                                ? "bg-[#FB6002] text-white"
                                : "text-zinc-500"
                            }`}
                          >
                            Pegar link
                          </button>
                        </div>
                      </div>

                      {/* ── Producto ya elegido: se muestra arriba del modo. ── */}
                      {selectedProductId && (
                        <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-xs text-emerald-700">
                          <span className="truncate flex items-center gap-1">
                            <CheckCircle2 size={13} className="shrink-0" />
                            {selectedProductLabel || "Producto seleccionado"}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedProductId("");
                              setSelectedProductLabel("");
                            }}
                            className="shrink-0 font-semibold hover:underline"
                          >
                            Cambiar
                          </button>
                        </div>
                      )}

                      {/* ── MODO BUSCADOR ── */}
                      {pickMode === "search" && (
                        <div className="space-y-2">
                          <input
                            value={productQuery}
                            onChange={(e) => setProductQuery(e.target.value)}
                            placeholder="Buscá en tus publicaciones: nombre, marca, SKU…"
                            className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400"
                          />
                          <div className="max-h-56 overflow-y-auto rounded-lg border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-100 dark:divide-zinc-800">
                            {searchingProducts ? (
                              <p className="px-3 py-2 text-xs text-zinc-400">
                                Buscando…
                              </p>
                            ) : productResults.length === 0 ? (
                              <p className="px-3 py-2 text-xs text-zinc-400">
                                {productQuery.trim()
                                  ? "No encontramos publicaciones con ese término."
                                  : "No tenés publicaciones visibles para ofertar."}
                              </p>
                            ) : (
                              productResults.map((p) => {
                                const active = p._id === selectedProductId;
                                return (
                                  <button
                                    key={p._id}
                                    type="button"
                                    onClick={() => {
                                      setSelectedProductId(p._id);
                                      setSelectedProductLabel(
                                        `${p.name} — ${fmtMoney(p.price, p.currency)}`,
                                      );
                                    }}
                                    className={`w-full flex items-center gap-2 px-3 py-2 text-left text-xs hover:bg-zinc-50 dark:hover:bg-zinc-800 ${
                                      active ? "bg-emerald-50 dark:bg-emerald-900/20" : ""
                                    }`}
                                  >
                                    {active && (
                                      <CheckCircle2
                                        size={13}
                                        className="shrink-0 text-emerald-600"
                                      />
                                    )}
                                    <span className="flex-1 min-w-0 truncate text-zinc-800 dark:text-zinc-200">
                                      {p.name}
                                    </span>
                                    <span className="shrink-0 font-semibold text-zinc-600 dark:text-zinc-300">
                                      {fmtMoney(p.price, p.currency)}
                                    </span>
                                  </button>
                                );
                              })
                            )}
                          </div>
                          <p className="text-[10px] text-zinc-400">
                            Se muestran hasta 20 resultados. Refiná la búsqueda o usá
                            “Pegar link”.
                          </p>
                        </div>
                      )}

                      {/* ── MODO PEGAR LINK ── */}
                      {pickMode === "url" && (
                        <div className="space-y-2">
                          <input
                            value={urlInput}
                            onChange={(e) => {
                              setUrlInput(e.target.value);
                              setUrlError("");
                            }}
                            placeholder="https://mercadonero.com/producto/tu-producto"
                            className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400"
                          />
                          <button
                            type="button"
                            onClick={resolveUrl}
                            disabled={resolvingUrl}
                            className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50"
                          >
                            {resolvingUrl ? "Verificando…" : "Verificar producto"}
                          </button>
                          {urlError && (
                            <p className="text-[11px] text-red-600">{urlError}</p>
                          )}
                          <p className="text-[10px] text-zinc-400">
                            Pegá el link de una publicación TUYA y publicada. Es el
                            atajo cuando sabés exactamente qué ofrecer.
                          </p>
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-300 mb-1">
                        Mensaje (opcional)
                      </label>
                      <textarea
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        maxLength={600}
                        rows={3}
                        placeholder="Ej: tengo stock disponible y envío a tu zona."
                        className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 resize-none"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={sending || !selectedProductId}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#FB6002] hover:bg-[#e05500] disabled:opacity-50 text-white px-5 py-2.5 font-semibold text-sm"
                    >
                      <Send size={15} />
                      {sending ? "Enviando..." : "Enviar oferta"}
                    </button>

                    {ofertaMsg && (
                      <p className="text-xs text-zinc-600 dark:text-zinc-300 flex items-start gap-1">
                        <Star size={13} className="mt-0.5 text-[#FB6002] shrink-0" />
                        {ofertaMsg}
                      </p>
                    )}
                    {myOffers.length > 0 && (
                      <p className="text-xs text-emerald-600">
                        Ya ofertaste {myOffers.length} producto(s) en este pedido.
                      </p>
                    )}
                  </form>
                )}
              </>
            )}

            {/* Pista sobre el comprador: nombre y zona, NO email/teléfono. */}
            {solicitud.authorSnapshot?.fullName && (
              <div className="mt-4 pt-4 border-t border-zinc-100 dark:border-zinc-800 flex items-start gap-2 text-xs text-zinc-500">
                <User size={14} className="mt-0.5" />
                <span>
                  Pedido de <strong>{solicitud.authorSnapshot.fullName}</strong>
                  {solicitud.authorSnapshot.city
                    ? ` · ${solicitud.authorSnapshot.city}`
                    : ""}
                </span>
              </div>
            )}
            <div className="mt-2 flex items-center gap-1 text-xs text-zinc-400">
              <Clock size={12} /> {deadlineLabel(solicitud.deadline)}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
