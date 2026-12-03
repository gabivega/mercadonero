// backend/src/models/AgentAccount.js
//
// ════════════════════════════════════════════════════════════════════════════
// AGENT ACCOUNT — cuenta para un AGENTE DE IA (no un humano, no un User)
// ────────────────────────────────────────────────────────────────────────────
// Por qué es un modelo SEPARADO y no un User:
//
//   1. Un User tiene `supabaseId`, `role`, `shop`, `bankAccounts`, todo el
//      ecosistema de "humano en Supabase". Un agente no tiene NADA de eso:
//      se autentica con una API key que NOSOTROS emitimos, no con un JWT de
//      Supabase. Mezclar los dos en la misma colección obliga a todo el
//      backend (attachUser, isAdmin, requireSellerOnboarding, panel admin,
//      contadores de tienda) a saber distinguirlos. Es una bomba de tiempo.
//
//   2. El bug crítico de `walletAddress` (§9 del AGENTS.md) fue un caso de
//      "la wallet de un usuario se heredó a otro". Si ponemos agentes en
//      `User`, un `sync` mal hecho podría llegar a hacer que un agente herede
//      la wallet de un humano. Modelo separado = riesgo cero de esa clase.
//
//   3. `verifyAgentAuth` y `verifyAuth` son caminos PARALELOS. `req.user` (JWT
//      Supabase) y `req.agent` (API key nuestra) son mutuamente exclusivos.
//      Los handlers que aceptan ambos chequean `req.user || req.agent` a mano.
//
// ════════════════════════════════════════════════════════════════════════════
// FLUJO DE VIDA (Fase A — registro y wallet; sin compra todavía)
//
//   1) POST /api/agents/register
//        → crea este doc con status="pending_verification", verification.code
//          = 6 dígitos + expiresAt + attempts, y un código de 6 dígitos.
//        → manda el código por mail al ownerEmail.
//
//   2) POST /api/agents/verify
//        → valida code (constante en tiempo con `crypto.timingSafeEqual`).
//        → hashea la API key con sha256 + salt, la guarda (apiKeyHash).
//        → crea una Crossmint SERVER wallet (signer del backend) y la guarda.
//        → status="active", verification=null.
//        → DEVUELVE la apiKey en claro UNA SOLA VEZ. Nunca más.
//
//   3) Uso normal: el agente manda `Authorization: Bearer nero_sk_...`,
//      `verifyAgentAuth` busca por `apiKeyHash` y setea `req.agent`.
//
//   4) "Cancelación": status="suspended" y el middleware lo rechaza.
//      (No hay recuperación de wallet — ver ADVERTENCIA abajo.)
//
// ════════════════════════════════════════════════════════════════════════════
// ⚠️ ADVERTENCIA DE CUSTODIA (leer ANTES de deployar a mainnet)
//
//   La wallet Crossmint de este agente es NON-CUSTODIAL de cara al agente,
//   pero CUSTODIAL de cara a NOSOTROS: el `CROSSMINT_SIGNER_SECRET` del .env
//   es el único firmante. Consecuencias:
//
//   a) Si el secret se filtra, un atacante firma con TODAS las wallets de
//      agentes. Es la llave maestra del sistema. Rotarlo = tirar a la basura
//      las wallets existentes.
//   b) Si el secret se PIERDE, esas wallets quedan inutilizables para siempre.
//      No hay recovery de usuario (a diferencia de user-wallet).
//   c) "Suspender" en Mongo NO devuelve los fondos: la wallet sigue existiendo
//      on-chain y con el secret se puede firmar. Lo que bloqueamos es la ruta
//      de Mercado Nero, nada más.
//   d) Para mainnet: una wallet por agente debería tener su PROPIO secret
//      (KMS-encrypted, no env-var), mínimo privilegio. Hoy usamos uno global
//      por simplicidad — el deploy a mainnet requiere el cambio.
//
//   Por eso este modelo está pensado para TESTNET (Base Sepolia). Para mainnet
//   hay que rediseñar el almacenamiento del secret ANTES de aceptar fondos
//   reales (ver AUDITORIA-ESTADO.md A9 y siguientes).
// ════════════════════════════════════════════════════════════════════════════

