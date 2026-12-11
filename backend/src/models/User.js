import mongoose from "mongoose";
const { Schema } = mongoose;

/**
 * Esquema de Transacciones:
 * Para guardar un historial rápido en el perfil del usuario
 * sin tener que consultar la blockchain cada vez.
 */
const transactionSchema = new Schema({
  type: {
    type: String,
    enum: ["credit", "debit"],
    required: true,
  },
  amount: {
    type: Number,
    required: true,
  },
  status: {
    type: String,
    enum: ["pending", "completed", "failed"],
    default: "pending",
  },
  txHash: {
    type: String,
    trim: true,
  }, // Referencia al hash en BSCScan
  description: {
    type: String,
  }, // Ej: "Pago de producto #1234"
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

/**
 * Esquema de Wallet:
 * Manejado por Privy, pero sincronizado aquí para consultas rápidas.
 */
const walletSchema = new Schema({
  address: {
    type: String,
    lowercase: true,
    trim: true,
  },
  balance: {
    type: Number,
    default: 0,
  }, // Cache de balance en USDT o BNB
  transactions: [transactionSchema],
});

/**
 * Esquema de Usuario Principal
 */
const userSchema = new Schema(
  {
    name: {
      type: String,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    // ════════════════════════════════════════════════════════════════════
    // IDENTIDAD / AUTH
    // ────────────────────────────────────────────────────────────────────
        // Único identificador de auth: `supabaseId` (uuid `sub` del JWT).
    // El campo `privyDid` fue ELIMINADO junto con Privy: ningún usuario
    // dependía de él para loguearse (todos tienen `supabaseId`).
    // La vinculación de la cuenta también puede resolverse por `email`
    // (único), que es el fallback de `attachUser` y `sync-user`.
    // ════════════════════════════════════════════════════════════════════
        // ⚠️ IMPORTANTE sobre el índice único:
    // Usamos `unique + sparse`. `sparse` EXCLUYE del índice los documentos
    // donde el campo está AUSENTE (undefined). Por eso es CRÍTICO no persistir
    // `null` en este campo: debe quedar SIN SETEAR, nunca en null (null SÍ
    // colisionaría en el índice único).
    // NO agregar `index: true` acá: `unique` ya crea el índice; poner ambos
    // genera un índice duplicado.
    supabaseId: {
      type: String,
      unique: true,
      sparse: true,
    },
    // Rol de plataforma. El middleware `isAdmin` y el frontend se basarán en
    // esto en lugar del antiguo `ADMIN_PRIVY_ID`.
    role: {
      type: String,
      enum: ["user", "admin"],
      default: "user",
    },
    phone: {
      type: String,
    },
    // DNI / documento de identidad. Se usa como dato obligatorio de compra
    // (junto a firstName, lastName y phone) para marcar profileCompleted y
    // desbloquear el checkout. Se recopila en el onboarding de vendedor y en
    // el perfil (Profile.jsx). Sin declararlo acá, Mongoose descarta el campo
    // silenciosamente y nunca se persiste/lee.
    dni: {
      type: String,
      trim: true,
    },
    isSeller: {
      type: Boolean,
      default: false,
    },
    firstName: { type: String, default: "" },
    lastName: { type: String, default: "" },
    bio: { type: String, maxLength: 300, default: "" },
    role: {
      type: String,
      enum: ["user", "admin"],
      default: "user",
    },
    // ────────────────────────────────────────────────────────────────
    // ESTADO DE LA CUENTA (ciclo de vida / moderación de la cuenta)
    // ────────────────────────────────────────────────────────────────
    // Es ORTOGONAL al rol (`role`) y a los flags anti-abuso
    // (`accounting.restricted`). Representa si la CUENTA puede operar.
    //   - "active":       cuenta normal.
    //   - "suspended":    bloqueada por el admin (fraude, incumplimiento,
    //                     etc.). No puede loguearse/usar la API y sus
    //                     productos se ocultan del catálogo público.
    //   - "deactivated":  el propio usuario desactivó su cuenta (soft-delete
    //                     self-service). Mismos efectos que "suspended" en
    //                     visibilidad pública, pero iniciado por el user.
    //   - "deleted":      cuenta eliminada (soft-delete definitivo). Se
    //                     preserva el documento para no romper el historial
    //                     de órdenes/escrow. NO usar hard-delete (rompe
    //                     historial contable y colateral on-chain).
    // `attachUser` rechaza el acceso si el estado NO es "active"; el catálogo
    // y las vistas públicas ocultan los productos/perfiles de cuentas no
    // activas. Ver: getProducts, getProductById, getPublicUserProfile.
    accountStatus: {
      type: String,
      enum: ["active", "suspended", "deactivated", "deleted"],
      default: "active",
      index: true,
    },
    // Trazabilidad del último cambio de estado (quién y cuándo).
    accountStatusChangedAt: { type: Date, default: null },
    accountStatusChangedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    // Motivo (obligatorio al suspender desde el panel de admin).
    accountStatusReason: { type: String, trim: true, default: "" },
    avatar: { type: String, default: "" },
    username: {
      type: String,
      unique: true,
      trim: true,
      lowercase: true, // IMPORTANTE: Para que /store/Gabi y /store/gabi sean lo mismo
    },
        isVerified: {
      type: Boolean,
      default: false,
    },
    // ────────────────────────────────────────────────────────────────
    // NIVEL DE VERIFICACIÓN (badge visual — gamificación)
    // ────────────────────────────────────────────────────────────────
    // Hoy es SOLO prestigio visual: no desbloquea nada puertas adentro
    // (ni límites de carga, ni comisión, ni plazos). Las reglas de negocio se
    // definirán más adelante; por ahora el objetivo es que el badge EXISTA y
    // se pueda asignar a mano.
    //
    //   - "none": sin badge (default).
    //   - "blue": verificado azul.
    //   - "gold": verificado dorado (el más alto).
    //
    // ⚠️ RELACIÓN CON `isVerified`: se mantienen sincronizados. `isVerified`
    // queda como campo legacy booleano (muchos importadores lo escriben) y
    // SIEMPRE equivale a `verificationLevel !== "none"`. La fuente de verdad
    // es `verificationLevel`; el hook `pre("save")` de abajo mantiene el
    // booleano en espejo para no romper el código viejo.
    //
    // ⚠️ En el PRODUCTO no se copia el nivel: `Product.sellerIsVerified` es un
    // snapshot viejo que queda desactualizado al cambiar el vendedor. El nivel
    // del vendedor se resuelve en tiempo real en `getProducts` /
    // `getProductById` (`sellerVerificationLevel`) y la card lo prioriza.
    verificationLevel: {
      type: String,
      enum: ["none", "blue", "gold"],
      default: "none",
      index: true,
    },
    // Indica si el usuario completó sus datos básicos obligatorios de compra
    // (nombre, apellido, DNI y teléfono). Se usa para bloquear el checkout
    // hasta que complete el onboarding.
    profileCompleted: {
      type: Boolean,
      default: false,
    },
    rating: {
      type: Number,
      default: 0,
    },
    // DATOS BANCARIOS
    // models/User.js (o Profile.js)
    bankAccounts: [
      {
        bankName: { type: String, required: true },
        accountType: {
          type: String,
          // Coexisten dos convenciones: el perfil (BankAccountSection) guarda
          // "Caja de Ahorros"/"Cuenta Corriente", y el onboarding de vendedor
          // guarda "CBU"/"CVU" según la cantidad de dígitos. Se aceptan las
          // cuatro para tener una única fuente de verdad en bankAccounts.
          enum: ["Caja de Ahorros", "Cuenta Corriente", "CBU", "CVU"],
          default: "Caja de Ahorros",
        },
        holderName: { type: String, required: true }, // Titular
        cuitCuil: { type: String, required: true },
        // OJO: NO usar `unique: true` acá. Este campo vive dentro de un array
        // (bankAccounts); un `unique` en un campo de array crea un índice único
        // GLOBAL y hace que dos usuarios NO puedan repetir el mismo CBU/CVU,
        // rompiendo el guardado desde el perfil (E11000 duplicate key → 500
        // "Error al actualizar el perfil"). La unicidad, si hiciera falta, se
        // valida a nivel lógico por usuario, no con un índice.
        cbuCvu: { type: String, required: true },
        alias: { type: String, required: true },
        isDefault: { type: Boolean, default: false },
      },
    ],
    // Datos de Envío
    addresses: [
      {
        country: String,
        province: String,
        city: String,
        street: String,
        streetNumber: String,
        zipCode: String, // String para soportar formatos internacionales y ceros a la izquierda
        apartment: String,
        floor: String,
        isDefault: { type: Boolean, default: false },
        betweenStreets: { type: String, default: "" },
        references: { type: String, default: "" },
        addressType: {
          type: String,
          enum: ["home", "work", "other"],
          default: "home",
        },
      },
    ],

    // --- DATOS DE VENDEDOR (TIENDA) ---
    shop: {
      // `active`: el vendedor COMPLETÓ el onboarding (datos + cuenta bancaria).
      // Lo setea automáticamente el flujo de onboarding. Es requisito para
      // publicar, PERO por sí solo NO habilita la publicación: además la
      // tienda debe estar APROBADA por un admin (ver `approved`).
      active: { type: Boolean, default: false },
      // `approved`: la tienda fue APROBADA manualmente por un admin. En esta
      // etapa la publicación de productos de pago está sujeta a aprobación
      // manual. `active=true` + `approved=true` → puede publicar.
      // Solo un admin puede cambiarlo (PATCH /api/admin/users/:id/shop).
      approved: { type: Boolean, default: false },
      // Trazabilidad de la última revisión de la tienda por parte del admin.
      approvedAt: { type: Date, default: null },
      approvedBy: {
        type: Schema.Types.ObjectId,
        ref: "User",
        default: null,
      },
            // Motivo de rechazo/desactivación de la tienda (visible para el vendedor).
      approvalReason: { type: String, trim: true, default: "" },

      // ════════════════════════════════════════════════════════════════════
      // OVERRIDE DE COLATERAL AL CREAR LA ORDEN (por vendedor, default OFF)
      // ════════════════════════════════════════════════════════════════════
      // `bypassOnCreate`: cuando es `true`, al CREAR una orden por transferencia
      // bancaria NO se exige congelar el colateral del vendedor. La orden pasa
      // directo a `pending_payment` sin pasar por "awaiting_collateral" y sin
      // bloquear saldo on-chain.
      //
      // POR QUÉ EXISTE (decisión de negocio, no un bug):
      //   Con el flujo normal, un comprador puede generar una orden de, p.ej.,
      //   $3.000.000 ARS y el VENDEDOR queda obligado a depositar el colateral
      //   ANTES de que el comprador transfiera. Si el comprador nunca paga, el
      //   vendedor inmovilizó capital (o no pudo comprarlo a tiempo) por una
      //   venta que no existió. Este flag permite que el vendedor de confianza
      //   no dependa de tener el capital disponible en el segundo exacto en que
      //   alguien crea la orden.
      //
      // ⚠️ ALCANCE ESTRICTO — solo SALTEAR LA CARGA AL CREAR:
      //   - NO cambia lo que ve el COMPRADOR: el checkout y la orden se ven
      //     IDÉNTICOS a una orden con colateral. No se expone este flag.
      //   - NO desactiva la liberación: el código de release/cancel/dispute ya
      //     lee el lock on-chain y, si es 0, no reenvía la tx (no había nada
      //     que liberar). Se agregó un skip explícito en `createOrder` para no
      //     dejar `collateralChainId` "fantasma" en la orden.
      //   - El default es `false` (100% colateral exigido), igual que hoy. Solo
      //     se prende a mano sobre vendedores de confianza (ver
      //     `scripts/setCollateralBypass.mjs`).
      //
      // NO es un "white label": es un flag de operación por vendedor.
      collateral: {
        bypassOnCreate: { type: Boolean, default: false },
        // Trazabilidad de quién lo prendió/apagó y cuándo.
        updatedBy: {
          type: Schema.Types.ObjectId,
          ref: "User",
          default: null,
        },
        updatedAt: { type: Date, default: null },
      },

      name: { type: String, trim: true, default: "" },
      description: { type: String, maxLength: 500, default: "" },
      logo: { type: String, default: "" },
      banner: { type: String, default: "" },
      dispatchTime: {
        type: String,
        enum: ["24hs", "48hs", "72hs", "+72hs"],
        default: "24hs",
      },
      rating: { type: Number, default: 0 }, // Rating como vendedor
      totalSalesCount: { type: Number, default: 0 },

            // Ubicación de despacho (puede ser distinta a la personal)
      location: {
        city: { type: String, default: "" },
        province: { type: String, default: "" },
        // CP de despacho. Sin declararlo acá, Mongoose descarta el campo
        // silenciosamente (updateShop/onboarding lo guardaban pero se perdía).
        zipCode: { type: String, default: "" },
        // ─────────────────────────────────────────────────────────────
        // ORIGEN DE ZIPNOVA DE ESTE VENDEDOR (multiorigen)
        // ─────────────────────────────────────────────────────────────
        // Zipnova NO cotiza por par de CPs (origen→destino): cotiza contra un
        // `origin_id` registrado en el address book de NUESTRA cuenta.
        // Mientras no exista este ID, se usa el default global
        // (ZIPNOVA_ORIGIN_ID del .env), que corresponde al depósito propio.
        //
        // ⚠️ REGLA DE NEGOCIO: un vendedor de otra ciudad NO puede cotizar con
        // el origen de la tienda propia — el comprador pagaría un flete que no
        // corresponde (y el despacho real saldría de otro lado).
        // - Si el campo está vacío → se usa el origin del .env (caso de hoy:
        //   solo la tienda propia vende).
        // - Cuando entren vendedores de otras ciudades: crear el origen en el
        //   panel de Zipnova y cargar el ID acá. Si el seller NO tiene su
        //   origen y se quiere exigir, la compra falla con
        //   SELLER_SHIPPING_ORIGIN_MISSING (nunca cotizar desde uno ajeno).
        //
        // Ver scripts/setSellerZipnovaOrigin.mjs y la nota del AGENTS.md §7c-bis.
        zipnovaOriginId: { type: Number, default: null },
      },

      // ────────────────────────────────────────────────
      // PUNTOS DE RETIRO (sucursales/locales del vendedor)
      // El comprador puede elegir retirar el pedido en uno de estos
      // puntos SIN COSTO (no usa Zipnova).
      // NOTA: por ahora sin límite de cantidad. En el futuro se podrá
      // limitar a 1 punto para cuentas free.
      // ────────────────────────────────────────────────
      pickupLocations: [
        {
          name: { type: String, trim: true, required: true }, // Ej: "Sucursal Centro"
          // Dirección del punto
          street: { type: String, trim: true, default: "" },
          streetNumber: { type: String, trim: true, default: "" },
          city: { type: String, trim: true, default: "" },
          state: { type: String, trim: true, default: "" }, // provincia
          zipcode: { type: String, trim: true, default: "" },
          floor: { type: String, trim: true, default: "" },
          apartment: { type: String, trim: true, default: "" },
          betweenStreets: { type: String, default: "" },
          references: { type: String, default: "" },
          // Horarios de atención (texto libre). Ej: "Lun-Vie 9 a 18 hs"
          hours: { type: String, trim: true, default: "" },
          // Notas para el comprador. Ej: "Timbre 2B", "Preguntar por Juan"
          notes: { type: String, trim: true, default: "" },
          isDefault: { type: Boolean, default: false },
          active: { type: Boolean, default: true },
        },
      ],

      // Relaciones movidas adentro
      sales: [{ type: Schema.Types.ObjectId, ref: "Order" }],
      reviews: [
        {
          reviewer: { type: Schema.Types.ObjectId, ref: "User" },
          comment: String,
          rating: Number,
          date: { type: Date, default: Date.now },
        },
      ],

      // DATOS BANCARIOS (Array por si tiene más de uno, ej: CVU y CBU)
      bankAccounts: [
        {
          bankName: { type: String, required: true },
          accountNumber: String,
          cbu: { type: String, required: true }, // O CVU
          cuit: { type: String, required: true },
          // Razón Social. El onboarding de vendedor NO la recopila, así que
          // no es obligatoria para poder guardar la cuenta desde ese flujo.
          businessName: { type: String, default: "" },
          isDefault: { type: Boolean, default: true },
        },
      ],

      // Facturación
      taxCondition: {
        type: String,
        enum: [
          "Monotributista",
          "Responsable Inscripto",
          "Exento",
          "Consumidor Final",
        ],
        default: "Consumidor Final",
      },
      products: [{ type: Schema.Types.ObjectId, ref: "Product" }],
    },

    // Wallet Integrada
    // wallet: walletSchema,
    // Dirección EVM (0x + 40 hex). Normalizamos a MINÚSCULAS para que el
    // índice único `walletAddress_1` compare siempre el mismo string:
    // `saveWallet` guarda `.toLowerCase()`, y las address tipo checksum
    // (mayúsculas mezcladas) deben colisionar con su versión en minúsculas.
    // Sin esto, la misma wallet escrita en distinto "case" burlaría el índice
    // y permitiría dos cuentas con la misma billetera.
    walletAddress: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
    },

    // ────────────────────────────────────────────────
    // CASHBACK (acumulado en BD, sin tocar blockchain)
    // Reintegro al comprador = % del subtotal de productos (sin envío). La
    // plataforma cobra 3% de comisión y reintegra feePercent (default 2.5%).
    // ────────────────────────────────────────────────
    cashback: {
      balance: { type: Number, default: 0 },   // Saldo acumulado disponible (USD)
      earned: { type: Number, default: 0 },     // Total acumulado histórico (USD)
      spent: { type: Number, default: 0 },      // Total usado en compras (USD)
      withdrawn: { type: Number, default: 0 },  // Total retirado fuera de la plataforma (USD)
      // Saldo COMPROMETIDO en órdenes abiertas (reservado/bloqueado). No está
      // disponible para otras compras hasta que la orden se complete (se
      // consume) o se cancele/expire (se libera). Disponible = balance - reserved.
      reservedUsd: { type: Number, default: 0 },

      // Override por usuario: si se setea, anula la config global para ESTE user.
      // Puede servir para fidelizar usuarios de pago, dar un % distinto, etc.
      overrideEnabled: { type: Boolean, default: false },
      overrideFeePercent: { type: Number },     // % del subtotal de productos a reintegrar (si override)
      overrideMinWithdrawalUsd: { type: Number },

      // Historial opcional de movimientos de cashback (para auditoría/UI).
      // Se puede alimentar desde el cashbackService.
      transactions: [
        {
          type: {
            type: String,
            enum: ["earned", "spent", "withdrawn", "adjustment"],
            required: true,
          },
          amount: { type: Number, required: true },
          description: { type: String, default: "" },
          refType: { type: String, enum: ["order", "withdrawal", "admin", "checkout"], default: "order" },
          refId: { type: mongoose.Schema.Types.ObjectId },
          status: {
            type: String,
            enum: ["pending", "completed", "failed"],
            default: "completed",
          },
          createdAt: { type: Date, default: Date.now },
        },
      ],
    },

    // ────────────────────────────────────────────────
    // REFERIDOS (reintegros por compartir enlaces)
    // El reward de cada orden referida se reparte 75/25 (configurable en
    // ReferralConfig): 75% para quien compartió el enlace (este usuario como
    // referidor) y 25% para el comprador. Todo off-chain (BD), igual que el cashback.
    // ────────────────────────────────────────────────
    referral: {
      balance: { type: Number, default: 0 },   // Saldo acumulado disponible (USD) como referidor
      earned: { type: Number, default: 0 },     // Total ganado histórico (USD) como referidor
      spent: { type: Number, default: 0 },      // Total usado en compras (USD)
      withdrawn: { type: Number, default: 0 },  // Total retirado fuera de la plataforma (USD)
      // Saldo COMPROMETIDO (parte del comprador usada como recompensa) en
      // órdenes abiertas. No disponible hasta completar (consume) o
      // cancelar/expirar (libera). Disponible = saldo_buyer - reservedUsd.
      reservedUsd: { type: Number, default: 0 },

      // Historial de movimientos de referidos (para auditoría/UI).
      transactions: [
        {
          type: {
            type: String,
            enum: ["earned", "spent", "withdrawn", "adjustment"],
            required: true,
          },
          amount: { type: Number, required: true },
          description: { type: String, default: "" },
          refType: {
            type: String,
            enum: ["order", "withdrawal", "admin", "checkout"],
            default: "order",
          },
          refId: { type: mongoose.Schema.Types.ObjectId },
          // Orden asociada al movimiento de referido (si aplica). Permite
          // mostrar detalle (ej: qué producto generó la recompensa) sin depender
          // de `refId`, que puede apuntar a un retiro.
          orderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order", default: null },
          // Título del producto que originó la recompensa (snapshot al acreditar).
          productTitle: { type: String, default: "" },
                    // Rol del usuario en el movimiento: referidor (compartió el enlace)
          // o comprador (recibió su reintegro).
          role: { type: String, enum: ["referrer", "buyer", ""], default: "" },
          // Comprobante/hash de la transferencia para retiros MANUALES hechos
          // por el admin (B7 · A10). Es string (hash on-chain o referencia
          // bancaria) y sirve de IDEMPOTENCIA: una misma transferencia no se
          // puede registrar dos veces. `refId` es ObjectId, así que el hash NO
          // cabe ahí; por eso el campo dedicado.
          txHash: { type: String, default: undefined },
          status: {
            type: String,
            enum: ["pending", "completed", "failed"],
            default: "completed",
          },
          createdAt: { type: Date, default: Date.now },
        },
      ],
    },

    // ────────────────────────────────────────────────
    // ESTADO COMO REFERIDOR (acceso al programa de referidos)
    // Es una barrera de entrada: no cualquiera puede compartir enlaces y ganar.
    // El usuario debe SOLICITAR ser referidor (con su perfil ya completo) y un
    // admin lo aprueba manualmente. Así un comprador esporádico no puede
    // inscribirse solo en el programa ni auto-asignarse enlaces ?ref=.
    //   - "none":      nunca pidió ser referidor (estado por defecto).
    //   - "pending":   pidió acceso y espera aprobación del admin.
    //   - "approved":  habilitado para ver productos y compartir enlaces.
    //   - "rejected":  rechazado por el admin (puede volver a solicitar).
    // Ortogonal a `role` y `accountStatus`.
    // ────────────────────────────────────────────────
    referralStatus: {
      type: String,
      enum: ["none", "pending", "approved", "rejected"],
      default: "none",
      index: true,
    },
    // Trazabilidad del ciclo de vida de la solicitud de referidor.
    referralRequestedAt: { type: Date, default: null },
    referralReviewedAt: { type: Date, default: null },
    referralReviewedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    // Motivo opcional (sobre todo al rechazar) para mostrar al usuario.
    referralStatusReason: { type: String, trim: true, default: "" },

    // Quién refirió a este usuario (una sola vez, queda fijo). Sirve para
    // métricas de adquisición. El reward concreto se registra por orden en
    // el modelo Referral, no acá.
    referredBy: { type: Schema.Types.ObjectId, ref: "User", default: null },

    // Relaciones con otros modelos del Marketplace
    favorites: [{ type: Schema.Types.ObjectId, ref: "Product" }],
    purchases: [{ type: Schema.Types.ObjectId, ref: "Order" }],
    posts: [{ type: Schema.Types.ObjectId, ref: "Post" }],
    reviews: [{ type: Schema.Types.ObjectId, ref: "Review" }],

    // ────────────────────────────────────────────────
    // CONTADORES ANTI-ABUSO
    // Registran cuántas cancelaciones / reembolsos /
    // reclamos inició el usuario, para poder limitar y
    // penalizar usos abusivos del sistema.
    // ────────────────────────────────────────────────
    accounting: {
      // Como comprador
      cancellationsAsBuyer: { type: Number, default: 0 },
      refundsRequested: { type: Number, default: 0 },
      claimsOpened: { type: Number, default: 0 },
      returnsRequested: { type: Number, default: 0 },
      // Órdenes generadas por el comprador que expiraron sin pagar
      expiredOrdersAsBuyer: { type: Number, default: 0 },
      // Como vendedor
      cancellationsAsSeller: { type: Number, default: 0 },
      refundsPending: { type: Number, default: 0 }, // Reembolsos que el vendedor debe procesar
      // Órdenes que NO se concretan por falta de colateral del vendedor.
      // Alimentan el futuro sistema de reputación/cobertura y son insumo para
      // que el admin decida qué hacer (penalización o no).
      expiredCollateralHolds: { type: Number, default: 0 },        // venció el plazo sin depositar
      collateralRejectedBySeller: { type: Number, default: 0 },    // el vendedor rechazó la orden
      collateralHoldCancelledByBuyer: { type: Number, default: 0 }, // el comprador canceló la espera
      // Totales de órdenes (para cálculo de % de abuso)
      completedPurchases: { type: Number, default: 0 },
      completedSales: { type: Number, default: 0 },
      // Flags de restricción (se activan si se supera el umbral de abuso)
      restricted: { type: Boolean, default: false },
      restrictionReason: { type: String, default: "" },
    },
  },
  {
    // Crea automáticamente los campos createdAt y updatedAt
    timestamps: true,
  },
);

// Los índices de `email` y `supabaseId` los crea Mongoose automáticamente
// vía `unique: true` + `sparse: true` (uno por campo).
// ⚠️ NO declararlos también acá: duplicaría índices ("Duplicate schema index").

// ════════════════════════════════════════════════════════════════════════════
// SINCRONIZACIÓN isVerified ⇄ verificationLevel
// ════════════════════════════════════════════════════════════════════════════
// `verificationLevel` es la fuente de verdad del badge. `isVerified` se
// conserva en espejo (true ⇔ nivel ≠ "none") por compatibilidad con:
//   · importadores (`sellerIsVerified: user?.isVerified || false`)
//   · pantallas viejas que leen el booleano
// Se resuelve en `pre("save")` para que cualquier escritura (script, admin,
// importador) mantenga los dos campos coherentes sin depender de que cada
// llamador se acuerde de tocar ambos.
//
// ⚠️ `updateMany`/`findByIdAndUpdate` NO disparan este hook. Si algún día se
// cambia el nivel con una de esas operaciones, hay que setear `isVerified` a
// mano en el mismo update (o usar `save()`).
userSchema.pre("save", function syncVerificationFields() {
  const level = this.verificationLevel || "none";
  // Booleano → nivel PRIMERO (para escrituras viejas que solo setean isVerified).
  // Si alguien marca isVerified=true sin nivel, sube a "blue" (nunca a gold:
  // el dorado es explícito por script).
  // ⚠️ Este paso va ANTES de recalcular el booleano: si no, la línea siguiente
  // lo pisaría con `false` y el `isVerified=true` legacy se perdería.
  if (this.isVerified === true && level === "none") {
    this.verificationLevel = "blue";
  } else {
    // Nivel → booleano (fuente de verdad). Se recalcula SIEMPRE para que no
    // quede un `isVerified: true` colgado cuando el nivel es "none".
    this.isVerified = level !== "none";
  }
  // No llamamos next(): Mongoose moderno trata la ausencia de `next` como
  // hook síncrono y continúa solo. Declarar `next` y no llamarlo (o llamarlo
  // sin que exista) rompe el save con "next is not a function".
});

const User = mongoose.model("User", userSchema);

export default User;
