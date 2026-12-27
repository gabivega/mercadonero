import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Bot,
  Store,
  ShieldCheck,
  ArrowRight,
  Sparkles,
  Search,
  FileCode2,
  BadgeCheck,
  Coins,
  Users,
  Plus,
  Minus,
} from "lucide-react";
import { applyPageSeo } from "../Utils/seo";
import {
  AGENTIC_META,
  AGENTIC_ANSWER,
  AGENTIC_STEPS,
  AGENTIC_STAGES,
  AGENTIC_COMPARISON,
  AGENTIC_TODAY,
  AGENTIC_FAQ,
  AGENTIC_LINKS,
} from "../data/agenticContent";
import AgentPromptBox from "../components/AgentPromptBox";

// ════════════════════════════════════════════════════════════════════════════
// PÁGINA PÚBLICA: /agentic-commerce
// ────────────────────────────────────────────────────────────────────────────
// Capta el término "agentic commerce" (el que tiene volumen real de búsqueda)
// y lo explica para humanos en es-AR. El banner del Home navega acá, así que
// la ruta NO puede faltar (si falta, el banner es un callejón sin salida).
//
// ⚠️ REGLA DE HONESTIDAD (AGENTS.md §7c-bis / decisión D9):
//   Hoy los agentes SOLO CONSULTAN el catálogo y PUBLICAN PEDIDOS de compra
//   (demanda inversa). NO compran. La página NO puede prometer compras.
//
// El copy vive en UN solo lugar: frontend/src/data/agenticContent.js. Ese
// mismo archivo lo usa el prerender del backend, así el bot lee lo mismo que
// el humano. Si cambiás algo acá, no cambies el texto en el JSX: cambiá el
// data file.
// ════════════════════════════════════════════════════════════════════════════

const buyerHighlights = [
  {
    icon: Bot,
    title: "Que el agente busque por vos",
    text: "Le describís lo que necesitás en lenguaje natural y el agente consulta el catálogo con datos reales: precio, stock y condiciones.",
  },
  {
    icon: Search,
    title: "Información real, no estimaciones",
    text: "Los datos salen del mismo catálogo que ve un comprador humano. Nada de precios inventados por el modelo.",
  },
  {
    icon: ShieldCheck,
    title: "Protección en cada compra",
    text: "Toda compra está respaldada por el colateral del vendedor en un contrato inteligente. El agente nunca tiene acceso a tus claves.",
  },
  {
    icon: Coins,
    title: "Pedí y que te oferten",
    text: "Si no encontrás lo que querés, el agente publica un pedido de compra y los vendedores te ofrecen un producto de su catálogo.",
  },
];

const sellerHighlights = [
  {
    icon: Store,
    title: "Tu catálogo, visible para los agentes",
    text: "Tu stock, precios y fichas quedan disponibles en un formato que un modelo de lenguaje puede leer y entender sin scraping.",
  },
  {
    icon: ShieldCheck,
    title: "La misma garantía, más compradores",
    text: "El comercio agéntico no cambia las reglas del juego: agrega compradores, no riesgos nuevos.",
  },
  {
    icon: BadgeCheck,
    title: "Reputación que viaja",
    text: "Las reseñas y el historial son evidencia pública que un agente puede citar cuando recomienda.",
  },
  {
    icon: Users,
    title: "Preparado desde el día 0",
    text: "Mercado Nero ya expone su catálogo con datos estructurados para que un agente lo consulte sin acuerdos especiales.",
  },
];

// Acordeón accesible para el FAQ. El texto está en el DOM cuando está abierto;
// el JSON-LD (FAQPage) va aparte en el prerender, así los buscadores leen todo
// sin depender de un click.
function FaqItem({ item, open, onToggle }) {
  return (
    <div className="border-b border-gray-100 dark:border-zinc-800 last:border-none">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full flex items-start justify-between gap-4 py-4 text-left"
      >
        <span className="text-sm font-bold tracking-tight">{item.question}</span>
        <span className="shrink-0 mt-0.5 text-[#F26722]">
          {open ? <Minus size={16} /> : <Plus size={16} />}
        </span>
      </button>
      {open && (
        <p className="pb-4 text-xs md:text-sm text-gray-600 dark:text-zinc-400 leading-relaxed">
          {item.answer}
        </p>
      )}
    </div>
  );
}

