/**
 * DEPLOY v3 — NeroEscrow + NeroCollateral corregidos (auditoría C2/C3/C4).
 *
 * Por qué existe este script en lugar de los viejos:
 *   - `deployCollateral.js` estaba hardcodeado a BSC Testnet y escribía una
 *     variable (`CONTRACT_ADDRESS`) que el backend ya no lee.
 *   - `deployEscrow.mjs` no habilitaba nada en la whitelist, así que el escrow
 *     nuevo quedaba sin tokens y ningún pago pasaba.
 * Este script hace las dos cosas, multichain, y deja los contratos LISTOS PARA
 * USAR (token habilitado + defaultToken seteado), no sólo desplegados.
 *
 * Salida:
 *   - Imprime las addresses para copiar al .env
 *   - Las escribe en .env.local-deploy (NO toca .env, para no pisar prod)
 *
 * Uso:
 *   node scripts/deployContractsV2.mjs              (default: polygonAmoy)
 *   node scripts/deployContractsV2.mjs baseSepolia
 *   node scripts/deployContractsV2.mjs polygonAmoy
 *
 * Requiere WALLET_PK en el .env con saldo nativo (POL/ETH) en la red destino.
 */
import solc from "solc";
import { ethers } from "ethers";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

// Token de pago por red (mismos valores que usa el backend en config/chains.js).
const TOKENS = {
  polygonAmoy: {
    address: process.env.ESCROW_TOKEN_POLYGON || "0x14196F08a4Fa0B66B7331bC40dd6bCd8A1dEeA9F",
    symbol: "USDXM",
  },
    baseSepolia: {
    address: process.env.ESCROW_TOKEN_BASE || "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    symbol: "USDC",
  },
  // ── MAINNET ──────────────────────────────────────────────────────────────
  // Base mainnet: USDC nativo de Base (Circle). 6 decimales. Es el mismo token
  // que se usa para pagos Y para colateral. Se permite override por env
  // (ESCROW_TOKEN_BASE_MAINNET) pero el default es el USDC oficial de Base.
  base: {
    address: process.env.ESCROW_TOKEN_BASE_MAINNET || "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    symbol: "USDC",
  },
};

const NETWORKS = {
  polygonAmoy: {
    chainId: 80002,
    rpc: process.env.POLYGON_AMOY_RPC || "https://polygon-amoy-bor-rpc.publicnode.com",
    explorer: "https://amoy.polygonscan.com",
    nativeSymbol: "POL",
    env: {
      escrow: "ESCROW_CONTRACT_POLYGON",
      collateral: "COLLATERAL_CONTRACT_POLYGON",
    },
  },
    baseSepolia: {
    chainId: 84532,
    rpc: process.env.BASE_SEPOLIA_RPC || "https://sepolia.base.org",
    explorer: "https://sepolia.basescan.org",
    nativeSymbol: "ETH",
    env: {
      escrow: "ESCROW_CONTRACT_BASE",
      collateral: "COLLATERAL_CONTRACT_BASE",
    },
  },
  // ── MAINNET ──────────────────────────────────────────────────────────────
  // Base mainnet (chainId 8453). Escribe en las MISMAS variables que Base
  // testnet (ESCROW_CONTRACT_BASE / COLLATERAL_CONTRACT_BASE) A PROPÓSITO: el
  // .env se cambia de testnet→mainnet de una, no conviven ambas (el backend lee
  // esas variables para la red "base" según NETWORK_ENV). El archivo
  // `.env.deploy-base` deja la huella con fecha y admin.
  // RPC: overridear con BASE_MAINNET_RPC (recomendado nodo propio).
  base: {
    chainId: 8453,
    rpc: process.env.BASE_MAINNET_RPC || "https://mainnet.base.org",
    explorer: "https://basescan.org",
    nativeSymbol: "ETH",
    env: {
      escrow: "ESCROW_CONTRACT_BASE",
      collateral: "COLLATERAL_CONTRACT_BASE",
    },
  },
};

