import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  Ban,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Globe2,
  HandCoins,
  PackageCheck,
  ShieldCheck,
  Sparkles,
  Truck,
  XCircle,
} from "lucide-react";
import { applyPageSeo, SITE_ORIGIN } from "../Utils/seo";
import {
  AFILIADOS_COMPARISON,
  AFILIADOS_FAQ,
  AFILIADOS_LINKS,
  AFILIADOS_WHY,
} from "../data/afiliadosContent";

// ─────────────────────────────────────────────────────────────────────────────
// /dropshipping-en-argentina — landing SEO/educativa.
//
// Objetivo: capturar la búsqueda "dropshipping argentina" (volumen real,
// dificultad baja) y redirigirla a la landing de afiliados, que es el
// producto real que tenemos. No prometemos dropshipping: explicamos qué es,
// cuáles son sus riesgos REALES en Argentina y por qué el modelo de afiliado
// de Mercado Nero es una alternativa más segura.
//
// ⚠️ El texto de la comparativa y el FAQ vive en src/data/afiliadosContent.js
//    (fuente única, compartida con /afiliados y con el prerender del backend).
//    No duplicar copy acá salvo el del bloque "qué es dropshipping".
// ─────────────────────────────────────────────────────────────────────────────

const DROPSHIPPING_FAQ = [
  {
    question: "¿Qué es el dropshipping?",
    answer:
      "Es un modelo de comercio electrónico en el que el vendedor (vos) vende un producto sin tenerlo en stock: cuando entra una orden, le pasa el pedido a un proveedor que lo despacha directo al comprador. Vos te quedas con la diferencia entre el precio de venta y el costo del proveedor.",
  },
  {
    question: "¿Existen plataformas confiables de dropshipping en Argentina?",
    answer:
      "Hay cursos, tiendas y proveedores, pero no hay un marketplace consolidado con garantía real para el comprador ni para el vendedor. La razón principal es que en el dropshipping clásico nadie responde cuando el proveedor falla: no hay custodia del pago ni garantía económica bloqueada. Mercado Nero ataca justo ese punto: el vendedor tiene un colateral bloqueado en blockchain que cubre el 100% de la compra.",
  },
  {
    question: "¿Se puede hacer dropshipping sin dinero?",
    answer:
      "En el dropshipping clásico si: no pagás stock por adelantado. Pero despues si tenes costos (anuncios, herramienta, tiempo) y el riesgo de estafado por el proveedor corre por tu cuenta. El programa de afiliados de Mercado Nero tiene la misma ventaja de arrancar con US$0 y agrega la proteccion que a vos te falta como vendedor: esa parte la cubre el vendedor.",
  },
  {
    question: "¿Dropshipping o afiliado: cambia la ganancia?",
    answer:
      "Si, cambia. En el dropshipping clasico ganas el margen libre (precio de venta menos costo del proveedor) y te quedas con el riesgo y la responsabilidad. Como afiliado ganas una comision fija por venta y no tenes ninguno de esos riesgos. No hay una opcion mejor en abstracto: depende de cuanta plata y responsabilidad quieras asumir.",
  },
  {
    question: "¿Por qué Mercado Nero puede prometer una proteccion que un dropshipping no?",
    answer:
      "Porque el vendedor tiene una garantia (colateral) bloqueada en un contrato inteligente que cubre el 100% de la compra, y el pago se libera recien cuando el comprador confirma la recepcion. Si algo falla, un moderador revisa el caso y el colateral queda retenido hasta resolverlo. En un dropshipping clasico, esa proteccion no existe.",
  },
];

const FAQ_ICONS = [CircleHelp, ShieldCheck, HandCoins, PackageCheck, AlertTriangle];

