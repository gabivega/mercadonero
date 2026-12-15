// frontend/src/components/SolicitudesCarousel.jsx
//
// ════════════════════════════════════════════════════════════════════════════
// CARRUSEL DE PEDIDOS (DEMANDA INVERSA) para el HOME
// ────────────────────────────────────────────────────────────────────────────
// Espeja la estructura de `ProductCarousel` (mismo Swiper, mismos botones
// custom, mismo "Explorar todo") pero con CARDS de PEDIDOS en vez de productos:
// "esto es lo que la gente está buscando comprar".
//
// Decisiones:
//  · Se auto-oculta si no hay pedidos abiertos (devuelve null), igual que
//    ProductCarousel. Así el Home no queda con un título pelado mientras no
//    exista demanda publicada.
//  · Lee el feed público `GET /api/solicitudes` (no requiere sesión).
//  · El botón "Explorar todo" → /pedidos-buscados (página completa).
//  · Se gatea con SOLICITUDES_ENABLED: si la feature está apagada, el
//    componente no se muestra (el Home no debe linkear a una sección cerrada).
//
// ⚠️ `sectionId` distinto al de ProductCarousel es obligatorio: los botones de
//    navegación se enganchan por clase CSS global (`.swiper-button-next-<id>`).
//    Si se repite, Swiper engancha los dos carruseles al mismo botón.
// ════════════════════════════════════════════════════════════════════════════
import { useEffect, useState } from "react";
import { Swiper, SwiperSlide } from "swiper/react";
import { Navigation } from "swiper/modules";
import "swiper/css";
import "swiper/css/navigation";
import { ChevronLeft, ChevronRight, Clock, MapPin, Wallet, Sparkles } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { SOLICITUDES_ENABLED } from "../Utils/featureFlags";
import { fetchSolicitudes } from "../Utils/solicitudesApi";

const fmtMoney = (amount, currency = "ARS") => {
  const n = Number(amount) || 0;
  const formatted = n.toLocaleString("es-AR", {
    minimumFractionDigits: currency === "USD" ? 2 : 0,
    maximumFractionDigits: currency === "USD" ? 2 : 0,
  });
  return currency === "USD" ? `US$ ${formatted}` : `$ ${formatted}`;
};

const budgetLabel = (budget) => {
  if (!budget) return "A convenir";
  const { min = 0, max = 0, currency = "ARS" } = budget;
  if (!min && !max) return "A convenir";
  if (min && max) return `${fmtMoney(min, currency)} – ${fmtMoney(max, currency)}`;
  if (max) return `Hasta ${fmtMoney(max, currency)}`;
  return `Desde ${fmtMoney(min, currency)}`;
};

const deadlineLabel = (deadline) => {
  if (!deadline) return "Sin fecha límite";
  const ms = new Date(deadline).getTime() - Date.now();
  if (ms <= 0) return "Vencido";
  const days = Math.ceil(ms / (24 * 60 * 60 * 1000));
  if (days === 1) return "Vence hoy";
  return `Vence en ${days} días`;
};

