/**
 * estimateMainnetDeployCost.mjs — estima el costo EN ETH del deploy de
 * NeroCollateral + NeroEscrow (+ allowToken + setDefaultToken) en Base mainnet.
 *
 * NO envía transacciones ni gasta gas: compila, hace estimateGas de cada paso y
 * multiplica por el gasPrice actual de la red. Sirve para decidir si la wallet
 * tiene saldo suficiente ANTES de deployar.
 *
 * Uso:
 *   node scripts/estimateMainnetDeployCost.mjs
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

const RPC = process.env.BASE_MAINNET_RPC || "https://mainnet.base.org";
const USDC = process.env.ESCROW_TOKEN_BASE_MAINNET || "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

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
    errors.forEach((e) => console.error(e.formattedMessage));
    process.exit(1);
  }
  const c = out.contracts[`${name}.sol`][name];
  return { abi: c.abi, bytecode: "0x" + c.evm.bytecode.object };
}

async function main() {
  const provider = new ethers.JsonRpcProvider(RPC, 8453, { staticNetwork: true });

  const PK = process.env.WALLET_PK || process.env.PRIVATE_KEY;
  const from = PK ? new ethers.Wallet(PK).address : undefined;

  const fee = await provider.getFeeData();
  // gasPrice puede venir null si la red solo da maxFeePerGas (EIP-1559).
  const gasPrice = fee.gasPrice || fee.maxFeePerGas;
  console.log("═══════════════════════════════════════════════════════════");
  console.log(" ESTIMACIÓN DE DEPLOY — BASE MAINNET (8453)");
  console.log("═══════════════════════════════════════════════════════════");
  console.log(" RPC        :", RPC);
  console.log(" from       :", from || "(sin WALLET_PK, solo estimación de gas puro)");
  console.log(" gasPrice   :", ethers.formatUnits(gasPrice, "gwei"), "gwei");
  if (fee.maxFeePerGas) console.log(" maxFeePerGas:", ethers.formatUnits(fee.maxFeePerGas, "gwei"), "gwei");
  if (from) {
    const bal = await provider.getBalance(from);
    console.log(" balance    :", ethers.formatEther(bal), "ETH");
  }
  console.log("");

  const usdcDecimals = 6;
  const amt = ethers.parseUnits("1", usdcDecimals); // monto dummy para estimateGas

  let totalGas = 0n;
  const rows = [];

  // ── NeroCollateral ──
  const col = compile("NeroCollateral");
  const colFactory = new ethers.ContractFactory(col.abi, col.bytecode, from ? new ethers.Wallet(PK, provider) : provider);
  const colDeployTx = await colFactory.getDeployTransaction();
  const colDeployGas = await provider.estimateGas({ ...colDeployTx, from: from || "0x0000000000000000000000000000000000000001" });
  totalGas += colDeployGas;
  rows.push(["NeroCollateral deploy", colDeployGas]);
  // allowToken + setDefaultToken: ~50k + ~30k (estimado por tipo de tx admin).
  // No podemos estimateGas sin el contrato desplegado, así que usamos una cota
  // conservadora basada en SSTORE de whitelist.
  totalGas += 50000n + 30000n;
  rows.push(["  allowToken (est.)", 50000n]);
  rows.push(["  setDefaultToken (est.)", 30000n]);

  // ── NeroEscrow ──
  const esc = compile("NeroEscrow");
  const escFactory = new ethers.ContractFactory(esc.abi, esc.bytecode, provider);
  const escDeployTx = await escFactory.getDeployTransaction();
  const escDeployGas = await provider.estimateGas({ ...escDeployTx, from: from || "0x0000000000000000000000000000000000000001" });
  totalGas += escDeployGas;
  rows.push(["NeroEscrow deploy", escDeployGas]);
  totalGas += 50000n;
  rows.push(["  allowToken (est.)", 50000n]);

  console.log(" Gas estimado por paso:");
  for (const [label, g] of rows) {
    console.log(`   ${label.padEnd(28)} ${g.toString().padStart(10)} gas`);
  }
  console.log("");
  const costWei = totalGas * gasPrice;
  console.log(" GAS TOTAL :", totalGas.toString());
  console.log(" COSTO     :", ethers.formatEther(costWei), "ETH");
  if (from) {
    const bal = await provider.getBalance(from);
    const ok = bal >= costWei;
    console.log(` ¿Alcanza?: ${ok ? "SÍ ✅" : "NO ❌"} (tenés ${ethers.formatEther(bal)} ETH)`);
    if (ok) {
      const left = bal - costWei;
      console.log(` Saldo luego del deploy: ~${ethers.formatEther(left)} ETH`);
    }
  }
  console.log("");
  console.log(" NOTA: el costo real fluctúa con el gasPrice de la red (Base es barata).");
  console.log(" Dejá margen extra para gas de locks/liberaciones de colateral + gas drip.");
}

main().catch((e) => {
  console.error("❌", e.shortMessage || e.message);
  process.exit(1);
});
