import { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import {
  Award,
  Coins,
  Gift,
  Sparkles,
  Lock,
  PackageOpen,
  Search,
  X,
  ArrowDownWideNarrow,
  TrendingUp,
  DollarSign,
  Clock,
  ShieldX,
  BadgeCheck,
  Send,
  BarChart3,
  Wallet,
  Loader2,
} from "lucide-react";

import { usePrivy } from "../../Utils/authClient";
import { useUserStore } from "../../store/useUserStore";
import { useSyncUser } from "../../Utils/userSync";
import AuthOnboarding from "../../components/AuthOnboarding";
import ReferralProductItem from "../../components/ReferralProductItem";
import ReferralDemoGrid from "../../components/ReferralDemoGrid";
import LoadingSpinner from "../../components/LoadingSpinner";
import {
  getUsdRate,
  calcReferralSplit,
  formatUsdt,
} from "../../Utils/referralUtils";


// ─────────────────────────────────────────────────────────────────────────────
// OJO: los datos del ejemplo para visitantes (sin login) viven en
// `ReferralDemoGrid` (5 productos hardcodeados). Acá sólo se calculan los
// productos REALES de la grilla del referidor aprobado.
// ─────────────────────────────────────────────────────────────────────────────


export default function Referrals() {
  const { authenticated, getAccessToken } = usePrivy();
  const dbUser = useUserStore((s) => s.dbUser);
  const setDbUser = useUserStore((s) => s.setDbUser);
  const { syncUser } = useSyncUser(setDbUser);

  // Modal de registro/onboarding (mismo que usa el resto del sitio).
  const [onboardingOpen, setOnboardingOpen] = useState(false);

    // Cotización USDT para el ejemplo simulado.
  const [usdRate, setUsdRate] = useState(null);

  // % que se lleva el REFERIDOR en el reparto del reward (configurable, default
  // 75). Lo leemos del backend para que el ej. simulado y la grilla muestren
  // EXACTAMENTE lo que se va a acreditar.
  const [referrerSharePercent, setReferrerSharePercent] = useState(75);

  // Estado del usuario frente al programa de afiliados (gate de la vista).
  const [refStatus, setRefStatus] = useState(null); // { referralStatus, profileCompleted, ... }
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [requestError, setRequestError] = useState("");

  // Productos habilitados para referir (solo para referidores aprobados).
  const [products, setProducts] = useState([]);
  const [loadingProducts, setLoadingProducts] = useState(false);

  // Resumen de recompensas (saldo retirable como referidor + crédito seller).
    const [rewards, setRewards] = useState(null);
  // Estado del retiro (modal + loading).
  // ⚠️ RETIRO DESHABILITADO (2026-12): el pago on-chain del retiro de referidos
  // NO EXISTE todavía; el claim se resuelve MANUALMENTE desde el admin.
  // `withdrawOpen` se mantiene (siempre en false) para poder devolver el modal
  // el día que exista el pago real. El botón está deshabilitado y
  // POST /api/referral/withdraw responde 501. Ver AGENTS.md §10b / A10.
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawError, setWithdrawError] = useState("");

    useEffect(() => {
    let active = true;
    getUsdRate()
      .then((rate) => active && setUsdRate(rate))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Cargamos el reparto vigente (referidor/comprador) una vez con sesión.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const token = await getAccessToken?.();
        if (!token) return;
        const { data } = await axios.get(
          `${import.meta.env.VITE_SERVER_URL}/api/referral`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const share = Number(data?.referral?.referrerSharePercent);
        if (active && Number.isFinite(share)) setReferrerSharePercent(share);
      } catch {
        /* default 75 */
      }
    })();
    return () => {
      active = false;
    };
  }, [getAccessToken]);

  const isLoggedIn = authenticated && dbUser;

  // Cargamos el estado de referidor cada vez que hay sesión.
  const fetchStatus = useCallback(async () => {
    if (!authenticated) {
      setRefStatus(null);
      return;
    }
    setLoadingStatus(true);
    try {
      const token = await getAccessToken();
      const { data } = await axios.get(
        `${import.meta.env.VITE_SERVER_URL}/api/referral/status`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (data?.success) setRefStatus(data.status);
    } catch {
      /* noop */
    } finally {
      setLoadingStatus(false);
    }
  }, [authenticated, getAccessToken]);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  // Carga el resumen de recompensas (se usa en el panel del referidor).
  const fetchRewards = useCallback(async () => {
    if (!authenticated) {
      setRewards(null);
      return;
    }
    try {
      const token = await getAccessToken();
      const { data } = await axios.get(
        `${import.meta.env.VITE_SERVER_URL}/api/rewards/summary`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (data?.success) setRewards(data);
    } catch {
      /* noop */
    }
  }, [authenticated, getAccessToken]);

  useEffect(() => {
    fetchRewards();
  }, [fetchRewards]);

  const isApproved = refStatus?.referralStatus === "approved";
  const profileCompleted =
    refStatus?.profileCompleted ||
    Boolean(
      dbUser?.profileCompleted ||
        (dbUser?.firstName && dbUser?.lastName && dbUser?.dni && dbUser?.phone),
    );

  // Cargamos los productos con referido habilitado SOLO si es referidor aprobado.
  useEffect(() => {
    if (!isApproved) {
      setProducts([]);
      return;
    }
    let active = true;
    setLoadingProducts(true);
    // Endpoint correcto: /api/product/products (el carrusel y las categorías
    // usan el mismo). NUNCA /api/product?category=... porque ese path cae en
    // getProductById (:id) y devuelve 404.
    axios
      .get(`${import.meta.env.VITE_SERVER_URL}/api/product/products`, {
        params: { category: "referral" },
      })
      .then(({ data }) => {
        if (active) setProducts(data?.products || []);
      })
      .catch(() => {
        if (active) setProducts([]);
      })
      .finally(() => {
        if (active) setLoadingProducts(false);
      });
    return () => {
      active = false;
    };
  }, [isApproved]);

  // Enviar la solicitud para ser referidor.
  const handleRequest = async () => {
    setRequestError("");
    setRequesting(true);
    try {
      const token = await getAccessToken();
      await axios.post(
        `${import.meta.env.VITE_SERVER_URL}/api/referral/request`,
        {},
        { headers: { Authorization: `Bearer ${token}` } },
      );
      await fetchStatus();
      // Refrescamos el usuario global por si cambió el estado persistido.
      await syncUser();
    } catch (err) {
      const code = err?.response?.data?.code;
      if (code === "PROFILE_INCOMPLETE") {
        setOnboardingOpen(true);
      } else {
        setRequestError(
          err?.response?.data?.message ||
            "No pudimos enviar tu solicitud. Probá de nuevo.",
        );
      }
    } finally {
      setRequesting(false);
    }
  };

    // ⚠️ DESHABILITADO (2026-12): se deja el código pero NO se puede disparar.
  // Este handler llamaba a POST /api/referral/withdraw, que descuenta el saldo
  // en la base SIN transferir nada (el envío on-chain nunca se implementó).
  // Con el claim manual desde el admin, un click acá hacía perder el saldo.
  // El endpoint ahora responde 501. Al implementar el pago real, restaurar el
  // botón y sacar el 501 del controller.
  const handleWithdraw = async () => {
    setWithdrawError("");
    const amount = Number(String(withdrawAmount).replace(",", "."));
    const withdrawable = rewards?.referrerWithdrawableUsd || 0;
    if (!Number.isFinite(amount) || amount <= 0) {
      setWithdrawError("Ingresá un monto válido.");
      return;
    }
    if (amount > withdrawable + 1e-9) {
      setWithdrawError("El monto supera tu saldo retirable.");
      return;
    }
    setWithdrawing(true);
    try {
      const token = await getAccessToken();
      await axios.post(
        `${import.meta.env.VITE_SERVER_URL}/api/referral/withdraw`,
        { amountUsd: amount },
        { headers: { Authorization: `Bearer ${token}` } },
      );
      setWithdrawOpen(false);
      setWithdrawAmount("");
      await Promise.all([fetchRewards(), fetchStatus()]);
    } catch (err) {
      setWithdrawError(
        err?.response?.data?.error ||
          err?.response?.data?.message ||
          "No pudimos procesar el retiro. Probá de nuevo.",
      );
    } finally {
      setWithdrawing(false);
    }
  };

  // ── FILTROS Y ORDEN (client-side) ──
  // Los productos de referidos suelen ser pocos, así que filtramos en el
  // front: respuesta instantánea y sin roundtrips.
  const [query, setQuery] = useState("");
  // Orden por defecto: mayor recompensa (lo que más le interesa a quien refiere).
  const [sortBy, setSortBy] = useState("reward"); // reward | price_asc | price_desc

  // Precio final efectivo (oferta si está activa) y recompensa en USDT por venta.
  const getPrice = (p) => Number(p?.sale?.active ? p.sale.price : p.price) || 0;
    const getRewardUsd = (p) => {
    const { referrerUsd } = calcReferralSplit(
      getPrice(p),
      Number(p?.referral?.percent) || 0,
      usdRate,
      referrerSharePercent,
    );
    return referrerUsd;
  };

  const visibleProducts = useMemo(() => {
    const q = query.trim().toLowerCase();

    // 1) Filtro por texto: nombre, marca y categoría (con guiones → espacios).
    let list = products;
    if (q) {
      list = products.filter((p) => {
        const haystack = [
          p?.name,
          p?.brand,
          p?.category?.replace(/-/g, " "),
          p?.subCategory?.replace(/-/g, " "),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return haystack.includes(q);
      });
    }

    // 2) Orden. Hacemos una copia para no mutar el array original del render.
    const sorted = [...list];
    if (sortBy === "reward") {
      // Mayor recompensa primero. Si aún no hay cotización, cae al % ofrecido.
      sorted.sort((a, b) => {
        const ra = usdRate ? getRewardUsd(a) : Number(a?.referral?.percent) || 0;
        const rb = usdRate ? getRewardUsd(b) : Number(b?.referral?.percent) || 0;
        return rb - ra;
      });
    } else if (sortBy === "price_asc") {
      sorted.sort((a, b) => getPrice(a) - getPrice(b));
    } else if (sortBy === "price_desc") {
      sorted.sort((a, b) => getPrice(b) - getPrice(a));
    }
    return sorted;
  }, [products, query, sortBy, usdRate, referrerSharePercent]);

  const isFiltering = query.trim().length > 0;

  return (
    <div className="w-full bg-white dark:bg-zinc-950 rounded-2xl border border-gray-100 dark:border-zinc-800/60 overflow-hidden shadow-sm">
      {/* ── HEADER (imagen de fondo con overlay negro para legibilidad) ── */}
      <div
        className="relative w-full px-6 md:px-10 py-8 md:py-12 bg-cover bg-center"
        style={{ backgroundImage: "url(/assets/img/referidos-bg.jpg)" }}
      >
        {/* Overlay negro para que el texto blanco siga legible sobre la imagen. */}
        <div className="absolute inset-0 bg-black/60" aria-hidden="true" />
        <div className="relative z-10">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/20 text-white text-[11px] font-bold uppercase tracking-wider mb-3">
          <Coins size={13} /> Programa de afiliados
        </span>
        <div className="flex items-center gap-3 flex-wrap">
          <h2 className="text-2xl md:text-4xl font-black tracking-tight text-white">
            Ganá en USD sin inversión
          </h2>
          {isApproved && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white text-[#F26722] text-[11px] font-black uppercase tracking-wider">
              <BadgeCheck size={14} /> Afiliado activo
            </span>
          )}
        </div>
        <p className="text-xs md:text-sm text-white/90 mt-2 max-w-xl">
                    Compartí productos habilitados y ganá una recompensa en tu wallet por
          cada venta que se concrete con tu enlace. Tu contacto también recibe su
          reintegro: En Mercado Nero, ganamos todos.
        </p>
        </div>
      </div>

      {/* ── CONTENIDO PRINCIPAL ── */}
      <div className="p-6 md:p-10 space-y-10">
        {/* ⚙️ MECÁNICA */}
        <div>
          <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-6 flex items-center gap-2">
            <Award className="w-5 h-5 text-[#F26722]" /> Mecanica del Sistema de Afiliados
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Paso 1 */}
            <div className="p-5 bg-white dark:bg-zinc-900 rounded-xl border border-gray-100 dark:border-zinc-800/80 space-y-3">
              <div className="flex flex-row gap-2">
                <div className="w-8 h-8 rounded-lg bg-orange-50 dark:bg-orange-950/20 text-[#F26722] flex items-center justify-center font-bold text-sm">
                  1
                </div>
                <h4 className="font-bold text-gray-800 dark:text-zinc-100 text-sm md:text-base">
                  Buscá productos con recompensa por referir
                </h4>
              </div>
              <p className="text-xs md:text-sm text-gray-500 dark:text-zinc-400 leading-relaxed">
                Cada vendedor decide qué % de recompensa ofrece por producto.
                Podés ver el monto en USD en el detalle de cada uno.
              </p>
            </div>

            {/* Paso 2 */}
            <div className="p-5 bg-white dark:bg-zinc-900 rounded-xl border border-gray-100 dark:border-zinc-800/80 space-y-3">
              <div className="flex flex-row gap-2">
                <div className="w-8 h-8 rounded-lg bg-orange-50 dark:bg-orange-950/20 text-[#F26722] flex items-center justify-center font-bold text-sm">
                  2
                </div>
                <h4 className="font-bold text-gray-800 dark:text-zinc-100 text-sm md:text-base">
                  Compartís el enlace del producto
                </h4>
              </div>
              <p className="text-xs md:text-sm text-gray-500 dark:text-zinc-400 leading-relaxed">
                Compartí el enlace del producto con tus contactos o redes
                sociales y ellos podrán adquirirlo con un reintegro extra.
              </p>
            </div>

            {/* Paso 3 */}
            <div className="p-5 bg-white dark:bg-zinc-900 rounded-xl border border-gray-100 dark:border-zinc-800/80 space-y-3">
              <div className="flex flex-row gap-2">
                <div className="w-8 h-8 rounded-lg bg-orange-50 dark:bg-orange-950/20 text-[#F26722] flex items-center justify-center font-bold text-sm">
                  3
                </div>
                <h4 className="font-bold text-gray-800 dark:text-zinc-100 text-sm md:text-base">
                  Recibí recompensa por cada venta concretada
                </h4>
              </div>
              <p className="text-xs md:text-sm text-gray-500 dark:text-zinc-400 leading-relaxed">
                Al cerrarse la orden, vas a recibir en tu wallet el porcentaje
                ofrecido por el vendedor; tu contacto también recibe su reintegro.
              </p>
            </div>
          </div>
        </div>

        {/* ── GRILLA DE EJEMPLO (visitantes y usuarios sin aprobar) ──
            Mostramos 5 cards IDÉNTICAS a las que ve un referidor aprobado
            (misma ProductCard + misma franja de ganancia), pero con datos
            hardcodeados.
            La condición es `!isApproved` (no `!isLoggedIn`): así también la
            ve quien tiene cuenta pero todavía no fue aprobado, que es justamente
            quien necesita entender el programa antes de pedir acceso. Al
            aprobado no se le muestra porque abajo ya tiene la grilla REAL. */}
        {!isApproved && (
          <div>
            <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-2 flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#F26722]" /> Así se ven los
              productos para referir
            </h3>
            <p className="text-xs text-gray-500 dark:text-zinc-400 mb-5">
              Ejemplos ilustrativos con montos reales según el reparto vigente
              ({Math.round(referrerSharePercent)}/
              {Math.round(100 - referrerSharePercent)}).{" "}
              {isLoggedIn
                ? "Cuando te aprueben como afiliado vas a ver así cada producto habilitado."
                : "Cuando seas afiliado vas a ver así cada producto habilitado."}
            </p>

            <ReferralDemoGrid
              usdRate={usdRate}
              sharePercent={referrerSharePercent}
              onShare={() => setOnboardingOpen(true)}
            />
          </div>
        )}

        {/* ── NO LOGUEADO: aviso + CTA de registro ── */}
        {!isLoggedIn && (
          <div className="p-6 md:p-8 rounded-2xl border border-[#F26722]/30 bg-orange-50/50 dark:bg-orange-950/10 text-center">
            <div className="w-12 h-12 rounded-full bg-orange-100 dark:bg-orange-950/40 text-[#F26722] flex items-center justify-center mx-auto mb-4">
              <Lock size={22} />
            </div>
            <h3 className="text-lg md:text-xl font-black text-gray-900 dark:text-white">
              Estas a un paso de ser afiliado
            </h3>
            <p className="text-xs md:text-sm text-gray-500 dark:text-zinc-400 mt-2 max-w-md mx-auto">
              Crea tu cuenta y completa tus datos basicos en un minuto para
              solicitar acceso al programa de afiliados.
            </p>
            <button
              type="button"
              onClick={() => setOnboardingOpen(true)}
              className="mt-5 inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#F26722] hover:brightness-110 text-white text-sm font-black uppercase tracking-wide transition-all"
            >
              Crear mi cuenta
            </button>
          </div>
        )}

        {/* ── LOGUEADO: gate del programa de afiliados ── */}
        {isLoggedIn && (loadingStatus || !refStatus) && (
          <div className="py-10 flex justify-center">
            <LoadingSpinner size="md" text="Verificando tu acceso..." />
          </div>
        )}

        {isLoggedIn && !loadingStatus && refStatus && (
          <>
            {/* 1) PERFIL INCOMPLETO: exigir onboarding tradicional */}
            {!profileCompleted && (
              <div className="p-6 md:p-8 rounded-2xl border border-[#F26722]/30 bg-orange-50/50 dark:bg-orange-950/10 text-center">
                <div className="w-12 h-12 rounded-full bg-orange-100 dark:bg-orange-950/40 text-[#F26722] flex items-center justify-center mx-auto mb-4">
                  <Lock size={22} />
                </div>
                <h3 className="text-lg md:text-xl font-black text-gray-900 dark:text-white">
                  Completa tu perfil para solicitar ser afiliado
                </h3>
                <p className="text-xs md:text-sm text-gray-500 dark:text-zinc-400 mt-2 max-w-md mx-auto">
                  Antes de sumarte al programa necesitamos tus datos básicos
                  (nombre, apellido, DNI y teléfono). Es rápido y solo lo hacés
                  una vez.
                </p>
                <button
                  type="button"
                  onClick={() => setOnboardingOpen(true)}
                  className="mt-5 inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#F26722] hover:brightness-110 text-white text-sm font-black uppercase tracking-wide transition-all"
                >
                  Completar mis datos
                </button>
              </div>
            )}

            {/* 2) PERFIL OK, PERO NO ES REFERIDOR: solicitar acceso */}
            {profileCompleted && refStatus.referralStatus === "none" && (
              <div className="p-6 md:p-8 rounded-2xl border border-[#F26722]/30 bg-orange-50/50 dark:bg-orange-950/10 text-center">
                <div className="w-12 h-12 rounded-full bg-orange-100 dark:bg-orange-950/40 text-[#F26722] flex items-center justify-center mx-auto mb-4">
                  <Send size={22} />
                </div>
                <h3 className="text-lg md:text-xl font-black text-gray-900 dark:text-white">
                  Solicitá acceso al programa de afiliados
                </h3>
                <p className="text-xs md:text-sm text-gray-500 dark:text-zinc-400 mt-2 max-w-md mx-auto">
                  Para mantener la calidad del programa, las solicitudes se
                  revisan manualmente. Enviá tu solicitud y te avisaremos cuando
                  esté aprobada.
                </p>
                {requestError && (
                  <p className="text-xs text-red-500 mt-3">{requestError}</p>
                )}
                <button
                  type="button"
                  onClick={handleRequest}
                  disabled={requesting}
                  className="mt-5 inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#F26722] hover:brightness-110 disabled:opacity-60 text-white text-sm font-black uppercase tracking-wide transition-all"
                >
                  <Send size={16} />
                  {requesting ? "Enviando..." : "Solicitar ser afiliado"}
                </button>
              </div>
            )}

            {/* 3) SOLICITUD PENDIENTE */}
            {profileCompleted && refStatus.referralStatus === "pending" && (
              <div className="p-6 md:p-8 rounded-2xl border border-amber-300/50 bg-amber-50/60 dark:bg-amber-950/10 text-center">
                <div className="w-12 h-12 rounded-full bg-amber-100 dark:bg-amber-950/40 text-amber-600 flex items-center justify-center mx-auto mb-4">
                  <Clock size={22} />
                </div>
                <h3 className="text-lg md:text-xl font-black text-gray-900 dark:text-white">
                  Tu solicitud está en revisión
                </h3>
                <p className="text-xs md:text-sm text-gray-500 dark:text-zinc-400 mt-2 max-w-md mx-auto">
                  Estamos revisando tu pedido para ser afiliado. Te vamos a
                  avisar en cuanto esté aprobado. Mientras tanto, podés seguir
                  usando la plataforma con normalidad.
                </p>
              </div>
            )}

            {/* 4) SOLICITUD RECHAZADA */}
            {profileCompleted && refStatus.referralStatus === "rejected" && (
              <div className="p-6 md:p-8 rounded-2xl border border-red-200/60 bg-red-50/50 dark:bg-red-950/10 text-center">
                <div className="w-12 h-12 rounded-full bg-red-100 dark:bg-red-950/40 text-red-600 flex items-center justify-center mx-auto mb-4">
                  <ShieldX size={22} />
                </div>
                <h3 className="text-lg md:text-xl font-black text-gray-900 dark:text-white">
                  Tu solicitud no fue aprobada
                </h3>
                {refStatus.reason && (
                  <p className="text-xs md:text-sm text-gray-500 dark:text-zinc-400 mt-2 max-w-md mx-auto">
                    Motivo: {refStatus.reason}
                  </p>
                )}
                <p className="text-xs md:text-sm text-gray-500 dark:text-zinc-400 mt-2 max-w-md mx-auto">
                  Si querés, podés volver a enviar tu solicitud.
                </p>
                {requestError && (
                  <p className="text-xs text-red-500 mt-3">{requestError}</p>
                )}
                <button
                  type="button"
                  onClick={handleRequest}
                  disabled={requesting}
                  className="mt-5 inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#F26722] hover:brightness-110 disabled:opacity-60 text-white text-sm font-black uppercase tracking-wide transition-all"
                >
                  <Send size={16} />
                  {requesting ? "Enviando..." : "Volver a solicitar"}
                </button>
              </div>
            )}

            {/* 5) APROBADO: mini dashboard + productos para referir */}
            {profileCompleted && refStatus.referralStatus === "approved" && (
              <>
                {/* ── MINI DASHBOARD (placeholder para la próxima iteración) ── */}
                <div>
                  <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-2 flex items-center gap-2">
                    <BarChart3 className="w-5 h-5 text-[#F26722]" /> Tu panel de afiliados
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-zinc-400 mb-4">
                    Resumen de las órdenes que ingresaron mediante tus enlaces.
                  </p>
                  {(() => {
                    const withdrawable = rewards?.referrerWithdrawableUsd || 0;
                    const usable = rewards?.usable?.totalUsableUsd || 0;
                    const sellerCredit = rewards?.sellerCreditPendingUsd || 0;
                    return (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                          {/* Saldo RETIRABLE (ganancia como referidor). */}
                          <div className="p-4 rounded-xl border border-[#F26722]/40 bg-orange-50/60 dark:bg-orange-950/20">
                            <p className="text-[11px] font-bold uppercase tracking-wide text-[#F26722]">
                              Saldo retirable
                            </p>
                            <p className="text-2xl font-black text-gray-900 dark:text-white mt-1">
                              {formatUsdt(withdrawable)}
                            </p>
                                                        {/* ⚠️ BOTÓN DESHABILITADO A PROPÓSITO (2026-12).
                                El formulario de retiro abre un modal que
                                llamaba a POST /api/referral/withdraw, que
                                descuenta el saldo SIN transferir nada (el pago
                                on-chain nunca se implementó). Hoy el claim se
                                hace MANUALMENTE desde el admin, así que el
                                botón se deja visible pero sin acción: el saldo
                                se muestra y nadie lo puede perder por un click.
                                Al implementar el pago real: re-habilitar este
                                onClick + sacar el 501 del controller. */}
                            <button
                              type="button"
                              onClick={() => {}}
                              disabled
                              title="El retiro se coordina manualmente con el equipo. Escribinos y lo procesamos."
                              className="mt-3 w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#F26722] text-white text-xs font-bold grayscale opacity-60 cursor-not-allowed"
                            >
                              <Wallet size={14} /> Retirar a mi wallet
                            </button>
                            <p className="mt-1.5 text-[10px] leading-snug text-center text-gray-500 dark:text-zinc-400">
                              Retiro manual: coordinamos la transferencia con
                              vos.
                            </p>
                          </div>

                          {/* Saldo USABLE por el comprador (checkout). */}
                          <div className="p-4 rounded-xl border border-gray-100 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                            <p className="text-[11px] font-bold uppercase tracking-wide text-gray-400">
                              Saldo de recompensas
                            </p>
                            <p className="text-2xl font-black text-gray-900 dark:text-white mt-1">
                              {formatUsdt(usable)}
                            </p>
                            <p className="text-[11px] text-gray-400 dark:text-zinc-500 mt-2">
                              Cashback + reintegros. Se usa para pagar en el
                              checkout.
                            </p>
                          </div>

                          {/* Crédito a favor del seller. */}
                          <div className="p-4 rounded-xl border border-gray-100 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                            <p className="text-[11px] font-bold uppercase tracking-wide text-gray-400">
                              A favor (ventas)
                            </p>
                            <p className="text-2xl font-black text-gray-900 dark:text-white mt-1">
                              {formatUsdt(sellerCredit)}
                            </p>
                            <p className="text-[11px] text-gray-400 dark:text-zinc-500 mt-2">
                              Compras pagadas con saldo. La plataforma te lo
                              transfiere.
                            </p>
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </div>

                {/* ── PRODUCTOS PARA REFERIR ── */}
                <div>
                  <div className="flex items-center justify-between gap-3 mb-1">
                    <h3 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                      <Gift className="w-5 h-5 text-[#F26722]" /> Productos para
                      referir
                    </h3>
                    {!loadingProducts && products.length > 0 && (
                      <span className="text-xs text-gray-400">
                        {products.length} disponible
                        {products.length !== 1 ? "s" : ""}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 dark:text-zinc-400 mb-5">
                    Compartí el enlace de cualquiera de estos productos y ganá en
                    cada venta. Elegí uno y tocá “Compartir y ganar”.
                  </p>

                  {/* ── BARRA DE FILTROS Y ORDEN ── */}
                  {!loadingProducts && products.length > 0 && (
                    <div className="flex flex-col gap-3 mb-5">
                      {/* Buscador */}
                      <div className="relative">
                        <Search
                          size={16}
                          className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
                        />
                        <input
                          type="text"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          placeholder="Buscar por nombre, marca o categoría..."
                          className="w-full bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-xl py-2.5 pl-9 pr-9 text-sm outline-none focus:ring-2 focus:ring-[#F26722] dark:text-white"
                        />
                        {isFiltering && (
                          <button
                            type="button"
                            onClick={() => setQuery("")}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-zinc-200"
                            aria-label="Limpiar búsqueda"
                          >
                            <X size={16} />
                          </button>
                        )}
                      </div>

                      {/* Botones de orden + contador */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-gray-400 mr-1">
                          <ArrowDownWideNarrow size={14} /> Ordenar
                        </span>
                        {[
                          {
                            key: "reward",
                            label: "Mayor recompensa",
                            Icon: TrendingUp,
                          },
                          {
                            key: "price_asc",
                            label: "Menor precio",
                            Icon: DollarSign,
                          },
                          {
                            key: "price_desc",
                            label: "Mayor precio",
                            Icon: DollarSign,
                          },
                        ].map(({ key, label, Icon }) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setSortBy(key)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                              sortBy === key
                                ? "bg-[#F26722] text-white"
                                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700"
                            }`}
                          >
                            <Icon size={13} /> {label}
                          </button>
                        ))}

                        <span className="text-xs text-gray-400 ml-auto">
                          {visibleProducts.length} resultado
                          {visibleProducts.length !== 1 ? "s" : ""}
                        </span>
                      </div>
                    </div>
                  )}

                  {loadingProducts ? (
                    <div className="py-16 flex justify-center">
                      <LoadingSpinner size="lg" text="Cargando productos..." />
                    </div>
                  ) : products.length === 0 ? (
                    <div className="py-14 rounded-2xl border border-dashed border-gray-200 dark:border-zinc-800 text-center">
                      <PackageOpen
                        size={32}
                        className="mx-auto text-gray-300 dark:text-zinc-600"
                      />
                      <p className="text-sm font-semibold text-gray-600 dark:text-zinc-300 mt-3">
                        Todavía no hay productos habilitados para referir
                      </p>
                      <p className="text-xs text-gray-400 dark:text-zinc-500 mt-1 max-w-sm mx-auto">
                        Cuando un vendedor active el programa de referidos en sus
                        productos, van a aparecer acá.
                      </p>
                    </div>
                  ) : visibleProducts.length === 0 ? (
                    <div className="py-14 rounded-2xl border border-dashed border-gray-200 dark:border-zinc-800 text-center">
                      <PackageOpen
                        size={32}
                        className="mx-auto text-gray-300 dark:text-zinc-600"
                      />
                      <p className="text-sm font-semibold text-gray-600 dark:text-zinc-300 mt-3">
                        Sin resultados para “{query}”
                      </p>
                      <p className="text-xs text-gray-400 dark:text-zinc-500 mt-1 max-w-sm mx-auto">
                        Probá con otra palabra o limpiá la búsqueda.
                      </p>
                      <button
                        type="button"
                        onClick={() => setQuery("")}
                        className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-[#F26722] text-white hover:brightness-110 transition-all"
                      >
                        <X size={14} /> Limpiar búsqueda
                      </button>
                    </div>
                  ) : (
                                        // En mobile: 1 columna ancha (producto full width). Desde sm:
                    // grilla de columnas de ancho fijo (170px), como antes.
                    <div className="grid grid-cols-1 sm:grid-cols-[repeat(auto-fill,170px)] gap-4 sm:justify-center">
                      {visibleProducts.map((product) => (
                        <div key={product._id} className="w-full sm:w-[170px]">
                          <ReferralProductItem product={product} sharePercent={referrerSharePercent} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>

      {/* ── Modal de retiro a wallet (ganancia como referidor) ── */}
      {withdrawOpen && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-center justify-center px-4">
          <div className="bg-white dark:bg-zinc-900 rounded-2xl shadow-xl w-full max-w-sm p-6 border border-gray-100 dark:border-zinc-800">
            <h3 className="text-lg font-black text-gray-900 dark:text-white flex items-center gap-2">
              <Wallet size={18} className="text-[#F26722]" /> Retirar a mi wallet
            </h3>
            <p className="text-xs text-gray-500 dark:text-zinc-400 mt-1">
              Retira tu ganancia como afiliado. Disponible:{" "}
              <b className="text-gray-800 dark:text-zinc-200">
                {formatUsdt(rewards?.referrerWithdrawableUsd || 0)}
              </b>
              .
            </p>
            <label className="block text-[11px] font-bold uppercase tracking-wide text-gray-400 mt-4 mb-1">
              Monto (USD)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={withdrawAmount}
              onChange={(e) => setWithdrawAmount(e.target.value)}
              className="w-full bg-gray-50 dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 rounded-xl py-2.5 px-3 text-sm outline-none focus:ring-2 focus:ring-[#F26722] dark:text-white"
            />
            {withdrawError && (
              <p className="text-xs text-red-500 mt-2">{withdrawError}</p>
            )}
            <div className="flex gap-2 mt-5">
              <button
                type="button"
                onClick={() => setWithdrawOpen(false)}
                disabled={withdrawing}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 dark:border-zinc-700 text-sm font-bold text-gray-600 dark:text-zinc-300 hover:bg-gray-50 dark:hover:bg-zinc-800 transition-all disabled:opacity-60"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleWithdraw}
                disabled={withdrawing}
                className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#F26722] text-white text-sm font-bold hover:brightness-110 transition-all disabled:opacity-60"
              >
                {withdrawing ? <Loader2 size={16} className="animate-spin" /> : <Wallet size={16} />}
                {withdrawing ? "Procesando..." : "Retirar"}
              </button>
            </div>
            <p className="text-[10px] text-gray-400 dark:text-zinc-500 mt-3 text-center">
              La transferencia a tu wallet se procesa manualmente y puede demorar.
            </p>
          </div>
        </div>
      )}

      {/* ── Modal de onboarding/registro ── */}
      {onboardingOpen && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm overflow-y-auto">
          <AuthOnboarding
            onComplete={async () => {
              setOnboardingOpen(false);
              // Refrescamos usuario y estado de referidor (profileCompleted).
              await syncUser();
              await fetchStatus();
            }}
            onClose={() => setOnboardingOpen(false)}
          />
        </div>
      )}
    </div>
  );
}
