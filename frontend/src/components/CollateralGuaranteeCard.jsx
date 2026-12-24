import React from "react";
import { ShieldCheck, ExternalLink, Unlock, ArrowUpRight } from "lucide-react";
import { txUrl, chainLabel, shortenHash } from "../Utils/chainConfig";

/**
 * CollateralGuaranteeCard
 * -----------------------
 * Widget "Garantía del vendedor (colateral on-chain)" para el detalle de la
 * orden. Le muestra al comprador (y al vendedor) que el vendedor tiene un monto
 * CONGELADO en el contrato inteligente como garantía de ESTA compra, con el
 * enlace a la transacción real en el explorador de la blockchain.
 *
 * Por qué existe: antes, el checkout decía "compra protegida por garantía en
 * colateral" y linkeaba acá, pero el detalle NO mostraba nada del colateral
 * → una promesa sin respaldo visible. Esto es una capa de transparencia: el
 * comprador puede VERIFICAR on-chain que el fondo existe.
 *
 * Se muestra SOLO si la orden tiene `collateralTxHash` (hubo lock real) y NO
 * es una orden con bypass (`financials.collateralBypassed === true`), porque
 * en ese caso el vendedor no depositó nada.
 *
 * Props:
 *   order  : la orden (usa financials, collateralTxHash/collateralChainId,
 *            releaseTxHash)
 *   role   : "buyer" | "seller"
 */
export default function CollateralGuaranteeCard({ order, role = "buyer" }) {
  if (!order) return null;

  const isBypassed = order.financials?.collateralBypassed === true;
  const txHash = order.collateralTxHash;
  // Sin lock on-chain real no hay nada que mostrar (bypass o orden que nunca
  // llegó a congelar garantía).
  if (isBypassed || !txHash) return null;

  const chainId = order.collateralChainId ?? order.chainId ?? order.payment?.chainId;
  const networkName = chainLabel(chainId);
  const lockLink = txUrl(chainId, txHash);

  // Monto congelado = lo mismo que se pidió al crear la orden (100% del total
  // + envío). Preferimos el campo de auditoría si existe y > 0; si no, lo
  // derivamos de financials (la misma fórmula que usa el backend al lockear).
  const amountUsd =
    Number(order.financials?.collateralAmountUsd) > 0
      ? Number(order.financials.collateralAmountUsd)
      : (Number(order.financials?.totalUsd) || 0) +
        (Number(order.financials?.shippingCostUsd) || 0);

  // ¿Ya se liberó la garantía? (hay releaseTxHash) → mostramos el segundo link.
  const releaseHash = order.releaseTxHash || order.payment?.releaseTxHash;
  const releaseLink = txUrl(chainId, releaseHash);
  const isReleased = Boolean(releaseHash);

  const isSeller = role === "seller";

  return (
    <section
      className={`p-5 md:p-6 rounded-2xl border ${
        isReleased
          ? "border-emerald-300/60 dark:border-emerald-800/60 bg-emerald-50/60 dark:bg-emerald-950/20"
          : "border-[#3483fa]/40 dark:border-[#3483fa]/30 bg-[#3483fa]/5"
      }`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`p-2.5 rounded-xl shrink-0 ${
            isReleased
              ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
              : "bg-[#3483fa]/15 text-[#3483fa]"
          }`}
        >
          {isReleased ? <Unlock size={20} /> : <ShieldCheck size={20} />}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h4 className="text-sm font-black uppercase tracking-wide text-zinc-800 dark:text-zinc-100">
              {isReleased
                ? "Garantía del vendedor (liberada)"
                : "Garantía del vendedor congelada on-chain"}
            </h4>
          </div>

          <p className="text-sm text-zinc-600 dark:text-zinc-300 mt-1">
            {isSeller
              ? isReleased
                ? `Tu garantía de US$ ${amountUsd.toFixed(2)} fue liberada al cerrarse la compra.`
                : `Tenés US$ ${amountUsd.toFixed(2)} congelados en el contrato como garantía de esta venta. Se liberan cuando el comprador confirme la recepción (tras el período de seguridad).`
              : "El vendedor tiene este monto bloqueado en un contrato inteligente como garantía de tu compra. No se libera hasta que confirmes que recibiste el producto."}
          </p>

          {/* Monto + red */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/70 dark:bg-black/30 border border-zinc-200 dark:border-zinc-700 text-xs font-bold text-zinc-800 dark:text-zinc-100">
              <ShieldCheck size={14} className="text-[#3483fa]" />
              US$ {amountUsd.toFixed(2)} {isReleased ? "liberados" : "en garantía"}
            </span>
            <span className="inline-flex items-center px-3 py-1.5 rounded-lg bg-white/70 dark:bg-black/30 border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-600 dark:text-zinc-300">
              Red: {networkName}
            </span>
          </div>

          {/* Links verificables on-chain */}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <a
              href={lockLink || undefined}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#3483fa] hover:underline"
              title="Ver la transacción del depósito de garantía en el explorador"
            >
              {shortenHash(txHash)}
              <ExternalLink size={12} />
            </a>

            {isReleased && releaseHash && (
              <a
                href={releaseLink || undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline"
                title="Ver la transacción de liberación en el explorador"
              >
                Liberación: {shortenHash(releaseHash)}
                <ExternalLink size={12} />
              </a>
            )}
          </div>

          {/* Explicación extra + transparencia (solo comprador, mientras no liberada) */}
          {!isSeller && !isReleased && (
            <p className="mt-3 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
              Podés corroborar estos datos en el explorador de la blockchain.
              Si el producto no llega o tiene algún problema, usaremos este fondo
              para reintegrarte tu dinero: tu compra está protegida.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
