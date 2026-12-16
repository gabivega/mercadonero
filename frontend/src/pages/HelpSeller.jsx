import { useEffect } from "react";
import { applyPageSeo } from "../Utils/seo";
import React, { useState } from "react";
import { Shield, Wallet, Cpu, HelpCircle, ChevronDown, CheckCircle, AlertTriangle, Percent } from "lucide-react";

export default function HelpSeller() {

  // SEO: title/description/canonical de esta pagina de ayuda. Los textos
  // para el BOT los sirve el backend (prerenderContentPages.js).
  useEffect(() => {
    applyPageSeo({
      title: "Guía para vendedores | Mercado Nero — cobrá por adelantado",
      description:
        "Cómo vender en Mercado Nero: cobro por adelantado, comisión fija del 3%, garantía (colateral) en contratos inteligentes y qué pasa en caso de disputa.",
      canonical: "https://mercadonero.com/ayuda/vender",
    });
  }, []);

  // Estado para manejar qué acordeón está abierto (null = todos cerrados)
  const [openFaq, setOpenFaq] = useState(0);

  const toggleFaq = (index) => {
    setOpenFaq(openFaq === index ? null : index);
  };

  const faqs = [
        {
      question: "¿Cómo y cuándo recibo el pago de la venta?",
      icon: CheckCircle,
      content: (
        <>
          <p className="mb-2">
          Actualmente contamos con 2 formas de pago: Transferencia bancaria y Criptomonedas (USDT o USDC).
          </p>
          <p className="mb-2">
            En el caso de transerencia bancaria, recibís el dinero en tu cuenta por adelantado (debes tener saldo en tu wallet como garantía).
          </p>
          <p>
            En el caso de pago con criptomonedas, el comprador deposita los USDT o USDC en un contrato inteligente, y una vez que confirma la recepcion de tu producto, se libera automáticamente el saldo hacia tu wallet, descontando la comisión de la plataforma.
          </p>
        </>
      ),
    },
    {
      question: "¿Puedo cobrar mis ventas por adelantado?",
      icon: Shield,
      content: (
        <>
          <p className="mb-2">
            Mercado Nero es el unico marketplace que permite cobrar tus ventas por adelantado mediante transferencia bancaria, mientras se protege al comprador. Como vendedor debes tener saldo en tu billetera depositado en tu fondo de garantía.
            Cuando ingresa una orden, se congela el monto equivalente a la venta dentro de un contrato inteligente hasta que se concrete la entrega.
            Luego se libera y se descuenta la comision de la plataforma 
          </p>         
        </>
      ),
    },   
    {
      question: "¿Cómo puedo depositar saldo en mi billetera?",
      icon: Shield,
      content: (
        <>
          <p className="mb-2">
            Para depositar USDT o USDC, vas a la sección de "billetera", y si no tienes una, la puedes crear con un solo click. Tu billetera tiene una direccion única, puedes copiarla para transferir saldo desde otras billeteras.
            Alguna de las apps o plataformas mas populares para comprar USDT son Binance, Belo, Bitso, Ripio, Lemon, Arq, entre otros. 
          </p>
          <p>
            Actualmente podes recibir pagos en USDT o USDC, en las redes BSC, Polygon y Base. Asegurate de enviar el token correcto en la red correcta, de lo contrario perderás los fondos.
          </p>        
        </>
      ),
    },   
    {
      question: "¿De dónde se descuenta la comisión de la plataforma?",
      icon: Percent,
      content: (
        <p>
          La comisión por venta exitosa se descuenta automáticamente del contrato inteligente de la orden de compra, ya sea con pago por transferencia (se descuenta del colateral) o con crypto (se descuenta del saldo a liberar). Esto se realiza cuando el comprador indica que recibió el producto correctamente.
        </p>
      ),
    },
    {
      question: "¿Qué pasa si hay fallas, el producto es incorrecto o hay una disputa?",
      icon: AlertTriangle,
      content: (
        <>
          <p className="mb-2">
            Si el comprador indica que el producto llegó dañado, tiene fallas o no coincide con lo publicado, se abre un periodo de disputa y el saldo permanecerá congelado en el contrato hasta que el conflicto se resuelva.
          </p>
          <p>
            Si se determina que el reclamo es justo, el comprador podrá requerir la devolución de su dinero. En ese caso, deberás reembolsarle la transferencia bancaria (si pagó por transferencia) y, una vez acreditado el retorno, el sistema liberará tu colateral de vuelta a tu wallet. Si no cumples con el reintegro, se utilizará el saldo depositado en el contrato y puedes ser suspendido definitivamente.
          </p>
        </>
      ),
    },
     {
      question: "¿Cómo funcionan los contratos inteligentes y la firma de mi wallet?",
      icon: Cpu,
      content: (
        <>
          <p className="mb-2">
            Un contrato inteligente (Smart Contract) es un programa autónomo que corre en la blockchain y ejecuta reglas inmutables. Cuando vendés, utilizás tu wallet para firmar digitalmente la transacción.
          </p>
          <p>
            Esta firma no es una clave de acceso, sino una autorización criptográfica obligatoria para que el contrato pueda resguardar tu colateral de manera transparente y segura, sin que dependas de la buena voluntad de nadie.
          </p>
        </>
      ),
    },
    {
      question: "¿Mercado Nero custodia mis fondos en algún momento?",
      icon: Wallet,
      content: (
        <p>
          No, nunca. Mercado Nero es una plataforma descentralizada. Nosotros no tenemos acceso a tus claves, no abrimos cuentas bancarias a tu nombre ni guardamos tus criptomonedas en nuestros servidores. Vos sos el único custodio absoluto de tus fondos. Todo el proceso de garantía ocurre directamente entre tu wallet y el contrato inteligente en la red blockchain.
          La plataforma solamente facilita la conexión entre los participantes.
          La billetera que creas en tu cuenta, es totalmente de tu propiedad, no conocemos las llaves privadas, no podemos acceder a tus fondos ni realizar ninguna accion, sin antes tener la autorizacion (firma) de tu parte.
              </p>
      ),
    },
    {
      question: "¿Si no tengo saldo en garantía, puedo vender igual?",
      icon: Wallet,
      content: (
        <p>
          Si, tus productos son visibles y los compradores pueden generar ordenes. La diferencia es que se te otorgan 15 minutos para depositar el saldo en garantía o la orden expira automaticamente.
          El comprador tambien puede decidir cancelar la orden si no quiere esperar, sin ser penalizado. Si te ingresan varias ordenes y no depositas el colateral, tu reputación se verá afectada y podés ser suspendido de la plataforma por no poder cumplir la demanda de los compradores.
        <br /> 
        Por eso recomendamos siempre tener saldo disponible para cubrir las ordenes que ingresan, asi no perdés ventas y evitás ser suspendido de la plataforma. 
        </p>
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
            Guía Avanzada para Vendedores
          </h2>
          <p className="text-sm text-gray-500 dark:text-zinc-400 max-w-2xl mx-auto">
            Descubrí cómo funciona nuestro ecosistema descentralizado, las garantías por contratos inteligentes y la gestión segura de tus operaciones en Mercado Nero.
          </p>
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
        {/* <div className="mt-8 p-4 bg-orange-50/60 dark:bg-orange-950/10 rounded-xl border border-orange-100/50 dark:border-orange-900/20 text-center">
          <p className="text-xs text-gray-500 dark:text-zinc-400">
            ¿Tenés dudas adicionales sobre el funcionamiento de los Smart Contracts? Revisá la documentación técnica o contactá a nuestra comunidad de soporte.
          </p>
        </div> */}

      </div>
    </section>
  );
}