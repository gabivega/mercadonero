import { useEffect } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  BadgeCheck,
  CircleHelp,
  Coins,
  HandCoins,
  Lightbulb,
  Rocket,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";
import FaqAccordion from "../components/FaqAccordion";
import { applyPageSeo, SITE_ORIGIN } from "../Utils/seo";
import {
  MARKETING_AFILIADOS_META,
  MARKETING_AFILIADOS_ANSWER,
  MARKETING_AFILIADOS_WHAT,
  MARKETING_AFILIADOS_STEPS,
  MARKETING_AFILIADOS_HOWTO,
  MARKETING_AFILIADOS_FAQ,
  MARKETING_AFILIADOS_LINKS,
} from "../data/marketingAfiliadosContent";

// ─────────────────────────────────────────────────────────────────────────────
// /marketing-de-afiliados — landing SEO informacional.
//
// Por qué existe:
//   "marketing de afiliados" (8,1K/mes) y variantes (~14,6K/mes) con KD 28% es
//   el cluster de búsqueda más grande que tenemos a mano. La intención es
//   informacional ("qué es", "cómo empezar"). Capturamos el cluster con una
//   guía honesta y enlazamos al producto real: el programa de afiliados.
//
// ⚠️ EL TEXTO VIVE EN src/data/marketingAfiliadosContent.js (fuente única).
//    El mismo archivo lo usa el prerender del backend. No hardcodees copy acá.
// ─────────────────────────────────────────────────────────────────────────────

const FAQ_ICONS = [CircleHelp, Lightbulb, Coins, Users, HandCoins, TrendingUp, BadgeCheck];
const STEP_ICONS = [Lightbulb, Coins, Rocket, Users, HandCoins];

