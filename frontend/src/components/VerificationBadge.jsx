// frontend/src/components/VerificationBadge.jsx
//
// ════════════════════════════════════════════════════════════════════════════
// BADGE DE VERIFICACIÓN (azul / dorado)
// ════════════════════════════════════════════════════════════════════════════
// Centraliza la lógica de color del check para que ProductCard, UserProfilePage
// y cualquier otra pantalla muestren EXACTAMENTE el mismo badge.
//
// POR QUÉ EXISTE:
//   Hoy es SOLO prestigio visual (gamificación). Las reglas de negocio del
//   dorado (límites de carga, comisión, plazos) todavía no están definidas. Lo
//   que sí es importante es que el color salga de UNA sola fuente y no se
//   copie distinto en cada pantalla.
//
// NIVELES (vienen del backend como `verificationLevel`):
//   - "none": sin badge.
//   - "blue": verificacion azul.
//   - "gold": verificacion dorada.
//
// ⚠️ FALLBACK: las pantallas viejas todavía pueden pasar solo el booleano
// `isVerified`. Cuando eso pasa, se interpreta como "blue" (nunca "gold": el
// dorado debe ser explícito, o se pierde toda jerarquía).
//
// USO:
//   <VerificationBadge level="gold" size={16} />
//   <VerificationBadge isVerified={product.sellerIsVerified} />   // → azul
//   <VerificationBadge level={product.sellerVerificationLevel} />
//
// Devuelve `null` si no hay badge. Así se puede usar directo sin `{cond && }`.
// ════════════════════════════════════════════════════════════════════════════

import { BadgeCheck, ShieldCheck } from "lucide-react";

// Paleta de cada nivel. Los colores NO son arbitrarios: el azul (#3483FA) es el
// que ya usaba el proyecto (y el de MercadoLibre/tienda), el dorado es el que
// distingue al vendedor de máxima confianza.
export const VERIFICATION_COLORS = {
  blue: {
    solid: "#3483FA",   // icono / fondo sólido (avatares)
    text: "text-blue-600 dark:text-blue-400",
    bg: "bg-blue-50 dark:bg-blue-500/10",
    label: "Verificado",
  },
  gold: {
    solid: "#D4A017",   // dorado "medio": legible en claro y oscuro
    text: "text-amber-600 dark:text-amber-400",
    bg: "bg-amber-50 dark:bg-amber-500/10",
    label: "Vendedor Gold",
  },
};

/**
 * Normaliza lo que llega a un nivel válido.
 * Acepta `level` explícito o el booleano legacy `isVerified`.
 * @returns {"none"|"blue"|"gold"}
 */
export function resolveVerificationLevel({ level, isVerified } = {}) {
  if (level === "gold") return "gold";
  if (level === "blue") return "blue";
  // Cualquier otro valor (undefined, "none", "", null) + booleano legacy.
  if (isVerified === true) return "blue";
  return "none";
}

/**
 * Botón/badge por defecto: el check en círculo sólido, como el de las cards.
 * Pensado para superponerse a un avatar (se ubica con las clases del padre).
 */
export default function VerificationBadge({
  level,
  isVerified,
  size = 16,
  variant = "icon", // "icon" = solo el check | "pill" = check + texto
  title,
  className = "",
}) {
  const resolved = resolveVerificationLevel({ level, isVerified });
  if (resolved === "none") return null;

  const colors = VERIFICATION_COLORS[resolved];
  const a11y = title || colors.label;

  if (variant === "pill") {
    // Píldora con texto (perfil del vendedor): icono + palabra.
    return (
      <span
        title={a11y}
        aria-label={a11y}
        className={`flex items-center gap-1 px-2.5 py-1 rounded-full font-bold uppercase tracking-wide ${colors.bg} ${colors.text} ${className}`}
      >
        <ShieldCheck size={size - 1} />
        {colors.label}
      </span>
    );
  }

  // Variante icono: el check suelto en un círculo sólido, para pegar al avatar
  // o al nombre del vendedor. El círculo sólido es lo que permite superponerlo
  // a una foto (se ve bien sobre cualquier imagen).
  // El padding se calcula chico a propósito: en una card el badge convive con
  // el nombre del vendedor en una línea de ~18px de alto; un círculo grande
  // empuja el layout y se corta.
  const pad = size >= 18 ? 5 : 3;
  return (
    <span
      title={a11y}
      aria-label={a11y}
      className={`inline-flex items-center justify-center rounded-full shadow text-white shrink-0 ${className}`}
      style={{ backgroundColor: colors.solid, padding: pad }}
    >
      <BadgeCheck size={size} />
    </span>
  );
}
