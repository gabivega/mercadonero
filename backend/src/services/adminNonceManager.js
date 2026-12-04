// backend/src/services/adminNonceManager.js
//
// ════════════════════════════════════════════════════════════════════════════
// ADMIN NONCE MANAGER — serializa y gestiona los nonces de la wallet admin
// (A9-nonce). Resuelve el choque `nonce too low` / `already used` que ocurre
// cuando DOS transacciones del backend se firman a la vez con la MISMA wallet
// (`WALLET_PK`): dos drips simultáneos, un drip + una liberación de escrow, etc.
//
// EL PROBLEMA (por qué existe este archivo)
// ──────────────────────────────────────────────────────────────────────────
// Hoy la wallet admin se usa desde 3 módulos, cada uno con su PROPIA instancia
// de `ethers.Wallet` cacheada por red:
//   · escrowServices.js      → releaseOrder / cancelOrder / settle / setFee…
//   · blockchainServices.js  → lock / release / cancel / dispute del colateral
//   · gasDripService.js      → sendTransaction de gas
// ethers v6, por defecto, pide el nonce "pending" al provider en cada tx
// (`AbstractSigner.populateTransaction` → `getNonce("pending")`). Si dos txs
// salen casi juntas, AMBAS leen el mismo nonce → la red rechaza la segunda con
// `nonce too low` / `already used`. La primera gana; la otra FALLA (no es un
// agujero de seguridad —falla cerrado— pero rompe la disponibilidad).
//
// LA SOLUCIÓN (simple y acotada, sin tocar contratos)
// ──────────────────────────────────────────────────────────────────────────
// Un único manager compartido por los 3 módulos, clave = la dirección del admin
// (es la MISMA private key en todas las redes, así que una sola cola serializa
// globalmente):
//   · `runExclusive(fn)`: un mutex (cola en memoria) → mientras una tx del admin
//     se firma/envía, las demás esperan. Es la pieza principal.
//   · `attachNonceManager(wallet)`: sobrescribe `wallet.getNonce` para devolver
//     un contador propio (sembrado desde la cadena y que avanza por cada tx), en
//     vez de leer "pending" en cada llamada. Con el mutex, dos txs NUNCA reciben
//     el mismo nonce.
//   · `resetNonceFromChain(...)`: ante un error de nonce (tx que no llegó a la
//     red), re-sembramos el contador para no quedar trabados.
//
// ⚠️ ¿POR QUÉ getNonce Y NO fillNonce?
// ethers v6 (6.16) NO expone el hook `signer.fillNonce` (era de la v5). El flujo
// real es: `sendTransaction → populateTransaction → this.getNonce("pending")`
// y, si `tx.nonce` es null, se usa ese valor. Al sobrescribir `getNonce` en la
// instancia del Wallet nos aseguramos de que el nonce que ethers va a usar salga
// de NUESTRO contador. (Y como `contract.metodo(...)` con un Wallet como signer
// también pasa por `sendTransaction`, esto cubre tanto `sendTransaction` directo
// como las llamadas a contrato.)
//
// ⚠️ ALCANCE Y LÍMITES
// ──────────────────────────────────────────────────────────────────────────
// · La cola es EN MEMORIA y por PROCESO. Con PM2 en modo `fork` (1 instancia,
//   como corre hoy) serializa todas las txs del admin del proceso. Si en el
//   futuro se corre en `cluster`/varias instancias, hay que moverla a un lock
//   distribuido (Mongo/Redis). Queda documentado para que no pase desapercibido.
// · `runExclusive` NO reintenta ni duplica txs: si una falla, el caller decide.
//   Sí re-siembra el nonce ante un error de nonce para el próximo intento.
// · Para un nonce explícito (blockTag distinto de "pending") se delega al
//   provider, así las LECTURAS de estado no consumen el contador.
// ════════════════════════════════════════════════════════════════════════════

import { ethers } from "ethers";

// Dirección admin (derivada de WALLET_PK). Puede ser null si no hay clave.
const PK = process.env.WALLET_PK || process.env.PRIVATE_KEY;
let ADMIN_ADDRESS = null;
if (PK) {
  try {
    ADMIN_ADDRESS = new ethers.Wallet(PK).address;
  } catch (_) {
    ADMIN_ADDRESS = null;
  }
}

