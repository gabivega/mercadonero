import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  BadgeCheck,
  Ban,
  ChevronDown,
  CircleDollarSign,
  Coins,
  HandCoins,
  HelpCircle,
  PackageCheck,
  Rocket,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import { applyPageSeo, SITE_ORIGIN } from "../Utils/seo";
import { usePrivy } from "../Utils/authClient";
import { useUserStore } from "../store/useUserStore";
import {
  AFILIADOS_META,
  AFILIADOS_WHY,
  AFILIADOS_COMPARISON,
  AFILIADOS_STEPS,
  AFILIADOS_HOWITWORKS,
  AFILIADOS_FAQ,
  AFILIADOS_LINKS,
} from "../data/afiliadosContent";

// ─────────────────────────────────────────────────────────────────────────────
// /afiliados — landing publica del programa de afiliados (antes "referidos").
//
// Por qué existe:
//   Captura la intención de búsqueda "dropshipping" y "afiliados" (dos términos
//   con volumen real en Argentina) y la redirige al producto que YA tenemos:
//   el programa de referidos. El copy compara, de forma honesta, el dropshipping
//   clásico con el modelo de afiliado de Mercado Nero.
//
// ⚠️ EL TEXTO VIVE EN src/data/afiliadosContent.js (fuente única). El mismo
//    archivo lo usa el prereender del backend. Si lo cambias acá, se cambia en
//    los dos lados. No hardcodees copy en este componente salvo etiquetas.
//
// ⚠️ La tabulación de la tabla comparativa usa una grilla de 3 columnas en
//    desktop. En mobile apila "Dropshipping" arriba de "Afiliado" por fila
//    para no generar scroll horizontal.
// ─────────────────────────────────────────────────────────────────────────────

const FAQ_ICONS = [HelpCircle, Coins, PackageCheck, CircleDollarSign, ShieldCheck, Users, Wallet, PackageCheck, HandCoins, ShieldCheck];

