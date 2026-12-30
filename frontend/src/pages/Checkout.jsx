import { useState, useMemo, useEffect, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useCartStore } from "../store/useCartStore";
import {
  MapPin,
  CreditCard,
  ChevronRight,
    ArrowLeft,
  ShieldCheck,
  User,
  Save,
  Store,
  Truck,
} from "lucide-react";
import axios from "axios";
import { ethers } from "ethers";
import Swal from "sweetalert2";
import { AddressSection } from "../components/AddressSection";
import { useUserStore } from "../store/useUserStore";
import { usePrivy, useWallets } from "../Utils/authClient";
import AuthOnboarding from "../components/AuthOnboarding";
import { useSyncUser } from "../Utils/userSync";
import { formatMoney } from "../Utils/currencyFormatter";
import LoadingSpinner from "../components/LoadingSpinner";
import CryptoPaymentModal from "../components/CryptoPaymentModal";
import DepositUsdtModal from "../components/DepositUsdtModal";
import PickupOption from "../components/PickupOption";
import CheckoutShippingSelector from "../components/CheckoutShippingSelector";
import { getAuthenticatedWallet } from "../Utils/walletSelector";
import { productPath } from "../Utils/productUrl";
import { getReferral, clearReferral } from "../Utils/referralTracker";
import { usePaymentOptions } from "../Utils/usePaymentOptions";
import { readAllPaymentBalances } from "../Utils/cryptoBalances";
import { escapeHtml } from "../Utils/escapeHtml";
import { getUsdRate } from "../Utils/cashbackUtils";

