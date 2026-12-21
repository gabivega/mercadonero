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

// TURNSTILE_ENABLED (captcha de Supabase Auth en el login):
//   Cloudflare Turnstile protege el envío del magic link. Es la barrera contra
//   bots que queman la cuota de Resend.
//
//   ⚠️ SE DEJA APAGADO en esta etapa inicial (2026-12): el checkbox de Turnstile
//   aparecía al entrar y, si no se tocaba, el login se frenaba con un aviso
//   "Verificación pendiente" (dead-end). En etapa pre-lanzamiento preferimos que
//   el login humano no pida un captcha.
//
//   ⚠️ ESTE FLAG SOLO APAGA EL WIDGET EN EL FRONT. Supabase Auth tiene su propia
//   "Captcha protection" (panel: Auth → Attack Protection → Captcha protection).
//   Si esa opción está ON, Supabase RECHAZA el login sin token (`captcha`).
//   Para que el login funcione sin captcha hay que: (a) poner este flag en false
//   Y (b) apagar la Captcha protection en Supabase. Al reactivar: flag en true.
//
//   Apagado = no se monta el widget y no se exige token (el login va directo).
export const TURNSTILE_ENABLED = false;

