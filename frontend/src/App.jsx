import React, { useEffect } from "react";
import { useSelector } from "react-redux";
import Header from "./components/Header";
import Home from "./pages/Home";
import Footer from "./components/Footer";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import PostDetail from "./pages/PostDetail";
import ProductDetail from "./pages/ProductDetail";
import SearchResults from "./pages/SearchResults";
// import SocialMedia from "./pages/SocialMedia"; // Sección social deshabilitada (post-lanzamiento)
import Cart from "./pages/Cart";
import MyProducts from "./pages/dashboard/MyProducts";
import WalletPage from "./pages/dashboard/WalletPage";
import Notifications from "./pages/dashboard/Notifications";
import Purchases from "./pages/dashboard/Purchases";
import Favorites from "./pages/dashboard/Favorites";
import SellProduct from "./pages/dashboard/SellProduct";
import Profile from "./pages/dashboard/Profile";
import DashboardLayout from "./components/DashboardLayout";
import History from "./pages/dashboard/History";
import Posts from "./pages/dashboard/Posts"; // Deshabilitado: sección social post-lanzamiento
import NotFound from "./pages/NotFound";
import CreateProduct from "./pages/dashboard/CreateProduct";
import SellerDashboard from "./pages/dashboard/SellerDashboard";
// import ShopPage from "./pages/ShopPage"; // Deshabilitada en MVP (uso: /user/:id)
import UserProfilePage from "./pages/UserProfilePage";
import ScrollToTop from "./components/ScrollToTop";
import Checkout from "./pages/Checkout";
import OrderDetail from "./pages/dashboard/OrderDetail";
import TermsAndConditions from "./pages/TermsAndConditions";
import PrivacyPolicy from "./pages/PrivacyPolicy";
// import LoginPage from "./pages/LoginPage";
import MyOrders from "./pages/dashboard/MyOrders";
import AdminDashboard from "./pages/AdminDashboard";
import Referrals from "./pages/dashboard/Referrals";
// LANDINGS de contenido: el Header y el Footer enlazan a estas rutas.
// El backend ya las prerenderiza para bots (prerenderRoutes.js); acá sólo
// hacía falta registrarlas porque sin <Route> caían en NotFound (404).
import Afiliados from "./pages/Afiliados";
import MarketingDeAfiliados from "./pages/MarketingDeAfiliados";
import TiendaOnlineGratis from "./pages/TiendaOnlineGratis";
import DropshippingArgentina from "./pages/DropshippingArgentina";
import ComprasGrupales from "./pages/ComprasGrupales";
import PoolDetail from "./pages/PoolDetail";
import { usePrivySpanish } from "./Utils/privyTranslate";
import HelpSeller from "./pages/HelpSeller";
import HelpBuyer from "./pages/HelpBuyer";
import DisclaimerBanner from "./components/DisclaimerBanner";
import Ayuda from "./pages/Ayuda";
// Contacto + Botón de Arrepentimiento (Ley 24.240). Ver pages/Contacto.jsx.
import Contacto from "./pages/Contacto";
import Team from "./pages/Team";
// Página pública del banner "Preparados para el comercio agéntico".
// OJO: el banner del Home navega a /agentic-commerce; si esta ruta faltara,
// el banner sería un callejón sin salida (cae en NotFound).
import AgenticCommerce from "./pages/AgenticCommerce";
import Mensajes from "./pages/dashboard/Mensajes";
// import VirtualPet from "./components/VirtualPet/VirtualPet"; // Mascota "Nerito" deshabilitada temporalmente
import ProveedorPanel from "./pages/dashboard/ProveedorPanel";
import PickupLocations from "./pages/dashboard/PickupLocations";
import AuthTest from "./pages/AuthTest";
// Puente de retorno tras magic link / OAuth: lee ?to= y vuelve a la ruta
// original (ej. /checkout/:sellerId). Ver Utils/authReturnTo.js.
import AuthReturn from "./pages/AuthReturn";
// Página de prueba de Crossmint Wallets — DESHABILITADA (no se expone la ruta)
// import WalletTest from "./pages/WalletTest";
// DEMANDA INVERSA: pedidos de compra abiertos (feed de vendedores + detalle)
// y la página del comprador para publicar/seguir sus pedidos.
import Solicitudes from "./pages/Solicitudes";
import SolicitudDetail from "./pages/SolicitudDetail";
import MySolicitudes from "./pages/dashboard/MySolicitudes";
import CrossmintOtpModal from "./components/CrossmintOtpModal";

