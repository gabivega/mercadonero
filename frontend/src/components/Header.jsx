import { SOCIAL_SELLING_ENABLED, SOLICITUDES_ENABLED } from "../Utils/featureFlags";
import React, { useState, useEffect } from "react";
import {
  ShoppingCart,
  Menu,
  X,
  Wallet,
  Heart,
  Bell,
  User,
  Plus,
  List,
  LogOut,
  ShoppingBag,
  LayoutDashboard,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import SearchSuggestions from "./SearchSuggestions";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../Utils/authClient";
import { useCartStore } from "../store/useCartStore";
import { useUserStore } from "../store/useUserStore";
import { useFavoritesStore } from "../store/useFavoritesStore";
import { useSyncUser } from "../Utils/userSync";
import { useNotificationStore } from "../store/useNotificationStore";
import { useNotifications } from "../Utils/useNotifications";
import { useFavorites } from "../Utils/useFavorites";

// Asset Imports
import darkLogo from "../assets/img/logo-white.png";
import mobileLogoWhite from "../assets/img/logo-white-mobile.png";
import mobileLogoDark from "../assets/img/logo-dark-mobile.png";
import whiteLogo from "../assets/img/logo-black.png";
import whiteLogoGray from "../assets/img/mercado-nero-logo-full-white-gray.png";
import blackLogo from "../assets/img/mn-logo-black.png";
// Categorías del menú DERIVADAS de los productos existentes (ver hook).
// La vieja `data/categories.js` era una lista fija con slugs que no existían en
// el catálogo (supermercado, hogar-y-muebles, moda, mas-vendidos...) y por lo
// tanto llevaba a páginas "Sin resultados".
import { useVisibleCategories } from "../Utils/useVisibleCategories";
import SupabaseLogin from "./SupabaseLogin";

const NavLink = ({ href, children, mobile = false }) => {
  // Check if it's an internal link (starts with /)
  const isInternal = href.startsWith("/");

  if (isInternal) {
    return (
      <Link
        to={href}
        className={`
          font-medium transition-colors duration-200
          ${
            mobile
              ? "block w-full py-3 text-lg border-b border-gray-100 dark:border-zinc-800 text-gray-900 dark:text-white"
              : "text-sm hover:text-white/80 dark:hover:text-white/80 text-white dark:text-gray-300"
          }
        `}
      >
        {children}
      </Link>
    );
  }

  // External link (fallback)
  return (
    <a
      href={href}
      className={`
        font-medium transition-colors duration-200
        ${
          mobile
            ? "block w-full py-3 text-lg border-b border-gray-100 dark:border-zinc-800 text-gray-900 dark:text-white"
            : "text-sm hover:text-white/80 dark:hover:text-white/80 text-white dark:text-gray-300"
        }
      `}
    >
      {children}
    </a>
  );
};

const IconButton = ({ icon: Icon, onClick, badge = 0, mobile = false }) => (
  <button
    onClick={onClick}
    className={`
      relative p-2 rounded-full hover:bg-white/20 transition-colors
      ${mobile ? "p-3" : ""}
    `}
  >
    <Icon
      className={`w-5 h-5 ${mobile ? "w-6 h-6" : ""} text-white dark:text-gray-300`}
    />
    {badge > 0 && (
      <span className="absolute top-0 right-0 inline-flex items-center justify-center w-4 h-4 text-xs font-bold text-white bg-[#FB6002] rounded-full">
        {badge}
      </span>
    )}
  </button>
);

export default function Header() {
  const { dbUser, setDbUser, isAdmin } = useUserStore();
  const navigate = useNavigate();
  const totalItems = useCartStore((state) => state.getTotalItems());
    const { logout, ready, authenticated, user } = useAuth();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [areCategoriesExpanded, setAreCategoriesExpanded] = useState(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isLoginOpen, setIsLoginOpen] = useState(false);

    const clearCart = useCartStore((state) => state.clearCart);
  const clearUser = useUserStore((state) => state.clearUser);

    // Notificaciones: badge de la campanita + polling
  const unreadNotifications = useNotificationStore((s) => s.unreadCount);
  useNotifications();

  // Categorías con al menos un producto visible. Se calculan en el backend y se
  // cachean por sesión: si mañana no queda nada en X, X desaparece del menú.
  const { categories, loading: categoriesLoading } = useVisibleCategories();
  
  // Prevent hydration mismatch
  useEffect(() => {
    setMounted(true);
  }, []);

  const { syncUser } = useSyncUser(setDbUser);
  const { loadFavorites } = useFavorites();

  useEffect(() => {
    if (ready && authenticated && user) {
    syncUser();
  }
  }, [ready, authenticated, user, setDbUser, user?.wallet?.address]);

  // Carga los favoritos del usuario logueado (permite pintar el corazón
  // relleno en todas las ProductCard de forma consistente).
  useEffect(() => {
    if (ready && authenticated) {
      loadFavorites();
    }
  }, [ready, authenticated, loadFavorites]);


    const handleLogin = () => {
    setIsLoginOpen(true);
  };

    const handleLogout = async () => {
    clearCart();
    clearUser();
    useFavoritesStore.getState().clearFavorites();
    try {
      await logout();
      navigate("/", { replace: true });
    } catch (error) {
      console.error("Error al cerrar sesión:", error);
    }
  };

  const handleProfileClick = () => {
    navigate("/perfil");
  };

  const handleMenuClick = (path) => {
    navigate(path);
    setIsUserMenuOpen(false);
  };

    // "Ofertas" se sacó por ahora: la sección no está activa (la ruta /ofertas
    // también fue removida de App.jsx). Si se reactiva, volver a agregarla acá.
    const menuItems = ["Categorias", "Vender", "Ayuda", "Afiliados" ];

  // Accesos del dashboard compartidos por desktop (dropdown) y mobile (grid).
  // Una sola fuente de verdad para que ambas versiones muestren lo mismo.
  const dashboardLinks = [
    { label: "Mi perfil", path: "/perfil", icon: User },
    { label: "Billetera", path: "/billetera", icon: Wallet },
    { label: "Notificaciones", path: "/notificaciones", icon: Bell },
    { label: "Favoritos", path: "/favoritos", icon: Heart },
    { label: "Compras", path: "/compras", icon: ShoppingBag },
    { label: "Mis órdenes", path: "/mis-ordenes", icon: List },
    { label: "Vender", path: "/vender", icon: Plus },
    { label: "Mis publicaciones", path: "/publicaciones", icon: LayoutDashboard },
    // Demanda inversa: pedidos que publiqué como comprador (y ofertas recibidas).
    ...(SOLICITUDES_ENABLED
      ? [{ label: "Mis pedidos", path: "/mis-pedidos", icon: List }]
      : []),
    { label: "Admin", path: "/admin", icon: LayoutDashboard, adminOnly: true },
  ];

  return (
    <>
    <SupabaseLogin
      isOpen={isLoginOpen}
      onClose={() => setIsLoginOpen(false)}
    />
    <header className="sticky top-0 z-50 w-full bg-[#FB6002] dark:bg-[#1a1a1a] shadow-sm transition-colors duration-300 dark:border-b border-gray-200 dark:border-zinc-800">
      <div className="container mx-auto px-4 md:px-8">
        <div className="flex items-center justify-between h-20 md:h-24">
          {/* Left: Logo */}
          {/* Mobile Logo (Square) - Visible only on mobile */}
          <Link
            to="/"
            className="flex-shrink-0 flex items-center cursor-pointer hover:opacity-80 transition-opacity"
          >
              <img
  src={mobileLogoDark}
  alt="Mercado Nero"
  className="h-10 sm:h-12 w-auto block dark:hidden lg:hidden"
/>

{/* Mobile Dark Theme Logo - Visible solo en mobile y en modo dark */}
<img
  src={mobileLogoWhite}
  alt="Mercado Nero"
  className="h-10 sm:h-12 w-auto hidden dark:block lg:hidden dark:lg:hidden"
/>
            {/* Desktop Logos */}
            {/* Light Theme Logo - Hidden on mobile, Hidden in dark mode */}
            <img
              src={whiteLogo}
              alt="Mercado Nero"
              className="hidden lg:block dark:hidden h-12 w-auto object-contain"
            />

            {/* Dark Theme Logo - Hidden on mobile, Visible only in dark mode */}
            <img
              src={darkLogo}
              alt="Mercado Nero"
              className="hidden dark:lg:block h-12 w-auto object-contain"
            />
          </Link>

          {/* Center: Search + Nav (Always Visible) */}
          <div className="flex flex-col items-center flex-1 mx-2 sm:mx-3 md:mx-8 max-w-2xl">
            {/* Search Bar */}
            <SearchSuggestions
              onCloseMobileMenu={() => setIsMobileMenuOpen(false)}
            />

            {/* Navigation Links */}
            <nav className="hidden lg:flex items-center gap-8 mt-3 w-full justify-center">
              <div className="relative group">
                <button type="button" className="cursor-pointer">
                  Categorias
                </button>
                                <div className="absolute left-0 top-full w-56 bg-white dark:bg-zinc-900 rounded-lg shadow-lg border border-gray-100 dark:border-zinc-800 opacity-0 group-hover:opacity-100 pointer-events-none group-hover:pointer-events-auto transition-all z-50  max-h-[70vh] overflow-y-auto">
                  <ul className="py-2">
                    {/* Estado de carga: spinner en vez de un menú vacío que
                        parezca "no hay categorías" durante el primer fetch. */}
                    {categoriesLoading && (
                      <li className="flex items-center gap-2 px-4 py-2 text-sm text-gray-500 dark:text-zinc-400">
                        <span className="w-3.5 h-3.5 border-2 border-gray-300 dark:border-zinc-600 border-t-[#F26722] rounded-full animate-spin" />
                        Cargando...
                      </li>
                    )}
                    {/* Regla del producto: sin productos no hay entrada. Si tras
                        cargar no queda ninguna categoría, lo decimos explícito
                        en vez de mostrar un dropdown vacío. */}
                    {!categoriesLoading && categories.length === 0 && (
                      <li className="px-4 py-2 text-xs text-gray-400 dark:text-zinc-500">
                        Todavía no hay categorías con productos.
                      </li>
                    )}
                    {categories.map((cat) => (
                      <li key={cat.slug}>
                        {/* Link (no <a>): navegación SPA, sin recargar la app. */}
                        <Link
                          to={`/c/${cat.slug}`}
                          className="block px-4 py-2 text-sm text-gray-900 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-zinc-800 transition-colors"
                        >
                          {cat.name}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
                            {menuItems
                .filter((i) => i !== "Categorias")
                .map((item) => {
                  // "Afiliados" es una ruta compuesta (/afiliados): el link va a la LANDING.
                  const to = item === "Afiliados" ? "/afiliados" : `/${item.toLowerCase()}`;
                  return (
                    <Link key={item} to={to}>
                      {item}
                    </Link>
                  );
                })}
              {/* <Link
                to="/referidos"
                className="flex items-center gap-1.5 text-sm text-white dark:text-gray-300 hover:text-white/80 dark:hover:text-white/80 transition-colors font-medium"
              >
                Afiliados
              </Link> */}
            </nav>
          </div>

          {/* Right: Actions */}
          <div className="flex items-center gap-1 lg:gap-3">
            {/* Desktop Actions */}
            <div className="hidden lg:flex items-center gap-2">
              {ready && authenticated ? (
                <>
                  <IconButton
                    icon={Heart}
                    onClick={() => navigate("/favoritos")}
                  />
                  <div
                    className="relative"
                    onMouseEnter={() => setIsUserMenuOpen(true)}
                    onMouseLeave={() => setIsUserMenuOpen(false)}
                  >
                    <button className="relative p-2 rounded-full hover:bg-white/20 transition-colors">
                                            {dbUser?.avatar ? (
                        <img
                          src={dbUser.avatar}
                          alt="Profile"
                          className="w-8 h-8 rounded-full object-cover"
                        />
                      ) : (
                        <div className="w-8 h-8 bg-white/20 rounded-full flex items-center justify-center">
                          <User className="w-5 h-5 text-white" />
                        </div>
                      )}
                    </button>

                    {/* Dropdown Menu */}
                    <AnimatePresence>
                      {isUserMenuOpen && (
                        <motion.div
                          initial={{ opacity: 0, y: -10 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -10 }}
                          transition={{ duration: 0.2 }}
                          className="absolute right-0 top-full mt-2 w-56 bg-white dark:bg-zinc-900 rounded-lg shadow-lg border border-gray-100 dark:border-zinc-800 overflow-hidden"
                        >
                          <div className="py-2">
                            {dashboardLinks.map((item) =>
                              item.adminOnly && !isAdmin ? null : (
                                <button
                                  key={item.path}
                                  onClick={() => handleMenuClick(item.path)}
                                  className={`w-full px-4 py-2 text-left text-sm hover:bg-gray-100 dark:hover:bg-zinc-800 transition-colors flex items-center gap-3 ${item.danger ? "text-red-600 dark:text-red-400" : "text-gray-900 dark:text-gray-100"}`}
                                >
                                  <item.icon className="w-4 h-4" />
                                  {item.label}
                                </button>
                              ),
                            )}
                            <hr className="my-2 border-gray-100 dark:border-zinc-800" />
                            <button
                              onClick={handleLogout}
                              className="w-full px-4 py-2 text-left text-sm text-red-600 dark:text-red-400 hover:bg-gray-100 dark:hover:bg-zinc-800 transition-colors flex items-center gap-3"
                            >
                              <LogOut className="w-4 h-4" />
                              Cerrar sesión
                            </button>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                                    <IconButton
                    icon={Bell}
                    onClick={() => navigate("/notificaciones")}
                    badge={unreadNotifications}
                  />
                  <IconButton
                    icon={ShoppingCart}
                    onClick={() => navigate("/cart")}
                    badge={totalItems}
                  />
                </>
              ) : (
                <>
                  <IconButton
                    icon={ShoppingCart}
                    onClick={() => navigate("/cart")}
                    badge={totalItems}
                  />
                                    <button
                    onClick={handleLogin}
                    className="px-4 py-2 text-sm font-medium text-[#FB6002] dark:text-white bg-white dark:bg-[#FB6002] hover:bg-gray-100 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Ingresar
                  </button>
                </>
              )}
              {/* Toggle de tema oculto: solo existe dark por ahora. */}
            </div>

                        {/* Mobile Actions: Notifications (si logueado) + Cart + Hamburger */}
            <div className="lg:hidden flex items-center gap-0.5 sm:gap-1">
              {ready && authenticated && (
                <IconButton
                  icon={Bell}
                  onClick={() => navigate("/notificaciones")}
                  badge={unreadNotifications}
                />
              )}
              <IconButton
                icon={ShoppingCart}
                onClick={() => navigate("/cart")}
                badge={totalItems}
              />
              <button
                onClick={() => setIsMobileMenuOpen(true)}
                className="p-2 text-white hover:bg-white/20 rounded-lg transition-colors"
              >
                <Menu className="w-6 h-6" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Mobile Menu Overlay */}
      <AnimatePresence>
        {isMobileMenuOpen && (
          <>
            {/* Backdrop */}
            <motion.div
              key="backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsMobileMenuOpen(false)}
              className="fixed inset-0 bg-black/50 z-[60] lg:hidden backdrop-blur-sm"
            />

            {/* Drawer */}
            <motion.div
              key="drawer"
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 200 }}
              className="fixed inset-y-0 right-0 w-[85%] max-w-sm bg-white dark:bg-[#1a1a1a] shadow-xl z-[70] lg:hidden flex flex-col"
            >
              {/* Drawer Header */}
              <div className="flex items-center justify-between p-4 border-b border-gray-100 dark:border-zinc-800">
                <span className="font-bold text-lg text-gray-900 dark:text-white">
                  Menú
                </span>
                <button
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="p-2 text-gray-500 hover:bg-gray-100 dark:hover:bg-zinc-800 rounded-full transition-colors"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>

              {/* Drawer Content */}
              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-6">
                {/* Mobile Search */}
                <SearchSuggestions
                  onCloseMobileMenu={() => setIsMobileMenuOpen(false)}
                />

                {/* Mobile Nav Links */}
                <nav className="flex flex-col">
                  <div className="relative group">
                    <span
                      className="block w-full py-3 text-lg font-medium border-b border-gray-100 dark:border-zinc-800 text-gray-900 dark:text-white"
                    >
                      Categorias
                    </span>
                    <div className="mt-1 ml-2 bg-white dark:bg-zinc-900 rounded-lg shadow-lg border border-gray-100 dark:border-zinc-800">
                                            <ul className="py-2">
                        {/* Estado de carga: un spinner es mejor UX que un menú
                            vacío que se lee como "no hay categorías". */}
                        {categoriesLoading && (
                          <li className="flex items-center gap-2 px-4 py-2 text-sm text-gray-500 dark:text-zinc-400">
                            <span className="w-3.5 h-3.5 border-2 border-gray-300 dark:border-zinc-600 border-t-[#F26722] rounded-full animate-spin" />
                            Cargando...
                          </li>
                        )}

                        {/* Regla del producto: sin productos no hay entrada. */}
                        {!categoriesLoading && categories.length === 0 && (
                          <li className="px-4 py-2 text-xs text-gray-400 dark:text-zinc-500">
                            Todavía no hay categorías con productos.
                          </li>
                        )}

                        {/* First 6 categories always visible */}
                        {categories.slice(0, 6).map((cat) => (
                          <li key={cat.slug}>
                            <Link
                              to={`/c/${cat.slug}`}
                              onClick={() => setIsMobileMenuOpen(false)}
                              className="block px-4 py-2 text-sm text-gray-900 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-zinc-800 transition-colors"
                            >
                              {cat.name}
                            </Link>
                          </li>
                        ))}

                        {/* Expand/Collapse button */}
                        {categories.length > 6 && (
                          <li>
                            <button
                              onClick={() =>
                                setAreCategoriesExpanded(!areCategoriesExpanded)
                              }
                              className="w-full px-4 py-2 text-sm text-[#F26722] hover:bg-gray-100 dark:hover:bg-zinc-800 transition-colors flex items-center justify-between"
                            >
                              <span>
                                {areCategoriesExpanded
                                  ? "Ver menos"
                                  : "Ver más categorías"}
                              </span>
                              <svg
                                className={`w-4 h-4 transition-transform duration-300 ${areCategoriesExpanded ? "rotate-180" : ""}`}
                                fill="none"
                                stroke="currentColor"
                                viewBox="0 0 24 24"
                              >
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  strokeWidth={2}
                                  d="M19 9l-7 7-7-7"
                                />
                              </svg>
                            </button>
                          </li>
                        )}

                        {/* Remaining categories with animation */}
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{
                            height: areCategoriesExpanded ? "auto" : 0,
                            opacity: areCategoriesExpanded ? 1 : 0,
                          }}
                          transition={{ duration: 0.3, ease: "easeInOut" }}
                          className="overflow-hidden"
                        >
                                                    {categories.slice(6).map((cat) => (
                            <li key={cat.slug}>
                              <Link
                                to={`/c/${cat.slug}`}
                                onClick={() => setIsMobileMenuOpen(false)}
                                className="block px-4 py-2 text-sm text-gray-900 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-zinc-800 transition-colors"
                              >
                                {cat.name}
                              </Link>
                            </li>
                          ))}
                        </motion.div>
                      </ul>
                    </div>
                  </div>
                                    {menuItems
                    .filter((i) => i !== "Categorias")
                    .map((item) => (
                      <NavLink
                        key={item}
                        href={item === "Afiliados" ? "/afiliados" : `/${item.toLowerCase()}`}
                        mobile
                      >
                        {item}
                      </NavLink>
                    ))}
                                    {SOCIAL_SELLING_ENABLED && (
                  <Link
                    to="/compras-grupales"
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="flex items-center gap-2 font-medium transition-colors duration-200 w-full py-3 text-lg border-b border-gray-100 dark:border-zinc-800 text-gray-900 dark:text-white"
                  >
                    {/* <Users size={20} /> */}
                    Compras Grupales
                  </Link>
                  )}
                  {/* DEMANDA INVERSA: pedidos de compra abiertos a vendedores.
                      Se controla con SOLICITUDES_ENABLED (Utils/featureFlags). */}
                  {SOLICITUDES_ENABLED && (
                    <Link
                      to="/pedidos-buscados"
                      onClick={() => setIsMobileMenuOpen(false)}
                      className="flex items-center gap-2 font-medium transition-colors duration-200 w-full py-3 text-lg border-b border-gray-100 dark:border-zinc-800 text-gray-900 dark:text-white"
                    >
                      Pedidos buscados
                    </Link>
                  )}
                </nav>

                {/* Mobile Quick Actions */}
                <div className="grid grid-cols-3 gap-4 py-4 border-t border-gray-100 dark:border-zinc-800">
                  {ready && authenticated ? (
                    <>
                      {dashboardLinks.map((item) =>
                        item.adminOnly && !isAdmin ? null : (
                          <div
                            key={item.path}
                            className="flex flex-col items-center gap-2 cursor-pointer"
                            onClick={() => handleMenuClick(item.path)}
                          >
                            <div className="p-3 bg-gray-50 dark:bg-zinc-800 rounded-full text-[#FB6002]">
                              <item.icon className="w-6 h-6" />
                            </div>
                            <span className="text-xs text-gray-500 dark:text-gray-400 text-center">
                              {item.label}
                            </span>
                          </div>
                        ),
                      )}
                      <div
                        className="flex flex-col items-center gap-2 cursor-pointer"
                        onClick={handleLogout}
                      >
                        <div className="p-3 bg-red-50 dark:bg-red-900/20 rounded-full text-red-600">
                          <LogOut className="w-6 h-6" />
                        </div>
                        <span className="text-xs text-gray-500 dark:text-gray-400 text-center">
                          Cerrar sesión
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="col-span-4 flex justify-center">
                                            <button
                        onClick={handleLogin}
                        className="px-6 py-3 text-sm font-medium text-white bg-[#FB6002] hover:brightness-110 rounded-lg transition-colors w-full max-w-xs"
                      >
                        Ingresar
                      </button>
                    </div>
                  )}
                </div>

                {/* User Profile Section */}
                {ready && authenticated && (
                  <div className="mt-auto pt-6 border-t border-gray-100 dark:border-zinc-800">
                    <div
                      className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 dark:bg-zinc-800 cursor-pointer hover:bg-gray-100 dark:hover:bg-zinc-700 transition-colors"
                      onClick={handleProfileClick}
                    >
                                            {dbUser?.avatar ? (
                        <img
                          src={dbUser.avatar}
                          alt="Profile"
                          className="w-10 h-10 rounded-full object-cover"
                        />
                      ) : (
                        <div className="w-10 h-10 bg-[#F26722]/10 rounded-full flex items-center justify-center">
                          <User className="w-5 h-5 text-[#F26722]" />
                        </div>
                      )}
                      <div className="flex-1">
                        <p className="text-sm font-semibold text-gray-900 dark:text-white">
                          Mi Perfil
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          {user?.email?.address || "Usuario"}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </>
        )}
            </AnimatePresence>
    </header>
    </>
  );
}
