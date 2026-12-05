// components/SortDropdown.jsx
//
// ────────────────────────────────────────────────────────────────────────────
// SELECTOR "ORDENAR POR" DEL LISTADO DE RESULTADOS
// ────────────────────────────────────────────────────────────────────────────
// El estado NO vive acá: el componente es controlado (`value` + `onChange`) y
// el dueño de la verdad es la URL (`?sort=`), igual que el resto de los filtros.
// Así, recargar o compartir un link mantiene el criterio elegido.
//
// ESTRATEGIA DE ORDEN:
//  1. Si el valor NO es "relevance", el BACKEND ordena (campo indexado en
//     Mongo) → la paginación con "Cargar más" es correcta y barata.
//  2. Si es "relevance", el backend devuelve primero por fecha y el FRONT
//     reordena en base a un score de relevancia textual. Se aplica sólo a los
//     resultados ya cargados (sin `q` no aplica: la relevancia es del texto).
//
// ⚠️ IMPORTANTE: los `value` de acá deben coincidir EXACTAMENTE con los que
// entiende `getProducts` (productController.js). Si agregás una opción nueva,
// agregá el case en el backend; si no, llega un `sort` desconocido, el backend
// lo ignora en silencio y devuelve el orden por fecha (bug silencioso).
// ────────────────────────────────────────────────────────────────────────────
import { useEffect, useRef, useState } from "react";
import { ArrowUpDown, Check, ChevronDown } from "lucide-react";

// Catálogo de opciones (label visible + valor enviado al backend).
// `needsQuery`: la opción sólo tiene sentido cuando hay una búsqueda de texto.
export const SORT_OPTIONS = [
  { value: "relevance", label: "Más relevantes", needsQuery: true },
  { value: "newest", label: "Más recientes" },
  { value: "price_asc", label: "Menor precio" },
  { value: "price_desc", label: "Mayor precio" },
  { value: "sold_desc", label: "Más vendidos" },
  { value: "rating_desc", label: "Mejor calificados" },
];

/**
 * @param {object}   props
 * @param {string}   props.value      valor actual (de la URL)
 * @param {function} props.onChange   recibe el nuevo valor
 * @param {boolean}  [props.hasQuery] hay búsqueda de texto (habilita "relevancia")
 * @param {number}   [props.total]    total de resultados (sólo para el texto)
 */
export default function SortDropdown({ value, onChange, hasQuery = false, total = 0 }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  // Cerrar al clickear afuera (patrón estándar de dropdowns; sin esto el menú
  // queda abierto tapando resultados hasta que el usuario hace click en otro lado).
  useEffect(() => {
    if (!open) return;
    const onDocClick = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    const onEsc = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onEsc);
    };
  }, [open]);

  // "Más relevantes" sólo tiene sentido con texto de búsqueda. Si no hay `q`,
  // el equivalente natural es "Más recientes".
  const options = SORT_OPTIONS.filter((o) => !o.needsQuery || hasQuery);
  const current = options.find((o) => o.value === value) || options[0];

  return (
    <div
      ref={rootRef}
      className="flex items-center gap-2 md:gap-3 flex-wrap justify-between md:justify-start"
    >
      <div className="flex items-baseline gap-2">
        {total > 0 && (
          <span className="text-xs font-bold text-zinc-500 dark:text-zinc-400">
            {total} {total === 1 ? "resultado" : "resultados"}
          </span>
        )}
      </div>

      <div className="relative">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="listbox"
          aria-expanded={open}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold text-zinc-700 dark:text-zinc-200 hover:border-[#F26722] transition-colors"
        >
          <ArrowUpDown size={14} className="text-[#F26722]" />
          <span className="text-zinc-400 dark:text-zinc-500 font-semibold">Ordenar:</span>
          {current?.label}
          <ChevronDown
            size={14}
            className={`transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>

        {open && (
          <div
            role="listbox"
            className="absolute right-0 z-30 mt-2 w-52 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-xl overflow-hidden py-1"
          >
            {options.map((opt) => {
              const isActive = opt.value === current?.value;
              return (
                <button
                  key={opt.value}
                  role="option"
                  aria-selected={isActive}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs text-left transition-colors ${
                    isActive
                      ? "bg-[#F26722]/10 text-[#F26722] font-black"
                      : "text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 font-semibold"
                  }`}
                >
                  {opt.label}
                  {isActive && <Check size={14} />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