export default function App() {
  const theme = useSelector((s) => s.theme.mode);
  usePrivySpanish();

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  }, [theme]);

  return (
    <BrowserRouter>
      <div className="min-h-screen pb-12 bg-slate-50 dark:bg-[#1A1A1A] text-gray-900 dark:text-gray-100 transition-colors">
        <ScrollToTop />
                <Header />
        {/* <VirtualPet /> */} {/* Mascota "Nerito" deshabilitada por ahora */}
        <main className="w-full min-h-screen px-2">
          <Routes>
                        {/* <Route path="/login" element={<LoginPage />} /> */}
                        {/* Ruta temporal de prueba de Supabase Auth (se borra al decidir) */}
            <Route path="/auth-test" element={<AuthTest />} />
            {/* Puente de retorno tras magic link / OAuth (Supabase redirige acá) */}
            <Route path="/auth/return" element={<AuthReturn />} />
                        {/* Ruta de prueba de Crossmint Wallets — DESHABILITADA (pedido
                explícito: no exponerla). El componente sigue en
                pages/WalletTest.jsx por si hace falta volver a usarlo. */}
            {/* <Route path="/wallet-test" element={<WalletTest />} /> */}
                        <Route path="/" element={<Home />} />
            <Route path="/producto/:idOrSlug" element={<ProductDetail />} />
            {/* Compatibilidad con enlaces viejos basados en ObjectId */}
            <Route path="/product/:idOrSlug" element={<ProductDetail />} />
            <Route path="/search" element={<SearchResults />} />
            {/* SECCIÓN SOCIAL DESHABILITADA (post-lanzamiento):
                /social y /post/:id quedan inaccesibles por ahora.
            <Route path="/social" element={<SocialMedia />} />
            <Route path="/post/:id" element={<PostDetail />} />
            */}
            <Route path="/c/:categorySlug" element={<SearchResults />} />
            <Route path="/cart" element={<Cart />} />

                        {/* <Route path="/shop/:username" element={<ShopPage />} /> */}
            {/* Página de TIENDA / PERFIL PÚBLICO con URL amigable
                (/tienda/<username>). Es pública y la comparten los vendedores.
                `/user/:id` queda como alias legacy (enlaces viejos y links
                internos por ObjectId): el mismo componente resuelve ambos. */}
            <Route path="/tienda/:slug" element={<UserProfilePage />} />
            <Route path="/user/:id" element={<UserProfilePage />} />
                        <Route path="/checkout/:sellerId" element={<Checkout />} />
            {/* /ofertas QUITADO por ahora: la sección no está activa. El link
                del menú también se sacó; la ruta queda fuera a propósito para
                que no sea un callejón sin salida ni un enlace muerto. */}
            <Route path="/compras-grupales" element={<ComprasGrupales />} />
            <Route path="/pool/:id" element={<PoolDetail />} />
            <Route path="/vender" element={<CreateProduct />} />
            <Route path="/ayuda/vender" element={<HelpSeller />} />
            <Route path="/ayuda/comprar" element={<HelpBuyer />} />
            <Route path="/ayuda" element={<Ayuda />} />
            {/* Contacto general y Botón de Arrepentimiento (mismo componente,
                cambia de modo con ?motivo=refund). */}
            <Route path="/contacto" element={<Contacto />} />
            <Route path="/arrepentimiento" element={<Contacto />} />
                        <Route path="/equipo" element={<Team />} />
            <Route path="/agentic-commerce" element={<AgenticCommerce />} />
            {/* Landings de contenido enlazadas desde Header ("Afiliados") y
                Footer. Antes daban 404 porque faltaba el <Route>. El backend
                ya las prerenderiza para bots con JSON-LD. */}
                        <Route path="/afiliados" element={<Afiliados />} />
            <Route path="/marketing-de-afiliados" element={<MarketingDeAfiliados />} />
            <Route path="/tienda-online-gratis" element={<TiendaOnlineGratis />} />
            {/* Landing de dropshipping (enlazada desde /afiliados y
                /marketing-de-afiliados). El backend ya la prerenderiza. */}
            <Route path="/dropshipping-en-argentina" element={<DropshippingArgentina />} />
            {/* Panel del programa de afiliados (misma vista que /referidos,
                gateada tras login con AuthOnboarding dentro del componente). */}
            <Route path="/afiliados/panel" element={<Referrals />} />
            {/* DEMANDA INVERSA: feed público de pedidos que buscan comprar.
                Se controla con SOLICITUDES_ENABLED (Utils/featureFlags): si
                está false, la página muestra un aviso, no un blanco. */}
            <Route path="/pedidos-buscados" element={<Solicitudes />} />
            <Route path="/pedidos-buscados/:id" element={<SolicitudDetail />} />
            <Route path="referidos" element={<Referrals />} />
            <Route element={<DashboardLayout />}>
              <Route path="perfil" element={<Profile />} />
              <Route path="billetera" element={<WalletPage />} />
              <Route path="notificaciones" element={<Notifications />} />
              <Route path="mensajes" element={<Mensajes />} />
              <Route path="compras" element={<Purchases />} />
              <Route path="order/:id" element={<OrderDetail />} />
              <Route path="publicaciones" element={<SellerDashboard />} />
              <Route path="puntos-retiro" element={<PickupLocations />} />
              <Route path="proveedor" element={<ProveedorPanel />} />
              <Route path="favoritos" element={<Favorites />} />
                            <Route path="historial" element={<History />} />
              {/* <Route path="posts" element={<Posts />} /> */} {/* Deshabilitado: sección social post-lanzamiento */}
              <Route path="mis-ordenes" element={<MyOrders />} />
              {/* Pedidos de COMPRA (demanda inversa) que publiqué. Distinto de
                  "mis-ordenes" (órdenes de compra ya cerradas). */}
              <Route path="mis-pedidos" element={<MySolicitudes />} />
              <Route path="referidos" element={<Referrals />} />
              {/* Agrega historial y posts de la misma forma */}
            </Route>
            <Route path="/admin" element={<AdminDashboard />} />
                        <Route path="/terminos-y-condiciones" element={<TermsAndConditions />} />
            <Route path="/politica-de-privacidad" element={<PrivacyPolicy />} />
            {/* Alias viejos que el Footer enlazaba como /legal/*: no existían
                como ruta y caían en el 404 (un enlace legal roto es un
                problema de compliance, no sólo de UX). */}
            <Route path="/legal/terminos" element={<TermsAndConditions />} />
            <Route path="/legal/privacidad" element={<PrivacyPolicy />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
                </main>
                {/* <DisclaimerBanner /> */}
        <Footer />
        {/* Modal global de OTP para el email signer de Crossmint (fallback sin
            device signer). Escucha el crossmintOtpBridge y se muestra solo
            cuando el SDK requiere autenticación por email para firmar. */}
        <CrossmintOtpModal />
      </div>
    </BrowserRouter>
  );
}


