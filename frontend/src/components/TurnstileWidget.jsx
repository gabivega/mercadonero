import React, {
  useEffect,
  useRef,
  useState,
  useImperativeHandle,
  forwardRef,
} from "react";

/**
 * TurnstileWidget
 * ---------------
 * Widget de Cloudflare Turnstile (captcha invisible/managed) para proteger
 * los flujos que disparan emails desde Supabase Auth (magic link / OTP).
 *
 * ⚠️ POR QUÉ: con magic link, CUALQUIER persona (bot) puede llamar a
 * `supabase.auth.signInWithOtp` en loop y quemarnos la cuota mensual de
 * Resend. Supabase exige un token de Turnstile en `options.captchaToken`
 * cuando está activada la Captcha protection. Sin widget en el front, el
 * login humano falla siempre.
 *
 * ⚠️ ALCANCE (importante): esto SOLO afecta a Supabase Auth. Los endpoints
 * de agentes (`/api/agents/*`) van por Express, no por Supabase → NO los
 * toca. Los bots que solo leen catálogo/discovery siguen pasando libre.
 *
 * Uso:
 *   <TurnstileWidget onToken={setCaptchaToken} onError={() => ...} />
 *   ...
 *   supabase.auth.signInWithOtp({ email, options: { captchaToken } })
 *
 * El token de Turnstile expira a los 5 minutos y es de un solo uso → hay que
 * pedir uno nuevo en cada intento. Para eso exponemos `reset()` vía ref.
 */
const SITE_KEY =
  import.meta.env.VITE_TURNSTILE_SITE_KEY || "0x4AAAAAAGzJjDFyhRFaes7P";

/** Carga el script de Turnstile una sola vez (idempotente). */
let turnstileLoaded = null;
function loadTurnstileScript() {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (turnstileLoaded) return turnstileLoaded;
  turnstileLoaded = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src =
      "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("No se pudo cargar Turnstile"));
    document.head.appendChild(script);
  });
  return turnstileLoaded;
}

const TurnstileWidget = forwardRef(function TurnstileWidget(
  { onToken, onError, onExpire, className = "" },
  ref,
) {
  const containerRef = useRef(null);
  const widgetIdRef = useRef(null);
  // ¿El widget está realmente visible? Cloudflare sólo muestra su caja
  // cuando decide pedir interacción (appearance "interaction-only"), pero el
  // CONTENEDOR seguía ocupando lugar (min-h + margen) → quedaba un hueco
  // horrible antes de que apareciera el checkbox. Ahora colapsamos el
  // contenedor (0px) hasta que Turnstile avise que se mostró.
  const [visible, setVisible] = useState(false);
  // Guardamos los callbacks en refs: el widget de Turnstile se renderiza una
  // sola vez y los handlers deben reflejar siempre la versión actual sin
  // forzar un re-render.
  const callbacksRef = useRef({ onToken, onError, onExpire });
  callbacksRef.current = { onToken, onError, onExpire };

  useEffect(() => {
    let cancelled = false;
    loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: SITE_KEY,
          // Solo se muestra si Cloudflare decide que el usuario necesita
          // interactuar (la mayoría de las veces es invisible).
          appearance: "interaction-only",
          theme: "auto",
          language: "es",
          // Turnstile avisa cuándo se hace visible el desafío. Con esto
          // colapsamos/expandimos el contenedor: mientras está invisible no
          // ocupa NADA (antes quedaba un hueco de ~65px en el modal).
          "before-interactive-callback": () => setVisible(true),
          "after-interactive-callback": () => setVisible(false),
          callback: (token) => {
            setVisible(false);
            callbacksRef.current.onToken?.(token);
          },
          "error-callback": () => {
            setVisible(false);
            callbacksRef.current.onError?.();
          },
          "expired-callback": () => {
            callbacksRef.current.onExpire?.();
            callbacksRef.current.onToken?.(null);
          },
        });
      })
      .catch(() => callbacksRef.current.onError?.());

    return () => {
      cancelled = true;
      // Al desmontar (p.ej. si el email dejó de ser válido y el modal dejó
      // de montar el widget), liberamos el widget de Cloudflare para no
      // dejar nodos huérfanos ni listeners colgados.
      if (window.turnstile && widgetIdRef.current != null) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          /* noop */
        }
        widgetIdRef.current = null;
      }
    };
  }, []);

  // `reset()`: invalida el token actual y pide uno nuevo. El token de
  // Turnstile es de un solo uso, así que hay que llamarlo tras cada intento.
  useImperativeHandle(ref, () => ({
    reset() {
      if (window.turnstile && widgetIdRef.current != null) {
        window.turnstile.reset(widgetIdRef.current);
        callbacksRef.current.onToken?.(null);
      }
    },
  }));

  // El contenedor SIEMPRE está montado (Turnstile necesita el nodo para
  // renderizar), pero no reserva espacio hasta que el desafío se hace
  // visible: `.sr-only`-style con 0 alto. Ojo: NO usamos display:none ni
  // visibility:hidden porque Cloudflare necesita medir el nodo para
  // renderizar el iframe; con h-0 + overflow-hidden conserva el layout
  // colapsado pero el nodo sigue "vivo" y medible.
  return (
    <div
      ref={containerRef}
      className={`flex justify-center overflow-hidden transition-all ${
        visible ? "min-h-[65px] my-1" : "h-0"
      } ${className}`}
      aria-label="Verificación de seguridad"
    />
  );
});

export default TurnstileWidget;
