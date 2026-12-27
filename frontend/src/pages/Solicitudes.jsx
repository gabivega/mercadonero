// frontend/src/pages/Solicitudes.jsx
//
// ════════════════════════════════════════════════════════════════════════════
// PÁGINA: "PEDIDOS BUSCADOS" — feed público de la DEMANDA INVERSA
// ────────────────────────────────────────────────────────────────────────────
// Acá el VENDEDOR ve lo que la gente está BUSCANDO comprar. Cada tarjeta es un
// pedido de un comprador (humano o agente IA) con su presupuesto, zona y plazo,
// y el vendedor puede ofrecer un producto propio.
//
// Flujo:
//   1. Cualquiera (con o sin sesión) ve el feed.
//   2. Un vendedor logueado abre el pedido → POST /:id/offers con un producto
//      suyo (link interno). La oferta NO crea un precio: el producto YA tiene el
//      suyo, y la compra termina en un checkout normal con colateral/escrow.
//
// Por qué el vendedor NO puede escribir un precio libre: así la oferta NO crea
// un mercado paralelo de subasta; el comprador siempre compra el producto real
// de la plataforma (protegido por garantía).
// ════════════════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Search,
  SlidersHorizontal,
  Clock,
  MapPin,
  Wallet,
  Package,
  RefreshCw,
  Sparkles,
  AlertCircle,
  ChevronRight,
} from "lucide-react";
import { usePrivy } from "../Utils/authClient";
import { SOLICITUDES_ENABLED } from "../Utils/featureFlags";
import { fetchSolicitudes } from "../Utils/solicitudesApi";
import AgentPromptBox from "../components/AgentPromptBox";

// Formato de moneda tolerante: ARS sin decimales, USD con 2. No usamos el
// helper de CurrencyFormatter para no arrastrar dependencias a esta página.
const fmtMoney = (amount, currency = "ARS") => {
  const n = Number(amount) || 0;
  const formatted = n.toLocaleString("es-AR", {
    minimumFractionDigits: currency === "USD" ? 2 : 0,
    maximumFractionDigits: currency === "USD" ? 2 : 0,
  });
  return currency === "USD" ? `US$ ${formatted}` : `$ ${formatted}`;
};

// Muestra el presupuesto en una sola línea legible.
const budgetLabel = (budget) => {
  if (!budget) return "Presupuesto a convenir";
  const { min = 0, max = 0, currency = "ARS" } = budget;
  if (!min && !max) return "Presupuesto a convenir";
  if (min && max) return `${fmtMoney(min, currency)} – ${fmtMoney(max, currency)}`;
  if (max) return `Hasta ${fmtMoney(max, currency)}`;
  return `Desde ${fmtMoney(min, currency)}`;
};

// Días restantes hasta el deadline. Devuelve texto corto para el badge.
const deadlineLabel = (deadline) => {
  if (!deadline) return "Sin fecha límite";
  const ms = new Date(deadline).getTime() - Date.now();
  if (ms <= 0) return "Vencido";
  const days = Math.ceil(ms / (24 * 60 * 60 * 1000));
  if (days === 1) return "Vence hoy";
  return `Vence en ${days} días`;
};