const arg = (process.argv[2] || "polygonAmoy").trim();
const netKey = NETWORKS[arg] ? arg : Object.keys(NETWORKS).find((k) => String(NETWORKS[k].chainId) === arg);
if (!netKey || !NETWORKS[netKey]) {
  console.error(`❌ Red desconocida: "${arg}". Opciones: ${Object.keys(NETWORKS).join(", ")}`);
  process.exit(1);
}
const NET = NETWORKS[netKey];
const TOKEN = TOKENS[netKey];

const PK = process.env.WALLET_PK || process.env.PRIVATE_KEY;
if (!PK) {
  console.error("❌ Falta WALLET_PK (o PRIVATE_KEY) en el .env.");
  process.exit(1);
}

// ─── Compilar ────────────────────────────────────────────────────────────────
function compile(name) {
  const source = fs.readFileSync(path.join(rootDir, "contracts", `${name}.sol`), "utf8");
  const out = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: "Solidity",
        sources: { [`${name}.sol`]: { content: source } },
        settings: {
          optimizer: { enabled: true, runs: 200 },
          outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
        },
      }),
    ),
  );
  const errors = (out.errors || []).filter((e) => e.severity === "error");
  if (errors.length) {
    console.error(`❌ ${name} no compiló:`);
    errors.forEach((e) => console.error("   ", e.formattedMessage));
    process.exit(1);
  }
  const c = out.contracts[`${name}.sol`][name];
  return { abi: c.abi, bytecode: "0x" + c.evm.bytecode.object };
}