export default function DropshippingArgentina() {
  const [openFaq, setOpenFaq] = useState(0);

  useEffect(() => {
    applyPageSeo({
      title: "Dropshipping en Argentina: qué es y cómo empezar sin riesgo | Mercado Nero",
      description:
        "Qué es el dropshipping en Argentina, cuánto cuesta empezar y cuáles son sus riesgos reales. Conocé la alternativa sin aduana y con garantía en blockchain: el programa de afiliados de Mercado Nero.",
      canonical: `${SITE_ORIGIN}${AFILIADOS_LINKS.dropshippingLanding}`,
      image: `${SITE_ORIGIN}/assets/img/referidos-bg.jpg`,
    });

    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: DROPSHIPPING_FAQ.map((f) => ({
        "@type": "Question",
        name: f.question,
        acceptedAnswer: { "@type": "Answer", text: f.answer },
      })),
    };
    const scriptId = "ld-json-faq-dropshipping";
    document.getElementById(scriptId)?.remove();
    const script = document.createElement("script");
    script.id = scriptId;
    script.type = "application/ld+json";
    script.textContent = JSON.stringify(jsonLd);
    document.head.appendChild(script);
    return () => document.getElementById(scriptId)?.remove();
  }, []);

  return (
    <div className="w-full max-w-5xl mx-auto px-4 py-10 md:py-14">
      {/* ── HERO ── */}
      <header className="max-w-3xl">
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-orange-50 dark:bg-orange-950/30 text-[#F26722] text-[11px] font-black uppercase tracking-wider">
          <Globe2 size={13} /> Guía Argentina · 2026
        </span>
        <h1 className="mt-4 text-3xl md:text-5xl font-black tracking-tight text-gray-900 dark:text-white leading-tight">
          Dropshipping en Argentina: qué es, cuánto cuesta y si conviene
        </h1>
        <p className="mt-4 text-sm md:text-base text-gray-600 dark:text-zinc-300 leading-relaxed">
          El dropshipping es un modelo real de comercio electrónico, pero en
          Argentina tiene un problema: nadie responde cuando algo sale mal. En
          esta guía te explicamos cómo funciona, qué riesgos corre y por qué el
          programa de afiliados de Mercado Nero es la versión más segura para
          empezar sin dinero.
        </p>
        <div className="mt-6 flex flex-col sm:flex-row gap-3">
          <Link
            to={AFILIADOS_LINKS.afiliadosLanding}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#F26722] hover:brightness-110 text-white text-sm font-black uppercase tracking-wide transition-all"
          >
            Ver la alternativa sin riesgo <ArrowRight size={16} />
          </Link>
        </div>
      </header>

      {/* ── QUÉ ES ── */}
      <section className="mt-14 space-y-6">
        <h2 className="text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          Qué es el dropshipping (en serio)
        </h2>
        <p className="text-sm md:text-base text-gray-600 dark:text-zinc-300 leading-relaxed">
          Dropshipping es vender un producto sin tenerlo en stock. Vos publicás
          el producto en una tienda, un comprador lo paga, y vos le pasás el
          pedido a un proveedor que lo despacha directo a la dirección del
          comprador. La ganancia es la diferencia entre el precio que le cobraste
          al comprador y lo que le pagás al proveedor.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-5 rounded-2xl border border-gray-100 dark:border-zinc-800 bg-white dark:bg-zinc-900">
            <h3 className="font-bold text-gray-900 dark:text-zinc-100">No tenés stock</h3>
            <p className="mt-1 text-sm text-gray-600 dark:text-zinc-400">
              El proveedor guarda y despacha la mercadería. Vos no adelantás
              plata por el producto.
            </p>
          </div>
          <div className="p-5 rounded-2xl border border-gray-100 dark:border-zinc-800 bg-white dark:bg-zinc-900">
            <h3 className="font-bold text-gray-900 dark:text-zinc-100">Vos sos el vendedor</h3>
            <p className="mt-1 text-sm text-gray-600 dark:text-zinc-400">
              Quien factura, atiende y responde sos vos. El proveedor queda
              invisible para el comprador.
            </p>
          </div>
          <div className="p-5 rounded-2xl border border-gray-100 dark:border-zinc-800 bg-white dark:bg-zinc-900">
            <h3 className="font-bold text-gray-900 dark:text-zinc-100">Ganás el margen</h3>
            <p className="mt-1 text-sm text-gray-600 dark:text-zinc-400">
              Precio de venta menos costo del proveedor. Si el proveedor falla,
              el margen se transforma en pérdida.
            </p>
          </div>
        </div>
      </section>

      {/* ── LOS RIESGOS REALES ── */}
      <section className="mt-14">
        <h2 className="text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          Los riesgos reales del dropshipping en Argentina
        </h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-zinc-400">
          No es un problema de marketing. Es un problema de estructura.
        </p>
        <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
          {[
            {
              icon: XCircle,
              title: "El proveedor no cumple",
              body: "Pedidos que no llegan, llegan en 40 dias o llegan rotos. Cuando el comprador reclama, el que responde sos vos, no el proveedor.",
            },
            {
              icon: Truck,
              title: "Logistica fuera de tu control",
              body: "No sabés cuando se despacha, con que empresa ni con que numero de seguimiento. El comprador suele culpar al vendedor (vos).",
            },
            {
              icon: Ban,
              title: "Cobro con pasarela",
              body: "Tarjeta cruzando fronteras: comisiones de 3-8% y rechazos. Si el comprador paga con moneda local, el riesgo de contracargo lo absorbe el negocio.",
            },
            {
              icon: AlertTriangle,
              title: "Nadie protege al comprador",
              body: "Si el producto no llega, el unico reclamo posible es contra vos. Un marketplace con garantia real y custodia del pago no deja al comprador (ni a vos) en esa situación."
            },
          ].map((r) => (
            <div
              key={r.title}
              className="p-5 rounded-2xl border border-red-100/60 dark:border-red-900/30 bg-red-50/40 dark:bg-red-950/10"
            >
              <div className="flex items-center gap-2.5">
                <r.icon size={18} className="text-red-500 flex-shrink-0" />
                <h3 className="font-bold text-gray-900 dark:text-zinc-100">{r.title}</h3>
              </div>
              <p className="mt-2 text-sm text-gray-600 dark:text-zinc-400 leading-relaxed">
                {r.body}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* ── LA ALTERNATIVA ── */}
      <section className="mt-14">
        <p className="text-[11px] font-bold uppercase tracking-widest text-[#F26722]">
          {AFILIADOS_WHY.eyebrow}
        </p>
        <h2 className="mt-1 text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          {AFILIADOS_WHY.title}
        </h2>
        <p className="mt-3 text-sm md:text-base text-gray-600 dark:text-zinc-300 leading-relaxed">
          {AFILIADOS_WHY.paragraphs[1]}
        </p>

        {/* Reutilizamos la tabla comparativa compartida (fuente única). */}
        <div className="mt-6 hidden md:block overflow-hidden rounded-2xl border border-gray-100 dark:border-zinc-800">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 dark:bg-zinc-900 text-left">
                <th className="px-4 py-3 w-1/4"> </th>
                <th className="px-4 py-3 font-black text-gray-900 dark:text-zinc-100">
                  {AFILIADOS_COMPARISON.columns[0]}
                </th>
                <th className="px-4 py-3 font-black text-[#F26722]">
                  {AFILIADOS_COMPARISON.columns[1]}
                </th>
              </tr>
            </thead>
            <tbody>
              {AFILIADOS_COMPARISON.rows.map((r, i) => (
                <tr
                  key={r.label}
                  className={i % 2 === 0 ? "bg-white dark:bg-zinc-950" : "bg-gray-50/60 dark:bg-zinc-900/60"}
                >
                  <td className="px-4 py-3 font-semibold text-gray-700 dark:text-zinc-200">{r.label}</td>
                  <td className="px-4 py-3 text-gray-500 dark:text-zinc-400">{r.dropshipping}</td>
                  <td className="px-4 py-3 text-gray-900 dark:text-zinc-100">{r.nero}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* ── CTA ── */}
      <section className="mt-10 p-6 md:p-8 rounded-2xl border border-[#F26722]/30 bg-orange-50/50 dark:bg-orange-950/10 text-center">
        <Sparkles size={22} className="text-[#F26722] mx-auto" />
        <h2 className="mt-2 text-xl md:text-2xl font-black text-gray-900 dark:text-white">
          Probá la versión sin riesgo del dropshipping
        </h2>
        <p className="mt-2 text-sm text-gray-600 dark:text-zinc-300 max-w-2xl mx-auto">
          Compartí productos de Mercado Nero y cobrá una comisión en USD por
          cada venta. Sin stock, sin inversión, sin atención al cliente y sin
          proveedores que te dejen colgado.
        </p>
        <Link
          to={AFILIADOS_LINKS.afiliadosLanding}
          className="mt-5 inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-xl bg-[#F26722] hover:brightness-110 text-white text-sm font-black uppercase tracking-wide transition-all"
        >
          Conocer el programa de afiliados <ArrowRight size={16} />
        </Link>
      </section>

      {/* ── FAQ ── */}
      <section className="mt-14">
        <h2 className="text-xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white">
          Preguntas frecuentes sobre dropshipping
        </h2>
        <div className="mt-5 space-y-3">
          {DROPSHIPPING_FAQ.map((f, i) => {
            const Icon = FAQ_ICONS[i % FAQ_ICONS.length];
            const isOpen = openFaq === i;
            return (
              <div
                key={f.question}
                className="rounded-2xl border border-gray-100 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : i)}
                  className="w-full flex items-center justify-between gap-4 p-4 md:p-5 text-left"
                  aria-expanded={isOpen}
                >
                  <span className="flex items-center gap-3 font-bold text-sm md:text-base text-gray-900 dark:text-zinc-100">
                    <Icon size={18} className="text-[#F26722] flex-shrink-0" />
                    {f.question}
                  </span>
                  <ChevronDown
                    size={18}
                    className={`text-gray-400 flex-shrink-0 transition-transform ${
                      isOpen ? "rotate-180 text-[#F26722]" : ""
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="px-4 md:px-5 pb-5 -mt-1 text-sm text-gray-600 dark:text-zinc-400 leading-relaxed">
                    {f.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* ── LINKS INTERNOS ── */}
      <section className="mt-14 p-6 rounded-2xl border border-gray-100 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-900">
        <h2 className="text-base md:text-lg font-black text-gray-900 dark:text-white">
          Seguí leyendo
        </h2>
        <ul className="mt-3 space-y-2 text-sm">
          <li>
            <Link
              to={AFILIADOS_LINKS.afiliadosLanding}
              className="font-bold text-[#F26722] hover:underline"
            >
              Programa de afiliados de Mercado Nero: ganá en USD sin invertir →
            </Link>
          </li>
          <li>
            <Link
              to={AFILIADOS_LINKS.venderLanding}
              className="font-bold text-[#F26722] hover:underline"
            >
              Vender en Mercado Nero: comisión fija del 3% y cobro por adelantado →
            </Link>
          </li>
          <li>
            <Link
              to={AFILIADOS_LINKS.ayudaVender}
              className="font-bold text-[#F26722] hover:underline"
            >
              Guía para vendedores: cómo funciona el colateral →
            </Link>
          </li>
          <li>
            <Link
              to="/tienda-online-gratis"
              className="font-bold text-[#F26722] hover:underline"
            >
              Tienda online gratis en Argentina: creá la tuya sin costos fijos →
            </Link>
          </li>
          <li>
            <Link
              to="/marketing-de-afiliados"
              className="font-bold text-[#F26722] hover:underline"
            >
              Marketing de afiliados: qué es y cómo empezar →
            </Link>
          </li>
        </ul>
      </section>
    </div>
  );
}
