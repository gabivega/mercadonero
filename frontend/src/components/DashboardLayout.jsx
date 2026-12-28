// DashboardLayout.jsx
import { Outlet, Navigate } from 'react-router-dom';
import { usePrivy } from "../Utils/authClient";
import Sidebar from './Sidebar.jsx';

const DashboardLayout = ({ children }) => { // <--- Agregamos children
  const { authenticated, ready, logout } = usePrivy();

  if (!ready) {
    return (
      <div className="flex items-center justify-center h-screen bg-slate-50 dark:bg-[#1A1A1A]">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  // IMPORTANTE: Quitamos el <Navigate /> de aquí si queremos 
  // que CreateProduct controle su propia lógica de login.
  // Si no, CreateProduct nunca se verá si no hay login.
  if (!authenticated && !children) { 
    return <Navigate to="/" replace />;
  }

  return (
    <div className="flex min-h-screen bg-slate-50 dark:bg-[#1A1A1A]">
      <Sidebar handleLogout={logout} />
      {/* MOBILE: `p-8` (32px por lado) se comía ~64px del ancho en un teléfono
          de 360px para TODA la sección privada (billetera, mis órdenes, mi
          panel, notificaciones). Ahora el padding es chico en mobile y vuelve
          a p-8 de md+ (p-4 → 16px). */}
      <main className="flex-1 p-3 sm:p-4 md:p-8 transition-all min-w-0">
        <div className="max-w-6xl mx-auto">
          {/* Si pasamos hijos manualmente (CreateProduct), los muestra. 
              Si no, muestra lo que venga por el Router (Perfil, etc) */}
          {children ? children : <Outlet />}
        </div>
      </main>
    </div>
  );
};

export default DashboardLayout;