// ─── Deploy ──────────────────────────────────────────────────────────────────
async function main() {
  console.log(`\n🌐 Red: ${netKey} (chainId ${NET.chainId})`);
  console.log(`   RPC   : ${NET.rpc}`);
  console.log(`   Token : ${TOKEN.symbol} ${TOKEN.address}`);

  const provider = new ethers.JsonRpcProvider(NET.rpc, NET.chainId, { staticNetwork: true });
  const wallet = new ethers.Wallet(PK, provider);

  const bal = await provider.getBalance(wallet.address);
  console.log(`\n👛 Deployer/admin: ${wallet.address}`);
  console.log(`   Balance: ${ethers.formatEther(bal)} ${NET.nativeSymbol}`);
  if (bal === 0n) {
    console.error(`❌ Sin ${NET.nativeSymbol} para pagar gas. Fondeá la wallet en ${netKey}.`);
    process.exit(1);
  }

  // Comprobación del token: si la address está vacía o no tiene código, el
  // allowToken revierte DESPUÉS de haber pagado el deploy. Mejor fallar antes.
  const tokenCode = await provider.getCode(TOKEN.address).catch(() => "0x");
  if (tokenCode === "0x") {
    console.error(
      `❌ No hay contrato de token en ${TOKEN.address} (${TOKEN.symbol}) de ${netKey}.\n` +
        `   Revisá que la address sea correcta antes de seguir.`,
    );
    process.exit(1);
  }
  console.log(`   Token verificado: hay código en esa address ✅`);

  const results = {};

  // ─── 1. NeroCollateral ────────────────────────────────────────────────────
  console.log("\n━━━ 1/2  NeroCollateral ━━━");
  const col = compile("NeroCollateral");
  const colFactory = new ethers.ContractFactory(col.abi, col.bytecode, wallet);
  console.log("   Desplegando...");
  const colContract = await colFactory.deploy();
  await colContract.waitForDeployment();
  const colAddr = await colContract.getAddress();
  console.log(`   ✔ Colateral en: ${colAddr}`);

  // Token del colateral: el mismo de pago de la red (hoy son consistentes).
  console.log(`   Habilitando token: ${TOKEN.symbol}...`);
  let tx = await colContract.allowToken(TOKEN.address);
  await tx.wait();
  console.log("   ✔ Token habilitado en la whitelist");

  console.log("   Seteando como defaultToken...");
  tx = await colContract.setDefaultToken(TOKEN.address);
  await tx.wait();
  console.log("   ✔ defaultToken configurado");

  // Verificación post-configuración: leer on-chain lo que quedó.
  const allowed = await colContract.isAllowedToken(TOKEN.address);
  const defTok = await colContract.defaultToken();
  console.log(`   ↳ isAllowedToken = ${allowed} | defaultToken = ${defTok}`);
  if (!allowed || defTok.toLowerCase() !== TOKEN.address.toLowerCase()) {
    console.error("   ❌ La configuración del colateral no quedó como se esperaba.");
  }
  results.collateral = colAddr;

  // ─── 2. NeroEscrow ────────────────────────────────────────────────────────
  console.log("\n━━━ 2/2  NeroEscrow ━━━");
  const esc = compile("NeroEscrow");
  const escFactory = new ethers.ContractFactory(esc.abi, esc.bytecode, wallet);
  console.log("   Desplegando...");
  const escContract = await escFactory.deploy();
  await escContract.waitForDeployment();
  const escAddr = await escContract.getAddress();
  console.log(`   ✔ Escrow en: ${escAddr}`);

  console.log(`   Habilitando token: ${TOKEN.symbol}...`);
  tx = await escContract.allowToken(TOKEN.address);
  await tx.wait();
  const escAllowed = await escContract.isAllowedToken(TOKEN.address);
  console.log(`   ✔ Token habilitado (isAllowedToken = ${escAllowed})`);
  if (!escAllowed) {
    console.error("   ❌ El escrow NO quedó con el token habilitado: no aceptará pagos.");
  }
  results.escrow = escAddr;

  // ─── Guardar ABIs junto al contrato (los lee el backend) ──────────────────
  fs.writeFileSync(
    path.join(rootDir, "contracts", "NeroCollateralABI.json"),
    JSON.stringify(col.abi, null, 2),
    "utf8",
  );
  fs.writeFileSync(
    path.join(rootDir, "contracts", "NeroEscrowABI.json"),
    JSON.stringify(esc.abi, null, 2),
    "utf8",
  );
  console.log("\n✅ ABIs actualizados en contracts/");

  // ─── Escribir variables para el .env (sin tocar el .env real) ─────────────
  const envLines = [
    `# Deploy ${netKey} — ${new Date().toISOString()}`,
    `# Admin de ambos contratos: ${wallet.address}`,
    `${NET.env.escrow} = "${escAddr}"`,
    `${NET.env.collateral} = "${colAddr}"`,
  ];
  const outFile = path.join(rootDir, `.env.deploy-${netKey}`);
  fs.writeFileSync(outFile, envLines.join("\n") + "\n", "utf8");

  console.log("\n════════════════ RESUMEN ════════════════");
  console.log(`Red        : ${netKey} (${NET.chainId})`);
  console.log(`Admin      : ${wallet.address}`);
  console.log(`Collateral : ${colAddr}`);
  console.log(`Escrow     : ${escAddr}`);
  console.log(`Token      : ${TOKEN.symbol} ${TOKEN.address} (habilitado en ambos)`);
  console.log(`\nExplorer   : ${NET.explorer}/address/${colAddr}`);
  console.log(`             ${NET.explorer}/address/${escAddr}`);
  console.log(`\nVariables para el .env del servidor (archivo ${path.basename(outFile)}):`);
  envLines.forEach((l) => console.log("   " + l));
  console.log("\n⚠️  Faltan: apuntar WALLET_PK del server a esta wallet (es el admin),");
  console.log("   y actualizar las addresses hardcodeadas del frontend.");
}

main().catch((err) => {
  console.error("\n❌ Error:", err.shortMessage || err.message);
  process.exit(1);
});