export default function Afiliados() {
  const navigate = useNavigate();
  const { authenticated } = usePrivy();
  const dbUser = useUserStore((s) => s.dbUser);

  // Acordeón de FAQ: índice abierto (null = todos cerrados).
  const [openFaq, setOpenFaq] = useState(0);

  // SEO: title/description/canonical + JSON-LD FAQPage. El espejo con el prerender
  // vive en backend/src/services/prerenderContentPages.js, que construye su
  // JSON-LD desde este mismo AFILIADOS_FAQ.
  useEffect(() => {
    applyPageSeo({
      title: AFILIADOS_META.title,
      description: AFILIADOS_META.description,
      canonical: `${SITE_ORIGIN}${AFILIADOS_LINKS.afiliadosLanding}`,
      image: `${SITE_ORIGIN}/assets/img/referidos-bg.jpg`,
    });

    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: AFILIADOS_FAQ.map((f) => ({
        "@type": "Question",
        name: f.question,
        acceptedAnswer: { "@type": "Answer", text: f.answer },
      })),
    };
    const scriptId = "ld-json-faq-afiliados";
    document.getElementById(scriptId)?.remove();
    const script = document.createElement("script");
    script.id = scriptId;
    script.type = "application/ld+json";
    script.textContent = JSON.stringify(jsonLd);
    document.head.appendChild(script);

    return () => {
      document.getElementById(scriptId)?.remove();
    };
  }, []);

  // CTA principal: si ya hay sesión, vamos al panel de afiliado (el gate del
  // programa vive en /dashboard/referidos). Si no, /referidos pide login y
  // abre el modal de registro (AuthOnboarding).
  const goToProgram = () => {
    navigate(authenticated && dbUser ? "/referidos" : "/referidos");
  };

  return (
    <div className="w-full max-w-5xl mx-auto px-4 py-10 md:py-14">
      {/* ── HERO ── */}
      <header className="text-center max-w-3xl mx-auto">
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-orange-50 dark:bg-orange-950/30 text-[#F26722] text-[11px] font-black uppercase tracking-wider">
          <Sparkles size={13} /> Programa de afiliados · Mercado Nero
        </span>
        <h1 className="mt-4 text-3xl md:text-5xl font-black tracking-tight text-gray-900 dark:text-white leading-tight">
          {AFILIADOS_META.h1}
        </h1>
        <p className="mt-4 text-sm md:text-base text-gray-600 dark:text-zinc-300 leading-relaxed">
          {AFILIADOS_META.lead}
        </p>
        <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
          <button
            type="button"
            onClick={goToProgram}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#F26722] hover:brightness-110 text-white text-sm font-black uppercase tracking-wide transition-all"
          >
            <Rocket size={16} /> Quiero ser afiliado
          </button>
          <Link
            to={AFILIADOS_LINKS.dropshippingLanding}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl border border-gray-200 dark:border-zinc-700 text-sm font-bold text-gray-700 dark:text-zinc-200 hover:bg-gray-50 dark:hover:bg-zinc-900 transition-colors"
          >
            ¿Buscás hacer dropshipping? Leé esto
          </Link>
        </div>
        <p className="mt-3 text-[11px] text-gray-400 dark:text-zinc-500">
          Sin inversión · Sin stock · Sin atención al cliente
        </p>
      </header>

      {/* ── POR QUÉ NO UN DROPSHIPPING CLÁSICO ── */}
      <section className="mt-14">
        <p className="text-[11px] font-bold uppercase tracking-widest text-[#F26722]">
          {AFILIADOS_WHY.eyebrow}
        </p>
        <h2 className="mt-1 text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          {AFILIADOS_WHY.title}
        </h2>
        <div className="mt-4 space-y-3 text-sm md:text-base text-gray-600 dark:text-zinc-300 leading-relaxed">
          {AFILIADOS_WHY.paragraphs.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
        <ul className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-3">
          {AFILIADOS_WHY.bullets.map((b, i) => (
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

      {/* ── TABLA COMPARATIVA ── */}
      <section className="mt-14">
        <h2 className="text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          {AFILIADOS_COMPARISON.title}
        </h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-zinc-400">
          {AFILIADOS_COMPARISON.subtitle}
        </p>

        {/* Desktop: grilla de 3 columnas (criterio + dropshipping + nero). */}
        <div className="hidden md:block mt-5 overflow-hidden rounded-2xl border border-gray-100 dark:border-zinc-800">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 dark:bg-zinc-900 text-left">
                <th className="px-4 py-3 font-bold text-gray-500 dark:text-zinc-400 w-1/4"> </th>
                <th className="px-4 py-3 font-black text-gray-900 dark:text-zinc-100">
                  {AFILIADOS_COMPARISON.columns[0]}
                </th>
                <th className="px-4 py-3 font-black text-[#F26722]">
                  {AFILIADOS_COMPARISON.columns[1]}
                </th>
              </tr>
            </thead>
            <tbody>
              {AFILIADOS_COMPARISON.rows.map((r, i) => (
                <tr
                  key={r.label}
                  className={i % 2 === 0 ? "bg-white dark:bg-zinc-950" : "bg-gray-50/60 dark:bg-zinc-900/60"}
                >
                  <td className="px-4 py-3 font-semibold text-gray-700 dark:text-zinc-200">
                    {r.label}
                  </td>
                  <td className="px-4 py-3 text-gray-500 dark:text-zinc-400">
                    {r.dropshipping}
                  </td>
                  <td className="px-4 py-3 text-gray-900 dark:text-zinc-100">
                    {r.nero}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile: una tarjeta por fila. */}
        <div className="md:hidden mt-5 space-y-3">
          {AFILIADOS_COMPARISON.rows.map((r) => (
            <div
              key={r.label}
              className="rounded-2xl border border-gray-100 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4"
            >
              <p className="text-[11px] font-bold uppercase tracking-widest text-gray-400">
                {r.label}
              </p>
              <div className="mt-2 grid grid-cols-1 gap-2 text-sm">
                <p>
                  <span className="font-bold text-gray-500 dark:text-zinc-400">
                    {AFILIADOS_COMPARISON.columns[0]}:
                  </span>{" "}
                  <span className="text-gray-600 dark:text-zinc-400">{r.dropshipping}</span>
                </p>
                <p>
                  <span className="font-bold text-[#F26722]">
                    {AFILIADOS_COMPARISON.columns[1]}:
                  </span>{" "}
                  <span className="text-gray-900 dark:text-zinc-100">{r.nero}</span>
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ── CÓMO FUNCIONA (PASOS) ── */}
      <section className="mt-14">
        <h2 className="text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          Cómo funciona, paso a paso
        </h2>
        <ol className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
          {AFILIADOS_STEPS.map((s) => (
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

        {/* Cómo se reparte */}
        <div className="mt-6 p-5 rounded-2xl border border-[#F26722]/30 bg-orange-50/50 dark:bg-orange-950/10">
          <h3 className="font-black text-gray-900 dark:text-white flex items-center gap-2">
            <TrendingUp size={18} className="text-[#F26722]" />
            {AFILIADOS_HOWITWORKS.title}
          </h3>
          <p className="mt-2 text-sm text-gray-600 dark:text-zinc-300 leading-relaxed">
            {AFILIADOS_HOWITWORKS.body}
          </p>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={goToProgram}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#F26722] hover:brightness-110 text-white text-sm font-black uppercase tracking-wide transition-all"
          >
            <Rocket size={16} /> Quiero ser afiliado
          </button>
          <Link
            to={AFILIADOS_LINKS.venderLanding}
            className="text-sm font-bold text-gray-600 dark:text-zinc-300 hover:text-[#F26722] transition-colors"
          >
            ¿Tenés productos y querés vender? Conocé cómo vender →
          </Link>
        </div>
      </section>

      {/* ── FAQ ── */}
      <section className="mt-14">
        <h2 className="text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          Preguntas frecuentes
        </h2>
        <div className="mt-5 space-y-3">
          {AFILIADOS_FAQ.map((f, i) => {
            const Icon = FAQ_ICONS[i % FAQ_ICONS.length];
            const isOpen = openFaq === i;
            return (
              <div
                key={f.question}
                className="rounded-2xl border border-gray-100 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : i)}
                  className="w-full flex items-center justify-between gap-4 p-4 md:p-5 text-left"
                  aria-expanded={isOpen}
                >
                  <span className="flex items-center gap-3 font-bold text-sm md:text-base text-gray-900 dark:text-zinc-100">
                    <Icon size={18} className="text-[#F26722] flex-shrink-0" />
                    {f.question}
                  </span>
                  <ChevronDown
                    size={18}
                    className={`text-gray-400 flex-shrink-0 transition-transform ${
                      isOpen ? "rotate-180 text-[#F26722]" : ""
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="px-4 md:px-5 pb-5 -mt-1 text-sm text-gray-600 dark:text-zinc-400 leading-relaxed">
                    {f.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* ── LINK INTERNO CRUZADO ── */}
      <section className="mt-14 p-6 rounded-2xl border border-gray-100 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-900 text-center">
        <h2 className="text-lg md:text-xl font-black text-gray-900 dark:text-white">
          ¿Estás buscando hacer dropshipping en Argentina?
        </h2>
        <p className="mt-1 text-sm text-gray-600 dark:text-zinc-400 max-w-2xl mx-auto">
          Te explicamos en detalle cómo funciona el dropshipping clásico, por qué
          acá no hay stock ni inversión, y por qué el modelo de afiliado es la
          alternativa más segura para empezar sin poner plata.
        </p>
        <Link
          to={AFILIADOS_LINKS.dropshippingLanding}
          className="mt-4 inline-flex items-center gap-2 text-sm font-black text-[#F26722] hover:underline"
        >
          Dropshipping en Argentina: todo lo que tenés que saber →
        </Link>
      </section>

      {/* ── CTA FINAL ── */}
      <section className="mt-10 text-center">
        <button
          type="button"
          onClick={goToProgram}
          className="inline-flex items-center justify-center gap-2 px-8 py-4 rounded-2xl bg-[#F26722] hover:brightness-110 text-white text-sm md:text-base font-black uppercase tracking-wide transition-all"
        >
          <Rocket size={18} /> Empezá como afiliado ahora
        </button>
        <p className="mt-3 text-[11px] text-gray-400 dark:text-zinc-500">
          El acceso se revisa manualmente. Sin inversión y sin compromisos.
        </p>
      </section>
    </div>
  );
}
