// frontend/src/Utils/featureFlags.js
//
// Flags de funcionalidades. Sirven para prender/apagar features sin tocar la
// lógica repartida por todo el código (un solo lugar de verdad).
//
// SOCIAL_SELLING_ENABLED:
//   Compra en grupo / "Social Selling". Se deja APAGADO para el lanzamiento
//   hasta definir el manejo de envío por grupo. El backend y el modelo de datos
//   ya están listos; al reactivar esto, la sección y las rutas vuelven solas.
export const SOCIAL_SELLING_ENABLED = false;

// SOLICITUDES_ENABLED ("demanda inversa"):
//   Un comprador (humano o agente IA) publica un PEDIDO de compra con los
//   requisitos del producto, y los vendedores habilitados se postulan ofreciendo
//   un link a un producto suyo. Ver backend/src/models/Solicitud.js.
//
//   Se prende por defecto: el backend ya está listo y la feature NO toca el
//   flujo de pagos (la compra sigue siendo un checkout normal con colateral).
//   Si se quiere apagar de golpe (problema en la vidriera), poner en false:
//   el link del menú desaparece y las rutas muestran un aviso.
export const SOLICITUDES_ENABLED = true;