// ── Estado por dirección (normalmente solo hay una: la del admin) ──
// nextNonce: próximo nonce a usar. null = no sembrado todavía.
// seeding:   promesa en curso para sembrar desde la cadena (evita carreras).
const state = new Map(); // addressLower → { nextNonce: number|null, seeding: Promise|null }

function getState(address) {
  const key = String(address || "").toLowerCase();
  if (!state.has(key)) state.set(key, { nextNonce: null, seeding: null });
  return state.get(key);
}

/**
 * COLA (mutex) en memoria. Encadena las tareas para que cada una corra
 * estrictamente después de la anterior. Es la pieza que garantiza que NUNCA
 * haya dos firmas del admin en vuelo dentro del proceso.
 */
let tail = Promise.resolve();
function runExclusive(task) {
  const run = tail.then(() => task());
  // `tail` nunca debe quedar rechazada (rompería la cadena para todas las
  // tareas siguientes): absorbemos el resultado para la cola.
  tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/**
 * Siembra el nonce desde la cadena si todavía no lo hicimos (o si se pidió
 * forzar). El nonce "pending" incluye txs ya enviadas pero no minadas, así que
 * es el punto de partida correcto.
 */
async function seedNonce(provider, address, force = false) {
  const st = getState(address);
  if (!force && st.nextNonce != null) return st.nextNonce;
  if (st.seeding) return st.seeding; // dos siembras concurrentes → una sola lectura

  st.seeding = (async () => {
    try {
      const onChain = await provider.getTransactionCount(address, "pending");
      const prev = st.nextNonce;
      // No retrocedemos: una tx en vuelo no reflejada todavía ya consumió su nonce.
      st.nextNonce = prev != null ? Math.max(prev, onChain) : onChain;
      return st.nextNonce;
    } finally {
      st.seeding = null;
    }
  })();
  return st.seeding;
}

/**
 * Re-lee el nonce desde la cadena y descarta el contador en memoria. Útil ante
 * un error de nonce (para que el próximo intento parta de un valor sano).
 */
export async function resetNonceFromChain(provider, address) {
  const st = getState(address);
  st.nextNonce = null;
  try {
    return await seedNonce(provider, address, true);
  } catch (_) {
    return null;
  }
}

/**
 * ¿El error parece ser un problema de nonce? Cubre los mensajes típicos de
 * ethers/nodos. Sirve para decidir si conviene re-sembrar el contador.
 */
export function isNonceError(error) {
  const msg = String(
    (error && (error.reason || error.shortMessage || error.message)) || "",
  ).toLowerCase();
  return (
    msg.includes("nonce too low") ||
    msg.includes("already known") ||
    msg.includes("already used") ||
    msg.includes("nonce has already been used") ||
    msg.includes("replacement transaction underpriced") ||
    msg.includes("nonce expired")
  );
}

/**
 * Adjunta a una `ethers.Wallet` el manejo de nonce del manager: sobrescribe
 * `getNonce` para devolver (y avanzar) el contador propio. Cada módulo la llama
 * una vez al crear su wallet admin.
 *
 * @param {ethers.Wallet} wallet
 * @returns {ethers.Wallet} el mismo wallet (con getNonce reemplazado)
 */
export function attachNonceManager(wallet) {
  if (!wallet || typeof wallet.getNonce !== "function" || !wallet.address) {
    return wallet;
  }
  const address = wallet.address;
  wallet.getNonce = async (blockTag) => {
    const provider = wallet.provider;
    if (!provider) {
      // Sin provider no podemos sembrar: devolvemos lo que tenga el contador o 0.
      const st = getState(address);
      return st.nextNonce != null ? st.nextNonce : 0;
    }
    // Respetamos un blockTag explícito distinto de "pending" (lecturas de estado).
    if (blockTag && blockTag !== "pending") {
      return provider.getTransactionCount(address, blockTag);
    }
    await seedNonce(provider, address, false);
    const st = getState(address);
    const nonce = st.nextNonce;
    st.nextNonce = nonce + 1;
    return nonce;
  };
  return wallet;
}

export { runExclusive, ADMIN_ADDRESS };
export default {
  runExclusive,
  resetNonceFromChain,
  isNonceError,
  attachNonceManager,
  ADMIN_ADDRESS,
};
