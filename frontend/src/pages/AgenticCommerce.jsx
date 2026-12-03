import React from "react";
import { Link } from "react-router-dom";
import {
  Bot,
  Store,
  ShoppingCart,
  ShieldCheck,
  Coins,
  Search,
  FileCode2,
  Lock,
  Zap,
  Users,
  BadgeCheck,
  ArrowRight,
  Sparkles,
} from "lucide-react";

// ════════════════════════════════════════════════════════════════════════════
// PÁGINA PÚBLICA: COMERCIO AGÉNTICO (banner "Preparados para el comercio agéntico")
// ────────────────────────────────────────────────────────────────────────────
// Explica, PARA HUMANOS, la propuesta de valor de que un agente de IA pueda
// operar en el marketplace. El banner del Home (BannerCarousel) navega acá, así
// que la ruta NO puede faltar (si falta, el banner es un callejón sin salida).
//
// ⚠️ REGLA DE HONESTIDAD (AGENTS.md §7c-bis / decisión D9):
// En esta etapa los agentes SOLO CONSULTAN el catálogo. NO compran. La página
// NO puede prometer compras: si el sitio promete algo que la API rechaza con
// 503, el agente (y el humano) pierden la confianza. Cuando se habiliten las
// compras hay que actualizar esta página y el discovery del backend JUNTOS.
//
// Contenido: genérico a propósito. El copy fino se define después.
// ════════════════════════════════════════════════════════════════════════════

const sellerFeatures = [
  {
    icon: Store,
    title: "Tu catálogo, visible para los agentes",
    text: "Tu stock, precios y fichas quedan disponibles en un formato que un modelo de lenguaje puede leer y entender sin scraping ni acuerdos especiales.",
  },
  {
    icon: ShieldCheck,
    title: "La misma garantía, más compradores",
    text: "El colateral del vendedor y el escrow ya protegen cada operación. El comercio agéntico no cambia las reglas del juego: agrega compradores, no riesgos nuevos.",
  },
  {
    icon: Zap,
    title: "Menos fricción, más operaciones",
    text: "Un agente puede comparar precios, stock y condiciones en segundos. Un vendedor que responde bien en datos gana antes de que un humano termine de buscar en otra pestaña.",
  },
  {
    icon: FileCode2,
    title: "Sin integraciones a medida",
    text: "No tenés que desarrollar una API propia ni sostener bots. Si tu producto está publicado en Mercado Nero, ya está en el circuito.",
  },
  {
    icon: BadgeCheck,
    title: "Reputación que viaja",
    text: "Las reseñas y el historial no quedan encerrados en una tienda: son evidencia pública que un agente puede citar cuando recomienda.",
  },
  {
    icon: Users,
    title: "Preparado, no improvisado",
    text: "Estamos abriendo el marketplace al comercio con agentes mientras el estándar se asienta. Llegás temprano a una cancha que se está armando.",
  },
];

const buyerFeatures = [
  {
    icon: Bot,
    title: "Que el agente busque por vos",
    text: "En vez de abrir diez pestañas, le pedís a tu asistente que encuentre lo que necesitás. El catálogo de Mercado Nero está pensado para que lo entienda.",
  },
  {
    icon: Search,
    title: "Información real, no estimaciones",
    text: "Precios, stock y condiciones salen del mismo catálogo que ve un comprador humano. Nada de datos inventados por el modelo.",
  },
  {
    icon: Lock,
    title: "Protección en cada compra",
    text: "El vendedor tiene su garantía bloqueada on-chain. Si algo sale mal, esa garantía respalda el reclamo. La IA ordena; el contrato protege.",
  },
  {
    icon: Coins,
    title: "Precios en pesos, sin letra chica",
    text: "La conversión de dólares a pesos la hace el servidor, no el agente. Lo que te muestran es lo mismo que te cobrarían.",
  },
];

