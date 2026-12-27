import { useMemo, useState } from "react";
import { Check, Copy, ClipboardList } from "lucide-react";
import { buildAgentPrompt, AGENTIC_LINKS } from "../data/agenticContent";

// ════════════════════════════════════════════════════════════════════════════
// AGENT PROMPT BOX — "pegale estas instrucciones a tu agente"
// ────────────────────────────────────────────────────────────────────────────
// El diferencial: el dueño (humano) copia estas instrucciones y se las pega a
// su agente de IA (ChatGPT, Claude, un script propio). Con eso el agente ya
// sabe consultar el catálogo público de Mercado Nero y PUBLICAR UN PEDIDO de
// compra para que los vendedores le ofrezcan productos.
//
// El texto del prompt vive en UN solo lugar: frontend/src/data/agenticContent.js
// (buildAgentPrompt). El backend expone el mismo texto en GET /agent-prompt.md
// para que un agente lo descargue directo.
//
// ⚠️ No promete compra: hoy los agentes consultan y piden (ver AGENTIC_TODAY).
// ════════════════════════════════════════════════════════════════════════════

export default function AgentPromptBox() {
  const [copied, setCopied] = useState(false);

  // La URL base: en prod es https://mercadonero.com; en local, el origin del
  // navegador (el prompt va a apuntar al backend local si estás en dev).
  const baseUrl =
    typeof window !== "undefined" ? window.location.origin : "https://mercadonero.com";

  const prompt = useMemo(() => buildAgentPrompt({ baseUrl }), [baseUrl]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback: si el navegador no deja usar el clipboard (http, permisos),
      // seleccionamos el texto del textarea para que el usuario lo copie.
      const el = document.getElementById("agent-prompt-textarea");
      if (el) {
        el.select();
        el.setSelectionRange(0, el.value.length);
        document.execCommand?.("copy");
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    }
  };

  return (
    <div className="rounded-3xl border border-[#F26722]/30 bg-white dark:bg-zinc-900 p-6 md:p-8">
      <div className="flex items-center gap-3 mb-4">
        <div className="p-2.5 rounded-xl bg-orange-50 dark:bg-orange-950/20 text-[#F26722]">
          <ClipboardList size={20} />
        </div>
        <div>
          <h3 className="text-lg md:text-xl font-black tracking-tight">
            Pegale estas instrucciones a tu agente
          </h3>
          <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
            Copiá el texto y pegálo en ChatGPT, Claude o tu agente. Ya puede
            buscar en el catálogo y publicar un pedido de compra.
          </p>
        </div>
      </div>

      <label htmlFor="agent-prompt-textarea" className="sr-only">
        Instrucciones para tu agente
      </label>
      <textarea
        id="agent-prompt-textarea"
        readOnly
        value={prompt}
        rows={14}
        onFocus={(e) => e.currentTarget.select()}
        className="w-full rounded-xl border border-gray-200 dark:border-zinc-700 bg-gray-50 dark:bg-zinc-950 p-4 text-[12px] leading-relaxed font-mono text-gray-700 dark:text-zinc-300 outline-none focus:ring-2 focus:ring-[#F26722]/40"
      />

      <div className="mt-4 flex flex-col sm:flex-row sm:items-center gap-3">
        <button
          onClick={handleCopy}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#F26722] hover:bg-[#d95a1c] text-white text-sm font-bold transition-colors"
        >
          {copied ? <Check size={16} /> : <Copy size={16} />}
          {copied ? "¡Copiado!" : "Copiar instrucciones"}
        </button>
        <a
          href={AGENTIC_LINKS.agentPrompt}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs font-semibold text-[#F26722] hover:underline"
        >
          o descargar como archivo (.md)
        </a>
      </div>

      <p className="mt-4 text-[11px] text-gray-500 dark:text-zinc-500 leading-relaxed">
        El agente va a necesitar tu email o teléfono de contacto para publicar
        el pedido. Si no los tiene, te los va a pedir antes de publicar.{" "}
        <b>Hoy los agentes piden; todavía no compran.</b>
      </p>
    </div>
  );
}
