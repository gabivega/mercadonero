import React, { useState } from "react";
import { ShieldCheck, Wallet, ShoppingCart, HelpCircle, ChevronDown, ArrowRightLeft, Truck, AlertTriangle } from "lucide-react";
import { Link } from "react-router-dom";

export default function Ayuda() {
  // Estado para manejar qué acordeón está abierto (null = todos cerrados)
  const [openFaq, setOpenFaq] = useState(0);

  const toggleFaq = (index) => {
    setOpenFaq(openFaq === index ? null : index);
  };

  const faqs = [
    {
      question: "¿Qué es Mercado Nero y que tiene de diferente con otros marketplaces?",
      icon: ShoppingCart,
      content: (
        <>
          <p className="mb-2">
            Mercado Nero es un marketplace multivendedor que integra tecnología blockchain y contratos inteligentes para ofrecer una experiencia de compra más segura y con comisiones mucho mas bajas.
            Integramos medios de pagos tradicionales y los respaldamos con criptomonedas, lo que permite transacciones más rápidas y seguras.
            Gracias a esta integración, somos el único marketplace que permite que los vendedores cobren su venta por adelantado, mientras se ofrece al comprador la protección del 100% de su compra.
          </p>        
        </>
      ),
    },
    {
      question: "¿Cúal es la comisión que cobra la plataforma?",
      icon: ShieldCheck,
      content: (
        <>
          <p className="mb-2">
            Para la etapa inicial se mantiene una comision fija del 3% de cada transacción. 
            Esta comisión se descuenta del activo colateral colocado por el vendedor o del pago del comprador, siempre en el contrato inteligente.
            No se cobra ningun tipo de gasto o impuesto adicional, el monto es fijo e inmutable.
          </p>        
          <p className="mb-2">
            Actualmente se efectúa un reintegro al comprador del 2.5% del valor de la compra, para incentivar el uso de la plataforma y fomentar la adopción de la tecnología blockchain. 
            Este reintegro se realiza una vez que se confirma la recepción del producto y podrá utilizarse sólo en el checkout.
          </p>        
        </>
      ),
    },
    {
      question: "¿Cómo es el proceso de compra?",
      icon: ArrowRightLeft,
      content: (
        <>
          <p className="mb-2">
           Es igual a cualquier plataforma de comercio electrónico, elegís el producto que necesitas y procedés al checkout, eligiendo tu dirección y método de envío. Tras tu confirmación, se crea una orden de compra.
           Puedes abonar por transferencia bancaria directa o con criptomonedas (sólo USDC en red BASE en etapa BETA).                 
          </p>
          <p>
            Tu compra está protegida al 100%, ya que un contrato inteligente custodia tu dinero. Si abonás por transferencia bancaria, el vendedor previamente tiene que tener un depósito de garantía para cubrir el 100% del valor de la compra, y si abonas con USDC el saldo no se libera hasta que recibas el producto.
            <p>
            Una vez realizado y notificado el pago, el vendedor procederá a despachar por el metodo seleccionado. Cuando se confirma que el producto te llegó correctamente, se le libera el saldo al vendedor.
            Tu compra está protegida durante todo el proceso.</p>
          </p>
        </>
      ),
    },
    {
      question: "¿La plataforma retiene los fondos de los usuarios?",
      icon: Wallet,
      content: (<>
        <p className="mb-2">
            No, la plataforma no retiene ni almacena ningun tipo de activo de ningun usuario. Todos los fondos permanecen en posesión de los usuarios en su wallet y la plataforma no tiene ningun control sobre ellos.
        </p>
        <p className="mb-2">
            Si el comprador abona por USDC, el dinero queda retenido en un contrato inteligente hasta que se confirme la recepción del producto, momento en que se transfiere automaticamente a la wallet del vendedor.
        </p>
        <p className="mb-2">
            En el caso de pagos por transferencia bancaria, los vendedores deben tener saldo equivalente en un contrato inteligente que sirve como garantía para cubrir la orden. Esto se realiza de forma simple desde la pagina de la wallet,
            y puede retirarse en cualquier momento, siempre que no haya ordenes activas que lo requieran.
        </p>
        <p className="mb-2">
          El flujo de fondos pasa siempre entre billeteras de usuarios y contratos inteligentes, sin que la plataforma tenga acceso a ellos.
        </p>
        </>
      ),
    },
    {
      question: "¿Cómo se coordinan los envíos y la entrega?",
      icon: Truck,
      content: (
        <p className="mb-2">
          La plataforma cuenta con un cotizador de envíos integrado. El vendedor puede tambien utilizar el método de envio que prefiera, o retiro en el local. Ofrecemos flexibilidad para ambas partes <br/>
          Es decir, los envíos no son efectuados por la plataforma en ningun momento, es el vendedor quien cobra y coordina el envío.
        </p>
      ),
    },
    {
      question: "¿Qué pasa si el producto llega roto, fallado o no es lo que pedí?",
      icon: AlertTriangle,
      content: (
         <>
          <p className="mb-2">
            Si el producto presenta fallas o no coincide con la descripción, no debes marcar la orden como completada. Tenés un botón explícito para abrir una disputa. Al hacerlo, el colateral del vendedor queda totalmente bloqueado en la blockchain hasta que se resuelva el conflicto.
          </p>
          <p className="mb-2">
            Recomendamos filmar el procedimiento de la apertura del paquete para contar con evidencia en caso de que haya algun problema.
          </p>
          <p className="mb-2"> 
            Un moderador va a revisar el caso y tomará la determinación final. Si el fallo es a tu favor, el vendedor pierde su colateral y se te reintegra el dinero. Si el fallo es a favor del vendedor, se libera su colateral o pago y la orden queda cerrada.
          </p>
          <p >
            La plataforma busca proteger tanto a compradores como vendedores de posibles estafas, pero la eficacia depende de que los usuarios colaboren con evidencia y reporten cualquier inconveniente de manera oportuna.
          </p>
        </>
      ),
    },
  ];

  return (
    <section className="w-full py-12 px-4 bg-gray-50 dark:bg-zinc-950 transition-colors duration-300">
      <div className="max-w-4xl mx-auto">
        
        {/* Encabezado */}
        <div className="text-center mb-10">
          <div className="inline-flex p-3 bg-orange-50 dark:bg-orange-950/20 text-[#F26722] rounded-2xl mb-4">
            <HelpCircle className="w-6 h-6 stroke-[2]" />
          </div>
          <h2 className="text-2xl md:text-3xl font-black tracking-tight text-gray-900 dark:text-white mb-3">
            Sección Ayuda
          </h2>
          <p className="text-sm text-gray-500 dark:text-zinc-400 max-w-2xl mx-auto">
            Entendé cómo opera Mercado Nero mediante tecnología blockchain, contratos inteligentes y transferencias directas con protección.
          </p>
        </div>

        {/* ACCESOS RÁPIDOS: guías dedicadas para comprador y vendedor.
            Antes sólo se llegaba desde el Footer; los subimos a la página de
            Ayuda (arriba de los FAQs) para que estén a mano. */}
        <div className="grid sm:grid-cols-2 gap-4 mb-10">
          <Link
            to="/ayuda/comprar"
            className="group flex items-center gap-4 p-5 bg-white dark:bg-zinc-900 rounded-2xl border border-gray-100 dark:border-zinc-800/60 shadow-sm hover:border-[#3483fa]/50 dark:hover:border-[#3483fa]/50 transition-colors"
          >
            <div className="p-3 rounded-xl bg-[#3483fa]/10 text-[#3483fa] shrink-0">
              <ShoppingCart className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-black text-gray-900 dark:text-white text-sm md:text-base">
                Ayuda para compradores
              </p>
              <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
                Cómo comprar, pagos, envíos y protección de tu compra.
              </p>
            </div>
            <ChevronDown className="w-5 h-5 text-gray-400 -rotate-90 group-hover:text-[#3483fa] transition-colors shrink-0" />
          </Link>

          <Link
            to="/ayuda/vender"
            className="group flex items-center gap-4 p-5 bg-white dark:bg-zinc-900 rounded-2xl border border-gray-100 dark:border-zinc-800/60 shadow-sm hover:border-[#F26722]/50 dark:hover:border-[#F26722]/50 transition-colors"
          >
            <div className="p-3 rounded-xl bg-[#F26722]/10 text-[#F26722] shrink-0">
              <Wallet className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-black text-gray-900 dark:text-white text-sm md:text-base">
                Guía para vendedores
              </p>
              <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
                Cómo publicar, cobrar y gestionar la garantía (colateral).
              </p>
            </div>
            <ChevronDown className="w-5 h-5 text-gray-400 -rotate-90 group-hover:text-[#F26722] transition-colors shrink-0" />
          </Link>
        </div>

        {/* Contenedor de FAQs (Acordeón) */}
        <div className="space-y-4">
          {faqs.map((faq, index) => {
            const IconComponent = faq.icon;
            const isOpen = openFaq === index;

            return (
              <div
                key={index}
                className="bg-white dark:bg-zinc-900 rounded-xl border border-gray-100 dark:border-zinc-800/60 shadow-sm overflow-hidden transition-all duration-300"
              >
                {/* Botón de Apertura */}
                <button
                  onClick={() => toggleFaq(index)}
                  className="w-full flex items-center justify-between p-5 text-left font-bold text-gray-800 dark:text-zinc-100 hover:bg-gray-50/50 dark:hover:bg-zinc-800/30 transition-colors cursor-pointer select-none"
                >
                  <div className="flex items-center gap-3.5 pr-4">
                    <div className={`p-2 rounded-lg transition-colors ${
                      isOpen 
                        ? "bg-[#F26722] text-white" 
                        : "bg-gray-100 dark:bg-zinc-800 text-gray-500 dark:text-zinc-400"
                    }`}>
                      <IconComponent className="w-4 h-4 stroke-[2.5]" />
                    </div>
                    <span className="text-sm md:text-base tracking-tight">{faq.question}</span>
                  </div>
                  <ChevronDown
                    className={`w-5 h-5 text-gray-400 flex-shrink-0 transition-transform duration-300 ${
                      isOpen ? "rotate-180 text-[#F26722]" : ""
                    }`}
                  />
                </button>

                {/* Contenido Desplegable */}
                <div
                  className={`transition-all duration-300 ease-in-out overflow-hidden ${
                    isOpen ? "max-h-[500px] border-t border-gray-50 dark:border-zinc-800/40" : "max-h-0"
                  }`}
                >
                  <div className="p-5 text-xs md:text-sm text-gray-600 dark:text-zinc-400 leading-relaxed bg-white dark:bg-zinc-900">
                    {faq.content}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Nota de pie informativa */}
        <div className="mt-8 p-4 bg-orange-50/60 dark:bg-orange-950/10 rounded-xl border border-orange-100/50 dark:border-orange-900/20 text-center">
          <p className="text-xs text-gray-500 dark:text-zinc-400">
            ¿Tenés un problema con una compra en curso? No verifiques la entrega y abrí una disputa inmediatamente desde tu panel de usuario para resguardar los fondos.
          </p>
        </div>

      </div>
    </section>
  );
}