export default function Checkout() {
  const { sellerId } = useParams();
  const navigate = useNavigate();
  const { cart, removeFromCart } = useCartStore();
  const { dbUser, setDbUser, setAddresses } = useUserStore();
  const { getAccessToken, ready, user, authenticated } = usePrivy(); // Asumiendo que viene de Privy
  const { wallets } = useWallets();
const addresses = dbUser?.addresses || [];

const [selectedAddress, setSelectedAddress] = useState(null);
  const { syncUser } = useSyncUser(setDbUser);
  const [isLoading, setIsLoading] = useState(false);

  // ── RECOMPENSAS (cashback + referral-buyer) ──
  // El comprador puede aplicar su saldo de recompensas al subtotal de
  // PRODUCTOS (nunca al envío). El descuento se calcula en el backend con
  // `POST /api/rewards/quote` y se aplica de verdad recién al crear la orden
  // (enviando `useRewards: true`). Acá solo MOSTRAMOS la previsualización.
  const [useRewards, setUseRewards] = useState(false);
  // Flag de activación del opt-in de recompensas en el checkout. Se habilita
  // SOLO con `VITE_REWARDS_CHECKOUT_ENABLED=true` (env del frontend).
  // ⚠️ Default OFF (fail-closed), alineado con el backend
  // (backend/src/config/rewards.js): así el checkout nunca ofrece un descuento
  // por recompensas que el backend va a ignorar. Sin este flag el bloque del
  // opt-in ni se renderiza, así que la UI tampoco muestra la opción de forma
  // engañosa cuando la función está apagada.
  const REWARDS_CHECKOUT_ENABLED =
  String(import.meta.env.VITE_REWARDS_CHECKOUT_ENABLED ?? "false") === "true"; 
  const [rewardsQuote, setRewardsQuote] = useState(null);
  const [rewardsSummary, setRewardsSummary] = useState(null);
  
    // ── MÉTODO DE ENTREGA: "shipping" (default) | "pickup" (retiro en sucursal)
  // ── El comprador elige si recibe a domicilio o retira GRATIS en el local.
  const [deliveryMethod, setDeliveryMethod] = useState("shipping");
  const [selectedPickup, setSelectedPickup] = useState(null);
  // Envío elegido en la COTIZACIÓN de Zipnova (opción seleccionada por el
  // comprador). null = sin cotización (envío gratis, retiro, o aún cotizando).
  // Es un objeto normalizado: { carrierName, serviceName, price, minDays, maxDays }.
  const [selectedShipping, setSelectedShipping] = useState(null);
  // True sólo mientras se CREA la orden en el backend (overs crea el overlay
  // de pantalla completa). Se apaga apenas responde la API.
  const [isCreatingOrder, setIsCreatingOrder] = useState(false);

    // ── MÉTODO DE PAGO: "bank_transfer" (default) | "crypto" ──
    const [paymentMethod, setPaymentMethod] = useState("bank_transfer");
  const [showCryptoModal, setShowCryptoModal] = useState(false);
  const [cryptoOrder, setCryptoOrder] = useState(null);
    const [tokenChoice, setTokenChoice] = useState("USDT");
  const [showDepositModal, setShowDepositModal] = useState(false);

  // ── MEDIOS DE PAGO CRYPTO (MULTICHAIN) ──
  // Las redes + tokens de pago REALES los define el backend (según qué escrow
  // está desplegado en cada red). No hardcodeamos direcciones acá: el comprador
  // puede pagar con USDT (BSC), USDC (Base) o USDXM (Polygon). `selectedPayment`
  // es la opción (red + token) que eligió y con la que se creará la orden.
  const { options: paymentOptions, loading: paymentOptionsLoading } =
    usePaymentOptions();
  const [selectedPayment, setSelectedPayment] = useState(null);

  // Combo de token de pago elegido (red + token + decimals reales).
  const activePayment = selectedPayment || paymentOptions[0] || null;

  // Sincroniza `tokenChoice` (símbolo que se manda al backend) y fija la opción
  // por defecto (la primera red configurada) cuando llegan las opciones.
  useEffect(() => {
    if (!selectedPayment && paymentOptions.length > 0) {
      setSelectedPayment(paymentOptions[0]);
      setTokenChoice(paymentOptions[0].tokenSymbol);
    }
  }, [paymentOptions, selectedPayment]);

  useEffect(() => {
    if (activePayment?.tokenSymbol) setTokenChoice(activePayment.tokenSymbol);
  }, [activePayment?.tokenSymbol]);

  const CRYPTO_ERC20_ABI = [
    "function balanceOf(address account) external view returns (uint256)",
  ];

    const activeWallet = getAuthenticatedWallet(wallets, user?.wallet?.address);

  // Resuelve la dirección del token ERC-20 con el que se fondea el escrow.
  // Prioridad:
  //   1) lo que devuelve el backend dentro de la orden (payment.tokenAddress),
  //   2) lo que trae la orden en root (order.tokenAddress),
  //   3) las paymentOptions para ese chainId (FALLBACK defensivo).
  // El paso 3 cubre docs viejos creados antes de persistir el token en el
  // schema; así el modal del escrow igual obtiene el token y no corta con
  // "La orden no tiene dirección de token".
  const resolveTokenAddress = (order) => {
    if (!order) return "";
    const fromOrder = order?.payment?.tokenAddress || order?.tokenAddress;
    if (fromOrder) return fromOrder;
    const opt = paymentOptions.find((o) => o.chainId === order?.payment?.chainId);
    return opt?.tokenAddress || "";
  };

  // Convierte ARS → USDT usando una API pública de cotización del dólar cripto.
  // Devuelve { usdRate, usdtAmount } o null si falla.
  const getUsdtQuote = async (arsAmount) => {
    try {
      const { data } = await axios.get("https://dolarapi.com/v1/dolares/cripto");
      const usdRate = data.venta; // ARS por 1 USDT
      return {
        usdRate,
        usdtAmount: parseFloat((arsAmount / usdRate).toFixed(2)),
      };
    } catch (error) {
      console.error("Error obteniendo cotización USDT:", error);
      return { usdRate: 0, usdtAmount: 0 };
    }
  };

    // Lee el balance del token de pago de la opción elegida (red + token reales).
  // Devuelve el saldo (Number) o 0 si falla / no hay opción.
  const getUsdtBalance = async (wallet, paymentOption = activePayment) => {
    try {
      if (!wallet || !paymentOption?.tokenAddress) return 0;
      const ethereumProvider = await wallet.getEthereumProvider();
      const provider = new ethers.BrowserProvider(ethereumProvider);
      const erc20 = new ethers.Contract(
        paymentOption.tokenAddress,
        CRYPTO_ERC20_ABI,
        provider,
      );
      const bal = await erc20.balanceOf(wallet.address);
      return parseFloat(
        ethers.formatUnits(bal, paymentOption.tokenDecimals ?? 18),
      );
    } catch (error) {
      console.error("Error leyendo balance:", error);
      return 0;
    }
  };

    // ── ESTADO DEL MODAL DE DATOS OBLIGATORIOS (ONBOARDING PRE-CHECKOUT) ──
  const [dataModalOpen, setDataModalOpen] = useState(false);
  const [isSavingBasic, setIsSavingBasic] = useState(false);
  // Separado en 2 pasos para que guardar la dirección (que actualiza el store
  // global) no borre los datos básicos que el usuario aún no guardó:
  //   step 1 = datos personales obligatorios (nombre, apellido, DNI, teléfono)
  //   step 2 = dirección de envío (AddressSection)
  const [step, setStep] = useState(1);
  const [basicForm, setBasicForm] = useState({
    firstName: "",
    lastName: "",
    dni: "",
    phone: "",
  });
  const [basicErrors, setBasicErrors] = useState({});

  const getEffectivePrice = (item) => {
    if (item.salePrice && item.salePrice > 0) {
      return item.salePrice;
    }
    return item.price;
  };

// Seleccionar la dirección principal automáticamente cuando se cargan/modifican las direcciones
useEffect(() => {
  if (addresses.length > 0 && !selectedAddress) {
    const defaultAddr = addresses.find(a => a.isDefault) || addresses[0];
    setSelectedAddress(defaultAddr);
  }
}, [addresses]);

    const handleSelectAddress = (addr) => {
    // 1. Primero actualizamos el estado local
    setSelectedAddress(addr);
    // Si se limpió la selección (se eliminó la dirección), no mostramos el Toast
    if (!addr) return;
    //checkeo de theme
    const isDark = document.documentElement.classList.contains("dark");
    // 2. Disparamos una notificación sutil (Toast) o un Swal de confirmación
    const Toast = Swal.mixin({
      toast: true,
      position: "bottom-end",
      showConfirmButton: false,
      timer: 2000,
      timerProgressBar: true,
      background: isDark ? "#1f2937" : "#ffffff", // bg-gray-800 o blanco
      color: isDark ? "#f3f4f6" : "#1f2937", // text-gray-100 o gray-800
      iconColor: "#3483fa",
      didOpen: (toast) => {
        toast.addEventListener("mouseenter", Swal.stopTimer);
        toast.addEventListener("mouseleave", Swal.resumeTimer);
      },
    });

    Toast.fire({
      icon: "success",
      title: `Envío configurado a: ${addr.street} ${addr.streetNumber}, ${addr.city}, ${addr.province}`,
    });
  };


// Validación robusta basada en tu objeto real de usuario
const canProceedToCheckout = (user) => {
  if (!user) return false;

  const hasIdentity = user.firstName && user.lastName && user.dni;
  const hasContact = user.phone;
  // const hasDefaultAddress = user.addresses?.some(addr => addr.isDefault === true);

  return hasIdentity && hasContact;
};

// console.log(dbUser)

const isProfileIncomplete = (user) => {
  if (!user) return true;

  const hasBasicData =
    user.firstName && user.lastName && user.dni && user.phone;
  return !hasBasicData;
};

// Valida los datos básicos del formulario del modal
const validateBasicStep = () => {
  const errs = {};
  const nameRe = /^[A-Za-zÁáÉéÍíÓóÚúÑñ\s]{2,}$/;
  const dniRe = /^\d{7,8}$/;

  if (!basicForm.firstName.trim() || !nameRe.test(basicForm.firstName.trim())) {
    errs.firstName = "Ingresá un nombre válido (solo letras, mínimo 2 caracteres)";
  }
  if (!basicForm.lastName.trim() || !nameRe.test(basicForm.lastName.trim())) {
    errs.lastName = "Ingresá un apellido válido (solo letras, mínimo 2 caracteres)";
  }
    if (!dniRe.test(basicForm.dni.trim())) {
    errs.dni = "El DNI debe tener entre 7 y 8 números";
  }
    const phoneDigits = cleanPhone(basicForm.phone);
  if (phoneDigits.length < 10 || phoneDigits.length > 12) {
    errs.phone =
      "Ingresá el teléfono completo (código de área + número, entre 10 y 12 dígitos, sin el 0)";
  }

  setBasicErrors(errs);
  return Object.keys(errs).length === 0;
};

// Cada vez que se ABRE el modal, precargamos en el formulario los datos ya
// guardados (por si el usuario completó alguno) para no obligarlo a
// reescribirlos. Depende de dataModalOpen (no de dbUser) para que al guardar
// una dirección —lo que actualiza dbUser en el store— NO se pise lo que el
// usuario está escribiendo en el paso 1.
useEffect(() => {
  if (dataModalOpen && dbUser) {
        setBasicForm({
      firstName: dbUser.firstName || "",
      lastName: dbUser.lastName || "",
      dni: dbUser.dni || "",
      phone: cleanPhone(dbUser.phone || ""),
    });
    setStep(1);
  }
}, [dataModalOpen]);

// Abre el modal automáticamente si el perfil está incompleto (checkout
// bloqueado hasta completar los datos obligatorios).
useEffect(() => {
  if (dbUser && isProfileIncomplete(dbUser)) {
    setDataModalOpen(true);
  }
}, [dbUser]);

// DNI: solo números, máx. 8 dígitos.
const cleanDigitsOnly = (value) => value.replace(/\D/g, "").slice(0, 8);

// Teléfono argentino: solo la parte local (sin +54). Quita prefijos sueltos
// (54/0/15) que el usuario pueda pegar y permite entre 10 y 12 dígitos
// (los fijos con código de área de 4 cifras, ej: 03492 sin el 0 = 3492, más
// 7-8 cifras del número, llegan a 11-12 dígitos).
const cleanPhone = (value) => {
  let digits = value.replace(/\D/g, "");
  digits = digits.replace(/^(549|54)/, "");
  digits = digits.replace(/^0/, "");
  digits = digits.slice(0, 12);
  return digits;
};

// Formatea la parte local del teléfono para su visualización:
// 123456789 -> 12 3456-7899 (espacio entre código de área y número)
// 3492 456789 -> 3492 4567-89 (código de área de 4 cifras + número)
const formatPhoneDisplay = (digits) => {
  if (digits.length <= 4) return digits;
  return `${digits.slice(0, 4)} ${digits.slice(4)}`;
};

// Guarda los datos básicos en el backend (mismo endpoint que el onboarding).
const handleSaveBasicData = async () => {
  if (!validateBasicStep()) return;
  setIsSavingBasic(true);
  try {
    const token = await getAccessToken();
    const { data } = await axios.put(
      `${import.meta.env.VITE_SERVER_URL}/api/user/update-profile`,
            {
        firstName: basicForm.firstName.trim(),
        lastName: basicForm.lastName.trim(),
        dni: basicForm.dni.trim(),
        // Guardamos el teléfono ya normalizado con prefijo internacional.
        phone: `+54${basicForm.phone.trim()}`,
        // Preservamos las direcciones ya existentes para no borrarlas.
        addresses: dbUser?.addresses || [],
      },
      { headers: { Authorization: `Bearer ${token}` } },
    );

        if (data?.success && data.user) {
      // Actualizamos el store global con el perfil completo y pasamos al
      // paso 2 (dirección de envío).
      setDbUser(data.user, user?.id);
      setBasicErrors({});
      setStep(2);
    }
  } catch (error) {
    Swal.fire({
      icon: "error",
      title: "Error",
      text:
        error?.response?.data?.message ||
        "No se pudieron guardar tus datos. Intentalo de nuevo.",
    });
  } finally {
    setIsSavingBasic(false);
  }
};

        const handleFinalConfirm = async (methodOverride) => {
    // Nombre del vendedor del resumen. `sellerName` del componente se declara
    // mas abajo (const -> no existe en este scope). Se deriva de
    // `sellerProducts`, que SI esta disponible en todo el componente.
    const sellerDisplayName =
      sellerProducts[0]?.seller?.shop?.name ||
      sellerProducts[0]?.sellerName ||
      sellerProducts[0]?.seller?.username ||
      "Vendedor";
    // Método de pago efectivo. Permite forzar "bank_transfer" cuando desde el
    // modal "Necesitás una wallet" el comprador elige "Usar transferencia",
    // sin depender del estado (que aún no se actualizó en este mismo render).
    const currentMethod = methodOverride || paymentMethod;

    if (isProfileIncomplete(dbUser)) {
      setDataModalOpen(true);
      return Swal.fire({
        icon: "warning",
        title: "Faltan datos obligatorios",
        text: "Completá tu nombre, apellido, DNI y teléfono para poder continuar con la compra.",
      });
    }

                                if (!selectedAddress) {
      return Swal.fire({ icon: "warning", title: "Falta la dirección" });
    }
        if (deliveryMethod === "pickup" && !selectedPickup) {
      return Swal.fire({
        icon: "warning",
        title: "Elegí un punto de retiro",
        text: "Seleccioná la sucursal donde vas a retirar tu compra.",
      });
    }
    // Envío a domicilio con punto de entrega (Correo Argentino/OCA): hay que
    // haber elegido la sucursal donde el comprador retira su compra.
    if (
      deliveryMethod === "shipping" &&
      selectedShipping?.requiresPickupPoint &&
      !selectedShipping?.pickupPoint
    ) {
      return Swal.fire({
        icon: "warning",
        title: "Elegí un punto de entrega",
        text: "La opción de envío seleccionada requiere que elijas una sucursal donde retirar tu compra.",
      });
    }

    const isDark = document.documentElement.classList.contains("dark");

        // ── GUARD: método elegido debe estar aceptado por TODOS los productos ──
    // (El backend también lo valida, pero acá cortamos ANTES con un mensaje
    // claro en vez del error tardío al crear la orden).
    if (currentMethod === "crypto" && !acceptsCrypto) {
      setPaymentMethod(acceptsTransfer ? "bank_transfer" : "crypto");
      return Swal.fire({
        icon: "warning",
        title: "Método no disponible",
        text: "Uno de los productos de este pedido no acepta pago con criptomonedas. Elegí otro método de pago.",
        confirmButtonColor: "#3483fa",
      });
    }
    if (currentMethod === "bank_transfer" && !acceptsTransfer) {
      return Swal.fire({
        icon: "warning",
        title: "Método no disponible",
        text: "Uno de los productos de este pedido no acepta transferencia bancaria. Elegí otro método de pago.",
        confirmButtonColor: "#3483fa",
      });
    }

    // ════════════════════════════════════════════════════════════
    // FLUJO PAGO CON CRIPTO: la orden NO se crea hasta que el
    // comprador tenga wallet conectada Y saldo USDT suficiente.
    // Acá validamos todo ANTES de tocar el backend.
    // ════════════════════════════════════════════════════════════
                if (currentMethod === "crypto") {
      return await handleCryptoConfirm({ isDark });
    }

    // MODAL 1: Compromiso de compra
 const productListHtml = sellerProducts.map(p => `
  <div style="display: flex; justify-content: space-between; font-size: 0.8rem; margin-bottom: 4px; padding-left: 10px; border-left: 2px solid #3483fa;">
    <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 250px;">
            ${escapeHtml(p.quantity)}x ${escapeHtml(p.name)}
    </span>
    <span style="font-weight: 600;">$${formatMoney(p.sale?.price ? p.sale.price * p.quantity : p.price * p.quantity)}</span>
  </div>
`).join('');

const step1 = await Swal.fire({
  title: '<span style="font-size: 1.25rem; font-weight: 800;">Confirmar Compromiso de Compra</span>',
  html: `
    <div style="text-align: left; font-size: 0.9rem; line-height: 1.5; color: ${isDark ? "#e4e4e7" : "#374151"};">
      
      <div style="margin-bottom: 15px; padding-bottom: 15px; border-bottom: 1px solid ${isDark ? "#27272a" : "#e5e7eb"};">
        <p style="margin: 0 0 10px 0;"><b>Resumen de productos:</b></p>
        <div style="margin-bottom: 12px;">
          ${productListHtml}
        </div>
        <div style="background-color: ${isDark ? "#27272a" : "#f8fafc"}; padding: 10px; border-radius: 12px; margin-top: 10px;">
                    <p style="margin: 3px 0; display: flex; justify-content: space-between;">
            <span>📦 Subtotal Productos:</span>
            <span style="font-weight: 700;">$${formatMoney(total)}</span>
          </p>
                                        <p style="margin: 3px 0; display: flex; justify-content: space-between;">
            <span>${deliveryMethod === "pickup" ? "🏪 Retiro en sucursal:" : "🚚 Costo de Envío:"}</span>
            <span style="font-weight: 700; color: ${shippingTotal === 0 ? '#10b981' : 'inherit'}">
              ${
                deliveryMethod === "pickup"
                  ? "GRATIS"
                  : shippingTotal === 0
                    ? "GRATIS"
                    : `$${formatMoney(shippingTotal)}`
              }
            </span>
          </p>
          ${rewardsDiscountArs > 0 ? `
          <p style="margin: 3px 0; display: flex; justify-content: space-between;">
            <span>🎁 Descuento recompensas:</span>
            <span style="font-weight: 700; color: #10b981;">-$${formatMoney(rewardsDiscountArs)}</span>
          </p>` : ""}
                                        <p style="margin: 8px 0 0 0; display: flex; justify-content: space-between; font-size: 1.1rem; border-top: 1px solid ${isDark ? "#3f3f46" : "#e5e7eb"}; pt-2">
            <b>Total Final:</b>
            <span style="color: #3483fa; font-weight: 900;">$${formatMoney(Math.max(0, finalTotal - rewardsDiscountArs))}</span>
          </p>
          <p style="margin: 8px 0 0 0; font-size: 0.85rem; color: #10b981; display: flex; align-items: center; gap: 4px;">
            ⚡ <span>Ganás <b>2.5%</b> de cashback en <b>USD</b> sobre tus productos (se acredita al completar la compra).</span>
          </p>
        </div>
        <p style="margin: 10px 0 0 0; font-size: 0.85rem;">👤 <b>Vendedor:</b> ${escapeHtml(sellerDisplayName)}</p>
      </div>

                        <div style="margin-bottom: 15px;">
        ${
          deliveryMethod === "pickup" && selectedPickup
                        ? `<p style="margin: 5px 0;">📍 <b>Retiro en:</b> ${escapeHtml(selectedPickup.name)} — ${escapeHtml([selectedPickup.street, selectedPickup.streetNumber].filter(Boolean).join(" "))}, ${escapeHtml(selectedPickup.city || "")}</p>`
            : `<p style="margin: 5px 0;">📍 <b>Envío a:</b> ${escapeHtml(selectedAddress.street)} ${escapeHtml(selectedAddress.streetNumber)}, ${escapeHtml(selectedAddress.city)}</p>`
        }
        ${
          deliveryMethod === "shipping" && selectedShipping
            ? `<p style="margin: 5px 0;">🚚 <b>Servicio:</b> ${escapeHtml(selectedShipping.carrierName || "Logística")}${selectedShipping.serviceName ? ` · ${escapeHtml(selectedShipping.serviceName)}` : ""}${selectedShipping.price > 0 ? ` — $${formatMoney(selectedShipping.price)}` : " — GRATIS"}${
                selectedShipping.minDays != null
                  ? ` <span style="color:#6b7280;">(llega en ${selectedShipping.minDays}-${selectedShipping.maxDays} días)</span>`
                  : ""
              }</p>`
            : ""
        }
        ${
          deliveryMethod === "shipping" && selectedShipping?.pickupPoint
            ? `<p style="margin: 5px 0;">🏪 <b>Punto de entrega:</b> ${escapeHtml(selectedShipping.pickupPoint.name)} — ${escapeHtml([selectedShipping.pickupPoint.street, selectedShipping.pickupPoint.streetNumber].filter(Boolean).join(" "))}, ${escapeHtml(selectedShipping.pickupPoint.city || "")}</p>`
            : ""
        }
        <p style="margin: 5px 0;">🚚 <b>Despacho:</b> El vendedor entrega dentro de <b>${escapeHtml(sellerProducts[0]?.shipping?.shippingTime || "48h")}</b></p>
        <p style="margin: 10px 0 0 0; font-size: 0.8rem; color: #10b981; display: flex; align-items: center; gap: 4px;">
          🛡️ Compra protegida por Mercado Nero
        </p>
      </div>

      <div style="background-color: ${isDark ? "#1e1b4b" : "#eff6ff"}; border: 1px solid ${isDark ? "#312e81" : "#bfdbfe"}; padding: 12px; border-radius: 8px; margin-top: 15px;">
        <p style="margin: 0; font-weight: 600; color: ${isDark ? "#93c5fd" : "#1e40af"}; font-size: 0.85rem;">
          ⏱️ Tienes 15 minutos para realizar y notificar el pago. De lo contrario, la orden se cancelará. Crear la orden es un compromiso de compra, no lo hagas si no estas seguro.
        </p>
      </div>
    </div>
  `,
  icon: "question",
  showCancelButton: true,
  confirmButtonText: "Confirmar Orden",
  cancelButtonText: "Volver",
  confirmButtonColor: "#3483fa",
  cancelButtonColor: isDark ? "#27272a" : "#6b7280",
  background: isDark ? "#121212" : "#ffffff",
  color: isDark ? "#f3f4f6" : "#1f2937",
  reverseButtons: true,
  width: "550px",
});

        if (step1.isConfirmed) {
      setIsLoading(true);
      setIsCreatingOrder(true);
      try {
        // 1. CREAMOS LA ORDEN EN EL BACKEND
        const token = await getAccessToken();
                const response = await axios.post(
          `${import.meta.env.VITE_SERVER_URL}/api/order/create`,
                    {
                        sellerId,
            items: sellerProducts.map((p) => ({
              productId: p._id,
              quantity: p.quantity,
            })),
                        shippingAddress: selectedAddress,
            paymentMethod: currentMethod,
            token: currentMethod === "crypto" ? tokenChoice : undefined,
                        deliveryMethod,
            pickupLocation: deliveryMethod === "pickup" ? selectedPickup : undefined,
            // Envío elegido por el comprador (cotización Zipnova). El backend lo
            // usa para validar/registrar el costo real del envío. Para pickup o
            // envío gratis va undefined (envío $0).
                        shippingQuote:
              deliveryMethod === "shipping" && selectedShipping
                ? {
                    price: selectedShipping.price,
                    carrierName: selectedShipping.carrierName,
                    serviceName: selectedShipping.serviceName,
                    // Punto de entrega elegido (solo servicios con sucursales).
                    // El backend lo registra en la orden para que el vendedor sepa
                    // a qué sucursal enviar (o que el comprador retira ahí).
                    pickupPoint: selectedShipping.pickupPoint || undefined,
                  }
                : undefined,
                        // Atribución de referidos: id del usuario que compartió el enlace
            // (capturado desde ?ref= y persistido). El backend lo valida y, si
            // el producto tiene referido activo, lo guarda en la orden.
            referrerId: getReferral() || undefined,
            // Aplicar saldo de recompensas (cashback + referral-buyer) al
            // subtotal de productos. El backend recalcula el monto exacto.
            useRewards: useRewards === true,
          },
          { headers: { Authorization: `Bearer ${token}` } },
        );

        // La orden ya se creó: apagamos el overlay y seguimos con el resto.
        setIsCreatingOrder(false);
        // Consumimos el referido: ya quedó atribuido a esta orden, no debe
        // arrastrarse a compras futuras del mismo comprador.
        clearReferral();
                const newOrderId = response.data.order._id;

        // 💳 CASO PAGO CON CRIPTO: abrimos el modal del escrow para que el
        // comprador fondeé USDT desde su wallet. No entramos al flujo de
        // transferencia bancaria.
                if (paymentMethod === "crypto" && response.data.order?.payment?.method === "crypto") {
          // Vaciamos el carrito: la orden quedó creada.
          sellerProducts.forEach((p) => removeFromCart(p._id));
                    // Adjuntamos la wallet del vendedor para que el modal pueda fondear el
          // escrow con la dirección de destino correcta.
          setCryptoOrder({
            ...response.data.order,
            sellerWallet: response.data.sellerWallet,
            escrowContract: response.data.escrowContract,
            // Fallback defensivo del token (ver resolveTokenAddress).
            payment: {
              ...response.data.order?.payment,
              tokenAddress: resolveTokenAddress(response.data.order),
            },
          });
          setShowCryptoModal(true);
          return;
        }

        // 💰 CASO ESPECIAL: el vendedor no tiene garantía suficiente.
        // El backend NO rebotó la compra: creó la orden en "awaiting_collateral"
        // y le da al vendedor un plazo para depositar. Nosotros avisamos al
        // comprador que la compra quedó en espera y que puede decidir.
        if (response.data.status === "awaiting_collateral" || response.data.order?.status === "awaiting_collateral") {
          // Vaciamos el carrito: la orden ya quedó reservada/creada.
          sellerProducts.forEach((p) => removeFromCart(p._id));
          await Swal.fire({
            title: "Procesando tu compra",
            html: `
              <div style="text-align: left; font-size: 0.9rem; line-height: 1.5; color: ${isDark ? "#e4e4e7" : "#374151"};">
                <p style="margin-bottom: 12px;">
                  Estamos asegurando la garantía de tu orden. El vendedor está depositando su garantía para proteger tu compra.
                </p>
                <div style="background: ${isDark ? "#1f2937" : "#fffbeb"}; border: 1px solid ${isDark ? "#92400e" : "#fcd34d"}; padding: 12px; border-radius: 10px; margin-bottom: 12px;">
                  <p style="margin: 0 0 4px 0; font-weight: 700; color: ${isDark ? "#fbbf24" : "#92400e"};">
                    ⏱️ Plazo aproximado: ${response.data.collateralHold?.minutesLeft || 15} minutos
                  </p>
                  <p style="margin: 0;">
                    Cuando la garantía esté asegurada, <b>te mostraremos los datos bancarios del vendedor</b> para que realices la transferencia.
                  </p>
                </div>
                <p style="font-size: 0.82rem; color: #6b7280;">
                  Si te pasaron datos bancarios por mensaje directo, <b>no transfieras</b> hasta que te lo indiquemos. 
                  No abones hasta tener la confirmacion de la plataforma.
                </p>
              </div>
            `,
            icon: "info",
            confirmButtonText: "Ver Detalle",
            confirmButtonColor: "#3483fa",
            background: isDark ? "#121212" : "#ffffff",
            color: isDark ? "#f3f4f6" : "#1f2937",
          });
                    navigate(`/order/${response.data.order._id}`);
          return;
        }

        // Obtener datos bancarios del vendedor
        let bankAccount = null;
        try {
          const bankResponse = await axios.get(
            `${import.meta.env.VITE_SERVER_URL}/api/user/bank-accounts/${sellerId}`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          if (bankResponse.data.success) {
            bankAccount = bankResponse.data.bankAccount;
          }
        } catch (error) {
          console.error("Error al obtener datos bancarios del vendedor:", error);
        }

        const step2 = await Swal.fire({
          title: "¡Orden Creada! Realiza el pago",
          html: `
    <div style="text-align: left; font-size: 0.9rem;">
      <div style="background: ${isDark ? "#1f2937" : "#f3f4f6"}; padding: 15px; border-radius: 10px; margin-bottom: 15px;">
                <p style="margin: 5px 0;"><b>Titular:</b> ${escapeHtml(bankAccount?.holderName || 'No disponible')}</p>
        <p style="margin: 5px 0;"><b>CBU:</b> ${escapeHtml(bankAccount?.cbuCvu || 'No disponible')}</p>
        <p style="margin: 5px 0;"><b>Alias:</b> ${escapeHtml(bankAccount?.alias || 'No disponible')}</p>
        <p style="margin: 5px 0;"><b>Banco:</b> ${escapeHtml(bankAccount?.bankName || 'No disponible')}</p>
        <p style="margin: 5px 0;"><b>Cuit/Cuil:</b> ${escapeHtml(bankAccount?.cuitCuil || 'No disponible')}</p>
                <p style="margin: 10px 0 0 0; font-size: 1.1rem; color: #3483fa; font-weight: bold;">
          Total: $${formatMoney(amountToTransfer)}
        </p>
      </div>
      <p>Transferí y presioná el botón de abajo para avisarle al vendedor.</p>
      <p>Tenés 15 minutos o la orden se cancela.</p>

      ${/* PUNTO 9: proteccion visible + link a verificacion on-chain */""}
      <div style="margin-top: 14px; padding: 12px; border-radius: 10px; background: ${isDark ? '#052e1b' : '#ecfdf5'}; border: 1px solid ${isDark ? '#065f46' : '#a7f3d0'};">
        <p style="margin: 0 0 6px 0; font-weight: bold; color: ${isDark ? '#6ee7b7' : '#047857'};">Compra protegida por garantía en colateral</p>
        <p style="margin: 0; font-size: 0.85rem; color: ${isDark ? '#a7f3d0' : '#065f46'};">
          El vendedor tiene un saldo bloqueado en un contrato inteligente como garantía de tu
          compra. No se libera hasta que confirmes que recibiste el producto.
        </p>
        <p style="margin: 8px 0 0 0; font-size: 0.8rem;">
          <a href="/order/${newOrderId}" target="_blank" rel="noopener noreferrer" style="color: #3483fa; font-weight: bold;">
            Ver el saldo bloqueado de esta orden →
          </a>
        </p>
      </div>
    </div>
  `,
          icon: "info",
          showCancelButton: true,
          confirmButtonText: "Ya transferí",
          cancelButtonText: "Pagaré más tarde",
          confirmButtonColor: "#22c55e", // Verde para éxito
          cancelButtonColor: "#6b7280",
          background: isDark ? "#121212" : "#ffffff",
          color: isDark ? "#f3f4f6" : "#1f2937",
          showLoaderOnConfirm: true,
          allowOutsideClick: false,
          preConfirm: async () => {
            try {
              const token = await getAccessToken();
              // Actualizamos la orden a "verifying_payment"
              return await axios.patch(
                `${import.meta.env.VITE_SERVER_URL}/api/order/${newOrderId}`,
                { status: 'verifying_payment' },
                { headers: { Authorization: `Bearer ${token}` } },
              );
            } catch (error) {
              Swal.showValidationMessage(
                `Error: ${error.response?.data?.message || "No se pudo actualizar"}`,
              );
            }
          },
        });

        // Vaciamos el carrito después de la creación exitosa, sin importar si pagó ahora o después
        sellerProducts.forEach((p) => removeFromCart(p._id));

        if (step2.isConfirmed) {
          Swal.fire({
            title: "¡Aviso enviado!",
            text: 'El vendedor verificará el pago. Podés subir el comprobante en "Mis Compras".',
            icon: "success",
            confirmButtonColor: "#3483fa",
          });
        }

                navigate("/compras");
      } catch (error) {
        setIsCreatingOrder(false);
        const errorMsg = error.response?.data?.message || "No pudimos procesar la orden";
        Swal.fire("Error", errorMsg, "error");
      } finally {
        setIsLoading(false);
      }
    }
  };

    // ════════════════════════════════════════════════════════════
  // FLUJO DE CONFIRMACIÓN PARA PAGO EN CRIPTO.
  // Antes de crear la orden validamos que el comprador tenga:
  //  1) Una wallet Web3 conectada (si no → CTA "Ir a Mi Billetera").
  //  2) Saldo USDT suficiente para cubrir el total de la compra.
  // La orden SOLO se crea si supera ambas validaciones.
  // ════════════════════════════════════════════════════════════
    const handleCryptoConfirm = async ({ isDark }) => {
        // Nombre del vendedor para el resumen (ver nota en handleFinalConfirm).
        const sellerDisplayName =
          sellerProducts[0]?.seller?.shop?.name ||
          sellerProducts[0]?.sellerName ||
          sellerProducts[0]?.seller?.username ||
          "Vendedor";
        // ── 1ª VALIDACIÓN: wallet Web3 ACTIVADA ──
        // La "billetera activada" de Mercado Nero es la embedded wallet del
        // usuario autenticado (user.wallet.address), igual que en la vista de
        // "Mi Billetera". Sólo existe cuando el usuario la creó explícitamente
        // (createWallet). Un usuario logueado que todavía no activó su billetera
        // NO puede pagar en cripto: NO se le permite crear la orden.
        const wallet = getAuthenticatedWallet(wallets, user?.wallet?.address);
        const hasActivatedWallet = Boolean(user?.wallet?.address) && !!wallet && !!wallet.address;

    // La wallet está NO activada → mostramos la advertencia y bloqueamos.
    if (!hasActivatedWallet) {
      return await Swal.fire({
        html: `
          <div style="text-align: left; font-size: 0.9rem; line-height: 1.5; color: ${isDark ? "#e4e4e7" : "#374151"};">
            <p style="margin: 0 0 12px 0;">Para pagar con criptomonedas necesitás tener una <b>wallet Web3</b> vinculada.</p>
            <div style="background-color: ${isDark ? "#1e1b4b" : "#eff6ff"}; border: 1px solid ${isDark ? "#312e81" : "#bfdbfe"}; padding: 12px; border-radius: 8px;">
              <p style="margin: 0; font-size: 0.85rem; color: ${isDark ? "#93c5fd" : "#1e40af"};">
                Creá tu billetera desde <b>Mi Billetera</b> y volvé a este checkout para continuar.
              </p>
            </div>
          </div>
        `,
        icon: "warning",
        title: "Necesitás una wallet",
        showCancelButton: true,
        confirmButtonText: "Ir a Mi Billetera",
        cancelButtonText: "Usar transferencia",
        confirmButtonColor: "#F26722",
        cancelButtonColor: isDark ? "#27272a" : "#6b7280",
        background: isDark ? "#121212" : "#ffffff",
        color: isDark ? "#f3f4f6" : "#1f2937",
        reverseButtons: true,
            }).then((result) => {
        if (result.isConfirmed) {
          navigate("/billetera");
        } else if (result.dismiss === "cancel") {
          // El comprador decidió pagar por transferencia bancaria: forzamos
          // ese flujo pasándole el método explícito (sin depender del estado,
          // que en este render todavía vale "crypto").
          setPaymentMethod("bank_transfer");
          return handleFinalConfirm("bank_transfer");
        }
        // Cualquier otro cierre (overlay, ESC o "X") sale sin hacer nada y el
        // comprador queda en el checkout.
      });
    }

        // ── 2ª VALIDACIÓN: cotización + saldo REAL por red (selector en el Swal) ──
    // La cotización (ARS→USD) siempre se hace contra USDT-dólar (referencia de
    // precio). El TOKEN/RED de pago lo elige el comprador DENTRO de este Swal,
    // viendo el saldo real de su wallet en CADA red (leído por RPC público,
    // igual que WalletPage). Solo se crea la orden si la red elegida alcanza.
    // Monto a pagar en ARS NETO de recompensas (el saldo se aplica a productos).
    const amountToPayArs = Math.max(0, finalTotal - rewardsDiscountArs);
    const quote = await getUsdtQuote(amountToPayArs);
    // Monto necesario. Para stablecoins (USDT/USDC/USDXM) ≈ 1:1 con USD.
    const usdNeeded = quote.usdtAmount || 0;

    // Redes disponibles para pagar. Si por algún motivo no llegaron las
    // paymentOptions, caemos al pago legacy con la opción activa.
    const payOptions =
      paymentOptions.length > 0
        ? paymentOptions
        : [activePayment || { tokenSymbol: "USDT", tokenDecimals: 18, chainId: 0 }];

    // Leemos el saldo de CADA red en paralelo con RPC público (no con la
    // wallet, que solo conoce la red donde está conectada). Mapa { chainId: saldo }.
    const balancesByChain = await readAllPaymentBalances(
      payOptions,
      wallet.address,
    );

        // ── FILTRO: solo redes/tokens que ALCANZAN para cubrir la orden ──
    // Ocultamos las redes con saldo 0 o insuficiente. Si el comprador no tiene
    // saldo suficiente en NINGUNA red, lo mandamos a "Mi Billetera" a recargar.
    // Cada item: { opt, idx, balance } (idx = posición en payOptions original).
    const fundedOptions = payOptions
      .map((opt, idx) => ({ opt, idx, balance: balancesByChain[opt.chainId] }))
      .filter(
        ({ balance }) => balance != null && balance >= usdNeeded && balance > 0,
      )
      // Ordenamos por MAYOR saldo: la primera (default) es la que más tiene.
      .sort((a, b) => b.balance - a.balance);

    if (fundedOptions.length === 0) {
      // Ninguna red cubre el total → no se crea la orden; invitamos a recargar.
      return await Swal.fire({
        html: `
          <div style="text-align: left; font-size: 0.9rem; line-height: 1.5; color: ${isDark ? "#e4e4e7" : "#374151"};">
            <p style="margin: 0 0 12px 0;">Para pagar esta compra necesitás al menos <b>${usdNeeded.toFixed(2)} USD</b> (≈ $${formatMoney(finalTotal)} ARS) en alguna de las redes disponibles.</p>
            <div style="background-color: ${isDark ? "#1e1b4b" : "#eff6ff"}; border: 1px solid ${isDark ? "#312e81" : "#bfdbfe"}; padding: 12px; border-radius: 8px;">
              <p style="margin: 0; font-size: 0.85rem; color: ${isDark ? "#93c5fd" : "#1e40af"};">
                No encontramos saldo suficiente en tu wallet. Depositá fondos desde <b>Mi Billetera</b> y volvé a este checkout para continuar.
              </p>
            </div>
          </div>
        `,
        icon: "warning",
        title: "Saldo insuficiente",
        showCancelButton: true,
        confirmButtonText: "Ir a Mi Billetera",
        cancelButtonText: "Usar transferencia",
        confirmButtonColor: "#F26722",
        cancelButtonColor: isDark ? "#27272a" : "#6b7280",
        background: isDark ? "#121212" : "#ffffff",
        color: isDark ? "#f3f4f6" : "#1f2937",
        reverseButtons: true,
      }).then((result) => {
        if (result.isConfirmed) {
          navigate("/billetera");
        } else if (result.dismiss === "cancel") {
          setPaymentMethod("bank_transfer");
          return handleFinalConfirm("bank_transfer");
        }
      });
    }

    // Opción por defecto: la que MÁS saldo tiene (fundedOptions ya está
    // ordenado por saldo descendente). Mantenemos la selección previa del
    // checkout si sigue teniendo saldo suficiente.
    let selectedIdx = 0;
    if (selectedPayment) {
      const prevPos = fundedOptions.findIndex(
        ({ opt }) => opt.chainId === selectedPayment.chainId,
      );
      if (prevPos >= 0) selectedIdx = prevPos;
    }
    // La opción real (red + token) elegida dentro del listado FILTRADO.
    const selectedOptionInList = () => fundedOptions[selectedIdx]?.opt;

    // Render de una tarjeta de red (solo las que alcanzan). `uiIdx` es el
    // índice DENTRO de fundedOptions.
    const renderOptionCard = (item, uiIdx) => {
      const { opt, balance } = item;
      const isSel = uiIdx === selectedIdx;
      const netName = opt.chain?.name || opt.key || `Red ${opt.chainId}`;
      return `
        <button type="button" data-chain-idx="${uiIdx}"
          class="crypto-chain-opt"
          style="
            display:flex; align-items:center; justify-content:space-between; gap:10px;
            width:100%; text-align:left; padding:10px 12px; margin-bottom:8px;
            border-radius:12px; cursor:pointer;
            border:2px solid ${isSel ? "#F26722" : (isDark ? "#3f3f46" : "#e4e4e7")};
            background:${isSel ? (isDark ? "rgba(242,103,34,0.12)" : "rgba(242,103,34,0.06)") : (isDark ? "#1c1c1f" : "#fafafa")};
            color:${isDark ? "#f3f4f6" : "#1f2937"};">
          <span style="min-width:0;">
            <span style="display:block; font-weight:800; font-size:0.92rem;">
              ${opt.tokenSymbol}
                            <span style="font-weight:500; font-size:0.75rem; opacity:.6;"> · ${escapeHtml(netName)}</span>
            </span>
            <span style="display:block; font-size:0.76rem; margin-top:2px; color:#10b981;">
              Saldo: ${Number(balance).toFixed(2)} ${escapeHtml(opt.tokenSymbol)}
            </span>
          </span>
          <span style="flex-shrink:0; width:16px; height:16px; border-radius:50%;
            border:2px solid ${isSel ? "#F26722" : (isDark ? "#52525b" : "#d4d4d8")};
            display:inline-flex; align-items:center; justify-content:center;">
            ${isSel ? `<span style="width:8px;height:8px;border-radius:50%;background:#F26722;"></span>` : ""}
          </span>
        </button>`;
    };

    const buildSwalHtml = () => `
      <div style="text-align: left; font-size: 0.9rem; line-height: 1.55; color: ${isDark ? "#e4e4e7" : "#374151"};">
        <div style="background-color: ${isDark ? "#1c1917" : "#fff7ed"}; border: 1px solid ${isDark ? "#7c2d12" : "#fdba74"}; padding: 13px; border-radius: 12px; margin-bottom: 13px;">
          <p style="margin: 0 0 4px 0; font-weight: 800; color: #F26722; font-size: 0.92rem;">Total a abonar</p>
          <p style="margin: 0; font-size: 1.5rem; font-weight: 900; color: #F26722;" id="crypto-total-line">
            ${usdNeeded.toFixed(2)} <span style="font-size: 0.95rem; font-weight: 700;" id="crypto-total-token">${escapeHtml(selectedOptionInList()?.tokenSymbol || "")}</span>
          </p>
                    <p style="margin: 5px 0 0 0; font-size: 0.76rem; color: ${isDark ? "#a8a29e" : "#78716c"};">
            ≈ $${formatMoney(amountToPayArs)} ARS · 1 USDC ≈ $${(quote.usdRate || 0).toFixed(2)} ARS
          </p>
        </div>

        <div style="background-color: ${isDark ? "#27272a" : "#f4f4f5"}; padding: 10px 12px; border-radius: 10px; margin-bottom: 12px;">
          <p style="margin: 0 0 4px 0; font-weight: 700; font-size: 0.82rem;">Detalle</p>
          <p style="margin: 2px 0; font-size: 0.78rem;">📦 Productos: $${formatMoney(total)} ARS</p>
          ${rewardsDiscountArs > 0 ? `<p style="margin: 2px 0; font-size: 0.78rem; color:#10b981;">🎁 Saldo de recompensas: -${formatMoney(rewardsDiscountArs)} ARS</p>` : ""}
          <p style="margin: 2px 0; font-size: 0.78rem;">🚚 Envío: ${shippingTotal > 0 ? "$" + formatMoney(shippingTotal) + " ARS" : (deliveryMethod === "pickup" ? "Retiro en sucursal (GRATIS)" : "GRATIS")}</p>
          <p style="margin: 2px 0; font-size: 0.78rem;">📍 ${deliveryMethod === "pickup" && selectedPickup ? `Retiro en: ${escapeHtml(selectedPickup.name)}` : `Envío a: ${escapeHtml(selectedAddress.street)} ${escapeHtml(selectedAddress.streetNumber)}, ${escapeHtml(selectedAddress.city)}`}</p>
          <p style="margin: 2px 0; font-size: 0.78rem;">👤 Vendedor: ${escapeHtml(sellerDisplayName)}</p>
        </div>

        <p style="margin: 0 0 8px 0; font-weight: 800; font-size: 0.82rem; text-transform: uppercase; letter-spacing: .04em; color:${isDark ? "#a1a1aa" : "#71717a"};">
          Elegí con qué red pagar
        </p>
        <div id="crypto-chain-list">
          ${fundedOptions.map((item, uiIdx) => renderOptionCard(item, uiIdx)).join("")}
        </div>

        <div id="crypto-balance-note" style="margin-top:4px;"></div>

                <p style="font-size: 0.76rem; color: ${isDark ? "#a8a29e" : "#78716c"}; margin: 10px 0 0 0;">
          🛡️ Tus fondos quedan protegidos en el contrato hasta que recibas el pedido.
        </p>
      </div>
    `;

        // ¿La red elegida (dentro de las filtradas) tiene saldo suficiente?
    const selectedOption = () => selectedOptionInList();
    const selectedHasBalance = () => {
      const opt = selectedOption();
      if (!opt) return false;
      const bal = balancesByChain[opt.chainId];
      return bal != null && bal >= usdNeeded;
    };

    const confirmSwal = await Swal.fire({
      title: '<span style="font-size: 1.15rem; font-weight: 800;">Confirmar pago en criptomonedas</span>',
      html: buildSwalHtml(),
      icon: "question",
      showCancelButton: true,
      confirmButtonText: "Confirmar compra",
      cancelButtonText: "Volver",
      confirmButtonColor: "#F26722",
      cancelButtonColor: isDark ? "#27272a" : "#6b7280",
      background: isDark ? "#121212" : "#ffffff",
      color: isDark ? "#f3f4f6" : "#1f2937",
      reverseButtons: true,
      width: "560px",
      didOpen: () => {
        const swalEl = Swal.getHtmlContainer();
        if (!swalEl) return;

        // Refresca el estado visual (selección + botón confirmar) sin cerrar.
        const sync = () => {
          // Reescribimos la lista para reflejar la selección actual.
                    const list = swalEl.querySelector("#crypto-chain-list");
          if (list) {
            list.innerHTML = fundedOptions
              .map((item, uiIdx) => renderOptionCard(item, uiIdx))
              .join("");
          }
          // Token en el monto.
          const tokenEl = swalEl.querySelector("#crypto-total-token");
          const opt = selectedOption();
          if (tokenEl && opt) tokenEl.textContent = opt.tokenSymbol;
          // Nota de saldo.
          const note = swalEl.querySelector("#crypto-balance-note");
          const bal = opt ? balancesByChain[opt.chainId] : null;
          const sufficient = bal != null && bal >= usdNeeded;
          if (note) {
            if (sufficient) {
              note.innerHTML = `<p style="margin:0;font-size:0.78rem;color:#10b981;font-weight:600;">✅ Saldo suficiente. Podés confirmar la compra.</p>`;
            } else {
              note.innerHTML = `<p style="margin:0;font-size:0.78rem;color:#ef4444;font-weight:600;">
                ⚠️ Saldo insuficiente en ${escapeHtml(opt?.tokenSymbol || "")}. Necesitás ${usdNeeded.toFixed(2)} ${escapeHtml(opt?.tokenSymbol || "")} (tenés ${bal != null ? Number(bal).toFixed(2) : "0.00"}). Probá otra red.
              </p>`;
            }
          }
          // Habilitar/deshabilitar el botón confirmar.
          const confirmBtn = Swal.getConfirmButton();
          if (confirmBtn) {
            confirmBtn.disabled = !sufficient;
            confirmBtn.style.opacity = sufficient ? "1" : "0.5";
            confirmBtn.style.cursor = sufficient ? "pointer" : "not-allowed";
          }
        };

        // Delegación de clicks para elegir una red (la lista se re-renderiza).
        swalEl.addEventListener("click", (e) => {
          const card = e.target.closest("[data-chain-idx]");
          if (!card) return;
          const idx = Number(card.getAttribute("data-chain-idx"));
          if (Number.isNaN(idx)) return;
                    selectedIdx = idx;
          // Mantenemos sincronizados los estados del checkout al elegir.
          // `idx` es el índice DENTRO de fundedOptions (solo redes con saldo).
          const chosen = fundedOptions[idx]?.opt;
          if (chosen) {
            setSelectedPayment(chosen);
            setTokenChoice(chosen.tokenSymbol);
          }
          sync();
        });

        sync();
      },
      preConfirm: () => {
        // Validación final: la red elegida debe tener saldo suficiente.
        if (!selectedHasBalance()) {
          Swal.showValidationMessage(
            `Saldo insuficiente en ${selectedOption()?.tokenSymbol || "la red elegida"}. Elegí otra red o depositá fondos.`,
          );
          return false;
        }
        return true;
      },
    });

    // Si canceló o no hay saldo, no se crea la orden.
    if (!confirmSwal.isConfirmed) {
      return;
    }

        // ── 3ª VALIDACIÓN PASADA → CREAMOS LA ORDEN Y ABRIMOS EL ESCROW ──
    setIsLoading(true);
    setIsCreatingOrder(true);
    try {
      const token = await getAccessToken();
      const response = await axios.post(
        `${import.meta.env.VITE_SERVER_URL}/api/order/create`,
        {
          sellerId,
          items: sellerProducts.map((p) => ({
            productId: p._id,
            quantity: p.quantity,
          })),
                                                                                shippingAddress: selectedAddress,
                    paymentMethod: "crypto",
          // Token/red elegidos en el Swal de confirmación (source of truth).
          token: selectedOption()?.tokenSymbol || tokenChoice,
          // Red del escrow elegida por el comprador (USDT en BSC / USDC en Base /
          // USDXM en Polygon). El backend la persiste en la orden y todo el ciclo
          // de vida (fondeo, verify, release) ocurre en ESA red.
          chainId: selectedOption()?.chainId,
                    deliveryMethod,
          pickupLocation: deliveryMethod === "pickup" ? selectedPickup : undefined,
          // Envío elegido por el comprador (cotización Zipnova).
                    shippingQuote:
            deliveryMethod === "shipping" && selectedShipping
              ? {
                  price: selectedShipping.price,
                  carrierName: selectedShipping.carrierName,
                  serviceName: selectedShipping.serviceName,
                  // Punto de entrega elegido (ver comentario en el flujo transferencia).
                  pickupPoint: selectedShipping.pickupPoint || undefined,
                }
              : undefined,
                    // Atribución de referidos (ver comentario en el flujo transferencia).
          referrerId: getReferral() || undefined,
          // Aplicar saldo de recompensas (ver comentario en el flujo transferencia).
          useRewards: useRewards === true,
        },
        { headers: { Authorization: `Bearer ${token}` } },
      );

      // La orden cripto quedó creada: apagamos el overlay y abrimos el escrow.
      setIsCreatingOrder(false);
      // Consumimos el referido una vez creada la orden.
      clearReferral();

      const newOrder = response.data.order;
      if (!newOrder?._id) {
        throw new Error("No se pudo crear la orden. Intentá de nuevo.");
      }

      // Vaciamos el carrito: la orden quedó creada.
      sellerProducts.forEach((p) => removeFromCart(p._id));


            // Adjuntamos la wallet del vendedor y abrimos el modal del escrow para
      // que el comprador apruebe y fondeé los USDT en el contrato.
      setCryptoOrder({
        ...newOrder,
        sellerWallet: response.data.sellerWallet,
        escrowContract: response.data.escrowContract,
        // Fallback defensivo del token (ver resolveTokenAddress).
        payment: {
          ...newOrder?.payment,
          tokenAddress: resolveTokenAddress(newOrder),
        },
      });
      setShowCryptoModal(true);
        } catch (error) {
      setIsCreatingOrder(false);
      const errorMsg = error?.response?.data?.message || error.message || "No pudimos procesar la orden";
      await Swal.fire({
        icon: "error",
        title: "Error",
        text: errorMsg,
        confirmButtonColor: "#3483fa",
      });
    } finally {
      setIsLoading(false);
    }
  };

  // 1. Filtramos los productos de este vendedor desde el Store
    const sellerProducts = useMemo(() => {
    return cart.filter(
      (item) => (item.seller?._id || item.seller) === sellerId,
    );
  }, [cart, sellerId]);

    // ¿El pedido permite RETIRO EN SUCURSAL? Basta con que algún producto del
    // vendedor tenga habilitado el retiro (shipping.delivery.pickup === true).
    const pickupAvailable = useMemo(
      () => sellerProducts.some((p) => p.shipping?.delivery?.pickup === true),
      [sellerProducts],
    );

    // ── MODO DE ENVÍO A DOMICILIO DEL PEDIDO ──
    // Define CÓMO se determina el costo del envío a domicilio:
    //   "zipnova" → cotización dinámica de la plataforma.
    //   "fixed"   → precio fijo propio del vendedor (shipping.cost).
    //   "arrange" → a convenir (sin costo en el checkout).
    // Regla: si CUALQUIER producto del vendedor pide cotización (zipnova),
    // cotizamos; si no, y hay un precio fijo, usamos ese; si es a convenir,
    // mostramos $0 (se coordina después). Por defecto: zipnova (compatibilidad
    // con productos viejos que no tienen el campo guardado).
    const homeDeliveryMode = useMemo(() => {
      const modes = sellerProducts.map(
        (p) => p.shipping?.delivery?.homeDeliveryMode || "zipnova",
      );
      if (modes.includes("zipnova")) return "zipnova";
      if (modes.includes("fixed")) return "fixed";
      if (modes.includes("arrange")) return "arrange";
      return "zipnova";
    }, [sellerProducts]);

    // ¿Este pedido requiere COTIZAR con Zipnova? Solo en modo "zipnova" y con
    // envío a domicilio no-gratuito.
    const usesZipnovaQuote = useMemo(() => {
      if (deliveryMethod === "pickup") return false;
      // PUNTO 20: basta con UN producto de envío gratis para que todo el
      // pedido salga $0 (el envío se cobra una sola vez por pedido; cobrar el
      // flete del otro producto contradice el beneficio que activó el vendedor).
      const allFree = sellerProducts.some((p) => p.shipping?.free === true);
      if (allFree) return false;
      return homeDeliveryMode === "zipnova";
    }, [sellerProducts, deliveryMethod, homeDeliveryMode]);

    // Costo FIJO de envío del pedido (modo "fixed"). Como el carrito puede tener
    // varios productos del vendedor, tomamos el costo más alto cargado (no sumamos
    // envíos: el comprador paga UN envío por pedido). 0 en otros modos.
    const fixedShippingCost = useMemo(() => {
      if (homeDeliveryMode !== "fixed") return 0;
      const costs = sellerProducts
        .map((p) => Number(p.shipping?.cost) || 0)
        .filter((c) => c > 0);
      return costs.length > 0 ? Math.max(...costs) : 0;
    }, [sellerProducts, homeDeliveryMode]);

    // ── MÉTODOS DE PAGO HABILITADOS PARA ESTE PEDIDO ──
  // Cada producto declara qué medios acepta (payment.acceptsTransfer /
  // payment.acceptsCrypto). Para que un método esté disponible, TODOS los
  // productos del carrito deben aceptarlo. El backend también lo valida, pero
  // acá lo bloqueamos ANTES de dejar seleccionar la opción (evita el error
  // tardío al crear la orden).
  // Defaults alineados con el backend: acceptsTransfer=true, acceptsCrypto=false.
    // ⚠️ Un producto en USD NO puede pagarse por transferencia bancaria: el
  // comprador transfiere ARS y el número del dólar se leería como pesos.
  // (El backend `toArs` convierte el precio, pero el monto bancario sería en
  // pesos: para USD el único medio válido es cripto/USDC.)
  const acceptsTransfer = useMemo(
    () =>
      sellerProducts.every(
        (p) =>
          p.payment?.acceptsTransfer !== false &&
          String(p.currency || "").toUpperCase() !== "USD",
      ),
    [sellerProducts],
  );
  const acceptsCrypto = useMemo(
    () =>
      sellerProducts.length > 0 &&
      sellerProducts.every((p) => p.payment?.acceptsCrypto === true),
    [sellerProducts],
  );

  // Si el método elegido quedó deshabilitado (ej: algún producto no acepta
  // cripto), caemos automáticamente a transferencia cuando ésta sí está
  // disponible, para no arrastrar una selección inválida.
  useEffect(() => {
    if (paymentMethod === "crypto" && !acceptsCrypto && acceptsTransfer) {
      setPaymentMethod("bank_transfer");
    }
  }, [paymentMethod, acceptsCrypto, acceptsTransfer]);

  // Si hay productos en USD la transferencia NO está disponible (ver
  // `acceptsTransfer`): pasamos a cripto automáticamente si está habilitada.
  useEffect(() => {
    if (paymentMethod === "bank_transfer" && !acceptsTransfer && acceptsCrypto) {
      setPaymentMethod("crypto");
    }
  }, [paymentMethod, acceptsTransfer, acceptsCrypto]);

// ══ COTIZACIÓN ARS/USD (para productos publicados en USD) ══
// El backend convierte los precios USD a ARS con el MISMO TDC que usa para
// el escrow (`toArs` en priceNormalization.js). Acá hacemos el espejo para
// que el total que ve el comprador coincida con lo que se le va a cobrar.
// Se pide solo si hay algún producto en USD (default: todo en ARS).
const [usdRate, setUsdRate] = useState(null);
const hasUsdProducts = useMemo(
  () => sellerProducts.some((p) => String(p.currency || "").toUpperCase() === "USD"),
  [sellerProducts],
);
useEffect(() => {
  if (!hasUsdProducts || usdRate) return;
  let active = true;
  getUsdRate()
    .then((rate) => { if (active) setUsdRate(Number(rate) || null); })
    .catch(() => {});
  return () => { active = false; };
}, [hasUsdProducts, usdRate]);

// 2. Calculamos el total considerando el precio de oferta (item.sale.price)
//    y convirtiendo a ARS los productos publicados en USD (igual que el backend).
const total = useMemo(() => {
  return sellerProducts.reduce((acc, p) => {
    // Verificamos si existe el precio de oferta y es mayor a 0
    const effectivePrice = (p.sale && p.sale.price > 0)
      ? p.sale.price
      : p.price;

    const isUsd = String(p.currency || "").toUpperCase() === "USD";
    // Si es USD y todavía no tenemos TDC, el total queda incompleto
    // (el botón de confirmar se bloquea aparte).
    const priceArs = isUsd
      ? (usdRate ? effectivePrice * usdRate : 0)
      : effectivePrice;

    return acc + (priceArs * p.quantity);
  }, 0);
}, [sellerProducts, usdRate]);

// CALCULO DEL COSTO DE ENVIO
//   • Retiro en sucursal → GRATIS.
//   • Si TODOS los productos del vendedor tienen envío gratis → GRATIS.
//   • Si hay cotización de Zipnova elegida → usamos SU precio (dinámico).
//   • Fallback (aún sin cotizar / error): el costo fijo más alto del producto,
//     solo para no mostrar 0 mientras llega la cotización.
        const shippingTotal = useMemo(() => {
  // Si el comprador eligió RETIRO EN SUCURSAL, el envío es GRATIS.
  if (deliveryMethod === "pickup") return 0;

  // ¿Todos los productos tienen envío gratis (o son digitales)?
  // PUNTO 20: basta con UN producto de envío gratis para que todo el
  // pedido salga $0 (el envío se cobra una sola vez por pedido; cobrar el
  // flete del otro producto contradice el beneficio que activó el vendedor).
  const allFree = sellerProducts.some((p) => p.shipping?.free === true);
  if (allFree) return 0;

  // Modo "fixed": el envío es el precio FIJO que definió el vendedor.
  if (homeDeliveryMode === "fixed") {
    return Math.round(fixedShippingCost);
  }

  // Modo "arrange": a convenir → sin costo en el checkout ($0).
  if (homeDeliveryMode === "arrange") {
    return 0;
  }

  // Modo "zipnova": la cotización elegida es la ÚNICA fuente de verdad.
  // Mientras no haya una opción cotizada seleccionada, devolvemos 0 y
  // mostramos "A cotizar" (ver shippingPending).
  if (selectedShipping && Number(selectedShipping.price) > 0) {
    return Math.round(Number(selectedShipping.price));
  }

  return 0;
}, [sellerProducts, deliveryMethod, selectedShipping, homeDeliveryMode, fixedShippingCost]);

// ¿El pedido califica para ENVÍO GRATIS? (punto 20: basta con UN producto
// de envío gratis). Se muestra en el resumen para que el comprador no dude
// de si le van a cobrar el flete al confirmar.
const orderShipsFree = useMemo(() => {
  if (deliveryMethod === "pickup") return false;
  return sellerProducts.some((p) => p.shipping?.free === true);
}, [sellerProducts, deliveryMethod]);

// ¿Estamos esperando la cotización del envío? Solo en modo "zipnova" (envío a
// domicilio, no gratis, sin opción cotizada todavía). Se usa para mostrar
// "A cotizar" en el resumen en lugar de un "Gratis" engañoso. En modo "fixed"
// o "arrange" NUNCA queda pendiente (no hay nada que cotizar).
const shippingPending = useMemo(() => {
  if (deliveryMethod === "pickup") return false;
  // PUNTO 20: basta con UN producto de envío gratis para que todo el
  // pedido salga $0 (el envío se cobra una sola vez por pedido; cobrar el
  // flete del otro producto contradice el beneficio que activó el vendedor).
  const allFree = sellerProducts.some((p) => p.shipping?.free === true);
  if (allFree) return false;
  // Solo el modo zipnova requiere esperar una cotización.
  if (homeDeliveryMode !== "zipnova") return false;
  return !(selectedShipping && Number(selectedShipping.price) > 0);
}, [sellerProducts, deliveryMethod, selectedShipping, homeDeliveryMode]);

// ¿La opción de envío elegida EXIGE elegir un punto de entrega y todavía no
// hay uno seleccionado? (Servicios tipo Correo Argentino/OCA con sucursales.)
const pickupPointPending = useMemo(() => {
  if (deliveryMethod !== "shipping") return false;
  if (!selectedShipping) return false;
  return (
    Boolean(selectedShipping.requiresPickupPoint) &&
    !selectedShipping.pickupPoint
  );
}, [deliveryMethod, selectedShipping]);

// Handler ESTABLE para la opción de envío elegida. Normalizamos la opción
// cruda que devuelve Zipnova al formato que usa el checkout:
//   { price, carrierName, serviceName, minDays, maxDays }
// Lo memoizamos para que la identidad de la función no cambie en cada render
// (si cambiara, el efecto del selector se re-dispararía en loop). Además,
// comparamos la huella del valor y evitamos setear si es idéntica.
const handleShippingChange = useCallback((opt) => {
  const next = opt
    ? {
        price: Number(opt.amounts?.price_incl_tax || 0),
        carrierName: opt.carrier?.name || opt.carrier?.code || "Logística",
        serviceName: opt.service_type?.name || opt.service_type?.code || "",
        minDays: opt.delivery_time?.min ?? null,
        maxDays: opt.delivery_time?.max ?? null,
        // Punto de entrega elegido (solo servicios con pickup_points, ej.
        // Correo Argentino/OCA). Lo normaliza el selector de envío.
        pickupPoint: opt.pickupPoint || null,
        // ¿La opción exige elegir un punto de entrega? El checkout lo usa para
        // bloquear el botón de confirmar mientras no haya uno seleccionado.
        requiresPickupPoint: Boolean(opt.requiresPickupPoint),
      }
    : null;

  setSelectedShipping((prev) => {
    if (!prev && !next) return prev;
    if (
      prev &&
      next &&
      prev.price === next.price &&
      prev.carrierName === next.carrierName &&
      prev.serviceName === next.serviceName &&
      (prev.pickupPoint?.id ?? null) === (next.pickupPoint?.id ?? null)
    ) {
      return prev; // sin cambios reales: evitamos re-render
    }
    return next;
  });
}, []);

// Si se elige RETIRO EN SUCURSAL (o el vendedor no ofrece envío cotizado),
// limpiamos cualquier cotización previa: el selector de envío no está montado
// en modo pickup, así que no puede notificar el null por sí mismo.
useEffect(() => {
  if (deliveryMethod === "pickup") {
    setSelectedShipping(null);
  }
}, [deliveryMethod]);

// ¿El pedido está listo para avanzar? El comprador SIEMPRE debe tener una
// dirección cargada en su perfil (es dato obligatorio, independiente del
// método de entrega). Si además eligió retiro, debe seleccionar el punto.
const deliveryReady =
  Boolean(selectedAddress) &&
  (deliveryMethod === "pickup" ? Boolean(selectedPickup) : true);

// Calculamos el total final sumando productos + envío
const finalTotal = useMemo(() => total + shippingTotal, [total, shippingTotal]);

// Si hay productos en USD y todavía no tenemos el TDC, el total quedó
// incompleto (se calculó con priceArs = 0): bloqueamos la confirmación hasta
// tener la cotización, igual que con el envío pendiente.
const usdRatePending = hasUsdProducts && !usdRate;

// ── RECOMPENSAS: saldo disponible del comprador (para mostrar el opt-in) ──
useEffect(() => {
  if (!authenticated) return;
  let mounted = true;
  (async () => {
    try {
      const tk = await getAccessToken();
      const { data } = await axios.get(
        `${import.meta.env.VITE_SERVER_URL}/api/rewards/summary`,
        { headers: { Authorization: `Bearer ${tk}` } },
      );
      if (!mounted) return;
      setRewardsSummary(data?.usable || null);
      if (!(data?.usable?.totalUsableUsd > 0)) setUseRewards(false);
    } catch (err) {
      // No bloquea el checkout si falla el resumen.
      console.error("No se pudo cargar el saldo de recompensas:", err);
    }
  })();
  return () => {
    mounted = false;
  };
}, [authenticated]);

// ── RECOMPENSAS: previsualización del descuento (productos + envío) ──
// El quote del backend trabaja en USD. Convertimos el subtotal y el envío
// (que están en ARS) a USD con la misma cotización que usa el backend
// (`OrderUtils` → dolarapi venta) para que la preview no quede desfasada.
// Se recalcula cuando cambia el subtotal, el envío o el tilde de usar saldo.
useEffect(() => {
  if (!authenticated) return;
  if (!useRewards) {
    setRewardsQuote(null);
    return;
  }
  let mounted = true;
  (async () => {
    try {
      const tk = await getAccessToken();
      // ARS → USD con la tasa de dolarapi (misma que OrderUtils).
      let rate = 0;
      try {
        const { data } = await axios.get(
          "https://dolarapi.com/v1/dolares/cripto",
        );
        rate = Number(data?.venta) || 0;
      } catch {
        rate = 0;
      }
      if (!rate) return; // sin tasa no podemos previsualizar; el backend decide
      const productsTotalUsd = parseFloat((total / rate).toFixed(2));
      const shippingUsd = parseFloat((shippingTotal / rate).toFixed(2));
      const { data } = await axios.post(
        `${import.meta.env.VITE_SERVER_URL}/api/rewards/quote`,
        { productsTotalUsd, shippingUsd },
        { headers: { Authorization: `Bearer ${tk}` } },
      );
      if (mounted) setRewardsQuote({ ...data, usdRate: rate });
    } catch (err) {
      console.error("No se pudo cotizar el descuento por recompensas:", err);
      if (mounted) setRewardsQuote(null);
    }
  })();
  return () => {
    mounted = false;
  };
}, [useRewards, total, shippingTotal, authenticated]);

// Descuento efectivo a mostrar: `rewardsUsedUsd` (solo productos). Lo pasamos
// a ARS con la MISMA tasa del quote para descontarlo del total mostrado.
const rewardsDiscountUsd = useRewards
  ? Number(rewardsQuote?.rewardsUsedUsd || 0)
  : 0;
const rewardsDiscountArs = useMemo(() => {
  if (rewardsDiscountUsd <= 0 || !rewardsQuote?.usdRate) return 0;
  return Math.round(rewardsDiscountUsd * rewardsQuote.usdRate);
}, [rewardsDiscountUsd, rewardsQuote]);

// Monto REAL a transferir por transferencia bancaria, en ARS y neto de
// recompensas (productos + envío - saldo aplicado).
// ⚠️ NO usamos `order.totalAmount` del backend para mostrarlo: ese campo mezcla
// monedas (ARS cuando no hay recompensas, USD cuando sí las hay), por lo que un
// descuento parcial terminaba mostrando "US$3" como "$3" ARS. Este valor es la
// ÚNICA fuente correcta en ARS (la misma que ya usan el modal de compromiso y
// el flujo cripto). DEBE declararse después de `rewardsDiscountArs` porque lo
// referencia en el mismo render (si se mueve arriba → TDZ: "Cannot access
// 'rewardsDiscountArs' before initialization").
const amountToTransfer = useMemo(
  () => Math.max(0, Math.round(finalTotal - rewardsDiscountArs)),
  [finalTotal, rewardsDiscountArs],
);


  const sellerName =
    sellerProducts[0]?.seller?.shop?.name ||
    sellerProducts[0]?.sellerName ||
    "Vendedor";

  // Ahora puedes pasarle la función al Onboarding sin problemas

// if (!authenticated || isProfileIncomplete(dbUser) || !dbUser || !canProceedToCheckout(dbUser)) {
if (!authenticated ||  !dbUser ) {
    
  return (<AuthOnboarding onComplete={syncUser} initialStep={authenticated ? 2 : 1} />);
  // <LoadingSpinner message="Verificando tu perfil..." size="sm" className="flex justify-center my-auto absolute" />;
}

    if (sellerProducts.length === 0 && !cryptoOrder) {
    return (
      <div className="py-20 text-center">
        <h2 className="text-xl font-bold">
          No hay productos para este vendedor
        </h2>
        <button
          onClick={() => navigate("/cart")}
          className="mt-4 text-blue-500 underline"
        >
          Volver al carrito
        </button>
      </div>
    );
  }

  // ── PANTALLA DE CREACIÓN DE LA ORDEN ──
  // Mientras la orden se está creando en el backend reemplazamos todo el
  // check-out por un spinner grande y centrado (bien visible). Al terminar el
  // POST el estado vuelve a false y React vuelve a renderizar el flujo normal.
  if (isCreatingOrder) {
    return (
      <div className="bg-[#f5f5f5] dark:bg-[#0a0a0a] min-h-screen flex items-center justify-center p-6">
        <div className="bg-white dark:bg-zinc-900 rounded-[2.5rem] border border-zinc-200 dark:border-zinc-800 shadow-sm p-12">
          <LoadingSpinner size="lg" text="Procesando tu compra..." />
        </div>
      </div>
    );
  }

  return (
    <div className="bg-[#f5f5f5] dark:bg-[#0a0a0a] min-h-screen pb-20">
      {/* Header simple para Checkout */}
      <header className="bg-white dark:bg-[#121212] border-b dark:border-zinc-800 py-4 mb-8">
        <div className="max-w-5xl mx-auto px-4 flex justify-between items-center">
          <button
            onClick={() => navigate("/cart")}
            className="flex items-center gap-2 text-gray-600 dark:text-gray-400 hover:text-black dark:hover:text-white transition-colors"
          >
            <ArrowLeft size={20} />{" "}
            <span className="text-sm font-medium">Volver al carrito</span>
          </button>
          <h1 className="text-lg font-bold dark:text-white">
            Finalizar compra
          </h1>
          <div className="w-20"></div> {/* Spacer */}
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Lado Izquierdo: Configuración */}
                <div className="lg:col-span-2 space-y-6">
                           {/* SECCIÓN PAGO (INFO) */}
          <section className="bg-white dark:bg-[#121212] rounded-lg shadow-sm border dark:border-zinc-800 p-6">
            <h3 className="flex items-center gap-3 font-bold text-gray-800 dark:text-gray-100 mb-6">
              <CreditCard className="text-[#3483fa]" size={22} />
              Método de pago
            </h3>
                                                <div
              onClick={() => acceptsTransfer && setPaymentMethod("bank_transfer")}
              className={`flex flex-col sm:flex-row items-center justify-between p-4 border rounded-lg ${
                !acceptsTransfer
                  ? "opacity-60 cursor-not-allowed border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900/40"
                  : paymentMethod === "bank_transfer"
                    ? "border-[#3483fa] bg-blue-50 dark:bg-blue-900/10 cursor-pointer"
                    : "border-zinc-200 dark:border-zinc-700 bg-transparent cursor-pointer"
              }`}
            >
              <div className="flex items-center gap-3">
                <div className={`w-4 h-4 rounded-full border-4 hidden md:flex ${
                  paymentMethod === "bank_transfer" ? "border-[#3483fa]" : "border-zinc-300 dark:border-zinc-600"
                }`}></div>
                <div>
                  <p className="font-semibold text-sm dark:text-white">
                    Transferencia Bancaria
                  </p>
                  <p className="text-xs text-gray-500">
                    {acceptsTransfer
                      ? "Directo al vendedor y tu compra siempre está protegida."
                      : "No disponible: alguno de los productos de este pedido no acepta transferencia bancaria."}
                  </p>
                </div>
              </div>
                            {!acceptsTransfer ? (
                <span className="text-[10px] bg-zinc-400 dark:bg-zinc-600 text-white px-2 py-0.5 rounded font-bold mt-2 uppercase">
                  No disponible
                </span>
              ) : paymentMethod === "bank_transfer" ? (
                <span className="text-[10px] bg-[#3483fa] text-white px-2 py-0.5 rounded font-bold mt-2">
                  SELECCIONADO
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded font-bold"></span>
              )}
            </div>
                                                <div
              onClick={() => acceptsCrypto && setPaymentMethod("crypto")}
              className={`flex flex-col sm:flex-row items-center justify-between p-4 border mt-4 rounded-lg ${
                !acceptsCrypto
                  ? "opacity-60 cursor-not-allowed border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900/40"
                  : paymentMethod === "crypto"
                    ? "border-[#3483fa] bg-blue-50 dark:bg-blue-900/10 cursor-pointer"
                    : "border-zinc-200 dark:border-zinc-700 bg-transparent cursor-pointer"
              }`}
            >
              <div className="flex items-center gap-3">
                <div className={`w-4 h-4 rounded-full border-4 hidden md:flex ${
                  paymentMethod === "crypto" ? "border-[#3483fa]" : "border-zinc-300 dark:border-zinc-600"
                }`}></div>
                <div>
                  <p className="font-semibold text-sm dark:text-white">
                    Pagar con Criptomonedas
                  </p>
                  <p className="text-xs text-gray-500">
                                        {acceptsCrypto
                      ? "Elegís la red y el token al confirmar la compra. Fondos 100% protegidos en el contrato."
                      : "No disponible: alguno de los productos de este pedido no acepta pago con criptomonedas."}
                  </p>
                </div>
              </div>
              {!acceptsCrypto ? (
                <span className="text-[10px] bg-zinc-400 dark:bg-zinc-600 text-white px-2 py-0.5 rounded font-bold mt-2 uppercase">
                  No disponible
                </span>
              ) : paymentMethod === "crypto" ? (
                <span className="text-[10px] bg-[#3483fa] text-white px-2 py-0.5 rounded font-bold mt-2">
                  SELECCIONADO
                </span>
                            ) : (
                <span className="px-2 py-0.5 rounded font-bold"></span>
              )}
            </div>


                        {/* Selector de red/token DESACTIVADO: la red se elige en el Swal
                de confirmación (handleCryptoConfirm) con el saldo real de cada
                red. Se conserva la lógica detrás de `false &&` por si se
                necesita reactivar. */}
            {false && acceptsCrypto && paymentMethod === "crypto" && (
              <div className="mt-4 p-4 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900/40">
                <p className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-3">
                  ¿Con qué moneda y red querés pagar?
                </p>
                {paymentOptionsLoading ? (
                  <p className="text-sm text-zinc-500">Cargando medios de pago…</p>
                ) : paymentOptions.length === 0 ? (
                  <p className="text-sm text-red-500">
                    No hay medios de pago crypto disponibles en este momento.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {paymentOptions.map((opt) => {
                      const isSel = activePayment?.chainId === opt.chainId;
                      return (
                        <button
                          type="button"
                          key={opt.chainId}
                          onClick={() => {
                            setSelectedPayment(opt);
                            setTokenChoice(opt.tokenSymbol);
                          }}
                          className={`text-left p-3 rounded-lg border transition-all ${
                            isSel
                              ? "border-[#F26722] bg-[#F26722]/5"
                              : "border-zinc-200 dark:border-zinc-700 hover:border-zinc-300"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-sm dark:text-white">
                              {opt.tokenSymbol}
                            </span>
                            {isSel && (
                              <span className="text-[10px] bg-[#F26722] text-white px-1.5 py-0.5 rounded font-bold uppercase">
                                Elegida
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-gray-500 mt-0.5">
                            Red: {opt.chain?.name || opt.key}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* <div className="flex flex-col sm:flex-row items-center justify-between p-4 border mt-4 border-[#173768] bg-blue-50 dark:bg-blue-900/10 rounded-lg select-none">
              <div className="flex items-center gap-3">
                <div className="w-4 h-4 rounded-full border-4 border-[#133669] hidden md:flex"></div>
                <div>
                  <p className="font-semibold text-sm dark:text-white">
                    Tarjeta de Crédito
                  </p>
                  <p className="text-xs text-gray-500">
                    Pagos con tarjeta Visa o Mastercard, con compra protegida.
                  </p>
                </div>
              </div>
              <span className="text-[10px] bg-[#3483fa] text-white m-2 px-2 py-0.5 rounded font-bold">
                PROXIMAMENTE
              </span>
            </div> */}

            {/* GANCHO — FLUJO FUTURO: "Pagar desde wallet externa (QR)".
                No implementado aún. La idea es ofrecer un botón que muestre un
                QR con la dirección de recepción + el monto exacto en USDT/USDC,
                para que el usuario pague desde su wallet virtual (Binance, Belo,
                etc.). El backend detectaría el funding on-chain en la wallet
                receptora y procesaría la orden cuando el monto coincide.
                Ver pendientes.txt → "FLUJO FUTURO: Pago desde wallet externa (QR)".
                Al implementarlo, agregar acá el botón y su modal/QR. */}
            {false && acceptsCrypto && (
              <div className="mt-4 text-sm text-zinc-500">
                Pagar desde wallet externa (QR) — próximamente.
              </div>
            )}
          </section>

          {/* RESUMEN DE PRODUCTOS */}
          <section className="bg-white dark:bg-[#121212] rounded-lg shadow-sm border dark:border-zinc-800 p-6">
            <h3 className="flex items-center gap-3 font-bold text-gray-800 dark:text-gray-100 mb-4 text-sm uppercase tracking-wider">
              Revisión de productos
            </h3>
            <div className="divide-y dark:divide-zinc-800">
              {sellerProducts.map((item) => (
                <div
                  key={item._id}
                  className="py-4 flex gap-4 cursor-pointer"
                  onClick={() => navigate(productPath(item))}
                >
                  <img
                    src={item.images?.[0]?.url || item.image}
                    className="w-12 h-12 object-contain rounded"
                    alt=""
                  />
                  <div className="flex-1">
                    <p className="text-sm dark:text-gray-200 line-clamp-1">
                      {item.name}
                    </p>
                    <p className="text-xs text-gray-500">
                      Cantidad: {item.quantity}
                    </p>
                  </div>
                  <div className="text-right">
                                        {item.sale.price > 0 ? (
                      <>
                        {/* Precio de lista tachado */}
                        <p className="text-xs text-gray-400 line-through">
                          ${formatMoney(item.price * item.quantity)}
                        </p>
                        {/* Precio con descuento */}
                        <p className="text-sm font-bold text-green-600 dark:text-green-400">
                          ${formatMoney(item.sale.price * item.quantity)}
                        </p>
                      </>
                    ) : (
                      /* Precio normal si no hay oferta */
                      <p className="text-sm font-medium dark:text-white">
                        ${formatMoney(item.price * item.quantity)}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
          {/* SECCIÓN MÉTODO DE ENTREGA (solo si el vendedor ofrece retiro) */}
          {pickupAvailable && (
            <section className="bg-white dark:bg-[#121212] rounded-lg shadow-sm border dark:border-zinc-800 p-6">
              <h3 className="flex items-center gap-3 font-bold text-gray-800 dark:text-gray-100 mb-6">
                <Truck className="text-[#3483fa]" size={22} />
                ¿Cómo querés recibir tu compra?
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Envío a domicilio */}
                <button
                  type="button"
                  onClick={() => setDeliveryMethod("shipping")}
                  className={`text-left p-4 rounded-lg border transition-all ${
                    deliveryMethod === "shipping"
                      ? "border-[#3483fa] bg-blue-50 dark:bg-blue-900/10"
                      : "border-zinc-200 dark:border-zinc-700 hover:border-zinc-300"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Truck size={18} className="text-[#3483fa]" />
                    <span className="font-semibold text-sm dark:text-white">
                      Envío a domicilio
                    </span>
                  </div>
                                    <p className="text-xs text-gray-500 mt-1">
                    {shippingPending
                      ? "Calculá el costo según tu dirección"
                                            : shippingTotal > 0
                        ? `Costo de envío: $${formatMoney(shippingTotal)}`
                        : "Recibí tu compra en tu dirección"}
                  </p>
                </button>

                {/* Retiro en sucursal */}
                <button
                  type="button"
                  onClick={() => setDeliveryMethod("pickup")}
                  className={`text-left p-4 rounded-lg border transition-all ${
                    deliveryMethod === "pickup"
                      ? "border-[#00bb2d] bg-[#00bb2d]/5"
                      : "border-zinc-200 dark:border-zinc-700 hover:border-zinc-300"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Store size={18} className="text-[#00bb2d]" />
                    <span className="font-semibold text-sm dark:text-white">
                      Retiro en sucursal
                    </span>
                    <span className="text-[10px] bg-[#00bb2d] text-white px-1.5 py-0.5 rounded font-bold uppercase">
                      Gratis
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 mt-1">
                    Retirás vos mismo en el local del vendedor.
                  </p>
                </button>
              </div>
            </section>
          )}
 

          {/* SECCIÓN DIRECCIÓN (solo si el envío a domicilio está activo) */}
          {deliveryMethod === "shipping" && (
            <section className="bg-white dark:bg-[#121212] rounded-lg shadow-sm border dark:border-zinc-800 p-6">
              <h3 className="flex items-center gap-3 font-bold text-gray-800 dark:text-gray-100 mb-6">
                <MapPin className="text-[#3483fa]" size={22} />
                ¿Dónde quieres recibir tu compra?
              </h3>

             <AddressSection
    addresses={addresses}
    getAccessToken={getAccessToken}
    setAddresses={setAddresses}
    handleSelectAddress={handleSelectAddress}
    selectedAddress={selectedAddress}
  />

                            {selectedAddress && (
                <div className="mt-4 p-4 bg-green-50 dark:bg-green-900/10 border border-green-200 dark:border-green-800 rounded-lg">
                  <p className="text-sm text-green-700 dark:text-green-400 font-medium capitalize">
                    Dirección seleccionada: {selectedAddress.street}{" "}
                    {selectedAddress.streetNumber}, {selectedAddress.city}
                  </p>
                </div>
              )}

                            {/* COTIZACIÓN DE ENVÍO (ZIPNOVA) — se suma al total a transferir.
                  Solo cuando hay dirección Y el modo del pedido es "zipnova"
                  (envío a domicilio cotizado por la plataforma). En modo
                  "fixed" mostramos el precio fijo del vendedor; en "arrange",
                  un aviso de que el envío se coordina después. */}
              {selectedAddress && (
                <div className="mt-6 pt-6 border-t border-zinc-100 dark:border-zinc-800">
                  {orderShipsFree && (
                    <div className="flex items-start gap-3 p-4 rounded-2xl border border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-900/10 mb-3">
                      <Truck className="text-green-600 dark:text-green-400 shrink-0 mt-0.5" size={18} />
                      <div>
                        <p className="text-sm font-semibold text-green-700 dark:text-green-400">Envío GRATIS</p>
                        <p className="text-xs text-green-700/80 dark:text-green-400/80">
                          Tu pedido incluye al menos un producto con envío gratis, así
                          que el flete de todo el pedido lo cubre el vendedor.
                        </p>
                      </div>
                    </div>
                  )}
                  {usesZipnovaQuote ? (
                    <>
                      <h4 className="flex items-center gap-2 font-bold text-gray-800 dark:text-gray-100 mb-4 text-sm">
                        <Truck className="text-[#3483fa]" size={18} />
                        Opciones de envío
                      </h4>
                      <CheckoutShippingSelector
                        products={sellerProducts}
                        address={selectedAddress}
                        deliveryMethod={deliveryMethod}
                        onShippingChange={handleShippingChange}
                      />
                    </>
                  ) : homeDeliveryMode === "fixed" ? (
                    <div className="flex items-start gap-3 p-4 rounded-2xl border border-blue-200 dark:border-blue-500/30 bg-blue-50 dark:bg-blue-500/10">
                      <Truck className="text-[#3483fa] shrink-0 mt-0.5" size={18} />
                      <div>
                        <p className="text-sm font-semibold dark:text-white">
                          Envío a domicilio:{" "}
                          ${formatMoney(fixedShippingCost)}
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          El vendedor gestiona el envío e informa el costo. Se
                          suma al total de tu compra.
                        </p>
                      </div>
                    </div>
                  ) : orderShipsFree ? (
                    <div className="flex items-start gap-3 p-4 rounded-2xl border border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-900/10">
                      <Truck className="text-green-600 dark:text-green-400 shrink-0 mt-0.5" size={18} />
                      <div>
                        <p className="text-sm font-semibold text-green-700 dark:text-green-400">
                          Envío GRATIS
                        </p>
                        <p className="text-xs text-green-700/80 dark:text-green-400/80">
                          El flete de tu pedido lo cubre el vendedor. No tenés
                          que abonar nada por el envío.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-3 p-4 rounded-2xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10">
                      <Truck className="text-amber-500 shrink-0 mt-0.5" size={18} />
                      <div>
                        <p className="text-sm font-semibold dark:text-white">
                          Envío a coordinar con el vendedor
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          El vendedor te contactará para acordar las condiciones del envío.
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* SECCIÓN RETIRO EN SUCURSAL (solo si el retiro está activo) */}
          {deliveryMethod === "pickup" && (
            <section className="bg-white dark:bg-[#121212] rounded-lg shadow-sm border dark:border-zinc-800 p-6">
              <h3 className="flex items-center gap-3 font-bold text-gray-800 dark:text-gray-100 mb-4">
                <Store className="text-[#00bb2d]" size={22} />
                Elegí el punto de retiro
              </h3>
                            <PickupOption
                product={sellerProducts[0]}
                selectedLocationId={selectedPickup?._id}
                onSelect={(loc) => setSelectedPickup(loc)}
                defaultExpanded
              />
                            {!selectedPickup && (
                <p className="text-xs text-amber-600 dark:text-amber-400 mt-3">
                  Seleccioná una sucursal para elegir dónde retirás tu compra.
                </p>
              )}
            </section>
          )}


        </div>

        {/* Lado Derecho: Sticky Summary */}
        <div className="lg:col-span-1">
          <div className="bg-white dark:bg-[#121212] rounded-lg shadow-sm border dark:border-zinc-800 p-6 sticky top-8">
            <h2 className="text-lg font-bold mb-6 dark:text-white">
              Resumen de compra
            </h2>

            <div className="space-y-4 mb-6">
                            <div className="flex justify-between text-sm text-gray-600 dark:text-gray-400">
                <span>Productos ({sellerProducts.length})</span>
                <span>${formatMoney(total)}</span>
              </div>
                                                        <div
                className={`flex justify-between text-sm font-bold ${
                  shippingTotal > 0 ? "text-gray-600 dark:text-gray-400" : "text-green-600"
                }`}
              >
                                <span>{deliveryMethod === "pickup" ? "Retiro en sucursal:" : "Envío: "}</span>
                <span>
                                    {shippingPending
                    ? "A cotizar"
                    : shippingTotal > 0
                      ? `$${formatMoney(shippingTotal)}`
                      : "Gratis"}
                </span>
              </div>
                                                        <div className="border-t dark:border-zinc-800 pt-4 flex justify-between items-center">
                              <span className="text-lg font-bold dark:text-white">Total</span>
                                              <span className="text-lg font-bold dark:text-white text-right">
                                {rewardsDiscountArs > 0 && (
                                  <span className="block text-xs font-normal text-gray-400 line-through">
                                    ${formatMoney(finalTotal)}
                                  </span>
                                )}
                                ${formatMoney(Math.max(0, finalTotal - rewardsDiscountArs))}
                              </span>
                            </div>

                            {/* RECOMPENSAS: opt-in para aplicar el saldo de recompensas
                  (cashback + reintegro de referidos) al checkout.
                  - Solo se muestra si el usuario tiene saldo disponible.
                  - El descuento se calcula con `/api/rewards/quote` y se resta
                    del total mostrado y del monto a pagar.
                  - El backend reserva el saldo al crear la orden y lo consume
                    recién al COMPLETARLA. */}
              {REWARDS_CHECKOUT_ENABLED && Number(rewardsSummary?.totalUsableUsd) > 0 && (
                <div className="mt-4 p-3 rounded-lg border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/60 dark:bg-emerald-950/20">
                  <label className="flex items-start gap-3 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-emerald-600"
                      checked={useRewards}
                      onChange={(e) => setUseRewards(e.target.checked)}
                    />
                    <span className="text-sm">
                      <span className="font-bold text-emerald-700 dark:text-emerald-400">
                        Usar mi saldo de recompensas
                      </span>
                      <span className="block text-[11px] text-gray-500 dark:text-gray-400">
                        Disponible: US$ {Number(rewardsSummary?.totalUsableUsd || 0).toFixed(2)}
                        {rewardsDiscountArs > 0 && (
                          <>
                            {" · "}
                            Descuento: -${formatMoney(rewardsDiscountArs)}
                          </>
                        )}
                      </span>
                    </span>
                  </label>
                </div>
              )}
            </div>

                                                                                                                                                                                                 <button
              onClick={() => handleFinalConfirm(paymentMethod)}
                            disabled={isLoading || !deliveryReady || isProfileIncomplete(dbUser) || shippingPending || pickupPointPending || usdRatePending}
              className={`w-full py-4 rounded-md font-bold text-white transition-all flex items-center justify-center gap-2 ${
                deliveryReady && !isProfileIncomplete(dbUser) && !shippingPending && !pickupPointPending
                  ? "bg-[#3483fa] hover:bg-[#2968c8]"
                  : "bg-gray-300 cursor-not-allowed dark:bg-zinc-800 dark:text-zinc-500"
              }               disabled:opacity-50 disabled:cursor-not-allowed`}
            >
              Confirmar compra <ChevronRight size={18} />
            </button>
                        {!deliveryReady && (
                          <div className="mt-2 text-red-500 text-sm">
                            {!selectedAddress
                              ? "Por favor selecciona una dirección de envío para poder avanzar"
                              : "Seleccioná un punto de retiro para poder avanzar"}
                          </div>
                        )}
                        {deliveryReady && shippingPending && (
                          <div className="mt-2 text-amber-600 dark:text-amber-400 text-sm">
                            Calculando el costo de envío para tu dirección...
                          </div>
                        )}
                        {deliveryReady && !shippingPending && pickupPointPending && (
                          <div className="mt-2 text-amber-600 dark:text-amber-400 text-sm">
                            Elegí un punto de entrega para la opción de envío seleccionada.
                          </div>
                        )}

            <div className="mt-6 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-gray-400 mt-1" />
              <p className="text-[11px] text-gray-500">
                Al confirmar, se generará una orden de compra. Tendrás un tiempo
                limitado para realizar la transferencia y subir el comprobante.
              </p>
            </div>
                    </div>
        </div>
      </main>

      {/* ──────────────────────────────────────────────────────────
          MODAL DE DATOS OBLIGATORIOS (ONBOARDING PRE-CHECKOUT)
          Overlay difuminado sobre el checkout. Obliga al usuario a
          completar su nombre, apellido, DNI y teléfono para poder
          confirmar la compra. Incluye el AddressSection por si necesita
          cargar una dirección de envío. Se mantiene abierto hasta tener
          todos los datos. El envío (AddressSection) del checkout sigue
          siempre disponible abajo.
      ────────────────────────────────────────────────────────── */}
      {dataModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-start sm:items-center justify-center overflow-y-auto bg-black/60 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-lg bg-white dark:bg-[#121212] rounded-3xl border border-zinc-200 dark:border-zinc-800 shadow-2xl my-8">
            {/* HEADER */}
            <div className="flex items-start justify-between p-6 pb-4 border-b border-zinc-100 dark:border-zinc-800">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-[#F26722]/10 rounded-2xl text-[#F26722]">
                  <User size={22} />
                </div>
                                <div>
                  <h3 className="text-lg font-black uppercase tracking-tight dark:text-white">
                    {step === 1 ? "Completa tus datos" : "Dirección de envío"}
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {step === 1
                      ? "Necesitamos estos datos para poder procesar tu compra."
                      : "Cargá o elegí dónde querés recibir tu compra."}
                  </p>
                  {/* Indicador de pasos */}
                  <div className="flex items-center gap-1.5 mt-2">
                    <span
                      className={`h-1.5 w-6 rounded-full ${
                        step >= 1 ? "bg-[#F26722]" : "bg-zinc-200 dark:bg-zinc-700"
                      }`}
                    />
                    <span
                      className={`h-1.5 w-6 rounded-full ${
                        step >= 2 ? "bg-[#F26722]" : "bg-zinc-200 dark:bg-zinc-700"
                      }`}
                    />
                  </div>
                </div>
              </div>
                            <button
                onClick={() => navigate("/cart")}
                className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-zinc-400 hover:text-[#F26722] transition-colors"
              >
                <ArrowLeft size={15} /> Volver al carrito
              </button>
            </div>

                        {step === 1 ? (
              /* ── PASO 1: DATOS PERSONALES OBLIGATORIOS ── */
              <div className="p-6 space-y-5">
                {/* NOMBRE Y APELLIDO */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <input
                      placeholder="Nombre *"
                      className={`w-full p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-800 border ${basicErrors.firstName ? "border-red-500" : "border-zinc-200 dark:border-zinc-700"} outline-none focus:border-[#F26722] dark:text-white`}
                      value={basicForm.firstName}
                      onChange={(e) =>
                        setBasicForm({
                          ...basicForm,
                          firstName: e.target.value.replace(
                            /[^A-Za-zÁáÉéÍíÓóÚúÑñ\s]/g,
                            "",
                          ),
                        })
                      }
                    />
                    {basicErrors.firstName && (
                      <p className="text-xs text-red-500 mt-1">{basicErrors.firstName}</p>
                    )}
                  </div>
                  <div>
                    <input
                      placeholder="Apellido *"
                      className={`w-full p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-800 border ${basicErrors.lastName ? "border-red-500" : "border-zinc-200 dark:border-zinc-700"} outline-none focus:border-[#F26722] dark:text-white`}
                      value={basicForm.lastName}
                      onChange={(e) =>
                        setBasicForm({
                          ...basicForm,
                          lastName: e.target.value.replace(
                            /[^A-Za-zÁáÉéÍíÓóÚúÑñ\s]/g,
                            "",
                          ),
                        })
                      }
                    />
                    {basicErrors.lastName && (
                      <p className="text-xs text-red-500 mt-1">{basicErrors.lastName}</p>
                    )}
                  </div>
                </div>

                {/* DNI */}
                <div>
                  <input
                    placeholder="DNI (Sin puntos) *"
                    inputMode="numeric"
                    maxLength={8}
                    className={`w-full p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-800 border ${basicErrors.dni ? "border-red-500" : "border-zinc-200 dark:border-zinc-700"} outline-none focus:border-[#F26722] dark:text-white`}
                    value={basicForm.dni}
                    onChange={(e) =>
                      setBasicForm({ ...basicForm, dni: cleanDigitsOnly(e.target.value) })
                    }
                  />
                  {basicErrors.dni && (
                    <p className="text-xs text-red-500 mt-1">{basicErrors.dni}</p>
                  )}
                </div>

                                {/* TELÉFONO (formato argentino, +54 fijo, 10-12 dígitos) */}
                <div>
                  <div className="flex items-stretch">
                    <span className="flex items-center px-4 rounded-l-2xl bg-zinc-100 dark:bg-zinc-700 text-zinc-500 dark:text-zinc-300 border border-r-0 border-zinc-200 dark:border-zinc-700 font-bold text-sm">
                      +54
                    </span>
                    <input
                      placeholder="11 2345-6789"
                      inputMode="tel"
                      maxLength={14}
                      className={`flex-1 w-full p-4 rounded-r-2xl bg-zinc-50 dark:bg-zinc-800 border ${basicErrors.phone ? "border-red-500" : "border-zinc-200 dark:border-zinc-700"} outline-none focus:border-[#F26722] dark:text-white`}
                      value={formatPhoneDisplay(basicForm.phone)}
                      onChange={(e) =>
                        setBasicForm({ ...basicForm, phone: cleanPhone(e.target.value) })
                      }
                    />
                  </div>
                  {basicErrors.phone ? (
                    <p className="text-xs text-red-500 mt-1">{basicErrors.phone}</p>
                  ) : (
                    <p className="text-xs text-zinc-400 mt-1">
                      Ej: +54 11 2345-6789 o +54 3492 4567-89 (código de área
                      + número, sin el 0)
                    </p>
                  )}
                </div>

                {/* BOTÓN CONTINUAR */}
                <button
                  onClick={handleSaveBasicData}
                  disabled={isSavingBasic}
                  className="w-full py-4 bg-[#F26722] hover:bg-[#d95514] text-white rounded-2xl font-black uppercase tracking-widest transition-all hover:scale-[1.01] active:scale-95 disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {isSavingBasic ? (
                    <LoadingSpinner size="sm" />
                  ) : (
                    <>
                      <Save size={18} /> Continuar
                    </>
                  )}
                </button>
              </div>
            ) : (
              /* ── PASO 2: DIRECCIÓN DE ENVÍO ── */
              <div className="p-6 space-y-5">
                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                  Tus datos personales se guardaron correctamente. <br />Ahora cargá
                  o elegí una dirección de envío.
                </p>

                <div className="max-h-72 overflow-y-auto pr-1">
                  <AddressSection
                    addresses={addresses}
                    getAccessToken={getAccessToken}
                    setAddresses={setAddresses}
                    handleSelectAddress={handleSelectAddress}
                    selectedAddress={selectedAddress}
                  />
                </div>

                {/* BOTÓN FINALIZAR */}
                <button
                  onClick={() => {
                    if ((addresses?.length || 0) === 0 && !selectedAddress) {
                      return Swal.fire({
                        icon: "info",
                        title: "Debes cargar una dirección",
                        text: "Para confirmar la compra necesitás una dirección de envío.",
                        confirmButtonColor: "#3483fa",
                      });
                    }
                    setDataModalOpen(false);
                  }}
                  className="w-full py-4 bg-[#F26722] hover:bg-[#d95514] text-white rounded-2xl font-black uppercase tracking-widest transition-all hover:scale-[1.01] active:scale-95 flex items-center justify-center gap-2"
                >
                  <ChevronRight size={18} /> Finalizar e ir al checkout
                </button>
              </div>
            )}
                    </div>
        </div>
      )}

      {/* ──────────────────────────────────────
          MODAL DE PAGO CON CRIPTO (Escrow)
          Se muestra cuando el comprador eligió pagar con criptomonedas y
          confirmó la orden (que ya quedó creada en el backend).
      ────────────────────────────────────── */}
            {showCryptoModal && cryptoOrder && (
                <CryptoPaymentModal
                    order={cryptoOrder}
          getAccessToken={getAccessToken}
          // La red/token YA se eligió en el Swal de confirmación y la orden se
          // creó con esa red. No pasamos paymentOptions para que el modal use
          // la red FIJA de la orden (sin selector de cambio).
          paymentOptions={[]}
          onClose={async () => {
            // El modal ya disparó el rollback de la orden provisional (nunca
            // fondeada). Avisamos al comprador y lo llevamos de vuelta al carrito
            // para que pueda reintentar la compra cuando quiera.
            setShowCryptoModal(false);
            setCryptoOrder(null);
            const isDark = document.documentElement.classList.contains("dark");
            await Swal.fire({
              icon: "info",
              title: "Pago no completado",
              text: "No se debitó ningún monto. Descartamos la orden y podés volver a intentar la compra cuando quieras.",
              confirmButtonColor: "#3483fa",
              background: isDark ? "#121212" : "#ffffff",
              color: isDark ? "#f3f4f6" : "#1f2937",
            });
            navigate("/cart");
          }}
          onSuccess={(updatedOrder) => {
            setShowCryptoModal(false);
            navigate(`/order/${updatedOrder._id}`);
          }}
        />
      )}

      {/* ──────────────────────────────────────
          MODAL DE DEPÓSITO USDT
          Se muestra cuando el comprador eligió pagar con cripto pero no tiene
          saldo suficiente. Le muestra su dirección (copiable) y cómo comprar
          USDT a un proveedor.
      ────────────────────────────────────── */}
            {showDepositModal && (
                    <DepositUsdtModal
                      onClose={() => {
                        setShowDepositModal(false);
                        // Al volver, recargamos el saldo y reabrimos la confirmación para
                        // que el comprador pueda reintentar el pago una vez depositó.
                        handleFinalConfirm();
                      }}
                    />
                  )}
    </div>
  );
}
