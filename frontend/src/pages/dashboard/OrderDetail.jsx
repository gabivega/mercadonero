import React, { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import axios from "axios";
import { usePrivy } from "../../Utils/authClient";
import {
    Clock,
  CheckCircle,
  Package,
  Truck,
  FileText,
  Copy,
  AlertCircle,
  UploadCloud,
  MessageSquare,
  Sparkles,
        Star,
    Hourglass,
    ShieldCheck,
    Gift,
    Wallet,
    ExternalLink,
    // RefreshCw, // usado por el botón de recargar (comentado por ahora)
} from "lucide-react";
import Swal from "sweetalert2";
import { useUserStore } from "../../store/useUserStore";
import { useChat } from "../../Utils/useChat";
import ShippingForm from "../../components/ShippingForm";
import PaymentAction from "../../components/PaymentAction";
import ConfirmPaymentAction from "../../components/ConfirmPaymentAction";
import ShippingStatusCard from "../../components/ShippingStatusCard";
import PickupActionCard from "../../components/PickupActionCard";
import OrderInfoAccordion from "../../components/OrderInfoAccordion";
import CancelOrderAction from "../../components/CancelOrderAction";
import LoadingSpinner from "../../components/LoadingSpinner";
import OrderRatings from "../../components/OrderRatings";
import CollateralHoldCard from "../../components/CollateralHoldCard";
import CollateralGuaranteeCard from "../../components/CollateralGuaranteeCard";
import CashbackBadge from "../../components/CashbackBadge";
import CryptoPaymentModal from "../../components/CryptoPaymentModal";
import { formatMoney } from "../../Utils/currencyFormatter";
import {
  txUrl,
  addressUrl,
  chainLabel,
  shortenHash,
} from "../../Utils/chainConfig";

export default function OrderDetail() {
    const { id } = useParams();
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  const { getAccessToken } = usePrivy();
  const user = useUserStore((state) => state.dbUser);
    let role = "buyer"; // Default role
  const navigate = useNavigate();
  const { startConversation } = useChat();
  const [startingChat, setStartingChat] = useState(false);

    const isDark = document.documentElement.classList.contains("dark");

    // Referencia al bloque de calificaciones para hacer scroll cuando el
  // comprador confirma la recepción y queremos incentivarlo a calificar.
    const ratingsRef = useRef(null);
  const [justConfirmed, setJustConfirmed] = useState(false);

  // Controla la reapertura del modal de pago cripto desde el detalle de la
  // orden. Sirve para el caso en que el comprador creó la orden pero NO firmó
  // el fondeo en el checkout (cerró el modal / navegó antes de pagar): desde acá
  // puede completar el pago sin volver a comprar.
  const [showPayModal, setShowPayModal] = useState(false);

  // ── REPORTAR PROBLEMA AL ADMIN ──────────────────────────────────
  // El usuario (comprador o vendedor) describe el inconveniente y lo
  // envía al admin. NO cambia el estado de la orden ni congela el
  // colateral: sólo registra el mensaje y notifica al admin (in-app +
  // email) para que lo revise y resuelva manualmente.
  const [showReportIssue, setShowReportIssue] = useState(false);
  const [issueMessage, setIssueMessage] = useState("");
  const [sendingIssue, setSendingIssue] = useState(false);

  const handleSendIssue = async () => {
    const text = issueMessage.trim();
    if (!text) {
      Swal.fire({
        icon: "warning",
        title: "Escribí el problema",
        text: "Contanos qué pasó para que el equipo pueda ayudarte.",
        background: isDark ? "#121212" : "#ffffff",
        color: isDark ? "#f3f4f6" : "#1f2937",
        confirmButtonColor: "#3483fa",
      });
      return;
    }
    setSendingIssue(true);
    try {
      const token = await getAccessToken();
      await axios.post(
        `${import.meta.env.VITE_SERVER_URL}/api/order/${id}/report-issue`,
        { message: text },
        { headers: { Authorization: `Bearer ${token}` } },
      );
      setShowReportIssue(false);
      setIssueMessage("");
      Swal.fire({
        icon: "success",
        title: "Reporte enviado",
        text: "El equipo lo revisará y se contactará con vos si necesita más información.",
        background: isDark ? "#121212" : "#ffffff",
        color: isDark ? "#f3f4f6" : "#1f2937",
        confirmButtonColor: "#3483fa",
      });
    } catch (err) {
      Swal.fire({
        icon: "error",
        title: "Error",
        text: err?.response?.data?.message || "No se pudo enviar el reporte.",
        background: isDark ? "#121212" : "#ffffff",
        color: isDark ? "#f3f4f6" : "#1f2937",
        confirmButtonColor: "#3483fa",
      });
    } finally {
      setSendingIssue(false);
    }
  };

  const scrollToRatings = () => {
    // Pequeño delay para dejar que el estado se actualice y Swal se cierre.
    setTimeout(() => {
      ratingsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 350);
  };

      const fetchOrder = async () => {
        setFetching(true);
        try {
          const token = await getAccessToken();
          const res = await axios.get(
            `${import.meta.env.VITE_SERVER_URL}/api/order/${id}`,
            {
              headers: { Authorization: `Bearer ${token}` },
            },
          );
          setOrder(res.data.order);
          // console.log(res.data.order);
        } catch (err) {
          console.error(err);
        } finally {
          setLoading(false);
          setFetching(false);
        }
      };

      useEffect(() => {
        fetchOrder();
      }, [id]);

      // Ref con la última versión de fetchOrder, para que el intervalo de
      // auto-refresco NO dependa de ella y no se reinicie en cada render.
      const fetchOrderRef = useRef(fetchOrder);
      useEffect(() => {
        fetchOrderRef.current = fetchOrder;
      });

      // ── AUTO-REFRESCO ──────────────────────────────────────────────
      // Si la otra parte cambia el estado de la orden (p. ej. el vendedor marca el
      // pedido como "listo para retirar"), esta pantalla se actualizaba recién al
      // recargar. Acá consultamos la orden cada 20s, pero solo:
      //   - mientras la pestaña está visible (no gastamos requests de fondo), y
      //   - mientras la orden sigue "activa" (no en estados finales).
      // Al volver a la pestaña también refrescamos una vez de inmediato.
      useEffect(() => {
        const isOrderActive =
          !!order && !["completed", "cancelled", "expired"].includes(order.status);
        if (!isOrderActive) return;

        const interval = setInterval(() => {
          if (document.visibilityState === "visible") {
            fetchOrderRef.current?.();
          }
        }, 20000);

        const onVisible = () => {
          if (document.visibilityState === "visible") {
            fetchOrderRef.current?.();
          }
        };
        document.addEventListener("visibilitychange", onVisible);

        return () => {
          clearInterval(interval);
          document.removeEventListener("visibilitychange", onVisible);
        };
      }, [order?.status, id]);

    const handleUploadProof = async (event) => {
    // Si es una subida "inline" desde la bandera de disputa, ya tenemos el file
    // o abrimos el selector acá. Mantenemos apertura nativa acá para ambos casos.
    const handleFile = async (file) => {
      if (!file) return;
      if (!/image\/.*|application\/pdf/.test(file.type)) {
        Swal.fire("Error", "Solo se aceptan imágenes o PDF", "error");
        return;
      }
      setLoading(true);
      try {
        // 1) Subir DIRECTAMENTE a Cloudinary desde el navegador (preset unsigned),
        //    reutilizando el mismo patrón que las imágenes de producto.
        const formData = new FormData();
        formData.append("file", file);
        formData.append("upload_preset", "mercadonero");
        const cloudRes = await fetch(
          "https://api.cloudinary.com/v1_1/davo0f82p/auto/upload",
          { method: "POST", body: formData },
        );
        const cloudData = await cloudRes.json();
        if (!cloudRes.ok || !cloudData.secure_url) {
          throw new Error(cloudData?.error?.message || "Error al subir a Cloudinary");
        }
        // 2) Guardar la URL del comprobante en la orden (backend liviano).
        const token = await getAccessToken();
        await axios.patch(
          `${import.meta.env.VITE_SERVER_URL}/api/order/${id}/upload-proof`,
          { paymentProof: cloudData.secure_url },
          { headers: { Authorization: `Bearer ${token}` } },
        );
        Swal.fire("Éxito", "Comprobante subido correctamente", "success");
        fetchOrder(); // Refrescar datos
      } catch (err) {
        console.error(err);
        Swal.fire(
          "Error",
          err?.response?.data?.message || "No se pudo subir el archivo",
          "error",
        );
      } finally {
        setLoading(false);
      }
    };

    const { value: file } = await Swal.fire({
      title: "Subir Comprobante",
      text: "Selecciona la imagen o PDF de tu transferencia",
      input: "file",
      inputAttributes: {
        accept: "image/*,application/pdf",
        "aria-label": "Subir comprobante",
      },
      showCancelButton: true,
      confirmButtonText: "Enviar",
      confirmButtonColor: "#3483fa",
      background: isDark ? "#121212" : "#ffffff",
      color: isDark ? "#f3f4f6" : "#1f2937",
    });
    await handleFile(file);
  };
      if (loading)
    return (
      <div className="p-20 text-center">
        <LoadingSpinner size="lg" text="Cargando detalles de la orden..." />
      </div>
    );
  if (!order)
    return <div className="p-20 text-center">Orden no encontrada.</div>;

  // Determinar rol según si el usuario logueado es el vendedor de la orden
  if (user && order.seller && user._id === order.seller._id) {
    role = "seller";
  }

    // ID de la otra parte (vendedor o comprador) según tu rol
  const otherUserId = role === "seller"
    ? (order.buyer?._id || order.buyer)
    : (order.seller?._id || order.seller);

  // Datos de la contraparte para navegar a su perfil público (/user/:id).
  // Puede venir poblado (objeto con _id) o como simple id string.
    const goToProfile = (uid) => {
    if (!uid) return;
    // Si tenemos el username (objeto poblado) → URL amigable /tienda/<username>.
    // Si sólo hay id → alias legacy /user/<id>.
    if (typeof uid === "object" && uid.username) {
      navigate(`/tienda/${encodeURIComponent(uid.username)}`);
      return;
    }
    if (typeof uid === "string") navigate(`/user/${uid}`);
    else if (uid._id) navigate(`/user/${uid._id}`);
  };

  const isMeSeller = role === "seller";
  // ── MOTIVO DE LA EXPIRACIÓN ──
  // Una orden puede expirar por dos causas distintas y el mensaje tiene que
  // ser el correcto (el bug viejo mostraba siempre "falta de pago"):
  //   1. El VENDEDOR no depositó su colateral en el plazo (hold vencido)
  //      → `collateralHold.status === "expired"` (lo pone expireCollateralHold).
  //   2. El COMPRADOR no pagó/notificó en el plazo (pending_payment vencida)
  //      → lo pone orderCleanup.
  // El statusHistory trae el motivo en texto, pero el campo estructurado es
  // más robusto (no depende de cambiar el wording de un comment).
  const expiredBySeller =
    order.status === "expired" && order.collateralHold?.status === "expired";

  const counterpartyRaw = isMeSeller ? order.buyer : order.seller;
  const counterpartyId = otherUserId; // ya calculado como id de la contraparte
  // ⚠️ ÓRDENES DE AGENTE IA: llegan con `buyer: null` y un `buyerSnapshot`
  // (nombre/DNI/contacto del humano que compró a través del agente). Sin esto,
  // al vendedor le aparecía "Usuario" en lugar de a quién le está vendiendo.
  const buyerSnapName = order.buyerSnapshot?.fullName || "";
  const agentBuyer = !order.buyer && Boolean(order.createdByAgent || order.buyerSnapshot);
  const counterpartyName = isMeSeller
    ? `${order.buyer?.firstName || ""} ${order.buyer?.lastName || ""}`.trim() ||
      order.buyer?.username ||
      buyerSnapName ||
      (agentBuyer ? "Comprador (agente IA)" : "") ||
      (typeof order.buyer === "string" ? order.buyer : "") ||
      "Usuario"
    : order.seller?.shop?.name || order.seller?.username || "Usuario";
  const counterpartyAvatar = isMeSeller
    ? order.buyer?.avatar ||
      `https://ui-avatars.com/api/?name=${encodeURIComponent(counterpartyName)}&background=random`
    : order.seller?.shop?.logo ||
      `https://ui-avatars.com/api/?name=${encodeURIComponent(counterpartyName)}&background=random`;
  const counterpartyShop = isMeSeller
    ? null
    : order.seller?.shop?.name || null;


    const handleStartChat = async () => {
    if (!otherUserId || startingChat) return;
    setStartingChat(true);
    try {
      // Pasamos el id de la orden para que el chat quede atado a ESTA
      // compra/venta. Así, si volvés a operar con la misma persona por otro
      // producto, se abre un hilo nuevo en lugar de reutilizar el anterior.
      const conversation = await startConversation(otherUserId, order._id);
      if (conversation?._id) {
        navigate(`/mensajes?c=${conversation._id}`);
      } else {
        navigate("/mensajes");
      }
    } catch (err) {
      Swal.fire({
        icon: "info",
        title: "Chat no disponible",
        text:
          err?.message ||
          "Solo podés chatear mientras la compra/venta esté activa.",
        background: isDark ? "#121212" : "#ffffff",
        color: isDark ? "#f3f4f6" : "#1f2937",
        confirmButtonColor: "#3483fa",
      });
    } finally {
      setStartingChat(false);
    }
  };

  const steps = [
    {
      id: "pending_payment",
      label: "Pago Pendiente",
      icon: <Clock size={20} />,
    },
    {
      id: "verifying_payment",
      label: "Verificando",
      icon: <AlertCircle size={20} />,
    },
        { id: "paid", label: "Pagado", icon: <CheckCircle size={20} /> },
    { id: "shipped", label: "En camino", icon: <Truck size={20} /> },
    // El comprador confirmó la recepción. La garantía todavía NO se liberó:
    // corre un período de seguridad (buffer) durante el cual puede reclamar.
    { id: "reception_confirmed", label: "Recibido", icon: <ShieldCheck size={20} /> },
    { id: "completed", label: "Completado", icon: <Package size={20} /> },
  ];

                const currentStepIndex = steps.findIndex((s) => s.id === order.status);

        // Total de productos en ARS de esta orden (para estimar el cashback).
    const orderProductsTotal = (order.itemsSnapshot || []).reduce(
      (acc, it) => acc + (Number(it.price) || 0) * (Number(it.quantity) || 1),
      0,
    );

        // ── PAGO: método, token y tipo de cambio ──
    // Si la orden se abona con cripto, mostramos los importes también en USDT
    // (en el detalle de cada ítem y en una tarjeta de resumen del importe).
    const isCryptoOrder = order.payment?.method === "crypto";

    // ── COMPRA GRUPAL ──────────────────────────────────────────────
    // Una orden grupal, una vez cerrado el grupo, es UNA ORDEN INDIVIDUAL más:
    // mismo envío, recepción, disputa, etc. La ÚNICA diferencia es el reintegro
    // on-chain (el comprador congeló el precio de su tier al unirse y el grupo
    // terminó pagando un precio final más bajo). El contrato NeroGroupBuy
    // devuelve la diferencia directo a la wallet; acá solo la MOSTRAMOS.
    // OJO: NO usamos EscrowPaymentStatus/EscrowClosedSummary para órdenes
    // grupales porque esos componentes son del escrow NeroEscrow (hable de
    // contrato escrow, fundTxHash, etc.), que NO aplica al grupo.
    const isGroupBuyOrder = order.isGroupBuy === true || order.payment?.groupBuy === true;
    const groupBuy = order.groupBuy || {};
    const groupBuyRefundUsd = Number(groupBuy.refundUsd) || 0;
    const groupBuyLockedUsd = Number(groupBuy.lockedUsd) || 0;
    const groupBuyUnitPriceUsd = Number(groupBuy.unitPriceUsd) || 0;
    const groupBuyUnits = Number(groupBuy.units) || 1;
    const groupBuyFinalTotalUsd = Number((groupBuyUnitPriceUsd * groupBuyUnits).toFixed(6));
    const payToken = order.payment?.token || "USDT";
    const usdRate = Number(order.financials?.usdRate) || 0;

    // Total retenido en USDT. Preferimos el monto exacto que el backend fijó en
    // el escrow (amountUsdRetained) y, si no está, lo derivamos de financials:
    // total de productos en USD + costo de envío en USD.
            const orderTotalUsdt =
      Number(order.payment?.amountUsdRetained) ||
      (Number(order.financials?.totalUsd) || 0) +
        (Number(order.financials?.shippingCostUsd) || 0);

    // Estados en los que la operación cripto YA se cerró desde el punto de vista
    // del escrow: no tiene sentido mostrar la tarjeta "en proceso" (con textos de
    // "fondos bloqueados / esperando fondeo"). En su lugar mostramos un resumen
    // final (EscrowClosedSummary) idéntico para comprador y vendedor.
        const isCryptoClosed =
      isCryptoOrder &&
      ["reception_confirmed", "completed", "cancelled", "expired"].includes(
        order.status,
      );

    // ⚠️ [POLÍTICA ACTUAL] El comprador SOLO puede cancelar mientras la orden NO
    // está marcada como pagada (aún en 'pending_payment'). Una vez que notificó
    // el pago ('verifying_payment') o el vendedor lo confirmó ('paid'), el
    // comprador no cancela desde la interfaz: lo resuelve por chat con el
    // vendedor (o, en casos especiales, soporte/admin).
    // Si en el futuro se quiere habilitar de nuevo la cancelación del comprador
    // en 'verifying_payment' (flujo de reembolso directo), ajustar esto.
    const buyerCanCancelHeader =
      role === 'buyer' &&
      !order.pendingRequest?.exists &&
      order.status === 'pending_payment';

    const sellerCanCancelHeader =
      role === 'seller' &&
      order.status === 'paid' &&
      order.payment?.method !== 'crypto' &&
      !order.pendingRequest?.exists;

    // ACCION PRINCIPAL (visible arriba, sin scroll)
    // La accion que el usuario necesita ejecutar AHORA se renderiza en un
    // bloque destacado justo debajo del encabezado, para no obligarlo a
    // scrollear hasta el fondo. El resto de tarjetas informativas quedan
    // abajo en el flujo normal. Se arma una sola vez segun rol y estado.
    let primaryAction = null;
    if (role === "buyer" && order.status === "pending_payment") {
      primaryAction =
        order.payment?.method === "crypto" ? (
          <EscrowPaymentStatus
            order={order}
            onUpdate={fetchOrder}
            onPayClick={() => setShowPayModal(true)}
          />
        ) : (
                    <PaymentAction
            orderId={order._id}
            order={order}
            onUpdate={() => fetchOrder()}
            sellerId={order.seller._id}
          />
        );
    } else if (
      role === "seller" &&
      (order.status === "verifying_payment" || order.status === "pending_payment")
    ) {
      primaryAction = (
        <ConfirmPaymentAction
          order={order}
          orderId={order._id}
          onUpdate={() => fetchOrder()}
        />
      );
    } else if (
      role === "buyer" &&
      (order.status === "paid" || order.status === "shipped")
    ) {
      primaryAction =
        order.deliveryMethod === "pickup" ? (
          <PickupActionCard
            order={order}
            role={role}
            onUpdate={() => {
              fetchOrder();
              setJustConfirmed(true);
              scrollToRatings();
            }}
          />
        ) : (
          <ShippingStatusCard
            order={order}
            role={role}
            onUpdate={() => {
              fetchOrder();
              setJustConfirmed(true);
              scrollToRatings();
            }}
          />
        );
    } else if (
      role === "seller" &&
      order.status === "paid" &&
      !order.pendingRequest?.exists
    ) {
      primaryAction =
        order.deliveryMethod === "pickup" ? (
          <PickupActionCard
            order={order}
            role={role}
            onUpdate={() => fetchOrder()}
          />
        ) : (
          <ShippingForm orderId={order._id} onUpdate={() => fetchOrder()} />
        );
    }

        return (
    // MOBILE: padding lateral mínimo (px-3) para no comerse el ancho. Cada
    // tarjeta adentro ya trae su propio p-4 sm:p-6. Antes esto era p-4 + p-6
    // por tarjeta → ~250px útiles en un teléfono de 360px, y los bloques con
    // botones de texto largo (Confirmar Recepción) se desbordaban.
    <div className="max-w-5xl mx-auto px-3 py-4 sm:px-5 sm:py-6 md:p-8 space-y-5 md:space-y-8 overflow-x-hidden">
            {/* Indicador global de actualización de la orden + botón de recargar.
                [DESHABILITADO por ahora] El auto-refresco cada 20s (ver useEffect más
                arriba) alcanza. El botón flotante quedaba "sticky" y con un color que
                no encajaba; lo dejamos comentado hasta definir un diseño definitivo. */}
            {/* {fetching ? (
              <div className="fixed top-16 right-4 z-50 flex items-center gap-2 bg-black/80 dark:bg-white/90 text-white dark:text-black px-4 py-2 rounded-full shadow-lg text-xs font-semibold">
                <div className="w-3.5 h-3.5 border-2 border-white dark:border-black border-t-transparent rounded-full animate-spin" />
                Actualizando orden...
              </div>
            ) : (
              <div className="fixed top-16 right-4 z-50">
                <button
                  onClick={() => fetchOrder()}
                  title="Actualizar la orden"
                  className="flex items-center gap-2 bg-white dark:bg-white/90 text-zinc-700 dark:text-black px-4 py-2 rounded-full shadow-lg border dark:border-zinc-700 text-xs font-semibold hover:bg-zinc-50 dark:hover:bg-white transition-colors"
                >
                  <RefreshCw size={14} />
                  Recargar
                </button>
              </div>
            )} */}

            {role === "seller" && (
        // MOBILE: era un <h4> suelto (tamaño de heading, sin ícono ni padding
        // táctil), que en el celular se veía como un título perdido y era
        // fácil de errar con el dedo. Ahora es un link con ícono de volver y
        // área de toque cómoda.
        <button
          type="button"
          onClick={() => navigate("/mis-ordenes")}
          className="inline-flex items-center gap-1.5 text-sm font-bold text-blue-500 hover:underline -mt-1"
        >
          ← Volver a mis órdenes
        </button>
      )}
                        {/* 1. Línea de Tiempo / Status
                MOBILE: los 6 pasos NO caben en una fila. Antes cada paso tenía
                min-w-[100px] en un flex-wrap → se partía en 2-3 filas altas y
                desprolijas. Ahora: en mobile se muestran compactos (dot chico +
                label rotado a 2 líneas, min-w-0) en una grilla de 6 columnas
                iguales; el tamaño grande vuelve a partir de sm. */}
      <div className="bg-white dark:bg-[#121212] p-4 sm:p-6 rounded-2xl border dark:border-zinc-800">
                <div className="flex flex-wrap justify-between gap-2 sm:gap-4">
       {order.status === "awaiting_collateral" ? (
          <div className="flex flex-col items-center gap-2 flex-1 min-w-0">
            <div className="p-3 rounded-full bg-amber-500 text-white animate-pulse">
              <Hourglass size={20} />
            </div>
            <p className="text-[10px] font-bold uppercase text-center text-amber-600 dark:text-amber-400">
              Esperando garantía del vendedor
            </p>
            <p className="text-[9px] text-gray-500 dark:text-gray-400 text-center max-w-xs">
              {isMeSeller
                ? "Depositá tu garantía para activar la orden y no perder la venta."
                : "Estamos asegurando la garantía de tu orden. Te avisaremos cuando el vendedor la confirme."}
            </p>
          </div>
        ) : order.status !== "expired" ? steps.map((step, index) => (
            <div
              key={step.id}
              className={`flex flex-col items-center gap-1.5 sm:gap-2 flex-1 min-w-0 sm:min-w-[100px] ${index <= currentStepIndex ? "opacity-100" : "opacity-30"}`}
            >
              <div
                className={`p-2 sm:p-3 rounded-full transition-all duration-500 ${
                  index <= currentStepIndex
                    ? "bg-[#3483fa] text-white" // Completado
                    : index === currentStepIndex + 1
                      ? "bg-[#3483fa]/20 text-[#3483fa] border-2 border-dashed border-[#3483fa] animate-pulse" // En proceso (Siguiente)
                      : "bg-gray-100 dark:bg-zinc-800 text-gray-400 opacity-50" // Pendiente
                }`}
              >
                <span className="hidden sm:inline">{step.icon}</span>
                <span className="sm:hidden flex items-center justify-center [&>svg]:w-3.5 [&>svg]:h-3.5">{step.icon}</span>
              </div>
              <p className="text-[8px] sm:text-[10px] leading-tight font-bold uppercase text-center break-words hyphens-auto">
                {step.label}
              </p>
            </div>
          )) : 
          <div className="flex flex-col items-center gap-2 flex-1 min-w-0">
            <div className="p-3 rounded-full bg-red-500 text-white">
              <AlertCircle size={20} />
            </div>
            <p className="text-[10px] font-bold uppercase text-center text-red-500">
              {expiredBySeller
                ? "Orden expirada: el vendedor no pudo garantizarla a tiempo."
                : "Orden expirada por no completarse el pago dentro del plazo establecido."}
            </p>
            <p className="text-[9px] text-gray-500 dark:text-gray-400 text-center">
              {order.expiresAt ? new Date(order.expiresAt).toLocaleDateString('es-AR', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
              }) : 'Fecha no disponible'}
                        </p>
            {expiredBySeller && (
              <p className="text-[9px] text-gray-500 dark:text-gray-400 text-center max-w-xs">
                No se te cobró nada. Podés intentarlo de nuevo o buscar este producto en otro vendedor.
              </p>
            )}
          </div>}
        </div>
      </div>

    

                        {/* Botón para comunicarse con la otra parte + acceso a su perfil */}
            <section className="bg-white dark:bg-[#121212] p-4 md:p-5 rounded-2xl border dark:border-zinc-800 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0 w-full lg:w-auto">
          {/* Avatar + nombre de la contraparte → lleva a su perfil público */}
          <button
            onClick={() => goToProfile(counterpartyRaw)}
            disabled={!counterpartyId}
            className="group flex items-center gap-3 rounded-xl disabled:cursor-not-allowed min-w-0 flex-1 text-left"
            title="Ver el perfil de esta persona"
          >
            <img
              src={counterpartyAvatar}
              alt={counterpartyName}
              className="w-11 h-11 shrink-0 rounded-full object-cover border-2 border-zinc-200 dark:border-zinc-700 group-hover:ring-2 group-hover:ring-[#3483fa]/50 transition-all"
            />
            <div className="text-left min-w-0">
              <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-0.5">
                {role === "seller" ? "Comprador de esta venta" : "Vendedor de tu compra"}
              </p>
              <p className="font-bold text-sm dark:text-white truncate group-hover:text-[#3483fa] group-hover:underline capitalize transition-colors">
                {counterpartyName}
              </p>
              {counterpartyShop && (
                <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                  Tienda {counterpartyShop}
                </p>
              )}
            </div>
          </button>
        </div>

        {/* En mobile el bloque de chat ocupa todo el ancho: antes shrink-0 hacía
            que el h3 y el botón no pudieran encogerse y desbordaran el card. */}
        <div className="flex flex-col items-start lg:items-end gap-2 w-full lg:w-auto lg:shrink-0">
          <h3 className="font-bold text-sm sm:text-base dark:text-white">
            ¿Necesitás hablar con {role === "seller" ? "el comprador" : "el vendedor"}?
          </h3>
          <button
            onClick={handleStartChat}
            disabled={startingChat}
            className="flex items-center justify-center gap-2 w-full lg:w-auto bg-[#3483fa] hover:bg-blue-600 text-white px-4 py-2.5 rounded-xl font-semibold text-sm disabled:opacity-50 transition-colors"
          >
            <MessageSquare size={18} className="shrink-0" />
            <span className="truncate">
              {startingChat
                ? "Abriendo chat..."
                : role === "seller"
                  ? "Enviar mensaje al comprador"
                  : "Enviar mensaje al vendedor"}
            </span>
          </button>
        </div>
      </section>

      {/* ACCION REQUERIDA: bloque destacado arriba para que el usuario la
          encuentre apenas entra (pagar, confirmar pago, despachar o confirmar
          recepcion), sin tener que scrollear al fondo de la pagina. */}
            {primaryAction && (
        <section className="bg-white dark:bg-[#121212] p-1 rounded-2xl">
          <div className="flex items-center gap-2 px-3 sm:px-5 pt-3 sm:pt-4">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#3483fa] opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#3483fa]" />
            </span>
            <h3 className="text-xs font-black uppercase tracking-widest text-[#3483fa]">
              Accion requerida
            </h3>
          </div>
          {/* p-3 en mobile: el componente adentro ya trae su propio p-4/p-6,
              así que p-5 extra se comía ~40px de ancho útil. */}
          <div className="p-3 sm:p-5">{primaryAction}</div>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-1 gap-5 md:gap-8">
        {/* Columna Izquierda: Productos y Datos */}
        <div className="lg:col-span-1 space-y-5 md:space-y-6">
                    <section className="bg-white dark:bg-[#121212] p-4 sm:p-6 rounded-2xl border dark:border-zinc-800">
            
            {/* Encabezado: título a la izquierda y, para el comprador, los
                "3 puntitos" (menú de cancelar) a la derecha, ya que en esa
                posición quedan integrados y no sueltos entre tarjetas. */}
                                                <div className="flex items-center justify-between gap-3 mb-4">
              <h3 className="font-bold text-base sm:text-lg min-w-0">Productos en esta orden</h3>
                                                        {(buyerCanCancelHeader || sellerCanCancelHeader) && (
                  <CancelOrderAction
                    order={order}
                    role={role}
                    onUpdate={() => fetchOrder()}
                  />
                )}
            </div>
                        {order.itemsSnapshot.map((item, idx) => (
              <div
                key={idx}
                className="flex gap-3 sm:gap-4 border-b dark:border-zinc-800 py-4 last:border-0"
              >
                {/* MOBILE: la img sin `shrink-0` se encogía (y el título largo
                    sin `min-w-0`/`break-words` desbordaba el ancho de la
                    tarjeta). Ahora la imagen mantiene su tamaño y el bloque de
                    texto se ajusta y parte las palabras largas. */}
                <img
                  src={item.images[0]}
                  alt={item.title}
                  className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg object-cover shrink-0"
                />
                                <div className="min-w-0 flex-1">
                  <h4 className="font-semibold text-sm sm:text-base break-words">
                    {item.title}
                  </h4>
                  <p className="text-sm text-gray-500">
                    Cantidad: {item.quantity}
                  </p>
                  <p className="font-bold text-[#3483fa]">
                    ${formatMoney(item.price)}
                  </p>
                  {/* Si la orden se paga en cripto, mostramos el equivalente
                      estimado en USDT de este ítem (usando el tipo de cambio
                      registrado en financials). */}
                  {isCryptoOrder && usdRate > 0 && (
                    <p className="text-xs font-semibold text-[#F26722]">
                      ≈ {((Number(item.price) || 0) / usdRate).toFixed(2)} {payToken}
                    </p>
                  )}
                </div>
              </div>
            ))}

                        {/* Cashback estimado (solo comprador, mientras la orden está activa) */}
            {role === "buyer" &&
              ["pending_payment", "verifying_payment", "paid", "shipped", "reception_confirmed"].includes(
                order.status,
              ) && (
                <div className="pt-3">
                  <CashbackBadge priceArs={orderProductsTotal} />
                </div>
              )}
          </section>


          {/* PRUEBA DE PAGO CRIPTO (para el VENDEDOR y para el comprador cuando
              su orden ya está fondeada). Muestra el detalle del escrow y el hash
              on-chain de la transacción, de modo que el vendedor pueda verificar
              en BscScan que el pago está bloqueado antes de despachar.
              - Comprador: ya ve la tarjeta en 'pending_payment'; se la mostramos
                acá de nuevo cuando la orden ya avanzó (paid/shipped/completed).
              - Vendedor: se le muestra en cualquier estado activo de la orden. */}
                              {/* Pago cripto EN CURSO: la orden está pagada/despachada pero el escrow
              todavía no se liberó. Mostramos el detalle activo (con hash on-chain
              y estado del depósito) para comprador y vendedor. */}
                    {isCryptoOrder &&
            !isGroupBuyOrder &&
            ["paid", "shipped"].includes(order.status) &&
            (role === "buyer" || role === "seller") && (
              <section className="bg-white dark:bg-[#121212] p-4 sm:p-6 rounded-2xl border dark:border-zinc-800">
                <EscrowPaymentStatus order={order} onUpdate={fetchOrder} role={role} />
              </section>
            )}

          {/* Tarjeta de COMPRA GRUPAL (reemplaza al resumen del escrow individual
              NeroEscrow, que NO aplica a las órdenes de pool). Muestra el precio
              final y el reintegro on-chain de este comprador. */}
          {isGroupBuyOrder && (role === "buyer" || role === "seller") && (
            <section className="bg-white dark:bg-[#121212] p-4 sm:p-6 rounded-2xl border dark:border-zinc-800">
              <GroupBuySummary
                order={order}
                role={role}
                lockedUsd={groupBuyLockedUsd}
                refundUsd={groupBuyRefundUsd}
                unitPriceUsd={groupBuyUnitPriceUsd}
                units={groupBuyUnits}
                finalTotalUsd={groupBuyFinalTotalUsd}
              />
            </section>
          )}

        {/* Estado de espera de colateral (vendedor sin garantia suficiente) */}
        {order.status === "awaiting_collateral" && (
          <CollateralHoldCard order={order} role={role} onUpdate={fetchOrder} />
        )}

        {/* -- GARANTIA DEL VENDEDOR (colateral on-chain) --
            Widget de transparencia: muestra el monto congelado en el contrato
            inteligente con el enlace a la tx real en el explorador. El checkout
            promete "compra protegida por garantia en colateral" y linkea aca,
            asi que esta tarjeta es el respaldo verificable de esa promesa.
            Se oculta en estados en los que ya no tiene sentido (expired) y el
            componente mismo se oculta si no hubo lock real (bypass). */}
        {["pending_payment", "verifying_payment", "paid", "shipped", "reception_confirmed", "completed"].includes(
          order.status,
        ) && <CollateralGuaranteeCard order={order} role={role} />}

          {/* Pago cripto CERRADO: la operación ya se cerró (recepción confirmada,
              completada, cancelada o expirada). Mostramos un resumen final
              idéntico para ambas partes, sin textos de "en espera de fondeo" ni
              botones de pago. */}
          {isCryptoClosed && !isGroupBuyOrder && (role === "buyer" || role === "seller") && (
            <section className="bg-white dark:bg-[#121212] p-4 sm:p-6 rounded-2xl border dark:border-zinc-800">
              <EscrowClosedSummary order={order} role={role} totalUsdt={orderTotalUsdt} />
            </section>
          )}

        {/* REPORTAR PROBLEMA AL ADMIN (comprador o vendedor, cualquier estado activo).
            No cambia el estado ni el colateral: sólo envía un mensaje al admin, que
            lo revisa y resuelve manualmente (puede catalogarlo como disputa). */}
        {(role === "buyer" || role === "seller") &&
          !["completed", "cancelled", "expired"].includes(order.status) && (
          <section className="bg-white dark:bg-[#121212] p-4 sm:p-6 rounded-2xl border dark:border-zinc-800">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-rose-500/10 text-rose-500 rounded-xl shrink-0">
                <AlertCircle size={20} />
              </div>
              <div className="flex-1 min-w-0">
                <h4 className="text-sm font-black uppercase tracking-wide text-rose-600 dark:text-rose-400 mb-1">
                  ¿Tuviste un problema con esta orden?
                </h4>
                <p className="text-sm text-zinc-600 dark:text-zinc-300">
                  Contanos qué pasó y nuestro equipo lo revisará a la brevedad. Podés
                  reportar cualquier inconveniente con el pago, el envío o el producto.
                </p>
                <button
                  onClick={() => setShowReportIssue(true)}
                  className="mt-3 inline-flex items-center gap-2 bg-rose-500 hover:bg-rose-600 text-white px-4 py-2.5 rounded-xl text-sm font-bold transition-colors"
                >
                  <MessageSquare size={16} /> Reportar un problema
                </button>
              </div>
            </div>
          </section>
        )}

        {/* BANNER COMPRADOR: el vendedor reportó "pago no recibido" → subir comprobante */}
        {role === "buyer" &&
            order.dispute?.exists &&
            order.dispute.status === "open" &&
            String(order.dispute.raisedBy) === String(order.seller?._id) &&
            order.status === "verifying_payment" && (
            <section className="bg-amber-50 dark:bg-amber-950/30 border-2 border-amber-400/70 dark:border-amber-500/40 p-4 sm:p-6 rounded-2xl">
              <div className="flex items-start gap-3">
                <AlertCircle className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" size={22} />
                <div className="flex-1">
                  <h4 className="text-sm font-black uppercase tracking-wide text-amber-700 dark:text-amber-300 mb-1">
                    Tu pago no fue registrado
                  </h4>
                  <p className="text-sm text-amber-800 dark:text-amber-200/90">
                    El vendedor reportó que aún no recibió tu transferencia de la orden{" "}
                    <strong>#{String(order._id).slice(-6).toUpperCase()}</strong>. Si ya pagaste,
                    subí el comprobante para que podamos validar tu pago y se despache el pedido.
                  </p>
                  {order.paymentProof && (
                    <div className="mt-2 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                      <CheckCircle size={14} /> Comprobante ya cargado. Nuestro equipo lo revisará.
                    </div>
                  )}
                  <button
                    onClick={handleUploadProof}
                    disabled={loading}
                    className="mt-4 bg-amber-500 hover:bg-amber-600 text-white px-5 py-2.5 rounded-xl text-sm font-bold inline-flex items-center gap-2 disabled:opacity-60 transition-all"
                  >
                    <UploadCloud size={16} /> {order.paymentProof ? "Reemplazar comprobante" : "Subir comprobante"}
                  </button>
                </div>
              </div>
            </section>
        )}
        {/* VISTA VENDEDOR: el comprador adjuntó su comprobante ante tu reporte de "pago no recibido".
            Podés verlo/aclararlo para decidir si confirmás la recepción o seguís con el reclamo. */}
        {role === "seller" &&
            order.paymentProof &&
            order.dispute?.exists &&
            order.dispute.status === "open" &&
            String(order.dispute.raisedBy) === String(order.seller?._id) &&
            order.status === "verifying_payment" && (
            <section className="bg-white dark:bg-[#121212] p-4 sm:p-6 rounded-2xl border-2 border-zinc-200 dark:border-zinc-800">
              <div className="flex items-start gap-3">
                <div className="p-2.5 bg-indigo-500/10 text-indigo-500 rounded-xl shrink-0">
                  <FileText size={20} />
                </div>
                <div className="flex-1 min-w-0">
                  <h4 className="text-sm font-black uppercase tracking-wide text-indigo-600 dark:text-indigo-300 mb-1">
                    Comprobante del comprador
                  </h4>
                  <p className="text-sm text-zinc-600 dark:text-zinc-300">
                    El comprador adjuntó el comprobante de la orden{" "}
                    <strong>#{String(order._id).slice(-6).toUpperCase()}</strong> por tu reporte de
                    pago no recibido. Revisalo y verificá si te llegó la transferencia.
                  </p>
                  <a
                    href={order.paymentProof}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 inline-flex items-center gap-2 bg-indigo-500 hover:bg-indigo-600 text-white px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wide transition-colors"
                  >
                    <FileText size={14} /> Ver comprobante
                  </a>
                </div>
              </div>
            </section>
        )}
              {/* Gestion de cancelacion / garantia.
              - Comprador: el menú de "3 puntitos" (cancelar compra) ya está
                integrado en el encabezado de "Productos en esta orden". Acá solo
                mostramos la tarjeta cuando hay un reembolso en curso (pendiente de
                confirmación del reintegro).
              - Vendedor: siempre la tarjeta para solicitar la cancelación. */}
          {((order.status === "pending_payment" ||
            order.status === "verifying_payment" ||
            order.pendingRequest?.exists) &&
            (role === "seller" || order.pendingRequest?.exists)) && (
            <section className="bg-white dark:bg-[#121212] p-4 sm:p-6 rounded-2xl border dark:border-zinc-800">
              <CancelOrderAction
                order={order}
                role={role}
                onUpdate={() => fetchOrder()}
              />
            </section>
          )}

          {/* BANNER COMPRADOR: el comprador ya confirmó la recepción. La garantía
              (o el escrow) todavía NO se liberó: corre un período de seguridad
              (buffer) durante el cual puede reclamar. Lo cierra el admin. */}
          {role === "buyer" && order.status === "reception_confirmed" && (
                        <section className="p-4 sm:p-6 rounded-2xl border-2 border-emerald-500/30 bg-emerald-500/5">
              <div className="flex items-start gap-4">
                <div className="p-3 bg-white dark:bg-zinc-900 rounded-2xl shadow-sm shrink-0">
                  <ShieldCheck className="text-emerald-500" size={22} />
                </div>
                <div className="flex-1">
                  <h3 className="font-black uppercase tracking-tight dark:text-white text-base italic">
                    Recepción confirmada
                  </h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-300 mt-1 font-medium">
                    ¡Gracias por confirmar! Se activó el período de protección de tu
                    compra. La garantía del vendedor todavía <b>no</b> se liberó: si el
                    producto llegó dañado o equivocado, este es el momento de
                    reportarlo. Pasado el período de seguridad, un administrador
                    liberará los fondos al vendedor.
                  </p>
                  {order.releaseEligibleAt && (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-2">
                      Liberación estimada a partir de:{" "}
                      <b>
                        {new Date(order.releaseEligibleAt).toLocaleString("es-AR", {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </b>
                    </p>
                  )}
                </div>
              </div>
            </section>
          )}

                    <OrderInfoAccordion 
            order={order} 
            role={role === 'seller' ? 'seller' : 'buyer'}/>

                    {/* CASHBACK: el comprador aquí ve cuánto reintegro le generó esta
              compra al completarse. Solo si efectivamente acreditó un monto. */}
          {role === "buyer" &&
            order.status === "completed" &&
            (order.cashback?.earnedUsd || 0) > 0 && (
            <section className="bg-gradient-to-r from-emerald-50 to-teal-50 dark:from-emerald-950/30 dark:to-teal-950/30 p-4 sm:p-6 rounded-2xl border border-emerald-200 dark:border-emerald-900/40">
              <div className="flex items-start gap-4">
                <div className="p-3 bg-white dark:bg-zinc-900 rounded-xl shrink-0">
                  <Sparkles className="text-emerald-600" size={24} />
                </div>
                <div className="flex-1">
                  <h4 className="font-black uppercase italic dark:text-white text-sm flex items-center gap-2">
                    ¡Recibiste Cashback!
                  </h4>
                  <p className="text-sm text-zinc-600 dark:text-zinc-300 mt-1">
                    Por completar esta compra, te acreditamos{" "}
                    <b className="text-emerald-600 dark:text-emerald-400">
                    US$ {(order.cashback?.earnedUsd || 0).toFixed(2)}
                    </b>{" "}
                    de reintegro. El importe ya está disponible en tu billetera
                    de la plataforma y podés consultarlo en{" "}
                    <button
                      onClick={() => navigate("/billetera")}
                      className="text-[#3483fa] hover:underline font-semibold"
                    >
                      Mi Billetera
                    </button>
                    .
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* REFERIDO: si la orden nació referida (compraste por un enlace ?ref=),
              te acreditamos tu mitad del reward como reintegro. Card aparte del
              cashback, con identidad propia (violeta = referidos). */}
          {role === "buyer" &&
            order.status === "completed" &&
            order.referral?.referrer &&
            (order.referral?.buyerUsd || 0) > 0 && (
            <section className="bg-gradient-to-r from-violet-50 to-fuchsia-50 dark:from-violet-950/30 dark:to-fuchsia-950/30 p-4 sm:p-6 rounded-2xl border border-violet-200 dark:border-violet-900/40">
              <div className="flex items-start gap-4">
                <div className="p-3 bg-white dark:bg-zinc-900 rounded-xl shrink-0">
                  <Gift className="text-violet-600 dark:text-violet-400" size={24} />
                </div>
                <div className="flex-1">
                  <h4 className="font-black uppercase italic dark:text-white text-sm flex items-center gap-2">
                    ¡Reintegro por Referido!
                  </h4>
                  <p className="text-sm text-zinc-600 dark:text-zinc-300 mt-1">
                    Compraste por un enlace compartido, así que te acreditamos{" "}
                    <b className="text-violet-600 dark:text-violet-400">
                      US$ {(order.referral?.buyerUsd || 0).toFixed(2)}
                    </b>{" "}
                    de reintegro
                    {order.referral?.percent > 0 && (
                      <span className="text-zinc-500 dark:text-zinc-400">
                        {" "}({order.referral.percent}% del producto, repartido en partes iguales)
                      </span>
                    )}
                    . Ya está disponible en tu billetera y podés consultarlo en{" "}
                    <button
                      onClick={() => navigate("/billetera")}
                      className="text-[#3483fa] hover:underline font-semibold"
                    >
                      Mi Billetera
                    </button>
                    .
                  </p>
                </div>
              </div>
            </section>
          )}

                    {/* Sistema de calificaciones (ratings) */}
            <div ref={ratingsRef} className="scroll-mt-6">
            {justConfirmed && (
              <div className="mb-4 p-5 rounded-2xl border-2 border-emerald-500/30 bg-emerald-500/10 flex items-start gap-4">
                <div className="p-3 bg-white dark:bg-zinc-900 rounded-xl shrink-0">
                  <Sparkles className="text-emerald-500" size={22} />
                </div>
                <div className="flex-1">
                  <h4 className="font-black uppercase italic dark:text-white text-sm">
                    ¡Gracias por confirmar tu compra!
                  </h4>
                  <p className="text-sm text-zinc-600 dark:text-zinc-300 mt-1">
                    Tu pedido quedó <b className="text-emerald-600 dark:text-emerald-400">finalizado</b>.
                    Ahora podés calificar el producto y al vendedor para ayudar a
                    la comunidad a comprar con confianza.
                  </p>
                  <button
                    onClick={() => {
                      setJustConfirmed(false);
                      window.scrollBy({ top: 120, behavior: "smooth" });
                    }}
                    className="mt-3 text-xs flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl font-bold uppercase tracking-wide transition-colors"
                  >
                    <Star size={14} /> Empezar a calificar
                  </button>
                </div>
              </div>
            )}
            <OrderRatings order={order} role={role} />
          </div>



          {/* {order.shippingDetails?.trackingNumber && (
            <section className="bg-blue-50 dark:bg-blue-900/10 p-6 rounded-2xl border border-blue-200 dark:border-blue-800">
              <h3 className="font-bold text-blue-700 dark:text-blue-400 flex items-center gap-2">
                <Truck size={20} /> Seguimiento de envío
              </h3>
              <p className="mt-2 text-sm">
                El número de seguimiento es:{" "}
                <b>{order.shippingDetails.trackingNumber}</b>
              </p>
              <button className="mt-3 text-xs bg-blue-600 text-white px-4 py-2 rounded-lg">
                Rastrear paquete
              </button>
            </section>
          )} */}
        </div>

        {/* Columna Derecha: Resumen y Pago */}
        {/* <div className="space-y-6">
          <section className="bg-white dark:bg-[#121212] p-6 rounded-2xl border dark:border-zinc-800">
            <h3 className="font-bold mb-4">Resumen de pago</h3>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between text-gray-500">
                <span>Subtotal</span>
                <span>${order.productsAmount?.toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-gray-500">
                <span>Envío</span>
                <span>${order.shippingAmount?.toLocaleString()}</span>
              </div>
              <div className="flex justify-between font-bold text-lg border-t dark:border-zinc-800 pt-2">
                <span>Total</span>
                <span>${order.totalAmount?.toLocaleString()}</span>
              </div>
            </div>

            {order.status === "pending_payment" && (
              <button
                onClick={handleUploadProof}
                className="w-full mt-6 bg-[#3483fa] text-white py-3 rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-blue-600 transition-all"
              >
                <UploadCloud size={18} /> Subir Comprobante
              </button>
            )}

            {order.paymentProof && (
              <div className="mt-4 p-3 bg-green-50 dark:bg-green-900/10 border border-green-200 dark:border-green-900 rounded-lg text-xs text-green-700 dark:text-green-400 flex items-center gap-2">
                <FileText size={16} /> Comprobante enviado correctamente.
              </div>
            )}
          </section>


          <section className="bg-gray-50 dark:bg-zinc-900/50 p-6 rounded-2xl border dark:border-zinc-800">
            <h4 className="text-xs font-bold text-gray-400 uppercase mb-3">
              Dirección de Entrega
            </h4>
            <p className="text-sm">
              {order.shippingAddress.street} {order.shippingAddress.streetNumber}
              <br />
              {order.shippingAddress.city}, {order.shippingAddress.province}
            </p>
          </section>
                                </div> */}
      </div>

      {/* ──────────────────────────────────────────────────────────
          MODAL DE PAGO CRIPTO (Escrow) — reabrible desde el detalle.
          Se usa cuando la orden quedó en pending_payment sin fondeo (el
          comprador cerró el modal en el checkout, cambió de dispositivo, etc.).
          Al completarse el pago, onSuccess refresca la orden (pasa a "paid").
      ────────────────────────────────────────────────────────── */}
      {/* MODAL: reportar problema al admin */}
      {showReportIssue && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          onClick={() => !sendingIssue && setShowReportIssue(false)}
        >
          <div
            className="bg-white dark:bg-[#121212] w-full max-w-lg rounded-2xl border dark:border-zinc-800 shadow-2xl p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3 mb-4">
              <div className="p-2.5 bg-rose-500/10 text-rose-500 rounded-xl shrink-0">
                <AlertCircle size={20} />
              </div>
              <div>
                <h3 className="font-black uppercase tracking-tight dark:text-white italic">
                  Reportar un problema
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Orden #{String(order._id).slice(-6).toUpperCase()}
                </p>
              </div>
            </div>
            <textarea
              value={issueMessage}
              onChange={(e) => setIssueMessage(e.target.value)}
              rows={6}
              maxLength={2000}
              placeholder="Describí el inconveniente con el mayor detalle posible (qué pasó, cuándo, qué esperabas)..."
              className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#1a1a1a] p-3 text-sm text-zinc-800 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-rose-500/40 resize-none"
            />
            <div className="flex items-center justify-between mt-2">
              <span className="text-[11px] text-zinc-400">{issueMessage.length}/2000</span>
            </div>
            <div className="flex gap-3 mt-4">
              <button
                onClick={() => {
                  if (sendingIssue) return;
                  setShowReportIssue(false);
                  setIssueMessage("");
                }}
                disabled={sendingIssue}
                className="flex-1 py-3 rounded-xl font-bold text-sm border border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors"
              >
                Cancelar
              </button>
              <button
                onClick={handleSendIssue}
                disabled={sendingIssue}
                className="flex-1 py-3 rounded-xl font-bold text-sm bg-rose-500 hover:bg-rose-600 text-white disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
              >
                {sendingIssue ? "Enviando..." : "Enviar al equipo"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showPayModal && order.payment?.method === "crypto" && (
        <CryptoPaymentModal
          order={{
            ...order,
            // El modal resuelve la wallet del vendedor desde sellerWallet.
            sellerWallet: order.seller?.walletAddress || order.sellerWallet,
          }}
                    getAccessToken={getAccessToken}
          // Desde el detalle NO descartamos la orden al cerrar: el comprador
          // puede reintentar el pago cuando quiera.
          autoRollbackOnClose={false}
          onClose={() => setShowPayModal(false)}
          onSuccess={() => {
            setShowPayModal(false);
            fetchOrder();
          }}
        />
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────
// TARJETA DE ESTADO DE PAGO CON CRIPTO (Escrow).
// Se muestra al comprador cuando la orden se pagó con criptomonedas.
// Reemplaza al PaymentAction (datos bancarios del vendedor), que NO
// aplica para pagos en cripto.
// ──────────────────────────────────────────────────────────────
function EscrowPaymentStatus({ order, onUpdate, onPayClick, role }) {
  const { getAccessToken } = usePrivy();
  const [checking, setChecking] = useState(false);
  const isDark = document.documentElement.classList.contains("dark");
  const isSeller = role === "seller";

    const payment = order.payment || {};

  // ── DATOS DINÁMICOS DE RED / TOKEN / CONTRATO ──
  // La orden puede pagarse en distintas redes y tokens (USDT, USDC, etc.). Todo
  // lo que mostramos sale de la orden; el explorador y el nombre de red salen
  // de chainConfig (para no asumir BSC cuando la orden fue en Base/Polygon).
  const chainId = Number(
    order.chainId ?? payment.chainId ?? order.onChain?.lockedChainId,
  );
  const tokenSymbol = order.tokenSymbol || payment.token || "USDT";
  const tokenAddress = order.tokenAddress || payment.tokenAddress || "";
  const escrowContract =
    order.escrowContract || payment.escrowContract || "";
  const networkName = chainLabel(chainId);
  const fundTxLink = txUrl(chainId, payment.fundTxHash);
  const escrowContractLink = addressUrl(chainId, escrowContract);
  const tokenAddressLink = addressUrl(chainId, tokenAddress);

  // El escrow está fondeado cuando el sub-estado de pago lo indica (on-chain
  // confirmado por el backend) o el status de la orden ya está pagado.
  const isFunded =
    payment.status === "funded" ||
    ["paid", "shipped", "completed"].includes(order.status);
  // Monto retenido: usamos lo que configuró el backend en el escrow.
  const totalUsdt =
    payment.amountUsdRetained ||
    (order.financials?.totalUsd || 0) + (order.financials?.shippingCostUsd || 0);

    // Lee on-chain el estado del escrow (GET /escrow-status) y refresca la orden
  // para traer el estado más reciente del fondeo.
  const checkFunding = async () => {
    setChecking(true);
    try {
      const token = await getAccessToken();
      const { data } = await axios.get(
        `${import.meta.env.VITE_SERVER_URL}/api/order/${order._id}/escrow-status`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (data.success) {
        // Refrescamos la orden para reflejar el estado on-chain del escrow.
        onUpdate();
      }
    } catch (err) {
      console.error(err);
      Swal.fire({
        icon: "error",
        title: "Error",
        text: err?.response?.data?.message || "No se pudo verificar el escrow.",
        confirmButtonColor: "#F26722",
        background: isDark ? "#121212" : "#ffffff",
        color: isDark ? "#f3f4f6" : "#1f2937",
      });
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="bg-[#F26722]/5 border-2 border-[#F26722] p-4 sm:p-6 rounded-2xl sm:rounded-[2.5rem] shadow-sm">
      <div className="flex items-center gap-3 mb-4">
        <div className="bg-[#F26722] p-2 rounded-xl text-white shadow-lg shadow-[#F26722]/20">
          <ShieldCheck size={20} />
        </div>
        <h3 className="font-black uppercase tracking-tight dark:text-white italic">
          Pago con Criptomonedas
        </h3>
      </div>

            <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-6 font-medium leading-relaxed">
        {isSeller
          ? "El comprador depositó el importe en el contrato inteligente de Mercado Nero: los fondos están bloqueados y liberados a tu favor cuando el comprador confirme la recepción. Podés verificar la transacción on-chain antes de despachar."
          : "Tus fondos quedaron retenidos en el contrato inteligente de Mercado Nero y se liberarán al vendedor recién cuando confirmes la recepción del pedido."}
      </p>

      <div className="bg-white dark:bg-[#252525] rounded-2xl p-5 border border-gray-100 dark:border-gray-800 mb-6">
        <h4 className="text-xs font-black uppercase text-center tracking-widest text-[#F26722] mb-4">
          Detalle de la operación
        </h4>
                <div className="space-y-2.5 sm:space-y-3 md:px-[25%]">
          <div className="flex justify-between items-center flex-col sm:flex-row">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">Red</span>
            <span className="text-sm font-medium dark:text-white">{networkName}</span>
          </div>
          <div className="flex justify-between items-center flex-col sm:flex-row">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">Token</span>
            <span className="text-sm font-medium dark:text-white">
              {tokenAddressLink ? (
                <a
                  href={tokenAddressLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[#3483fa] hover:underline"
                  title={`Ver el contrato de ${tokenSymbol} en el explorador`}
                >
                  {tokenSymbol}
                  <ExternalLink size={12} />
                </a>
              ) : (
                tokenSymbol
              )}
            </span>
          </div>
          <div className="flex justify-between items-center flex-col sm:flex-row">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">Monto retenido</span>
            <span className="text-sm font-mono font-bold text-[#F26722]">
              {totalUsdt > 0 ? totalUsdt.toFixed(2) : "—"} {tokenSymbol}
            </span>
          </div>
          <div className="flex justify-between items-center flex-col sm:flex-row">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">Contrato escrow</span>
            {escrowContract ? (
              <a
                href={escrowContractLink || undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sm font-mono text-[#3483fa] hover:underline truncate max-w-[160px]"
                title="Ver el contrato escrow en el explorador"
              >
                {shortenHash(escrowContract, 8, 4)}
                <ExternalLink size={12} />
              </a>
            ) : (
              <span className="text-sm font-mono text-gray-400">—</span>
            )}
          </div>
          <div className="flex justify-between items-center flex-col sm:flex-row">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">Estado del depósito</span>
            <span
              className={`text-sm font-bold ${
                isFunded
                  ? "text-emerald-500"
                  : "text-amber-500"
              }`}
            >
              {isFunded ? "✓ Fondeado" : "En espera de fondeo"}
            </span>
          </div>

          {/* HASH DE LA TRANSACCIÓN DE FONDEO (prueba on-chain del pago).
              Se muestra tanto al comprador como al vendedor. El link apunta al
              explorador de la RED de la orden (BscScan, BaseScan, PolygonScan,
              según chainId), no a uno fijo. */}
          {payment.fundTxHash && (
            <div className="flex justify-between items-center flex-col sm:flex-row">
              <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">
                Tx del fondeo
              </span>
              <a
                href={fundTxLink || undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sm font-mono font-bold text-[#3483fa] hover:underline"
                title="Ver la transacción del pago en el explorador"
              >
                {shortenHash(payment.fundTxHash)}
                <ExternalLink size={13} />
              </a>
            </div>
          )}
        </div>
      </div>

      {/* AVISO DE SEGURIDAD PARA EL VENDEDOR: prueba verificable de que el pago
          está retenido en el escrow, con acceso directo a la transacción. */}
      {isFunded && payment.fundTxHash && (
        <div className="mb-6 p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/40 flex items-start gap-3">
          <ShieldCheck className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" size={18} />
          <div className="text-xs text-emerald-700 dark:text-emerald-300 leading-relaxed">
                        <b className="block uppercase tracking-wide mb-0.5">Pago verificado on-chain</b>
            Los {totalUsdt > 0 ? totalUsdt.toFixed(2) : ""} {tokenSymbol} están
            bloqueados en el contrato inteligente. Podés verificar la transacción
            en la blockchain antes de despachar el pedido.
          </div>
        </div>
      )}

                        {!isFunded && !isSeller && (
        <div className="space-y-3">
          {/* BOTÓN PRINCIPAL: completar el pago. Reabre el modal de fondeo del
              escrow (idéntico al checkout) por si el comprador cerró el modal o
              no llegó a firmar la transacción. */}
          {onPayClick && (
            <button
              onClick={onPayClick}
              className="w-full group relative overflow-hidden py-3.5 sm:py-4 px-3 bg-[#F26722] hover:bg-[#d95514] text-white rounded-2xl font-black uppercase tracking-wide sm:tracking-widest text-[13px] sm:text-base transition-all hover:scale-[1.02] active:scale-95 flex items-center justify-center gap-2 whitespace-normal text-center leading-tight"
            >
                            <Wallet size={18} />
              Completar pago en {tokenSymbol}
            </button>
          )}

          {/* BOTÓN SECUNDARIO: verificar on-chain. Útil si el comprador ya firmó
              el fondeo pero la sincronización con el backend no se reflejó. */}
          <button
            onClick={checkFunding}
            disabled={checking}
            className="w-full group relative overflow-hidden py-3 px-3 bg-transparent border-2 border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 rounded-2xl font-bold uppercase tracking-wide sm:tracking-widest text-[11px] sm:text-xs transition-all hover:scale-[1.01] active:scale-95 disabled:opacity-50"
          >
            <div className="flex items-center justify-center gap-2 relative z-10">
              {checking ? (
                <>
                  <LoadingSpinner size="sm" />
                  Verificando...
                </>
              ) : (
                <>
                  <CheckCircle size={16} />
                  Ya pagué, verificar fondeo
                </>
              )}
            </div>
                    </button>
        </div>
      )}


    </div>
  );
}

// ──────────────────────────────────────────────────────────────
// RESUMEN DE COMPRA GRUPAL (Social Selling).
// Una vez cerrado el grupo, la orden es una orden individual más. Lo único
// que la distingue es el REINTEGRO on-chain: cada comprador congeló el precio
// de su tier al unirse (p. ej. 9) y el grupo terminó pagando el precio final
// (p. ej. 6). El contrato NeroGroupBuy devuelve la diferencia directo a la
// wallet del comprador al liberar (releaseMember). Acá mostramos ese detalle.
// ──────────────────────────────────────────────────────────────
function GroupBuySummary({ order, role, lockedUsd, refundUsd, unitPriceUsd, units, finalTotalUsd }) {
  const isSeller = role === "seller";
  const hasRefund = refundUsd > 0;
  const gb = order?.groupBuy || {};
  const refunded = gb.refunded === true;

  return (
    <div className="bg-violet-500/5 border-2 border-violet-500/60 p-4 sm:p-6 rounded-2xl sm:rounded-[2.5rem] shadow-sm">
      <div className="flex items-center gap-3 mb-4">
        <div className="bg-violet-600 p-2 rounded-xl text-white shadow-lg shadow-violet-600/20">
          <Star size={20} />
        </div>
        <div>
          <h3 className="font-black uppercase tracking-tight dark:text-white italic">
            Compra Grupal
          </h3>
          <p className="text-xs font-bold text-violet-600 dark:text-violet-400">
            Precio final del grupo aplicado
          </p>
        </div>
      </div>

      <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-6 font-medium leading-relaxed">
        {isSeller
          ? "Este pedido proviene de una compra grupal. El comprador pagó el precio final negociado por el grupo y se le reintegró automáticamente la diferencia de lo que había congelado al unirse."
          : hasRefund
            ? "Te uniste al grupo congelando el precio del tier vigente en ese momento. Al completarse el grupo, todos pagaron el precio final (más bajo) y el contrato te devolvió la diferencia directamente a tu billetera."
            : "Compraste al precio final del grupo. Este ya era el precio más bajo del grupo, así que no hubo reintegro."}
      </p>

      <div className="bg-white dark:bg-[#252525] rounded-2xl p-5 border border-gray-100 dark:border-gray-800">
        <h4 className="text-xs font-black uppercase text-center tracking-widest text-violet-600 dark:text-violet-400 mb-4">
          Detalle de la compra grupal
        </h4>
        <div className="space-y-2.5 sm:space-y-3 md:px-[20%]">
          <div className="flex justify-between items-center flex-col sm:flex-row">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">Precio final unitario</span>
            <span className="text-sm font-mono font-bold text-violet-600 dark:text-violet-400">
              US$ {unitPriceUsd > 0 ? unitPriceUsd.toFixed(2) : "—"}
            </span>
          </div>
          <div className="flex justify-between items-center flex-col sm:flex-row">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">Unidades</span>
            <span className="text-sm font-medium dark:text-white">{units}</span>
          </div>
          <div className="flex justify-between items-center flex-col sm:flex-row">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">Total pagado (final)</span>
            <span className="text-sm font-mono font-bold text-[#3483fa]">
              US$ {finalTotalUsd > 0 ? finalTotalUsd.toFixed(2) : "—"}
            </span>
          </div>
          {lockedUsd > 0 && (
            <div className="flex justify-between items-center flex-col sm:flex-row">
              <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">Congelado al unirse</span>
              <span className="text-sm font-mono font-medium dark:text-white">
                US$ {lockedUsd.toFixed(2)}
              </span>
            </div>
          )}
          {hasRefund && (
            <div className="flex justify-between items-center flex-col sm:flex-row border-t border-gray-100 dark:border-gray-800 pt-3">
              <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">Reintegro</span>
              <span className="text-sm font-mono font-black text-emerald-600 dark:text-emerald-400">
                + US$ {refundUsd.toFixed(2)}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Estado del reintegro on-chain (sólo para el comprador). */}
      {hasRefund && !isSeller && (
        <div
          className={`mt-4 p-4 rounded-2xl flex items-start gap-3 border ${
            refunded
              ? "bg-emerald-50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/40"
              : "bg-amber-50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900/40"
          }`}
        >
          <Wallet
            className={refunded ? "text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" : "text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"}
            size={18}
          />
          <div className={refunded ? "text-xs text-emerald-700 dark:text-emerald-300 leading-relaxed" : "text-xs text-amber-700 dark:text-amber-300 leading-relaxed"}>
            {refunded ? (
              <>
                <b className="block uppercase tracking-wide mb-0.5">Reintegro acreditado</b>
                El contrato te devolvió US$ {refundUsd.toFixed(2)} directamente a tu
                billetera al liberar tu porción. Podés verlo en tu wallet de USDT.
              </>
            ) : (
              <>
                <b className="block uppercase tracking-wide mb-0.5">Reintegro pendiente</b>
                Tu reintegro de US$ {refundUsd.toFixed(2)} se acreditará a tu
                billetera cuando se libere tu porción (al confirmar la recepción
                del pedido).
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────
// RESUMEN DE OPERACIÓN CRIPTO CERRADA.
// Se muestra cuando la orden ya no está activa (reception_confirmed,
// completed, cancelled o expired). En lugar de la tarjeta "en proceso"
// (que hablaba de fondos bloqueados y esperas de fondeo), mostramos un
// cierre claro: estado final, montos, hash on-chain y fechas relevantes.
// Es idéntica para comprador y vendedor, cambiando solo el mensaje.
// ──────────────────────────────────────────────────────────────
function EscrowClosedSummary({ order, role, totalUsdt }) {
  const payment = order.payment || {};
  const isSeller = role === "seller";

  // Datos dinámicos de red/token (la orden puede ser en Base, Polygon, BSC…).
  const chainId = Number(
    order.chainId ?? payment.chainId ?? order.onChain?.lockedChainId,
  );
  const tokenSymbol = order.tokenSymbol || payment.token || "USDT";
  const networkName = chainLabel(chainId);
  const fundTxLink = txUrl(chainId, payment.fundTxHash);
  const releaseTxLink = txUrl(chainId, payment.releaseTxHash);

  // Estados de cierre: verde para completado / recepción confirmada,
  // gris-rojo para cancelado / expirado.
  const isSuccess =
    order.status === "completed" || order.status === "reception_confirmed";
  const statusLabel =
    order.status === "completed"
      ? "Orden finalizada"
      : order.status === "reception_confirmed"
        ? "Recepción confirmada"
        : order.status === "cancelled"
          ? "Orden cancelada"
          : order.status === "expired"
            ? "Orden expirada"
            : "Operación cerrada";

  const message = isSuccess
    ? isSeller
        ? "La venta se completó correctamente. Los fondos retenidos en el escrow fueron liberados a tu favor (o están en el período de seguridad previo a la liberación)."
        : "La compra se completó correctamente. El importe retenido en el contrato será liberado una vez completado el período de protección."
    : order.status === "cancelled"
      ? "La orden fue cancelada. El importe retenido en el escrow fue devuelto al comprador."
      : "La orden expiró por no completarse el pago y no se retuvo ningún importe.";

  const fmtDate = (value) =>
    value
      ? new Date(value).toLocaleString("es-AR", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : null;

  const closedAt =
    order.completedAt || order.updatedAt || order.releaseEligibleAt || null;

  const accent = isSuccess ? "emerald" : "zinc";

  return (
    <div>
      <div className="flex items-center gap-3 mb-4">
        <div
          className={`p-2 rounded-xl text-white shadow-lg ${
            isSuccess
              ? "bg-emerald-500 shadow-emerald-500/20"
              : "bg-zinc-500 shadow-zinc-500/20"
          }`}
        >
          {isSuccess ? <CheckCircle size={20} /> : <AlertCircle size={20} />}
        </div>
        <div>
          <h3 className="font-black uppercase tracking-tight dark:text-white italic">
            Pago con Criptomonedas
          </h3>
          <p
            className={`text-xs font-bold ${
              isSuccess
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-zinc-500 dark:text-zinc-400"
            }`}
          >
            {statusLabel}
          </p>
        </div>
      </div>

      <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-6 font-medium leading-relaxed">
        {message}
      </p>

      <div className="bg-white dark:bg-[#252525] rounded-2xl p-5 border border-gray-100 dark:border-gray-800">
        <h4
          className={`text-xs font-black uppercase text-center tracking-widest mb-4 ${
            isSuccess
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-zinc-500 dark:text-zinc-400"
          }`}
        >
          Resumen de la operación
        </h4>
                <div className="space-y-2.5 sm:space-y-3 md:px-[25%]">
          <div className="flex justify-between items-center flex-col sm:flex-row">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">
              Red
            </span>
            <span className="text-sm font-medium dark:text-white">
              {networkName}
            </span>
          </div>

          <div className="flex justify-between items-center flex-col sm:flex-row">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">
              Token
            </span>
            <span className="text-sm font-medium dark:text-white">
              {tokenSymbol}
            </span>
          </div>

          <div className="flex justify-between items-center flex-col sm:flex-row">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">
              Monto
            </span>
            <span className="text-sm font-mono font-bold text-[#F26722]">
              {totalUsdt > 0 ? totalUsdt.toFixed(2) : "—"} {tokenSymbol}
            </span>
          </div>

          {payment.fundTxHash && (
            <div className="flex justify-between items-center flex-col sm:flex-row">
              <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">
                Tx del fondeo
              </span>
              <a
                href={fundTxLink || undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sm font-mono font-bold text-[#3483fa] hover:underline"
                title="Ver la transacción del pago en el explorador"
              >
                {shortenHash(payment.fundTxHash)}
                <ExternalLink size={13} />
              </a>
            </div>
          )}

          {payment.releaseTxHash && (
            <div className="flex justify-between items-center flex-col sm:flex-row">
              <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">
                Tx de liberación
              </span>
              <a
                href={releaseTxLink || undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sm font-mono font-bold text-[#3483fa] hover:underline"
                title="Ver la transacción de liberación en el explorador"
              >
                {shortenHash(payment.releaseTxHash)}
                <ExternalLink size={13} />
              </a>
            </div>
          )}

          {fmtDate(closedAt) && (
            <div className="flex justify-between items-center flex-col sm:flex-row">
              <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">
                Fecha
              </span>
              <span className="text-sm font-medium dark:text-white">
                {fmtDate(closedAt)}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
