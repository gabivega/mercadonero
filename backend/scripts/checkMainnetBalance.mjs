/**
 * checkMainnetBalance.mjs — chequea el balance nativo (ETH) y USDC de una wallet
 * en Base mainnet. Sirve para verificar que la wallet admin del deploy esté
 * fondeada ANTES de correr deployContractsV2.mjs base.
 *
 * Uso:
 *   node scripts/checkMainnetBalance.mjs                 (usa WALLET_PK del .env)
 *   node scripts/checkMainnetBalance.mjs 0xABC...        (una address concreta)
 *
 * No hace transacciones: solo LEE. Seguro de correr en cualquier momento.
 */
import { ethers } from "ethers";
import dotenv from "dotenv";

dotenv.config();

const BASE_MAINNET_CHAIN_ID = 8453;
const BASE_MAINNET_RPC = process.env.BASE_MAINNET_RPC || "https://mainnet.base.org";
// USDC de Base mainnet (Circle, 6 decimales).
const USDC_BASE = process.env.ESCROW_TOKEN_BASE_MAINNET || "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
];

async function main() {
  const arg = (process.argv[2] || "").trim();

  let address = arg;
  if (!address) {
    const PK = process.env.WALLET_PK || process.env.PRIVATE_KEY;
    if (!PK) {
      console.error("❌ Pasá una address o seteá WALLET_PK en el .env.");
      process.exit(1);
    }
    address = new ethers.Wallet(PK).address;
  }
  if (!ethers.isAddress(address)) {
    console.error(`❌ Address inválida: ${address}`);
    process.exit(1);
  }

  const provider = new ethers.JsonRpcProvider(BASE_MAINNET_RPC, BASE_MAINNET_CHAIN_ID, {
    staticNetwork: true,
  });

  console.log("═══════════════════════════════════════════════════════════");
  console.log(" BALANCE EN BASE MAINNET (chainId 8453)");
  console.log("═══════════════════════════════════════════════════════════");
  console.log(" Wallet   :", address);
  console.log(" RPC      :", BASE_MAINNET_RPC);
  console.log("");

  try {
    const native = await provider.getBalance(address);
    console.log(` ETH nativo : ${ethers.formatEther(native)} ETH`);

    const usdc = new ethers.Contract(USDC_BASE, ERC20_ABI, provider);
    const [bal, dec] = await Promise.all([usdc.balanceOf(address), usdc.decimals()]);
    console.log(` USDC       : ${ethers.formatUnits(bal, dec)} USDC (${USDC_BASE})`);

    console.log("");
    if (native === 0n) {
      console.log(" ⚠️  Sin ETH nativo: NO se puede pagar el gas del deploy.");
      console.log("     Fondeá esta address con ETH en Base mainnet antes de desplegar.");
    } else {
      console.log(" ✅ Tiene ETH para gas.");
    }
  } catch (err) {
    console.error("❌ Error leyendo la red:", err.shortMessage || err.message);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("❌", e.shortMessage || e.message);
  process.exit(1);
});
