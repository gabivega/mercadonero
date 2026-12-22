import { useEffect } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  BadgeCheck,
  CircleHelp,
  Coins,
  Rocket,
  ShieldCheck,
  Sparkles,
  Store,
  Wallet,
} from "lucide-react";
import FaqAccordion from "../components/FaqAccordion";
import { applyPageSeo, SITE_ORIGIN } from "../Utils/seo";
import {
  TIENDA_GRATIS_META,
  TIENDA_GRATIS_ANSWER,
  TIENDA_GRATIS_BENEFITS,
  TIENDA_GRATIS_ROWS,
  TIENDA_GRATIS_STEPS,
  TIENDA_GRATIS_FAQ,
  TIENDA_GRATIS_LINKS,
} from "../data/tiendaGratisContent";

// ─────────────────────────────────────────────────────────────────────────────
// /tienda-online-gratis — landing SEO de captación.
//
// Por qué existe:
//   "tienda online gratis" (880/mes) + "crear tienda online gratis" (390, KD 13)
//   + variantes (~2,9K/mes) es una intención de búsqueda con volumen real y
//   dificultad baja-media. Capturamos esa intención y la redirigimos a lo que
//   Mercado Nero ya ofrece: publicar gratis, 0 costo mensual, 3% fija por venta.
//
// ⚠️ EL TEXTO VIVE EN src/data/tiendaGratisContent.js (fuente única). El mismo
//    archivo lo usa el prerender del backend. No hardcodees copy acá.
// ─────────────────────────────────────────────────────────────────────────────

const FAQ_ICONS = [CircleHelp, Store, Coins, Wallet, BadgeCheck, ShieldCheck, Rocket];