import mongoose from "mongoose";
const { Schema } = mongoose;

const agentAccountSchema = new Schema(
  {
    // ── IDENTIDAD ─────────────────────────────────────────────────────────
    // uuid estable del agente. Lo devolvemos en /register y lo usamos como
    // `owner` de la wallet Crossmint ("agentId:<uuid>") para que `getWallet`
    // en el server la resuelva sin depender del address.
    agentId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    // Nombre que el agente (o su dueño) le pone. Ej: "Claude Shopping Agent".
    displayName: {
      type: String,
      trim: true,
      maxlength: 120,
      default: "",
    },
    // ⚠️ NO es un DBUser. Es solo contacto operativo del agente (para mandarle
    // notificaciones, no para autenticarlo). Distinto de ownerEmail.
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    // Email del humano responsable. Es el destinatario del OTP y, en la
    // práctica, el que "autoriza" el registro al validar el código.
    // Si el agente tiene acceso a este inbox, es 100% autónomo.
    ownerEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    // ISO-2. En esta etapa aceptamos SOLO "AR" (validación en el controller).
    // Si un día se abre a LATAM, agregamos códigos sin tocar el modelo.
    country: {
      type: String,
      uppercase: true,
      trim: true,
      required: true,
      index: true, // indexado porque el filtro es obligatorio en runtime
    },
    // ── IDEMPOTENCIA ───────────────────────────────────────────────────────
    // Clave que el agente/cliente manda en /register para evitar duplicados
    // cuando reintenta por timeout de red. Si llega DOS VECES la misma key,
    // devolvemos el MISMO agentId en vez de crear otro. Sparse: es opcional.
    // ⚠️ Debe ser AUSENTE (no null) cuando no se manda, para no colisionar
    //    con el índice sparse (regla §7 del AGENTS.md).
    idempotencyKey: {
      type: String,
      // ⚠️ default: undefined → cuando no se manda, Mongoose NO lo guarda.
      // Con default: "" se guardaria "" y varios docs con "" colisionarian
      // en el indice unico sparse (solo DEBE haber uno sin key).
      default: undefined,
      index: true,
      sparse: true,
    },

    // ── AUTENTICACIÓN (API key) ───────────────────────────────────────────
    // Guardamos SOLO el hash. La API key en claro se devuelve UNA VEZ en
    // /verify. Si el agente la pierde, hay que re-emitirla (futuro reset).
    //
    // Formato de la key: `nero_sk_` + 32 bytes hex (64 chars) → 72 chars.
    // `apiKeyHash` = sha256(key + PEPPER). El pepper es un secreto del .env
    // (`AGENT_API_KEY_PEPPER`) para que un dump de la DB no sea suficiente
    // para crackear hashes (sha256 simple no tiene KDF, y como la key es
    // alta entropía no necesitamos bcrypt/argon — pero el pepper suma).
    apiKeyHash: {
      type: String,
      unique: true,
      sparse: true, // ⚠️ SPARSE: ver §7 del AGENTS.md (`supabaseId` nulo colisiona)
      index: true,
    },
    // `nero_sk_abc1...` — se muestra en el panel admin y en /me. NO sirve
    // para autenticar, es solo identificador.
    apiKeyPrefix: {
      type: String,
      trim: true,
      default: "",
    },
    // Fecha de emisión de la API key actual (auditoría).
    apiKeyIssuedAt: { type: Date },

    // ── ESTADO ────────────────────────────────────────────────────────────
    // "pending_verification": registrado, esperando OTP.
    // "active": verificado, puede operar.
    // "suspended": bloqueado a mano por un admin (o por límite de gasto).
    status: {
      type: String,
      enum: ["pending_verification", "active", "suspended"],
      default: "pending_verification",
      index: true,
    },
    // Motivo de la suspensión (para el panel admin).
    suspendedReason: { type: String, default: "" },
    suspendedAt: { type: Date },

    // ── VERIFICACIÓN (OTP por email) ──────────────────────────────────────
    // Se borra (null) al verificar con éxito.
    verification: {
      // ⚠️ CAMBIO 2026-12 (Fase A): el código ahora se guarda HASHEADO
      // (sha256 + AGENT_API_KEY_PEPPER), igual que la API key. Motivo: si
      // la DB se filtra, un atacante NO obtiene códigos válidos para
      // verificar agentes que no son suyos. Aunque la vida del código es
      // corta (15 min), el principio es no guardar secretos en claro.
      //
      // El campo `code` (en claro) se mantiene LEGACY por compatibilidad con
      // documentos creados ANTES de este cambio. Los docs nuevos usan SOLO
      // `codeHash` y el controller compara contra `codeHash`.
      codeHash: { type: String, default: "" },
      code: { type: String, default: "" }, // LEGACY (pre-hash). No usar en lógica nueva.
      expiresAt: { type: Date },
      // ⚠️ Compatibilidad: `attempts` (incrementa) vs `attemptsLeft` (decrementa).
      // `attemptsLeft` es el que usa el controller nuevo. Mantenemos ambos.
      attempts: { type: Number, default: 0 }, // LEGACY
      attemptsLeft: { type: Number, default: 5 },
      // `purpose` del OTP vigente (acciones de agente: "create_order" | "read_order").
      // El OTP de REGISTRO lo deja vacio; los OTP por accion (agentOtpService) lo usan
      // para que un codigo pedido para una accion NO sirva para otra.
      purpose: { type: String, default: "" },
      // Último intento de validación (para detección de brute-force).
      lastAttemptAt: { type: Date },
      // Último envío del código (throttle de reenvío + auditoría).
      lastSentAt: { type: Date },
    },


    // ── WALLET CROSSMINT ──────────────────────────────────────────────────
    // Se crea en `/verify`, NO en `/register`. Motivo: si creáramos la wallet
    // al registrarse y el OTP no se valida, el agente no existe para fines
    // prácticos pero Crossmint ya nos generó una wallet (cuota consumida +
    // doc huérfano). Mejor crear wallet solo cuando la verificación pasa.
    wallet: {
      address: {
        type: String,
        lowercase: true,
        trim: true,
        default: "",
      },
      chain: {
        type: String,
        default: "",
        // "base-sepolia" (staging) → el nombre que usa el SDK de Crossmint.
        // Cuando pase a mainnet será "base". Acá se guarda el string EXACTO.
      },
      // Locator que devuelve `wallet.addSigner(...)`. Per-wallet, sirve para
      // revocaciones futuras. Lo guardamos para no tener que pedirlo de nuevo.
      signerLocator: { type: String, default: "" },
      // Chain ID NUMÉRICO de la red (84532 en Base Sepolia). Necesario para
      // gas drip en Fase B (la cadena de gasDripService se identifica por
      // chainId, no por el nombre de Crossmint).
      chainId: { type: Number, default: null },
      // Cuándo se creó la wallet (auditoría).
      createdAt: { type: Date },
    },

    // ── LÍMITES (para fase B cuando haya compras) ─────────────────────────
    // En Fase A no se usan. Los dejamos definidos para que Phase B no tenga
    // que migrar documentos. Los defaults son conservadores.
    limits: {
      perTxUsd: { type: Number, default: 50 },
      perDayUsd: { type: Number, default: 200 },
      cumulativeUsd: { type: Number, default: 500 },
    },
    // Gastado hasta ahora (se actualiza en Fase B al firmar txs).
    spent: {
      todayUsd: { type: Number, default: 0 },
      todayDate: { type: String, default: "" }, // ISO date "YYYY-MM-DD"
      totalUsd: { type: Number, default: 0 },
    },

    // ── AUDITORÍA ─────────────────────────────────────────────────────────
    // Registro de eventos de la cuenta del agente (no de las compras, que
    // viven en `Order`). Cada entrada es { action, ip, ua, detail, at }.
    audit: [
      {
        action: { type: String, required: true },
        ip: { type: String, default: "" },
        ua: { type: String, default: "" },
        detail: { type: Schema.Types.Mixed },
        at: { type: Date, default: Date.now },
      },
    ],

    // Timestamp del último uso de la API (para detectar agentes zombis).
    lastActivityAt: { type: Date },
  },
  { timestamps: true },
);

