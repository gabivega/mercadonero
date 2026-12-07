// backend/src/services/agentWalletService.js
//
// ════════════════════════════════════════════════════════════════════════════
// SERVICIO: AGENT WALLET (Crossmint server-side)
// ────────────────────────────────────────────────────────────────────────────
// Envuelve `@crossmint/wallets-sdk` para crear y firmar wallets de AGENTES.
// Diferencia clave con `frontend/src/Utils/crossmintWallet.js`:
//
//   · El humano firma con passkey/email en el browser → device signer.
//   · El agente firma con el SERVER SIGNER del backend → el secret vive acá.
//
// Esta diferencia es la que permite "autonomía real": el agente no necesita
// un browser ni un click. Pero también es la que concentra el riesgo: el
// `CROSSMINT_SIGNER_SECRET` es la llave maestra de TODAS las wallets de
// agentes creadas por este servicio (ver advertencia en AgentAccount.js).
//
// ALCANCE FASE A:
//   · `createAgentWallet(agentId)`     → crea la wallet al verificar.
//   · `getAgentWallet(agentId)`        → resolve (para /me y Fase B).
//   · `signWithAgent(agentId, req)`    → Fase B (compra). Acá ya está listo,
//                                        no se usa todavía.
//
// NO TOCA DB. NO LEE req. Es puro: recibe parámetros, devuelve datos o error.
// Eso lo hace testeable y reusable.
// ════════════════════════════════════════════════════════════════════════════

import { createCrossmint, CrossmintWallets } from "@crossmint/wallets-sdk";

// ── CONFIG ─────────────────────────────────────────────────────────────────
// ⚠️ Se LEE DENTRO de las funciones, no al importar el módulo. Motivo:
//     `process.env` puede no estar cargado todavía cuando este service se
//     importa (dotenv se ejecuta en `index.js`, pero en scripts/tests podemos
//     importar el service ANTES). Si leyéramos al import, un script llamaría
//     a createAgentWallet y nos diría "falta la key" aunque el .env sí la
//     tiene. Leemos dentro para evitar ese falso negativo.
const getEnv = () => ({
  apiKey: String(process.env.CROSSMINT_SERVER_SIDE_API_KEY || "").trim(),
  signerSecret: String(process.env.CROSSMINT_SIGNER_SECRET || "").trim(),
});

// Nombre de la red para el SDK de Crossmint. Debe ser el string que Crossmint
// espera ("base-sepolia", "base", ...), no un chainId. Deriva de NETWORK_ENV:
//   NETWORK_ENV="mainnet" → "base" (8453)
//   NETWORK_ENV="testnet" → "base-sepolia" (84532, default)
// Lo usan las wallets de agentes (Fase A/B) para crear/firmar en la red activa.
const AGENT_IS_MAINNET =
  String(process.env.NETWORK_ENV || "testnet").trim().toLowerCase() === "mainnet";
const DEFAULT_CHAIN_NAME = AGENT_IS_MAINNET ? "base" : "base-sepolia";
// Chain ID numérico correspondiente (para drip de gas en Fase B).
const DEFAULT_CHAIN_ID = AGENT_IS_MAINNET ? 8453 : 84532;

// ── CLIENTE (lazy, cacheado) ───────────────────────────────────────────────
// `createCrossmint` devuelve un objeto NUEVO cada vez, así que lo creamos UNA
// vez y reusamos. `CrossmintWallets.from` también.
let _wallets = null;