const steps = [
  {
    n: "01",
    title: "Un agente llega al sitio",
    text: "Un asistente de IA entra a Mercado Nero, detecta que hay una API pública y avisa: \"acá puedo buscar\".",
  },
  {
    n: "02",
    title: "Lee el catálogo",
    text: "Consulta productos, precios, stock y categorías reales, con los mismos filtros que usaría una persona.",
  },
  {
    n: "03",
    title: "Te muestra lo mejor",
    text: "Compara, descarta y te sugiere una opción. Con el link directo a la ficha para que la cierres vos.",
  },
  {
    n: "04",
    title: "Vos compras",
    text: "La operación la hacés como siempre: con tu cuenta, tu pago y las mismas garantías de siempre.",
  },
];

export default function AgenticCommerce() {
  return (
    <div className="w-full bg-slate-50 dark:bg-[#1A1A1A] text-gray-900 dark:text-gray-100 transition-colors">
      {/* ── HERO ─────────────────────────────────────────────────────────── */}
      <section className="relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-[#F26722]/10 via-transparent to-blue-600/10 dark:from-[#F26722]/15 dark:to-blue-600/10" />
        <div className="relative max-w-6xl mx-auto px-6 py-16 md:py-24 text-center">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#F26722]/10 text-[#F26722] text-[11px] font-black uppercase tracking-widest mb-6">
            <Sparkles size={13} />
            Comercio agéntico
          </div>

          <h1 className="text-3xl md:text-5xl font-black tracking-tight leading-tight max-w-3xl mx-auto">
            Preparados para el comercio agéntico
          </h1>

          <p className="mt-5 text-sm md:text-base text-gray-600 dark:text-zinc-400 max-w-2xl mx-auto leading-relaxed">
            El primer marketplace del mundo donde los agentes de IA pueden
            operar de forma autónoma. Hoy pueden consultar todo el catálogo;
            las compras se habilitan en la próxima etapa.
          </p>

          <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              to="/productos"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-[#F26722] hover:bg-[#d95a1c] text-white text-sm font-bold transition-colors"
            >
              Ver el catálogo <ArrowRight size={16} />
            </Link>
            <Link
              to="/ayuda/vender"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 hover:bg-gray-50 dark:hover:bg-white/10 text-sm font-bold transition-colors"
            >
              Quiero vender
            </Link>
          </div>

          {/* Aviso de estado: honestidad sobre lo que existe HOY. */}
          <p className="mt-6 text-[11px] text-gray-500 dark:text-zinc-500 max-w-xl mx-auto leading-relaxed">
            Estado actual: los agentes pueden <b>consultar</b> productos, precios
            y stock. Todavía no pueden crear órdenes de compra.
          </p>
        </div>
      </section>

      {/* ── PASO A PASO ──────────────────────────────────────────────────── */}
      <section className="max-w-6xl mx-auto px-6 py-14">
        <div className="text-center mb-10">
          <h2 className="text-2xl md:text-3xl font-black tracking-tight">
            Cómo funciona
          </h2>
          <p className="mt-3 text-sm text-gray-500 dark:text-zinc-400 max-w-xl mx-auto">
            Un agente hace el trabajo de buscar y comparar. La decisión y el
            pago siguen siendo tuyos.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {steps.map((s) => (
            <div
              key={s.n}
              className="p-5 rounded-2xl bg-white dark:bg-zinc-900 border border-gray-100 dark:border-zinc-800/60"
            >
              <span className="text-3xl font-black text-[#F26722]/25">
                {s.n}
              </span>
              <h3 className="mt-2 font-bold text-sm tracking-tight">
                {s.title}
              </h3>
              <p className="mt-2 text-xs text-gray-500 dark:text-zinc-400 leading-relaxed">
                {s.text}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* ── VENDEDORES ───────────────────────────────────────────────────── */}
      <section className="max-w-6xl mx-auto px-6 py-10">
        <div className="rounded-3xl border border-gray-100 dark:border-zinc-800/60 bg-white dark:bg-zinc-900 p-6 md:p-10">
          <div className="flex items-center gap-3 mb-8">
            <div className="p-2.5 rounded-xl bg-orange-50 dark:bg-orange-950/20 text-[#F26722]">
              <Store size={20} />
            </div>
            <div>
              <h2 className="text-xl md:text-2xl font-black tracking-tight">
                Para vendedores
              </h2>
              <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
                Más superficie de venta, sin cambiar tu forma de trabajar.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {sellerFeatures.map((f) => {
              const Icon = f.icon;
              return (
                <div key={f.title} className="flex gap-3">
                  <div className="flex-shrink-0 mt-0.5">
                    <Icon size={16} className="text-[#F26722]" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold tracking-tight">
                      {f.title}
                    </h3>
                    <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400 leading-relaxed">
                      {f.text}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── COMPRADORES ──────────────────────────────────────────────────── */}
      <section className="max-w-6xl mx-auto px-6 py-10">
        <div className="rounded-3xl border border-gray-100 dark:border-zinc-800/60 bg-white dark:bg-zinc-900 p-6 md:p-10">
          <div className="flex items-center gap-3 mb-8">
            <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/20 text-blue-600 dark:text-blue-400">
              <ShoppingCart size={20} />
            </div>
            <div>
              <h2 className="text-xl md:text-2xl font-black tracking-tight">
                Para compradores
              </h2>
              <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
                Tu asistente busca. Vos decidís.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {buyerFeatures.map((f) => {
              const Icon = f.icon;
              return (
                <div key={f.title} className="flex gap-3">
                  <div className="flex-shrink-0 mt-0.5">
                    <Icon size={16} className="text-blue-600 dark:text-blue-400" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold tracking-tight">
                      {f.title}
                    </h3>
                    <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400 leading-relaxed">
                      {f.text}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── PARA EL QUE QUIERE INTEGRAR ──────────────────────────────────── */}
      <section className="max-w-6xl mx-auto px-6 py-10 pb-20">
        <div className="rounded-3xl border border-gray-100 dark:border-zinc-800/60 bg-white dark:bg-zinc-900 p-6 md:p-10">
          <div className="flex items-center gap-3 mb-6">
            <div className="p-2.5 rounded-xl bg-gray-100 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300">
              <FileCode2 size={20} />
            </div>
            <div>
              <h2 className="text-xl md:text-2xl font-black tracking-tight">
                ¿Sos un agente o estás construyendo uno?
              </h2>
              <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
                La API es pública y está documentada.
              </p>
            </div>
          </div>

          <p className="text-xs md:text-sm text-gray-600 dark:text-zinc-400 leading-relaxed max-w-2xl">
            El catálogo se puede consultar sin credenciales especiales: listado
            paginado, ficha de producto y categorías activas. Si querés
            registrarte como agente para obtener tu propia wallet y credenciales,
            también está disponible.
          </p>

          <div className="mt-5 flex flex-wrap gap-2 text-[11px] font-mono">
            <span className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-300">
              GET /api/product/products
            </span>
            <span className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-300">
              GET /api/product/{"{id}"}
            </span>
            <span className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-300">
              GET /api/product/categories
            </span>
          </div>

          <p className="mt-5 text-xs text-gray-500 dark:text-zinc-400">
            Descubrimiento automático:{" "}
            <a
              href="/api/agents"
              className="text-[#F26722] font-semibold hover:underline"
            >
              manifest
            </a>
            {" · "}
            <a
              href="/api/agents/docs"
              className="text-[#F26722] font-semibold hover:underline"
            >
              documentación
            </a>
            {" · "}
            <a href="/llms.txt" className="text-[#F26722] font-semibold hover:underline">
              llms.txt
            </a>
          </p>
        </div>
      </section>
    </div>
  );
}