export default function AgenticCommerce() {
  // SEO: title/description/canonical. El espejo para bots vive en
  // backend/src/services/prerenderAgenticPages.js (mismo AGENTIC_META).
  // ⚠️ Hay un useEffect: sin esto la SPA heredaba el title/description
  // globales del index.html y la landing no tenía metadatos propios.
  useEffect(() => {
    applyPageSeo({
      title: AGENTIC_META.title,
      description: AGENTIC_META.description,
      canonical: "https://mercadonero.com/agentic-commerce",
      image: "https://mercadonero.com/favicon-512.png",
    });
  }, []);

  const [openFaq, setOpenFaq] = useState(null);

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

          {/* Título en inglés (la query con volumen) + subtítulo en español. */}
          <h1 className="text-3xl md:text-5xl font-black tracking-tight leading-tight max-w-3xl mx-auto">
            {AGENTIC_META.h1}
          </h1>
          <p className="mt-2 text-lg md:text-2xl font-semibold text-gray-600 dark:text-zinc-400 max-w-2xl mx-auto">
            {AGENTIC_META.h1Sub}
          </p>

          <p className="mt-5 text-sm md:text-base text-gray-600 dark:text-zinc-400 max-w-2xl mx-auto leading-relaxed">
            {AGENTIC_ANSWER}
          </p>

          <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
            <a
              href="#conectar-agente"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-[#F26722] hover:bg-[#d95a1c] text-white text-sm font-bold transition-colors"
            >
              Conectá tu agente <ArrowRight size={16} />
            </a>
            <Link
              to={AGENTIC_LINKS.pedidos}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 hover:bg-gray-50 dark:hover:bg-white/10 text-sm font-bold transition-colors"
            >
              Ver pedidos buscados
            </Link>
          </div>

          <p className="mt-6 text-[11px] text-gray-500 dark:text-zinc-500 max-w-xl mx-auto leading-relaxed">
            Estado actual: los agentes pueden <b>consultar</b> el catálogo y{" "}
            <b>publicar un pedido</b> de compra. Todavía no compran.
          </p>
        </div>
      </section>

      {/* ── CÓMO FUNCIONA ────────────────────────────────────────────────── */}
      <section className="max-w-6xl mx-auto px-6 py-14">
        <div className="text-center mb-10">
          <h2 className="text-2xl md:text-3xl font-black tracking-tight">
            Cómo funciona el agentic commerce
          </h2>
          <p className="mt-3 text-sm text-gray-500 dark:text-zinc-400 max-w-xl mx-auto">
            Un agente hace el trabajo de buscar y comparar. La decisión y el
            pago siguen siendo tuyos.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {AGENTIC_STEPS.map((s) => (
            <div
              key={s.n}
              className="p-5 rounded-2xl bg-white dark:bg-zinc-900 border border-gray-100 dark:border-zinc-800/60"
            >
              <span className="text-3xl font-black text-[#F26722]/25">{s.n}</span>
              <h3 className="mt-2 font-bold text-sm tracking-tight">{s.title}</h3>
              <p className="mt-2 text-xs text-gray-500 dark:text-zinc-400 leading-relaxed">
                {s.text}
              </p>
            </div>
          ))}
        </div>

        {/* Las tres etapas */}
        <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-4">
          {AGENTIC_STAGES.map((s) => (
            <div
              key={s.label}
              className={`p-5 rounded-2xl border ${
                s.available
                  ? "bg-white dark:bg-zinc-900 border-gray-100 dark:border-zinc-800/60"
                  : "bg-gray-50 dark:bg-zinc-900/50 border-dashed border-gray-200 dark:border-zinc-800 opacity-80"
              }`}
            >
              <span
                className={`inline-block text-[10px] font-bold uppercase tracking-wide rounded-full px-2 py-0.5 mb-2 ${
                  s.available
                    ? "bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-400"
                    : "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-400"
                }`}
              >
                {s.available ? "Disponible hoy" : "Todavía experimental"}
              </span>
              <h3 className="text-sm font-bold tracking-tight">{s.label}</h3>
              <p className="mt-1.5 text-xs text-gray-500 dark:text-zinc-400 leading-relaxed">
                {s.text}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* ── COMPARATIVA ──────────────────────────────────────────────────── */}
      <section className="max-w-6xl mx-auto px-6 py-10">
        <div className="rounded-3xl border border-gray-100 dark:border-zinc-800/60 bg-white dark:bg-zinc-900 p-6 md:p-10 overflow-x-auto">
          <h2 className="text-xl md:text-2xl font-black tracking-tight mb-6">
            {AGENTIC_COMPARISON.title}
          </h2>
          <table className="w-full text-left border-collapse min-w-[640px]">
            <thead>
              <tr className="border-b-2 border-gray-200 dark:border-zinc-700">
                <th className="py-2 pr-4 text-xs text-gray-400"> </th>
                <th className="py-2 pr-4 text-xs font-bold">Comercio electrónico tradicional</th>
                <th className="py-2 text-xs font-bold text-[#F26722]">Agentic commerce</th>
              </tr>
            </thead>
            <tbody>
              {AGENTIC_COMPARISON.rows.map((r) => (
                <tr key={r.label} className="border-b border-gray-100 dark:border-zinc-800">
                  <td className="py-3 pr-4 text-xs font-semibold text-gray-500">
                    {r.label}
                  </td>
                  <td className="py-3 pr-4 text-xs text-gray-600 dark:text-zinc-400">
                    {r.traditional}
                  </td>
                  <td className="py-3 text-xs text-gray-800 dark:text-zinc-200">
                    {r.agentic}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* ── QUÉ SE PUEDE HACER HOY ───────────────────────────────────────── */}
      <section className="max-w-6xl mx-auto px-6 py-10">
        <div className="rounded-3xl border border-gray-100 dark:border-zinc-800/60 bg-white dark:bg-zinc-900 p-6 md:p-10">
          <h2 className="text-xl md:text-2xl font-black tracking-tight">
            {AGENTIC_TODAY.title}
          </h2>
          <p className="mt-2 text-xs md:text-sm text-gray-500 dark:text-zinc-400 max-w-2xl leading-relaxed">
            {AGENTIC_TODAY.lead}
          </p>

          <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <h3 className="text-sm font-bold text-green-700 dark:text-green-400 mb-2">
                Un agente ya puede
              </h3>
              <ul className="space-y-2">
                {AGENTIC_TODAY.can.map((c) => (
                  <li
                    key={c}
                    className="flex items-start gap-2 text-xs text-gray-600 dark:text-zinc-400 leading-relaxed"
                  >
                    <span className="mt-1 h-1.5 w-1.5 rounded-full bg-green-500 shrink-0" />
                    {c}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="text-sm font-bold text-red-700 dark:text-red-400 mb-2">
                Un agente todavía no puede
              </h3>
              <ul className="space-y-2">
                {AGENTIC_TODAY.cannot.map((c) => (
                  <li
                    key={c}
                    className="flex items-start gap-2 text-xs text-gray-600 dark:text-zinc-400 leading-relaxed"
                  >
                    <span className="mt-1 h-1.5 w-1.5 rounded-full bg-red-400 shrink-0" />
                    {c}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* ── PARA VENDEDORES ──────────────────────────────────────────────── */}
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

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {sellerHighlights.map((f) => {
              const Icon = f.icon;
              return (
                <div key={f.title} className="flex gap-3">
                  <div className="flex-shrink-0 mt-0.5">
                    <Icon size={16} className="text-[#F26722]" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold tracking-tight">{f.title}</h3>
                    <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400 leading-relaxed">
                      {f.text}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-6">
            <Link
              to={AGENTIC_LINKS.vender}
              className="inline-flex items-center gap-2 text-xs font-bold text-[#F26722] hover:underline"
            >
              Quiero vender en Mercado Nero <ArrowRight size={13} />
            </Link>
          </div>
        </div>
      </section>

      {/* ── PARA COMPRADORES ─────────────────────────────────────────────── */}
      <section className="max-w-6xl mx-auto px-6 py-10">
        <div className="rounded-3xl border border-gray-100 dark:border-zinc-800/60 bg-white dark:bg-zinc-900 p-6 md:p-10">
          <div className="flex items-center gap-3 mb-8">
            <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/20 text-blue-600 dark:text-blue-400">
              <Bot size={20} />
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
            {buyerHighlights.map((f) => {
              const Icon = f.icon;
              return (
                <div key={f.title} className="flex gap-3">
                  <div className="flex-shrink-0 mt-0.5">
                    <Icon size={16} className="text-blue-600 dark:text-blue-400" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold tracking-tight">{f.title}</h3>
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

      {/* ── CONECTAR TU AGENTE (CTA + PROMPT) ────────────────────────────── */}
      <section id="conectar-agente" className="max-w-6xl mx-auto px-6 py-10">
        <div className="text-center mb-8">
          <h2 className="text-2xl md:text-3xl font-black tracking-tight">
            Conectá tu agente con Mercado Nero
          </h2>
          <p className="mt-3 text-sm text-gray-500 dark:text-zinc-400 max-w-2xl mx-auto">
            Copiá las instrucciones y pegáselas a tu agente (ChatGPT, Claude o
            tu propio bot). En segundos entiende cómo consultar el catálogo y
            cómo publicar un pedido de compra para que los vendedores te oferten.
          </p>
        </div>

        <AgentPromptBox />

        {/* Links para agentes / devs */}
        <div className="mt-8 rounded-3xl border border-gray-100 dark:border-zinc-800/60 bg-white dark:bg-zinc-900 p-6 md:p-10">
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
            paginado, ficha de producto y categorías activas. Para publicar un
            pedido de compra también alcanza con un POST público: no hace falta
            registro, OTP ni wallet.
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
            <span className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-300">
              POST /api/agents/solicitudes
            </span>
          </div>

          <p className="mt-5 text-xs text-gray-500 dark:text-zinc-400">
            Descubrimiento automático:{" "}
            <a href={AGENTIC_LINKS.agentManifest} className="text-[#F26722] font-semibold hover:underline">
              manifest
            </a>{" "}
            ·{" "}
            <a href={AGENTIC_LINKS.agentDocs} className="text-[#F26722] font-semibold hover:underline">
              documentación
            </a>{" "}
            ·{" "}
            <a href={AGENTIC_LINKS.llms} className="text-[#F26722] font-semibold hover:underline">
              llms.txt
            </a>{" "}
            ·{" "}
            <a href={AGENTIC_LINKS.agentPrompt} className="text-[#F26722] font-semibold hover:underline">
              agent-prompt.md
            </a>
          </p>
        </div>
      </section>

      {/* ── FAQ ──────────────────────────────────────────────────────────── */}
      <section className="max-w-4xl mx-auto px-6 py-10 pb-20">
        <div className="text-center mb-8">
          <h2 className="text-2xl md:text-3xl font-black tracking-tight">
            Preguntas frecuentes
          </h2>
          <p className="mt-3 text-sm text-gray-500 dark:text-zinc-400">
            Todo lo que hay que saber sobre agentic commerce, sin humo.
          </p>
        </div>

        <div className="rounded-3xl border border-gray-100 dark:border-zinc-800/60 bg-white dark:bg-zinc-900 px-5 md:px-8">
          {AGENTIC_FAQ.map((item, idx) => (
            <FaqItem
              key={item.question}
              item={item}
              open={openFaq === idx}
              onToggle={() => setOpenFaq(openFaq === idx ? null : idx)}
            />
          ))}
        </div>

        <p className="mt-6 text-center text-xs text-gray-500 dark:text-zinc-400">
          ¿Querés publicar un pedido?{" "}
          <Link to={AGENTIC_LINKS.misPedidos} className="text-[#F26722] font-semibold hover:underline">
            Publicá tu pedido
          </Link>{" "}
          ·{" "}
          <Link to={AGENTIC_LINKS.pedidos} className="text-[#F26722] font-semibold hover:underline">
            Ver pedidos buscados
          </Link>{" "}
          ·{" "}
          <Link to={AGENTIC_LINKS.ayuda} className="text-[#F26722] font-semibold hover:underline">
            Centro de ayuda
          </Link>
        </p>
      </section>
    </div>
  );
}