// ── ÍNDICES ─────────────────────────────────────────────────────────────────
// 1) Buscar por hash de API key es LA consulta caliente (cada request).
//    El índice de `apiKeyHash` ya está declarado field-level (unique+sparse).
// 2) Rate-limit y auditoría de emails: cuántos agentes por email/ownerEmail.
agentAccountSchema.index({ email: 1, status: 1 });
agentAccountSchema.index({ ownerEmail: 1, createdAt: -1 });
// 3) TTL pragmático: los "pending_verification" que no se verifican en 24h
//    se consideran abandonados. NO usamos TTL index de Mongo (delete silencioso
//    es difícil de auditar). Un cron/script de limpieza puede hacerlo:
//    `AgentAccount.deleteMany({ status: "pending_verification", createdAt: { $lt: cutoff } })`.
//    Lo dejamos anotado acá porque es un pendiente de Fase A→B.

// ── MÉTODOS ESTÁTICOS ───────────────────────────────────────────────────────
/**
 * Devuelve los campos "públicos" del agente — los que puede ver el propio
 * agente en `/me` o el panel admin. NUNCA include `apiKeyHash` ni `verification`.
 * @param {object} doc - Documento o lean object de AgentAccount
 */
agentAccountSchema.statics.toPublicJSON = function (doc) {
  if (!doc) return null;
  const d = doc.toObject ? doc.toObject() : doc;
  return {
    agentId: d.agentId,
    displayName: d.displayName || "",
    email: d.email,
    ownerEmail: d.ownerEmail,
    country: d.country,
    status: d.status,
    apiKeyPrefix: d.apiKeyPrefix || "",
    apiKeyIssuedAt: d.apiKeyIssuedAt || null,
    wallet: {
      address: d.wallet?.address || "",
      chain: d.wallet?.chain || "",
      createdAt: d.wallet?.createdAt || null,
    },
    limits: d.limits || {},
    spent: d.spent || {},
    createdAt: d.createdAt,
    lastActivityAt: d.lastActivityAt || null,
  };
};

// ── MÉTODOS DE INSTANCIA (usados por agentAccountService) ──────────────────
// pushAudit: registra un evento en el array `audit`. Cap en 100 entradas para
// que un doc no crezca indefinidamente si alguien llama el endpoint en loop.
agentAccountSchema.methods.pushAudit = function (action, ctx = {}) {
  this.audit.push({
    action: String(action || "unknown").slice(0, 60),
    ip: String(ctx.ip || "").slice(0, 60),
    ua: String(ctx.ua || "").slice(0, 240),
    detail: ctx.detail == null ? "" : ctx.detail,
    at: new Date(),
  });
  if (this.audit.length > 100) this.audit = this.audit.slice(-100);
  this.lastActivityAt = new Date();
};

// canAttemptVerify: ¿está en ventana para intentar un OTP más?
agentAccountSchema.methods.canAttemptVerify = function () {
  return (
    this.status === "pending_verification" &&
    Boolean(this.verification?.codeHash) &&
    Boolean(this.verification?.expiresAt) &&
    this.verification.expiresAt > new Date() &&
    (this.verification?.attemptsLeft || 0) > 0
  );
};
export default mongoose.model("AgentAccount", agentAccountSchema);