export default function TiendaOnlineGratis() {

  useEffect(() => {
    applyPageSeo({
      title: TIENDA_GRATIS_META.title,
      description: TIENDA_GRATIS_META.description,
      canonical: `${SITE_ORIGIN}${TIENDA_GRATIS_LINKS.tiendaGratisLanding}`,
    });

    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: TIENDA_GRATIS_FAQ.map((f) => ({
        "@type": "Question",
        name: f.question,
        acceptedAnswer: { "@type": "Answer", text: f.answer },
      })),
    };
    const scriptId = "ld-json-faq-tienda-gratis";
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
          <Store size={13} /> Tienda gratis · Argentina
        </span>
        <h1 className="mt-4 text-3xl md:text-5xl font-black tracking-tight text-gray-900 dark:text-white leading-tight">
          {TIENDA_GRATIS_META.h1}
        </h1>
        {/* Respuesta directa (extracción para buscadores y LLMs). */}
        <p className="mt-4 text-sm md:text-base text-gray-600 dark:text-zinc-300 leading-relaxed">
          {TIENDA_GRATIS_ANSWER}
        </p>
        <div className="mt-6 flex flex-col sm:flex-row gap-3">
          <Link
            to={TIENDA_GRATIS_LINKS.venderLanding}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#F26722] hover:brightness-110 text-white text-sm font-black uppercase tracking-wide transition-all"
          >
            Quiero crear mi tienda gratis <ArrowRight size={16} />
          </Link>
          <Link
            to={TIENDA_GRATIS_LINKS.afiliadosLanding}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl border border-gray-200 dark:border-zinc-700 text-sm font-bold text-gray-700 dark:text-zinc-200 hover:bg-gray-50 dark:hover:bg-zinc-900 transition-colors"
          >
            ¿Buscás ganar sin stock? Conocé afiliados
          </Link>
        </div>
      </header>

      {/* ── BENEFICIOS ── */}
      <section className="mt-14">
        <p className="text-[11px] font-bold uppercase tracking-widest text-[#F26722]">
          {TIENDA_GRATIS_BENEFITS.eyebrow}
        </p>
        <h2 className="mt-1 text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          {TIENDA_GRATIS_BENEFITS.title}
        </h2>
        <ul className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-3">
          {TIENDA_GRATIS_BENEFITS.bullets.map((b, i) => (
            <li
              key={i}
              className="flex items-start gap-2.5 p-4 rounded-xl bg-white dark:bg-zinc-900 border border-gray-100 dark:border-zinc-800"
            >
              <BadgeCheck size={18} className="text-[#F26722] flex-shrink-0 mt-0.5" />
              <span className="text-sm text-gray-700 dark:text-zinc-300">{b}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* ── QUÉ INCLUYE TU CUENTA (tabla) ── */}
      <section className="mt-14">
        <h2 className="text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          Qué incluye tu cuenta
        </h2>
        <div className="mt-5 overflow-hidden rounded-2xl border border-gray-100 dark:border-zinc-800">
          <table className="w-full text-sm">
            <tbody>
              {TIENDA_GRATIS_ROWS.map((r, i) => (
                <tr
                  key={r.label}
                  className={i % 2 === 0 ? "bg-white dark:bg-zinc-950" : "bg-gray-50/60 dark:bg-zinc-900/60"}
                >
                  <td className="px-4 py-3 font-semibold text-gray-700 dark:text-zinc-200">
                    {r.label}
                  </td>
                  <td className="px-4 py-3 text-gray-900 dark:text-zinc-100 text-right">
                    {r.value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* ── PASOS ── */}
      <section className="mt-14">
        <h2 className="text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          Cómo crear tu tienda online gratis, paso a paso
        </h2>
        <ol className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
          {TIENDA_GRATIS_STEPS.map((s) => (
            <li
              key={s.n}
              className="p-5 rounded-2xl border border-gray-100 dark:border-zinc-800 bg-white dark:bg-zinc-900"
            >
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-orange-50 dark:bg-orange-950/30 text-[#F26722] flex items-center justify-center font-black text-sm">
                  {s.n}
                </span>
                <h3 className="font-bold text-gray-900 dark:text-zinc-100">{s.title}</h3>
              </div>
              <p className="mt-2 text-sm text-gray-600 dark:text-zinc-400 leading-relaxed">
                {s.body}
              </p>
            </li>
          ))}
        </ol>
      </section>

      {/* ── FAQ ── */}
      <section className="mt-14">
        <h2 className="text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          Preguntas frecuentes sobre crear una tienda online gratis
        </h2>
        <FaqAccordion
          items={TIENDA_GRATIS_FAQ}
          defaultOpen={0}
          icons={FAQ_ICONS}
          idPrefix="faq-tienda_gratis_faq"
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
              to={TIENDA_GRATIS_LINKS.venderLanding}
              className="font-bold text-[#F26722] hover:underline"
            >
              Vender en Mercado Nero: comisión fija del 3% y cobro por adelantado →
            </Link>
          </li>
          <li>
            <Link
              to={TIENDA_GRATIS_LINKS.afiliadosLanding}
              className="font-bold text-[#F26722] hover:underline"
            >
              Programa de afiliados: ganá en USD sin invertir →
            </Link>
          </li>
          <li>
            <Link
              to="/marketing-de-afiliados"
              className="font-bold text-[#F26722] hover:underline"
            >
              Marketing de afiliados en Argentina: qué es y cómo empezar →
            </Link>
          </li>
        </ul>
      </section>

      {/* ── CTA FINAL ── */}
      <section className="mt-10 text-center">
        <Link
          to={TIENDA_GRATIS_LINKS.venderLanding}
          className="inline-flex items-center justify-center gap-2 px-8 py-4 rounded-2xl bg-[#F26722] hover:brightness-110 text-white text-sm md:text-base font-black uppercase tracking-wide transition-all"
        >
          <Sparkles size={18} /> Creá tu tienda online gratis
        </Link>
        <p className="mt-3 text-[11px] text-gray-400 dark:text-zinc-500">
          Publicar es gratis. Solo pagás el 3% cuando vendés.
        </p>
      </section>
    </div>
  );
}