export default function Solicitudes() {
  const navigate = useNavigate();
  const { authenticated } = usePrivy();

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  // `searchInput` es el valor del input; `search` es el DEBOUNCED que viaja al
  // backend. Separarlos evita un request por tecla.
  const [searchInput, setSearchInput] = useState("");
  const [page, setPage] = useState(1);
  const [meta, setMeta] = useState({ hasMore: false, total: 0, totalPages: 1 });

  const load = useCallback(
    async (pageToLoad = 1) => {
      setLoading(true);
      setError("");
      try {
        const data = await fetchSolicitudes({
          page: pageToLoad,
          limit: 20,
          search: search || undefined,
        });
        if (!data?.success) {
          setError(data?.message || "No pudimos cargar los pedidos.");
          return;
        }
        setItems(pageToLoad === 1 ? data.solicitudes : (prev) => [...prev, ...data.solicitudes]);
        setMeta({
          hasMore: data.hasMore,
          total: data.total,
          totalPages: data.totalPages,
        });
        setPage(pageToLoad);
      } catch (e) {
        setError(e.message || "No pudimos cargar los pedidos.");
      } finally {
        setLoading(false);
      }
    },
    [search],
  );

  // Debounce del buscador (300ms): el usuario termina de escribir y recién ahí
  // se consulta al backend.
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const filteredCount = useMemo(() => items.length, [items]);

  // Feature apagada: no dejamos una página en blanco sino un aviso explícito.
  if (!SOLICITUDES_ENABLED) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-20 text-center">
        <Sparkles className="mx-auto mb-4 text-[#FB6002]" size={40} />
        <h1 className="text-2xl font-bold mb-2">Pedidos buscados</h1>
        <p className="text-zinc-500">
          Esta sección no está disponible por ahora. Volvé más tarde.
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      {/* ── Encabezado ─────────────────────────────────────────────────── */}
      <div className="mb-6 flex flex-col md:flex-row md:items-end md:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-zinc-900 dark:text-white flex items-center gap-2">
            <Sparkles className="text-[#FB6002]" size={28} />
            Pedidos buscados
          </h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-2 max-w-2xl">
            Lo que la gente está buscando comprar. Si sos vendedor, ofrecé un producto
            tuyo y que el comprador te elija. Vos no escribís precio: ofrecés un
            producto de la plataforma, protegido con garantía.
          </p>
        </div>
        {authenticated && (
          <div className="flex shrink-0 gap-2">
            {/* Publicar un pedido NO requiere ser vendedor: cualquier usuario
                logueado puede pedir. El gate de tienda aplica solo a OFERTAR. */}
            <button
              onClick={() => navigate("/mis-pedidos?nuevo=1")}
              className="inline-flex items-center gap-2 rounded-full bg-[#FB6002] hover:bg-[#e05500] text-white px-5 py-2.5 font-semibold text-sm transition-colors"
            >
              Publicar mi pedido
              <ChevronRight size={16} />
            </button>
            <button
              onClick={() => navigate("/mis-pedidos")}
              className="inline-flex items-center gap-2 rounded-full border border-zinc-300 dark:border-zinc-700 px-5 py-2.5 font-semibold text-sm text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors"
            >
              Mis pedidos
            </button>
          </div>
        )}
      </div>

      {/* ── Buscador ───────────────────────────────────────────────────── */}
      {/* AGENT PROMPT: el agente busca y publica el pedido. CTA para que el
          usuario pegue las instrucciones en su IA. Mismo box que /agentic-commerce. */}
      <div className="mb-6">
        <AgentPromptBox />
      </div>


      <div className="mb-6 flex items-center gap-2 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-full px-4 py-2 shadow-sm">
        <Search size={18} className="text-zinc-400" />
        <input
          type="text"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Buscá un pedido: notebook, talle, marca..."
          className="flex-1 bg-transparent outline-none text-sm text-zinc-800 dark:text-zinc-200 placeholder:text-zinc-400"
        />
        <span className="text-xs text-zinc-400 hidden sm:inline">
          {loading ? "..." : `${filteredCount} pedido(s)`}
        </span>
        <button
          onClick={() => load(1)}
          title="Actualizar"
          className="p-1.5 rounded-full hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500"
        >
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
        </button>
      </div>

      {/* ── Estado de error ────────────────────────────────────────────── */}
      {error && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 text-red-700 px-4 py-3 text-sm">
          <AlertCircle size={16} />
          {error}
        </div>
      )}

      {/* ── Listado ────────────────────────────────────────────────────── */}
      {loading && items.length === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="animate-pulse rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 h-40"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="text-center py-20">
          <Package className="mx-auto mb-4 text-zinc-300" size={48} />
          <h2 className="text-lg font-semibold text-zinc-700 dark:text-zinc-300">
            Todavía no hay pedidos
          </h2>
          <p className="text-sm text-zinc-500 mt-1">
            Cuando alguien publique qué necesita comprar, lo vas a ver acá.
          </p>
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            {items.map((s) => (
              <Link
                key={s._id}
                to={`/pedidos-buscados/${s._id}`}
                className="group rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 hover:border-[#FB6002]/60 hover:shadow-lg transition-all"
              >
                <div className="flex items-start justify-between gap-3">
                  {/* Altura FIJA de 2 líneas para que todas las cards midan lo
                      mismo, aunque el título ocupe 1 línea o 3: `line-clamp-2`
                      corta el texto y `min-h` reserva el espacio de las 2. */}
                  <h3 className="font-bold text-zinc-900 dark:text-white leading-snug line-clamp-2 min-h-[2.5rem] max-h-[2.5rem] group-hover:text-[#FB6002] transition-colors">
                    {s.title}
                  </h3>
                  {s.isAgent && (
                    <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide bg-indigo-50 text-indigo-600 border border-indigo-200 rounded-full px-2 py-0.5">
                      Agente IA
                    </span>
                  )}
                </div>
                <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1 leading-snug line-clamp-2 min-h-[2.5rem] max-h-[2.5rem]">
                  {s.description}
                </p>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                  <span className="inline-flex items-center gap-1 font-semibold text-zinc-700 dark:text-zinc-300">
                    <Wallet size={13} />
                    {budgetLabel(s.budget)}
                  </span>
                  {(s.delivery?.city || s.delivery?.province) && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin size={13} />
                      {[s.delivery.city, s.delivery.province].filter(Boolean).join(", ")}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <Clock size={13} />
                    {deadlineLabel(s.deadline)}
                  </span>
                </div>
                <div className="mt-3 pt-3 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between text-xs">
                  <span className="text-zinc-500">
                    {s.quantity > 1 ? `${s.quantity} unidades · ` : ""}
                    {s.offersCount || 0} oferta(s)
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-[#FB6002]">
                    Ver y ofrecer <ChevronRight size={13} />
                  </span>
                </div>
              </Link>
            ))}
          </div>

          {meta.hasMore && (
            <div className="mt-8 text-center">
              <button
                onClick={() => load(page + 1)}
                disabled={loading}
                className="inline-flex items-center gap-2 rounded-full border border-zinc-300 dark:border-zinc-700 px-6 py-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50"
              >
                <SlidersHorizontal size={14} />
                {loading ? "Cargando..." : "Ver más pedidos"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