export default function MarketingDeAfiliados() {

  useEffect(() => {
    applyPageSeo({
      title: MARKETING_AFILIADOS_META.title,
      description: MARKETING_AFILIADOS_META.description,
      canonical: `${SITE_ORIGIN}${MARKETING_AFILIADOS_LINKS.marketingLanding}`,
    });

    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: MARKETING_AFILIADOS_FAQ.map((f) => ({
        "@type": "Question",
        name: f.question,
        acceptedAnswer: { "@type": "Answer", text: f.answer },
      })),
    };
    const scriptId = "ld-json-faq-marketing-afiliados";
    document.getElementById(scriptId)?.remove();
    const script = document.createElement("script");
    script.id = scriptId;
    script.type = "application/ld+json";
    script.textContent = JSON.stringify(jsonLd);
    document.head.appendChild(script);
    return () => document.getElementById(scriptId)?.remove();
  }, []);

  return (
    <div className="w-full max-w-5xl mx-auto px-4 py-10 md:py-14">
      {/* ── HERO ── */}
      <header className="max-w-3xl">
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-orange-50 dark:bg-orange-950/30 text-[#F26722] text-[11px] font-black uppercase tracking-wider">
          <Sparkles size={13} /> Guía 2026 · Argentina
        </span>
        <h1 className="mt-4 text-3xl md:text-5xl font-black tracking-tight text-gray-900 dark:text-white leading-tight">
          {MARKETING_AFILIADOS_META.h1}
        </h1>
        {/* Respuesta directa (extracción para buscadores y LLMs). */}
        <p className="mt-4 text-sm md:text-base text-gray-600 dark:text-zinc-300 leading-relaxed">
          {MARKETING_AFILIADOS_ANSWER}
        </p>
        <div className="mt-6 flex flex-col sm:flex-row gap-3">
          <Link
            to={MARKETING_AFILIADOS_LINKS.afiliadosLanding}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#F26722] hover:brightness-110 text-white text-sm font-black uppercase tracking-wide transition-all"
          >
            Quiero ser afiliado <ArrowRight size={16} />
          </Link>
          <Link
            to={MARKETING_AFILIADOS_LINKS.dropshippingLanding}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl border border-gray-200 dark:border-zinc-700 text-sm font-bold text-gray-700 dark:text-zinc-200 hover:bg-gray-50 dark:hover:bg-zinc-900 transition-colors"
          >
            ¿Dropshipping o afiliado?
          </Link>
        </div>
      </header>

      {/* ── QUÉ ES ── */}
      <section className="mt-14">
        <h2 className="text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          {MARKETING_AFILIADOS_WHAT.title}
        </h2>
        <div className="mt-4 space-y-3 text-sm md:text-base text-gray-600 dark:text-zinc-300 leading-relaxed">
          {MARKETING_AFILIADOS_WHAT.paragraphs.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
      </section>

      {/* ── CÓMO EMPEZAR: PASO A PASO ── */}
      <section className="mt-14">
        <h2 className="text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          Cómo empezar con el marketing de afiliados
        </h2>
        <ol className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
          {MARKETING_AFILIADOS_STEPS.map((s, i) => {
            const Icon = STEP_ICONS[i % STEP_ICONS.length];
            return (
              <li
                key={s.n}
                className="p-5 rounded-2xl border border-gray-100 dark:border-zinc-800 bg-white dark:bg-zinc-900"
              >
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-lg bg-orange-50 dark:bg-orange-950/30 text-[#F26722] flex items-center justify-center">
                    <Icon size={16} />
                  </span>
                  <h3 className="font-bold text-gray-900 dark:text-zinc-100">{s.title}</h3>
                </div>
                <p className="mt-2 text-sm text-gray-600 dark:text-zinc-400 leading-relaxed">
                  {s.body}
                </p>
              </li>
            );
          })}
        </ol>
      </section>

      {/* ── CÓMO EMPEZAR: RESPUESTAS RÁPIDAS ── */}
      <section className="mt-14">
        <h2 className="text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          Empezar con el marketing de afiliados: lo esencial
        </h2>
        <div className="mt-5 grid grid-cols-1 md:grid-cols-3 gap-4">
          {MARKETING_AFILIADOS_HOWTO.map((h) => (
            <div
              key={h.question}
              className="p-5 rounded-2xl border border-[#F26722]/30 bg-orange-50/50 dark:bg-orange-950/10"
            >
              <h3 className="font-bold text-sm text-gray-900 dark:text-zinc-100">
                {h.question}
              </h3>
              <p className="mt-2 text-sm text-gray-600 dark:text-zinc-300 leading-relaxed">
                {h.answer}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* ── FAQ ── */}
      <section className="mt-14">
        <h2 className="text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          Preguntas frecuentes sobre marketing de afiliados
        </h2>
        <FaqAccordion
          items={MARKETING_AFILIADOS_FAQ}
          defaultOpen={0}
          icons={FAQ_ICONS}
          idPrefix="faq-marketing_afiliados_faq"
        />
      </section>

      {/* ── LINK INTERNO CRUZADO ── */}
      <section className="mt-14 p-6 rounded-2xl border border-gray-100 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-900">
        <h2 className="text-base md:text-lg font-black text-gray-900 dark:text-white">
          Seguí leyendo
        </h2>
        <ul className="mt-3 space-y-2 text-sm">
          <li>
            <Link
              to={MARKETING_AFILIADOS_LINKS.afiliadosLanding}
              className="font-bold text-[#F26722] hover:underline"
            >
              Programa de afiliados de Mercado Nero: ganá en USD sin invertir →
            </Link>
          </li>
          <li>
            <Link
              to={MARKETING_AFILIADOS_LINKS.dropshippingLanding}
              className="font-bold text-[#F26722] hover:underline"
            >
              Dropshipping en Argentina: qué es y cuánto cuesta →
            </Link>
          </li>
          <li>
            <Link
              to={MARKETING_AFILIADOS_LINKS.tiendaGratisLanding}
              className="font-bold text-[#F26722] hover:underline"
            >
              Tienda online gratis en Argentina: creá la tuya sin costos fijos →
            </Link>
          </li>
          <li>
            <Link
              to={MARKETING_AFILIADOS_LINKS.venderLanding}
              className="font-bold text-[#F26722] hover:underline"
            >
              Vender en Mercado Nero: comisión fija del 3% y cobro por adelantado →
            </Link>
          </li>
        </ul>
      </section>

      {/* ── CTA FINAL ── */}
      <section className="mt-10 text-center">
        <Link
          to={MARKETING_AFILIADOS_LINKS.afiliadosLanding}
          className="inline-flex items-center justify-center gap-2 px-8 py-4 rounded-2xl bg-[#F26722] hover:brightness-110 text-white text-sm md:text-base font-black uppercase tracking-wide transition-all"
        >
          <Rocket size={18} /> Empezá como afiliado ahora
        </Link>
        <p className="mt-3 text-[11px] text-gray-400 dark:text-zinc-500">
          Sin inversión, sin stock y sin atención al cliente.
        </p>
      </section>
    </div>
  );
}