export default function SolicitudesCarousel({
  title = "Pedidos buscados",
  sectionId = "solicitudes-home",
  limit = 12,
}) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    if (!SOLICITUDES_ENABLED) return;
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const data = await fetchSolicitudes({ page: 1, limit });
        if (cancelled) return;
        setItems((data?.solicitudes || []).slice(0, limit));
      } catch {
        if (!cancelled) setItems([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [limit]);

  // Feature apagada o sin pedidos: no mostramos nada (mismo criterio que
  // ProductCarousel con listas vacías).
  if (!SOLICITUDES_ENABLED) return null;
  if (!loading && items.length === 0) return null;

  return (
    <section className="mb-12 px-0">
      <div className="flex items-center justify-between mb-6">
        <div className="flex flex-col">
          <h2 className="text-2xl font-black italic uppercase tracking-tighter text-gray-900 dark:text-white leading-none flex items-center gap-2">
            <Sparkles className="text-[#F26722]" size={22} />
            {title}
          </h2>
          <div className="h-1 w-12 bg-[#F26722] mt-1" />
          <p className="text-xs text-zinc-500 mt-2">
            Lo que la gente está buscando. Si sos vendedor, ofrecé tu producto.
          </p>
        </div>
        <button
          onClick={() => navigate("/pedidos-buscados")}
          className="text-[#F26722] text-xs font-black uppercase tracking-widest hover:opacity-80 transition-opacity bg-transparent border-none p-0 cursor-pointer inline-flex items-center"
        >
          Ver todos →
        </button>
      </div>

      <div className="relative group">
        {loading ? (
          <div className="flex gap-5 overflow-hidden">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="min-w-[240px] h-48 bg-gray-100 dark:bg-zinc-800 animate-pulse rounded-[24px]"
              />
            ))}
          </div>
        ) : (
          <>
            <div className="relative w-full overflow-x-clip px-0 -mx-0">
              <Swiper
                modules={[Navigation]}
                navigation={{
                  prevEl: `.swiper-button-prev-${sectionId}`,
                  nextEl: `.swiper-button-next-${sectionId}`,
                }}
                slidesPerView="auto"
                spaceBetween={20}
                className="w-full !overflow-visible"
              >
                {items.map((s) => (
                  <SwiperSlide key={s._id} style={{ width: "270px" }}>
                    <button
                      onClick={() => navigate(`/pedidos-buscados/${s._id}`)}
                      className="group/card w-full h-full text-left rounded-[24px] border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 hover:border-[#F26722]/60 hover:shadow-lg transition-all"
                    >
                      <div className="flex items-start justify-between gap-2">
                        {/* Altura FIJA de 2 líneas: iguala todas las cards. */}
                        <h3 className="font-bold text-sm text-zinc-900 dark:text-white leading-snug line-clamp-2 min-h-[2.5rem] group-hover/card:text-[#F26722] transition-colors">
                          {s.title}
                        </h3>
                        {s.isAgent && (
                          <span className="shrink-0 text-[9px] font-semibold uppercase tracking-wide bg-indigo-50 text-indigo-600 border border-indigo-200 rounded-full px-1.5 py-0.5">
                            IA
                          </span>
                        )}
                      </div>
                      {/* Altura FIJA (2 líneas, igual que la página
                          /pedidos-buscados): así todas las cards del carrusel
                          miden lo mismo y no bailan según el largo del texto. */}
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 leading-snug line-clamp-2 min-h-[2rem]">
                        {s.description}
                      </p>
                      <div className="mt-3 space-y-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                        <div className="flex items-center gap-1 font-semibold text-zinc-700 dark:text-zinc-300">
                          <Wallet size={12} className="text-[#F26722]" />
                          {budgetLabel(s.budget)}
                        </div>
                        {(s.delivery?.city || s.delivery?.province) && (
                          <div className="flex items-center gap-1">
                            <MapPin size={12} />
                            <span className="truncate">
                              {[s.delivery.city, s.delivery.province]
                                .filter(Boolean)
                                .join(", ")}
                            </span>
                          </div>
                        )}
                        <div className="flex items-center gap-1">
                          <Clock size={12} />
                          {deadlineLabel(s.deadline)}
                        </div>
                      </div>
                      <div className="mt-3 pt-2.5 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between text-[11px]">
                        <span className="text-zinc-500">
                          {s.offersCount || 0} oferta(s)
                        </span>
                        <span className="font-semibold text-[#F26722]">Ofrecer →</span>
                      </div>
                    </button>
                  </SwiperSlide>
                ))}
              </Swiper>
            </div>

            {/* Botones de navegación (mismo patrón que ProductCarousel). */}
            <button
              aria-label="Anterior"
              className={`swiper-button-prev-${sectionId} absolute left-0 top-1/2 -translate-y-1/2 -translate-x-6 z-20 bg-white dark:bg-zinc-900 border border-gray-100 dark:border-zinc-800 rounded-full p-3 shadow-xl hover:scale-110 transition-all hidden group-hover:flex items-center justify-center`}
            >
              <ChevronLeft className="w-6 h-6 text-gray-900 dark:text-white" />
            </button>
            <button
              aria-label="Siguiente"
              className={`swiper-button-next-${sectionId} absolute right-0 top-1/2 -translate-y-1/2 translate-x-6 z-20 bg-white dark:bg-zinc-900 border border-gray-100 dark:border-zinc-800 rounded-full p-3 shadow-xl hover:scale-110 transition-all hidden group-hover:flex items-center justify-center`}
            >
              <ChevronRight className="w-6 h-6 text-gray-900 dark:text-white" />
            </button>
          </>
        )}
      </div>
    </section>
  );
}
