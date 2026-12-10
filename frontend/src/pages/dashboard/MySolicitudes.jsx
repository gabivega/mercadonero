// frontend/src/pages/dashboard/MySolicitudes.jsx
//
// ════════════════════════════════════════════════════════════════════════════
// PÁGINA (comprador): "MIS PEDIDOS" — demanda inversa
// ────────────────────────────────────────────────────────────────────────────
// Un comprador (o un agente en su nombre) publica un PEDIDO de lo que quiere
// comprar y los vendedores se postulan. Esta página:
//   1. Lista los pedidos que publicó el usuario, con estado y # de ofertas.
//   2. Permite crear uno nuevo (formulario colapsable).
//   3. Permite cerrar un pedido y elegir una de las ofertas recibidas.
//
// Decisión de producto: NO hay botón "comprar la oferta". Elegir una oferta
// solo marca el pedido como `fulfilled` y enlaza al producto para que el
// comprador siga el checkout NORMAL (con colateral/escrow). Así la compra
// nunca se saltea la protección de la plataforma.
// ════════════════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Sparkles,
  Plus,
  ClipboardList,
  Package,
  Clock,
  ChevronDown,
  ChevronUp,
  X,
  Send,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import { usePrivy } from "../../Utils/authClient";
import { useUserStore } from "../../store/useUserStore";
import {
  fetchMySolicitudes,
  fetchSolicitud,
  createSolicitud,
  closeSolicitud,
  selectOffer,
} from "../../Utils/solicitudesApi";
import { LAUNCH_CATEGORIES } from "../../config/launchCategories";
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

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("es-AR") : "—");

// Valores iniciales del formulario. El `contact` lo completa el backend con el
// perfil del usuario para los campos que deje vacíos, pero el teléfono es lo que
// el vendedor usa para cerrar la oferta, así que lo pedimos explícito.
const EMPTY_FORM = {
  title: "",
  description: "",
  category: "",
  quantity: 1,
  budgetMin: "",
  budgetMax: "",
  budgetCurrency: "ARS",
  city: "",
  province: "",
  contactPhone: "",
  contactEmail: "",
};

