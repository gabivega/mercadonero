import { useState } from "react";
import { ChevronDown, CircleHelp } from "lucide-react";

// ─────────────────────────────────────────────────────────────────────────────
// FaqAccordion — acordeón reutilizable de preguntas frecuentes.
//
// Por qué existe:
//   El mismo bloque de FAQ estaba copiado en 3 landings (Afiliados,
//   DropshippingArgentina, TiendaOnlineGratis) + el nuevo del Home. Este
//   componente lo unifica: un solo lugar donde cambiar estilos/UX.
//
// ⚠️ IMPORTANTE (SEO): las respuestas se renderizan SIEMPRE en el DOM (solo
//    se ocultan con `hidden`/clases). NO se piden por API al abrir. Si se
//    cargasen on-click, Google y los bots de IA no las leerían: este bloque es
//    la base del JSON-LD FAQPage y tiene que coincidir con el texto visible.
//
// Props:
//   items    → [{ question, answer }] (requerido)
//   defaultOpen → índice abierto por defecto (default 0; null = todos cerrados)
//   icons    → array de iconos (opcional, rota por índice)
//   className / titleClassName / itemClassName → overrides de estilo
// ─────────────────────────────────────────────────────────────────────────────

export default function FaqAccordion({
  items = [],
  defaultOpen = 0,
  icons,
  className = "",
  titleClassName = "",
  itemClassName = "",
  idPrefix = "faq",
}) {
  // Índice abierto (null = todos cerrados). Solo 1 abierto a la vez.
  const [openIndex, setOpenIndex] = useState(defaultOpen);

  const IconFor = (i) => {
    if (icons && icons.length) return icons[i % icons.length];
    return CircleHelp;
  };

  return (
    <div className={`space-y-3 ${className}`}>
      {items.map((f, i) => {
        const Icon = IconFor(i);
        const isOpen = openIndex === i;
        const panelId = `${idPrefix}-panel-${i}`;
        const buttonId = `${idPrefix}-button-${i}`;

        return (
          <div
            key={f.question}
            className={`rounded-2xl border border-gray-100 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden ${itemClassName}`}
          >
            <button
              id={buttonId}
              type="button"
              onClick={() => setOpenIndex(isOpen ? null : i)}
              className="w-full flex items-center justify-between gap-4 p-4 md:p-5 text-left"
              aria-expanded={isOpen}
              aria-controls={panelId}
            >
              <span
                className={`flex items-center gap-3 font-bold text-sm md:text-base text-gray-900 dark:text-zinc-100 ${titleClassName}`}
              >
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

            {/* La respuesta queda SIEMPRE en el DOM (SEO); se oculta con
                `hidden` cuando está cerrada. */}
            <div
              id={panelId}
              role="region"
              aria-labelledby={buttonId}
              hidden={!isOpen}
              className="px-4 md:px-5 pb-5 -mt-1 text-sm text-gray-600 dark:text-zinc-400 leading-relaxed"
            >
              {f.answer}
            </div>
          </div>
        );
      })}
    </div>
  );
}
