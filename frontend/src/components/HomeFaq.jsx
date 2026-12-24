import { useEffect } from "react";
import { Link } from "react-router-dom";
import { BadgeCheck } from "lucide-react";
import FaqAccordion from "./FaqAccordion";
import {
  HOME_FAQ_ITEMS,
  HOME_FAQ_LINKS,
  HOME_FAQ_TITLE,
} from "../data/homeFaqContent";

// ─────────────────────────────────────────────────────────────────────────────
// HomeFaq — bloque de preguntas frecuentes al final del Home.
//
// Por qué existe:
//   El Home no tenía contenido de texto indexable (era solo carruseles). Un
//   FAQ con FAQPage JSON-LD le da a Google (y a los LLMs) respuestas literales
//   sobre marca y nicho, y suma enlaces internos hacia las landings.
//
// ⚠️ El texto vive en src/data/homeFaqContent.js (fuente única, compartida con
//    el prerender del backend). NO hardcodear preguntas/respuestas acá.
//
// ⚠️ El JSON-LD FAQPage usa EXACTAMENTE las mismas preguntas y respuestas que
//    están visibles en el DOM (FaqAccordion las renderiza siempre). Si una
//    diverge, Google puede marcar el bloque como inválido.
//
// ⚠️ SIN iconos por pregunta (2026-12): el array de iconos estaba indexado
//    por posición y el FAQ creció a 7 preguntas. Cada icono caía en la
//    pregunta equivocada (TrendingUp sobre "comprar con cripto", Coins sobre
//    dropshipping, y la 7ª repetía Bot por el `% icons.length`). Un icono que
//    contradice el título es peor que no tener icono: FaqAccordion cae a
//    CircleHelp (signo de pregunta) cuando no se le pasa `icons`. Si algún día
//    se vuelven a poner, tiene que ser como CAMPO de cada ítem del FAQ y no
//    como array paralelo, así no se desalinea al agregar preguntas.
// ─────────────────────────────────────────────────────────────────────────────

export default function HomeFaq() {
  useEffect(() => {
    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: HOME_FAQ_ITEMS.map((f) => ({
        "@type": "Question",
        name: f.question,
        acceptedAnswer: { "@type": "Answer", text: f.answer },
      })),
    };

    const scriptId = "ld-json-faq-home";
    document.getElementById(scriptId)?.remove();
    const script = document.createElement("script");
    script.id = scriptId;
    script.type = "application/ld+json";
    script.textContent = JSON.stringify(jsonLd);
    document.head.appendChild(script);
    return () => document.getElementById(scriptId)?.remove();
  }, []);

  return (
    <section
      id="preguntas-frecuentes"
      className="w-full max-w-3xl mx-auto px-4 py-10 md:py-14"
      aria-labelledby="home-faq-title"
    >
      <div className="text-center mb-8">
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-orange-50 dark:bg-orange-950/30 text-[#F26722] text-[11px] font-black uppercase tracking-wider">
          <BadgeCheck size={13} /> Mercado Nero
        </span>
        <h2
          id="home-faq-title"
          className="mt-4 text-2xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white"
        >
          {HOME_FAQ_TITLE}
        </h2>
        <p className="mt-2 text-sm text-gray-500 dark:text-zinc-400">
          Cómo funciona Mercado Nero para compradores, vendedores y afiliados.
        </p>
      </div>

      <FaqAccordion
        items={HOME_FAQ_ITEMS}
        defaultOpen={0}
        idPrefix="home-faq"
      />

      {/* Enlaces internos: continuidad para quien quiere comprar o vender. */}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs">
        <Link to={HOME_FAQ_LINKS.vender} className="font-bold text-[#F26722] hover:underline">
          Vender en Mercado Nero
        </Link>
        <span className="text-gray-300 dark:text-zinc-700">·</span>
        <Link to={HOME_FAQ_LINKS.afiliados} className="font-bold text-[#F26722] hover:underline">
          Programa de afiliados
        </Link>
        <span className="text-gray-300 dark:text-zinc-700">·</span>
        <Link to={HOME_FAQ_LINKS.dropshipping} className="font-bold text-[#F26722] hover:underline">
          Dropshipping en Argentina
        </Link>
        <span className="text-gray-300 dark:text-zinc-700">·</span>
        <Link to={HOME_FAQ_LINKS.tiendaGratis} className="font-bold text-[#F26722] hover:underline">
          Tienda online gratis
        </Link>
        <span className="text-gray-300 dark:text-zinc-700">·</span>
        <Link to={HOME_FAQ_LINKS.agentic} className="font-bold text-[#F26722] hover:underline">
          Comercio agéntico
        </Link>
      </div>
    </section>
  );
}