export default function MySolicitudes() {
  const { getAccessToken } = usePrivy();
  const dbUser = useUserStore((s) => s.dbUser);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Formulario de creación
  const [showForm, setShowForm] = useState(params.get("nuevo") === "1");
  const [form, setForm] = useState(EMPTY_FORM);
  const [creating, setCreating] = useState(false);
  const [formMsg, setFormMsg] = useState("");
  const [formError, setFormError] = useState("");

  // Detalle expandido (ofertas de un pedido)
  const [expandedId, setExpandedId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await fetchMySolicitudes(getAccessToken, { limit: 50 });
      if (!data?.success) {
        setError(data?.message || "No pudimos cargar tus pedidos.");
        return;
      }
      setItems(data.solicitudes || []);
    } catch (e) {
      setError(e.message || "No pudimos cargar tus pedidos.");
    } finally {
      setLoading(false);
    }
  }, [getAccessToken]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Precargamos contacto del perfil para no hacerle repetir lo que ya cargó.
  useEffect(() => {
    if (!dbUser) return;
    setForm((f) =>
      f.contactPhone || f.contactEmail
        ? f
        : {
            ...f,
            contactPhone: dbUser.phone || "",
            contactEmail: dbUser.email || "",
          },
    );
  }, [dbUser]);

  const openForm = () => {
    setShowForm(true);
    setFormError("");
    setFormMsg("");
    // Quitamos ?nuevo de la URL para no reabrir el form si recarga.
    if (params.get("nuevo")) {
      params.delete("nuevo");
      setParams(params, { replace: true });
    }
  };

  const closeForm = () => {
    setShowForm(false);
    setForm(EMPTY_FORM);
    setFormError("");
    setFormMsg("");
  };

  const setField = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  const handleCreate = async (e) => {
    e.preventDefault();
    setFormError("");
    setFormMsg("");
    setCreating(true);
    try {
      const body = {
        title: form.title.trim(),
        description: form.description.trim(),
        category: form.category || undefined,
        quantity: Number(form.quantity) || 1,
        budget: {
          min: Number(form.budgetMin) || 0,
          max: Number(form.budgetMax) || 0,
          currency: form.budgetCurrency,
        },
        delivery: {
          mode: "any",
          city: form.city.trim(),
          province: form.province.trim(),
        },
        contact: {
          email: (form.contactEmail || "").trim(),
          phone: (form.contactPhone || "").trim(),
        },
      };
      await createSolicitud(getAccessToken, body);
      setFormMsg("¡Tu pedido quedó publicado! Los vendedores pueden ofertarte.");
      setForm(EMPTY_FORM);
      await load();
      // Cerramos el form tras un momento para que se vea el mensaje.
      setTimeout(() => {
        setShowForm(false);
        setFormMsg("");
      }, 1800);
    } catch (err) {
      setFormError(err.message || "No pudimos publicar el pedido.");
    } finally {
      setCreating(false);
    }
  };

  const handleClose = async (id) => {
    // Sin modal: el usuario ya sabía lo que estaba haciendo (botón "Cerrar").
    try {
      await closeSolicitud(getAccessToken, id, "Cerrado por el comprador.");
      await load();
    } catch (err) {
      setError(err.message || "No pudimos cerrar el pedido.");
    }
  };

  const handleSelectOffer = async (solicitudId, offerId) => {
    try {
      await selectOffer(getAccessToken, solicitudId, offerId);
      await load();
      setExpandedId(solicitudId); // mantener abierto para ver el efecto
    } catch (err) {
      setError(err.message || "No pudimos seleccionar la oferta.");
    }
  };

  const isEmpty = !loading && items.length === 0;
  // Publicar un pedido NO requiere tienda: cualquier usuario logueado puede
  // pedir. Se deja `loggedIn` explícito para no confundirlo con el gate de
  // vendedor (ese aplica solo a OFERTAR, ver SolicitudDetail).
  const loggedIn = Boolean(dbUser);

  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="text-2xl font-extrabold text-zinc-900 dark:text-white flex items-center gap-2">
            <ClipboardList className="text-[#FB6002]" size={24} /> Mis pedidos
          </h1>
          <p className="text-sm text-zinc-500 mt-1">
            Lo que buscás comprar. Publicá un pedido y que los vendedores te ofrezcan.
          </p>
        </div>
        {!showForm && loggedIn && (
          <button
            onClick={openForm}
            className="inline-flex items-center gap-2 rounded-full bg-[#FB6002] hover:bg-[#e05500] text-white px-5 py-2.5 font-semibold text-sm"
          >
            <Plus size={16} /> Nuevo pedido
          </button>
        )}
      </div>

      {error && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 text-red-700 px-4 py-3 text-sm">
          <AlertCircle size={16} /> {error}
        </div>
      )}

      {/* ── Formulario de creación ─────────────────────────────────────── */}
      {showForm && (
        <form
          onSubmit={handleCreate}
          className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 mb-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-zinc-900 dark:text-white">
              Publicar un pedido
            </h2>
            <button type="button" onClick={closeForm} className="p-1.5 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800">
              <X size={18} />
            </button>
          </div>

          <div>
            <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-300 mb-1">
              ¿Qué buscás? (título)
            </label>
            <input
              value={form.title}
              onChange={(e) => setField("title", e.target.value)}
              maxLength={120}
              placeholder="Ej: Notebook Ryzen 5 16GB para diseño"
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-300 mb-1">
              Contanos más (detalles, marca, estado, medidas…)
            </label>
                      <textarea
                        value={form.description}
                        onChange={(e) => setField("description", e.target.value)}
                        rows={4}
                        maxLength={3000}
                        placeholder="Quiero una notebook usada en buen estado, con al menos 16GB de RAM y batería que rinda."
                        className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 resize-none"
                      />
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-300 mb-1">
                Categoría (opcional)
              </label>
              <select
                value={form.category}
                onChange={(e) => setField("category", e.target.value)}
                // ⚠️ El <select> necesita color de TEXTO explícito: las
                // <option> del dropdown nativo las pinta el sistema operativo y,
                // sin `text-*`, heredaban un color claro sobre el fondo blanco
                // (categorías ilegibles). Con `text-zinc-900 dark:text-zinc-100`
                // se leen en ambos temas. Los <option> también lo llevan: en
                // Windows el color del option es independiente del select.
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100"
              >
                <option value="" className="text-zinc-900 bg-white dark:text-zinc-100 dark:bg-zinc-800">
                  Sin categoría
                </option>
                {LAUNCH_CATEGORIES.map((c) => (
                  <option
                    key={c.slug}
                    value={c.slug}
                    className="text-zinc-900 bg-white dark:text-zinc-100 dark:bg-zinc-800"
                  >
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-300 mb-1">
                Cantidad
              </label>
              <input
                type="number"
                min={1}
                max={999}
                value={form.quantity}
                onChange={(e) => setField("quantity", e.target.value)}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-300 mb-1">
                Moneda
              </label>
              <select
                value={form.budgetCurrency}
                onChange={(e) => setField("budgetCurrency", e.target.value)}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100"
              >
                <option value="ARS" className="text-zinc-900 bg-white dark:text-zinc-100 dark:bg-zinc-800">
                  ARS
                </option>
                <option value="USD" className="text-zinc-900 bg-white dark:text-zinc-100 dark:bg-zinc-800">
                  USD
                </option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-300 mb-1">
                Presupuesto mínimo (opcional)
              </label>
              <input
                type="number"
                min={0}
                value={form.budgetMin}
                onChange={(e) => setField("budgetMin", e.target.value)}
                placeholder="0"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-300 mb-1">
                Presupuesto máximo (opcional)
              </label>
              <input
                type="number"
                min={0}
                value={form.budgetMax}
                onChange={(e) => setField("budgetMax", e.target.value)}
                placeholder="0"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-300 mb-1">
                Ciudad (opcional)
              </label>
              <input
                value={form.city}
                onChange={(e) => setField("city", e.target.value)}
                placeholder="Rosario"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-300 mb-1">
                Provincia (opcional)
              </label>
              <input
                value={form.province}
                onChange={(e) => setField("province", e.target.value)}
                placeholder="Santa Fe"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-300 mb-1">
                Email de contacto
              </label>
              <input
                type="email"
                value={form.contactEmail}
                onChange={(e) => setField("contactEmail", e.target.value)}
                placeholder="comprador@mail.com"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-300 mb-1">
                Teléfono de contacto
              </label>
              <input
                value={form.contactPhone}
                onChange={(e) => setField("contactPhone", e.target.value)}
                placeholder="+54 9 11 1234-5678"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400"
              />
            </div>
          </div>

          <p className="text-xs text-zinc-500">
            Tu email o teléfono es lo que los vendedores usan para contactarte.
            Solo lo ven los vendedores que te oferten.
          </p>

          {formError && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 text-red-700 px-3 py-2 text-sm">
              <AlertCircle size={15} /> {formError}
            </div>
          )}
          {formMsg && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 px-3 py-2 text-sm">
              <CheckCircle2 size={15} /> {formMsg}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={closeForm}
              className="px-4 py-2 text-sm font-semibold text-zinc-600 dark:text-zinc-300"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-2 rounded-full bg-[#FB6002] hover:bg-[#e05500] disabled:opacity-50 text-white px-5 py-2.5 font-semibold text-sm"
            >
              <Send size={15} /> {creating ? "Publicando..." : "Publicar pedido"}
            </button>
          </div>
        </form>
      )}

      {/* ── Listado ────────────────────────────────────────────────────── */}
      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="animate-pulse h-24 rounded-xl bg-zinc-200 dark:bg-zinc-800" />
          ))}
        </div>
      ) : isEmpty ? (
        <div className="text-center py-16">
          <Sparkles className="mx-auto mb-3 text-zinc-300" size={44} />
          <h2 className="text-lg font-semibold text-zinc-700 dark:text-zinc-300">
            Todavía no publicaste pedidos
          </h2>
          <p className="text-sm text-zinc-500 mt-1">
            Contá qué buscás comprar y los vendedores te van a ofrecer opciones.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((s) => {
            const badge = statusBadge(s.status);
            const expanded = expandedId === s._id;
            return (
              <div
                key={s._id}
                className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
              >
                <div className="flex items-start gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-bold text-zinc-900 dark:text-white text-sm">
                        {s.title}
                      </h3>
                      <span className={`text-[10px] font-semibold border rounded-full px-2 py-0.5 ${badge.cls}`}>
                        {badge.label}
                      </span>
                      {s.isAgent && (
                        <span className="text-[10px] font-semibold uppercase bg-indigo-50 text-indigo-600 border border-indigo-200 rounded-full px-2 py-0.5">
                          Agente IA
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-500 mt-1 line-clamp-2">
                      {s.description}
                    </p>
                    <div className="mt-2 flex items-center gap-3 text-xs text-zinc-500 flex-wrap">
                      <span className="inline-flex items-center gap-1">
                        <Package size={12} /> {s.offersCount || 0} oferta(s)
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock size={12} /> Publicado {fmtDate(s.createdAt)}
                      </span>
                      <Link
                        to={`/pedidos-buscados/${s._id}`}
                        className="text-[#FB6002] font-semibold hover:underline"
                      >
                        Ver pedido
                      </Link>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    {s.status === "open" && (
                      <button
                        onClick={() => handleClose(s._id)}
                        className="text-xs font-semibold text-zinc-500 hover:text-red-600"
                      >
                        Cerrar
                      </button>
                    )}
                    {(s.offersCount || 0) > 0 && (
                      <button
                        onClick={() => setExpandedId(expanded ? null : s._id)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#FB6002]"
                      >
                        {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        Ofertas
                      </button>
                    )}
                  </div>
                </div>

                {/* Vista de ofertas: solo carga al expandir (perezosa). */}
                {expanded && <SolicitudOfertas solicitudId={s._id} onSelect={handleSelectOffer} />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Subcomponente: ofertas de una solicitud ─────────────────────────────────
// Trae el detalle SOLO cuando el usuario expande (no en la carga del listado,
// para no hacer N requests). El comprador puede marcar una oferta como elegida.
function SolicitudOfertas({ solicitudId, onSelect }) {
  const { getAccessToken } = usePrivy();
  const [offers, setOffers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Reusamos el endpoint de detalle (el service valida que soy el autor).
        const data = await fetchSolicitud(solicitudId, getAccessToken);
        if (!cancelled) setOffers(data.solicitud?.offers || []);
      } catch (e) {
        if (!cancelled) setErr(e.message || "No pudimos cargar las ofertas.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [solicitudId, getAccessToken]);

  if (loading) {
    return <p className="px-4 pb-4 text-xs text-zinc-400">Cargando ofertas...</p>;
  }
  if (err) {
    return <p className="px-4 pb-4 text-xs text-red-500">{err}</p>;
  }
  if (offers.length === 0) {
    return <p className="px-4 pb-4 text-xs text-zinc-400">Sin ofertas todavía.</p>;
  }

  return (
    <div className="px-4 pb-4 space-y-2 border-t border-zinc-100 dark:border-zinc-800 pt-3">
      {offers.map((o) => (
        <div
          key={o._id}
          className="flex items-center gap-3 rounded-lg border border-zinc-200 dark:border-zinc-800 p-2"
        >
          {o.snapshot?.image ? (
            <img src={o.snapshot.image} alt="" className="h-10 w-10 rounded object-cover" />
          ) : (
            <div className="h-10 w-10 rounded bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center">
              <Package size={16} className="text-zinc-400" />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold truncate">{o.snapshot?.name || "Producto"}</p>
            <p className="text-xs text-zinc-500 truncate">
              {o.seller?.shopName || "Vendedor"}
              {o.message ? ` · “${o.message}”` : ""}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-sm font-bold">
              {Number(o.snapshot?.price || 0).toLocaleString("es-AR")}{" "}
              {o.snapshot?.currency || "ARS"}
            </p>
            {o.selected ? (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                <CheckCircle2 size={11} /> Elegida
              </span>
            ) : (
              <button
                onClick={() => onSelect(solicitudId, o._id)}
                className="text-[10px] font-semibold text-[#FB6002] hover:underline"
              >
                Elegir esta
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
