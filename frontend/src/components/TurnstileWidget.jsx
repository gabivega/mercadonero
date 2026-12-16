import React, { useEffect, useRef, useImperativeHandle, forwardRef } from "react";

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
          callback: (token) => callbacksRef.current.onToken?.(token),
          "error-callback": () => callbacksRef.current.onError?.(),
          "expired-callback": () => {
            callbacksRef.current.onExpire?.();
            callbacksRef.current.onToken?.(null);
          },
        });
      })
      .catch(() => callbacksRef.current.onError?.());

    return () => {
      cancelled = true;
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

  return (
    <div
      ref={containerRef}
      className={`flex justify-center min-h-[65px] ${className}`}
      aria-label="Verificación de seguridad"
    />
  );
});

export default TurnstileWidget;
