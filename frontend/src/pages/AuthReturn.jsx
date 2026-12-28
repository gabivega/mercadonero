import { useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { usePrivy } from "../Utils/authClient";
import LoadingSpinner from "../components/LoadingSpinner";

// ─────────────────────────────────────────────────────────────────────────────
// /auth/return — puente entre el magic link de Supabase y la ruta original.
//
// Supabase (con `emailRedirectTo`) redirige acá con la sesión ya creada en el
// hash de la URL. El `AuthProvider` la detecta via `onAuthStateChange` y pone
// `authenticated = true`. Apenas eso pasa, leemos `?to=` (validado como ruta
// interna) y navegamos con replace para no dejar este puente en el historial.
//
// Si no hay `to` válido (o el login no llegó), caemos a la home.
// ─────────────────────────────────────────────────────────────────────────────
export default function AuthReturn() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { ready, authenticated } = usePrivy();

  const rawTo = params.get("to");
  // Sólo aceptamos rutas internas (nunca "//otro-dominio" ni absolutas).
  const to = rawTo && rawTo.startsWith("/") && !rawTo.startsWith("//")
    ? rawTo
    : "/";

  useEffect(() => {
    // Esperamos a que el AuthProvider termine de inicializar la sesión.
    if (!ready) return;
    if (authenticated) {
      navigate(to, { replace: true });
    } else {
      // Supabase pudo tardar en procesar el hash; damos un pequeño margen
      // antes de caer a una ruta por defecto.
      const timer = setTimeout(() => {
        navigate(to, { replace: true });
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [ready, authenticated, to, navigate]);

  return (
    <div className="min-h-[60vh] flex items-center justify-center py-16">
      <LoadingSpinner size="lg" text="Ingresando..." />
    </div>
  );
}