function getWalletsClient() {
  if (_wallets) return _wallets;

  const { apiKey, signerSecret } = getEnv();

  if (!apiKey) {
    throw new Error(
      "CROSSMINT_SERVER_SIDE_API_KEY no está configurada. Necesitás una " +
        "server-side key (sk_staging_...) del Crossmint Console para crear " +
        "wallets de agentes.",
    );
  }
  if (!signerSecret) {
    throw new Error(
      "CROSSMINT_SIGNER_SECRET no está configurado. Sin él no podemos firmar " +
        "transacciones de agentes (server signer). Generá un secreto de 32 " +
        "bytes con `node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"`.",
    );
  }

  const crossmint = createCrossmint({ apiKey });
  _wallets = CrossmintWallets.from(crossmint);
  return _wallets;
}

// ── OPERACIONES ────────────────────────────────────────────────────────────

/**
 * Alias determinístico para recuperar la wallet sin guardar el address.
 *
 * ⚠️ El prefijo `evm:` es REQUERIDO por Crossmint para `getWallet`: la doc
 * dice literalmente `wallets.getWallet("evm:alias:my-server-wallet")`.
 * Sin el prefijo `evm:` la recuperación falla silenciosamente (o con un error
 * de "wallet not found").
 *
 * Definimos el alias como `agent-<agentId>` (sin caracteres especiales ni
 * `:` adentro, porque `:` es el separador del formato locator de Crossmint).
 */
function aliasFor(agentId) {
  return `agent-${String(agentId).replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

/** Locator completo que espera `getWallet`. */
function locatorFor(agentId) {
  return `evm:alias:${aliasFor(agentId)}`;
}

/**
 * Crea una wallet Crossmint "server agent wallet" para un agente.
 *
 * ⚠️ ES EL PATRÓN DE LA DOC OFICIAL "Server Agent Wallets":
 *     https://docs.crossmint.com/agents/payment-methods/stablecoin-wallets/server-agent-wallets.md
 *
 *     - La wallet NO tiene "user" ni "owner" (es backend-only, autónoma).
 *     - `recoveryMethods` es OBLIGATORIO en `createWallet`. En este modelo
 *       el "recovery" es el PROPIO server signer (`type: "server"`), porque
 *       no hay usuario humano a quién delegar la recuperación. Es lo que la
 *       doc llama "This flow does not have the user as a fallback".
 *     - `alias` permite recuperar la wallet después sin guardar el address
 *       (con `getWallet("evm:alias:<alias>")`).
 *
 * ⚠️ NO hay paso de "addSigner + OTP" (eso es sólo para user-authorized
 *    wallets): en este flujo el server signer es el ROOT.
 *
 * ⚠️ IDEMPOTENTE por `alias`: si ya existe una wallet con ese alias,
 *    Crossmint devuelve la MISMA. Un reintento de /verify NO crea wallets
 *    huérfanas.
 *
 * @param {string} agentId  uuid estable del agente (AgentAccount.agentId)
 * @returns {Promise<{success:boolean, wallet?:{address,chain,chainId,signerLocator,alias,createdAt}, error?:string}>}
 */
export async function createAgentWallet(agentId) {
  if (!agentId || typeof agentId !== "string") {
    return { success: false, error: "agentId requerido (string no vacío)." };
  }

  let wallets;
  try {
    wallets = getWalletsClient();
  } catch (error) {
    return { success: false, error: error.message };
  }

  const { signerSecret } = getEnv();
  const alias = aliasFor(agentId);

  try {
    console.log(
      `[AgentWallet] Creando wallet server-agent para agentId=${agentId} ` +
        `(chain=${DEFAULT_CHAIN_NAME}, alias=${alias})...`,
    );

    // ⚠️ `recoveryMethods: [{ type: "server", secret }]` ES EL CORAZÓN del
    //    server agent wallet. Sin esto, Crossmint rechaza con
    //    `wallet:signer-invalid` / "A recovery method is required".
    const wallet = await wallets.createWallet({
      chain: DEFAULT_CHAIN_NAME,
      recoveryMethods: [
        { type: "server", secret: signerSecret },
      ],
      alias,
    });

    const address = wallet?.address;
    if (!address) {
      return {
        success: false,
        error:
          "Crossmint devolvió una wallet sin address (respuesta inesperada del SDK).",
      };
    }

    console.log(
      `[AgentWallet] ✓ Wallet creada: ${address} (agentId=${agentId}, alias=${alias})`,
    );

    return {
      success: true,
      wallet: {
        address: String(address).toLowerCase(),
        chain: DEFAULT_CHAIN_NAME,
        chainId: DEFAULT_CHAIN_ID,
        // El locator de Crossmint para el server signer es `server:<address>`.
        // Lo guardamos por auditoría, pero NO es necesario para firmar: el
        // SDK lo deriva del secret cuando hace `useSigner({ type: "server" })`.
        signerLocator: "",
        alias,
        createdAt: new Date(),
      },
    };
  } catch (error) {
    console.error(
      `[AgentWallet] Error creando wallet para agentId=${agentId}:`,
      error?.message || error,
    );
    return {
      success: false,
      error: error?.message || "Error inesperado creando wallet.",
    };
  }
}

/**
 * Recupera una wallet Crossmint existente a partir del agentId.
 *
 * Se usa para /me y para Fase B (antes de firmar). Devuelve null si no existe
 * (no lanza).
 *
 * @param {string} agentId
 * @returns {Promise<object|null>}  wallet del SDK, o null
 */
export async function getAgentWallet(agentId) {
  if (!agentId) return null;

  let wallets;
  try {
    wallets = getWalletsClient();
  } catch (error) {
    console.error("[AgentWallet] getAgentWallet: cliente no disponible:", error.message);
    return null;
  }

  try {
    // ⚠️ El locator que espera `getWallet` es `evm:alias:<alias>`, NO
    //    `agentId:<id>` (formato viejo de la doc de user wallets).
    const wallet = await wallets.getWallet(locatorFor(agentId), {
      chain: DEFAULT_CHAIN_NAME,
    });
    return wallet || null;
  } catch (error) {
    // "not found" es un caso normal de negocio. Solo logueamos como warning.
    console.warn(
      `[AgentWallet] getAgentWallet(${agentId}): no se pudo resolver:`,
      error?.message || error,
    );
    return null;
  }
}

/**
 * Firma una transacción con la wallet del agente, usando el SERVER SIGNER.
 * Fase B (compra) — ya está preparado pero NO se llama todavía.
 *
 * El flujo real (Fase B) será:
 *   1) `const wallet = await getAgentWallet(agentId)`
 *   2) `const sent = await signWithAgent(agentId, { to, data, value })`
 *   3) el caller hace `POST /api/order/:id/notify-payment { txHash: sent.txHash }`
 *
 * @param {string} agentId
 * @param {object} tx        { to, data, value? }
 * @returns {Promise<{success:boolean, txHash?:string, error?:string}>}
 */
export async function signWithAgent(agentId, tx) {
  if (!agentId) return { success: false, error: "agentId requerido." };
  if (!tx || !tx.to) return { success: false, error: "tx.to requerido." };

  const wallet = await getAgentWallet(agentId);
  if (!wallet) {
    return {
      success: false,
      error: `No se encontró wallet Crossmint para el agente ${agentId}.`,
    };
  }

  try {
    await wallet.useSigner({ type: "server", secret: getEnv().signerSecret });

    const valueBig = tx.value != null ? BigInt(String(tx.value)) : undefined;
    const sent = await wallet.sendTransaction({
      to: tx.to,
      data: tx.data || "0x",
      value: valueBig,
    });

    return {
      success: true,
      txHash: sent?.hash || sent?.transactionHash || "",
    };
  } catch (error) {
    console.error(
      `[AgentWallet] signWithAgent(${agentId}) error:`,
      error?.message || error,
    );
    return {
      success: false,
      error: error?.message || "Error firmando la transacción.",
    };
  }
}

// ── INFO DE CONFIG (para /me, panel admin, health check) ───────────────────

/**
 * Devuelve la config NO SECRETA del servicio (para exponer en /me y en el
 * panel admin: qué red está activa, si el SDK está configurado).
 *
 * NUNCA devuelve SERVER_API_KEY ni SIGNER_SECRET.
 */
export function getAgentWalletConfigInfo() {
  const { apiKey, signerSecret } = getEnv();
  return {
    chain: DEFAULT_CHAIN_NAME,
    chainId: DEFAULT_CHAIN_ID,
    configured: Boolean(apiKey && signerSecret),
    // Solo un booleano "hay o no hay" — no exponemos ni el prefijo del key,
    // para no dar pistas a un atacante.
  };
}

export const AGENT_CHAIN_NAME = DEFAULT_CHAIN_NAME;
export const AGENT_CHAIN_ID = DEFAULT_CHAIN_ID;
