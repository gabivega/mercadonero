# Auditoría de seguridad de Mercado Nero

- **Repositorio:** `gabivega/mercadonero`, rama `main`, commit `7d1cbe6`
- **Fecha:** 27 de noviembre de 2026
- **Alcance:** contratos Solidity, backend (Node/Express/Mongoose), frontend (React/Vite), secretos en el repositorio y su historial, script de deploy y dependencias

## Conclusión

**El sistema no está listo para manejar fondos reales.** Hay 9 fallos críticos y 17 altos. Varios permiten robar fondos del escrow o del colateral sin tener ninguna clave, y otros permiten pagar una fracción del precio o tomar datos bancarios de los vendedores.

Arreglar los contratos exige volver a desplegarlos. La mayoría de los fallos de backend y frontend son cambios de pocas líneas.

## Cómo se hizo y qué no cubre

- Fue una revisión por lectura del código. No se modificó ningún archivo, no se levantó el sistema y no se probó ningún ataque contra un entorno real.
- Cada hallazgo indica si quedó **verificado** (releído línea por línea contra el código en una segunda pasada) o **reportado** (encontrado en una sola pasada de revisión, sin segunda lectura).
- No se pudo ver el `.env` de producción, la configuración del proyecto Supabase, la configuración de nginx ni el bytecode desplegado. Los hallazgos que dependen de eso lo dicen.
- Las redes configuradas en el código son testnets. Si hoy no hay fondos reales en los contratos, el riesgo inmediato de los fallos de contratos es bajo; pasa a ser total al ir a mainnet.
- Este documento no incluye el valor de ningún secreto, solo su ubicación.

## Acciones urgentes

Estas tres no requieren tocar código y conviene hacerlas antes que nada:

1. **Dar por comprometida la billetera de `mtmsk.txt`.** Mover sus fondos y cualquier rol de admin de contratos a una billetera nueva, y después purgar el archivo del historial de git (por ejemplo con `git filter-repo`). Borrarlo en un commit nuevo no alcanza.
2. **Rotar las credenciales de Transak** que quedaron en el historial de git (ver C1b).
3. **Revisar el panel de Supabase:** que el acceso anónimo y por teléfono estén apagados y que la confirmación de email esté prendida (ver A5).

---

## Críticos

### C1. Frase semilla commiteada en el repositorio (verificado)

- **Dónde:** `mtmsk.txt` en la raíz, versionado desde el commit `9bc31a7`.
- **Qué pasa:** el archivo tiene 12 palabras numeradas, con la forma de una frase de recuperación de MetaMask. No se verificó a qué billetera corresponde.
- **Riesgo:** cualquiera con acceso al repositorio o a una copia de su historial controla esa billetera. Si es la que despliega o administra los contratos, controla el escrow y el colateral.
- **Arreglo:** ver "Acciones urgentes", punto 1.

### C1b. Credenciales de API en el historial de git (verificado)

- **Dónde:** `backend/src/routes/transakRoutes.js`, agregado en el commit `ef1904f` y borrado en `fa879ae`.
- **Qué pasa:** el archivo tenía un `API_KEY` y un `API_SECRET` escritos en el código. Siguen recuperables desde el historial.
- **Arreglo:** rotarlos en el proveedor.

### C2. `NeroCollateral` se puede vaciar con un token falso (verificado)

- **Dónde:** `backend/contracts/NeroCollateral.sol:61-80`.
- **Qué pasa:** el saldo de cada vendedor es un único número, sin distinguir token, y tanto `depositCollateral` como `withdrawCollateral` aceptan cualquier dirección de token.
- **Ataque:** alguien despliega un ERC20 propio sin valor, deposita una cantidad igual al saldo de USDT del contrato y después retira esa cantidad en USDT real. Se lleva el colateral de todos los vendedores en dos transacciones.
- **Arreglo:** fijar el token como `immutable` en el constructor y quitar el parámetro `_tokenAddress` de todas las funciones. Requiere redeploy.

### C3. El fondeo del escrow no valida token, vendedor ni comprador (verificado)

- **Dónde:** `backend/contracts/NeroEscrow.sol:110-138`, `backend/src/services/escrowServices.js:182-213`, `backend/src/controllers/orderCryptoController.js:251-266`.
- **Qué pasa:** `fundOrder` acepta cualquier token y cualquier dirección de vendedor y comprador. El backend, para marcar la orden como pagada, solo comprueba que el escrow esté depositado, no liberado y que el monto coincida. Nunca lee `escrow.token`, `escrow.seller` ni `escrow.buyer`.
- **Ataques:**
  - **Token falso:** el comprador fondea con un ERC20 propio. La orden pasa a pagada, el vendedor despacha y cobra tokens sin valor.
  - **Vendedor falso:** el comprador fondea con USDT real pero pone su segunda billetera como vendedor. Recibe el producto y, al liberarse el escrow, recupera el 97% del pago.
  - **Bloqueo:** cualquiera que conozca el identificador de una orden puede fondearla antes con datos basura y dejarla inutilizable.
- **Arreglo en backend:** comparar token, vendedor y comprador del escrow contra los de la orden antes de marcarla pagada.
- **Arreglo en contrato:** lista fija de tokens y `buyer = msg.sender`, o exigir una firma del backend sobre los parámetros. Requiere redeploy.

### C4. La vía nativa del escrow está rota (verificado)

- **Dónde:** `backend/contracts/NeroEscrow.sol:143-166` y `:187-205`.
- **Qué pasa (1):** `fundOrderNative` guarda el monto declarado sin compararlo con `msg.value`; solo exige que sea mayor a cero. Se puede fondear con 1 wei declarando el monto completo.
- **Qué pasa (2):** `settle` en modo nativo reparte `address(this).balance`, es decir todo el saldo del contrato, no el de esa orden.
- **Consecuencia sin atacante:** con dos órdenes nativas abiertas, la primera en cerrarse se lleva los fondos de ambas y el vendedor de la segunda no cobra.
- **Ataque:** fondear con 1 wei y pedir la cancelación; el reembolso devuelve el saldo nativo completo del contrato.
- **Alcance:** `fundOrderNative` es pública, así que funciona también en redes configuradas en modo token, porque el backend no compara el modo.
- **Arreglo:** `require(msg.value == _amount)` y guardar el valor por orden, o eliminar la vía nativa. Mientras no se redespliegue, rechazar en el backend cualquier escrow con token `0x0`.

### C5. Cualquier miembro de un grupo dispara una liberación firmada por el admin (verificado)

- **Dónde:** `backend/src/routes/poolRoutes.js:65-70`, `backend/src/controllers/poolController.js:1167-1240`.
- **Qué pasa:** `POST /api/pool/:id/release-member` no tiene `isAdmin`. El handler solo exige ser miembro del grupo y llama a `releaseOrderEscrow` sin validar el estado del grupo, de la orden ni del pago. Unirse a un grupo es gratis.
- **Ataque:** combinado con C4, un usuario crea un grupo, fondea su orden con 1 wei y llama a este endpoint. El admin firma la liberación y el contrato reparte todo su saldo nativo.
- **Arreglo:** agregar `isAdmin` o eliminar la ruta. Es un cambio de una línea.

### C6. La cantidad de un ítem no se valida (verificado)

- **Dónde:** `backend/src/controllers/orderController.js:704`, `:718`, `:792`; `backend/src/models/Order.js:26`.
- **Qué pasa:** `quantity` llega del cliente y se multiplica por el precio sin comprobar que sea un entero positivo. El esquema tampoco lo restringe.
- **Ataques:**
  - `quantity: 0.001` hace que el total salga mil veces menor. En una orden cripto, el comprador fondea ese monto reducido y la orden pasa sola a pagada.
  - Una cantidad negativa en un segundo ítem resta del total.
  - `quantity: 100000000` en un producto con envío por Zipnova crea un arreglo de ese tamaño y cuelga el proceso.
- **Arreglo:** exigir entero entre 1 y un tope, deduplicar productos, y poner `min: 1` más validador de entero en el esquema.

### C7. XSS almacenado en el checkout (verificado)

- **Dónde:** `frontend/src/pages/Checkout.jsx:436` (nombre del producto), `:661-665` (titular, CBU, alias, banco y CUIT del vendedor), `:488` y `:912` (punto de retiro).
- **Qué pasa:** esos datos, que controla el vendedor, se insertan sin escapar en modales de SweetAlert que renderizan HTML. El backend no los limpia.
- **Ataque:** un vendedor pone `<img src=x onerror=...>` en el nombre del producto o en su alias bancario. Cuando el comprador confirma la compra, el script corre en su navegador con su sesión. Como la billetera firma sin pedir confirmación, ese script podría aprobar o transferir sus tokens.
- **Arreglo:** escapar toda interpolación con un helper o armar los modales con `textContent`; validar esos campos en el backend; agregar una política CSP.

### C8. Con recompensas, el total se guarda en USD y se trata como ARS (verificado)

- **Dónde:** `backend/src/controllers/orderController.js:1107-1110`; mismo patrón en `orderCryptoController.js:109-112`. El flag está en `backend/src/config/rewards.js:18-19`.
- **Qué pasa:** si el comprador usa saldo de recompensas, `totalAmount` toma el valor de `escrowAmountUsd`. En una orden por transferencia, ese número en dólares se muestra como pesos.
- **Ataque:** con US$0,01 de saldo y `useRewards: true`, una orden de ARS 1.200.000 muestra alrededor de "$999" a transferir, en la interfaz y en los mails.
- **Condición:** el flag `REWARDS_CHECKOUT_ENABLED` queda activo por defecto si la variable de entorno no existe. No se pudo ver el valor en producción.
- **Arreglo:** convertir a ARS o guardar el descuento en un campo aparte, y que el flag sea falso por defecto.

### C9. Grupos de compra: miembros sin pagar cuentan para el descuento (reportado, verificado en parte)

- **Dónde:** `backend/src/controllers/poolController.js:354-375` y `:1040-1065`; `backend/src/controllers/groupBuyOrderController.js:400-456`.
- **Qué pasa:** `joinPool` agrega miembros en estado `pending` (sin pagar), recalcula el precio por cantidad de miembros y marca el grupo como lleno. Esa parte quedó verificada. El cierre del grupo usa la cantidad total de miembros para elegir el descuento.
- **Ataque:** con cuentas falsas que se unen gratis se alcanza el descuento máximo con uno o dos pagos reales.
- **Arreglo:** contar solo miembros que fondearon, para el precio, el cupo y el cierre.

---

## Altos

### Autorización y exposición de datos

- **A1. Cualquier usuario borra cualquier publicación (verificado).** `backend/src/controllers/productController.js:513-515` marca el producto como eliminado sin comparar el dueño. Arreglo: filtrar por `seller: req.user._id`.
- **A2. El vendedor se auto-aprueba la moderación al editar (verificado por lectura).** `productController.js:1137` usa `req.body` entero como actualización y solo borra las claves `slug` y `moderation`. La clave con punto `"moderation.status"` pasa. También permite cambiar `sellerIsVerified`, `rating`, `sold`, `seller` y poner precios inválidos. Arreglo: lista explícita de campos editables y rechazar claves con `.` o `$`.
- **A3. Lo mismo en la carga masiva (verificado).** `backend/src/controllers/bulkImportController.js:415` crea el producto con todos los campos que manda el cliente, incluidos `moderation` y `referral`. Arreglo: construir el producto campo por campo.
- **A4. Datos bancarios de vendedores públicos (verificado).** `backend/src/routes/userRoutes.js:16`: `GET /api/user/bank-accounts/:sellerId` no pide sesión y devuelve banco, titular, CBU, CUIT y alias. Los identificadores de vendedor son públicos en el catálogo. Arreglo: exigir sesión y una orden abierta entre las partes.
- **A5. Posible toma de cuentas (verificado en código; depende de Supabase).** `backend/src/routes/authRoutes.js:33` usa el email del cuerpo de la petición si el token no trae uno, y después pisa el `supabaseId` del usuario encontrado. `backend/src/middleware/attachUser.js:27` vincula por email sin exigir que esté confirmado. Si Supabase permite sesiones anónimas, por teléfono o registro sin confirmar email, un atacante se queda con la cuenta de otro, incluida una de admin. Arreglo: no usar nunca el email del cuerpo, exigir email confirmado y no sobrescribir un `supabaseId` existente.
- **A6. `PATCH /api/order/:orderId` no rechaza a terceros (verificado).** `backend/src/controllers/orderController.js:1590-2012` calcula si quien llama es comprador o vendedor pero nunca devuelve 403. Cualquier usuario con sesión recibe la orden completa: dirección, CBU del comprador para reembolsos y los datos bancarios del vendedor. Arreglo: devolver 403 si no es participante y limitar los campos devueltos.

### Dinero y blockchain

- **A7. Cancelar una orden cripto no consulta la cadena (verificado).** `backend/src/controllers/orderCryptoController.js:399-498`: si el pago todavía no figura como fondeado en la base, la orden se cancela solo en la base y se marca como reembolsada. Si el depósito ya estaba minado, los fondos quedan atrapados y el panel de admin no puede devolverlos, porque exige el estado fondeado. `rollbackCryptoOrder` (`:578-606`) borra la orden con el mismo problema. Arreglo: leer el escrow on-chain antes de cancelar o borrar.
- **A8. La billetera de gas se puede drenar (verificado).** `backend/src/services/gasDripService.js:146-153` y `backend/src/routes/gasRoutes.js:47`: el único límite es 5 envíos por usuario cada 24 horas, contando solo los completados. No hay tope global ni límite por IP, y no se exige tener una orden. Con muchas cuentas se vacía la billetera, que es la misma que firma liberaciones y reembolsos. Arreglo: billetera de gas separada, tope global diario y reserva atómica.
- **A9. Una sola clave controla todo (verificado).** `WALLET_PK` se carga en `escrowServices.js:44`, `blockchainServices.js:33`, `gasDripService.js:39` y `groupBuyEscrowService.js:34`. Es deployer, admin de los tres contratos, billetera de comisiones por defecto y pagadora de gas. No hay multisig, pausa ni transferencia de admin en dos pasos. Si se compromete, `settle` permite mandar el 100% de cada orden a la billetera de comisiones. Si se pierde, no existe ninguna función que comprador o vendedor puedan llamar para recuperar fondos. Tampoco hay manejo de nonces, así que operaciones simultáneas pueden chocar. Arreglo: admin en multisig, operador con permisos limitados, reembolso por tiempo vencido y cola de firmas.
- **A10. Retiro de referidos con condición de carrera (verificado).** `backend/src/services/referralService.js:359-369` comprueba el saldo en memoria y después lo descuenta sin condición. Varias peticiones en paralelo registran varios retiros del mismo saldo. Arreglo: actualización condicionada al saldo.
- **A11. Doble gasto de recompensas (reportado).** `orderController.js:960-983` y `:1247`: el descuento se fija en la orden antes de reservar el saldo, y si la reserva falla solo se registra en el log. Órdenes en paralelo obtienen todas el descuento. Arreglo: reservar de forma atómica antes de aplicar el descuento.
- **A12. Abuso de referidos (reportado).** `backend/src/services/referralService.js:123-158`: cualquier cuenta sirve de referidor y el porcentaje del primer producto con referido se aplica al total de la orden. Arreglo: exigir referidor aprobado con enlace para ese producto y calcular solo sobre los ítems con referido.
- **A13. Sin validación de stock, estado ni moderación al crear la orden (reportado).** `orderController.js:624`: se pueden ordenar productos pausados, rechazados o sin stock, y el stock solo se descuenta al completar. Arreglo: filtrar por estado y reservar stock de forma atómica.
- **A14. Bloqueo del colateral de cualquier vendedor a costo cero (reportado).** Crear órdenes no tiene límite y cada una bloquea colateral del vendedor on-chain con gas de la plataforma. Una rama de `updateOrder` (`orderController.js:1999-2003`) cancela sin liberar ese bloqueo. Arreglo: límite por comprador y liberar siempre al cancelar.
- **A15. Reseñas con órdenes que nunca se pagaron (reportado).** `backend/src/controllers/reviewController.js:37-49` permite calificar al vendedor en órdenes canceladas. Arreglo: calificar solo con pago verificado.

### Dependencias

- **A16. Backend: 11 avisos en dependencias de producción, 2 críticos (verificado con `npm audit`).** Los más relevantes son `mongoose` 9.2.1 (filtros sin sanitizar, que abren inyección NoSQL) y `proxy-addr` (falsificación de IP, que afecta los límites por IP). También `axios`, `body-parser`, `path-to-regexp`, `undici` y `ws`. Todos se arreglan con `npm audit fix`.
- **A17. Frontend: 23 avisos (verificado con `npm audit`).** `xlsx` 0.18.5 no tiene arreglo en npm y procesa planillas que suben los vendedores; hay que instalar la versión del sitio de SheetJS o cambiar de librería. Los de `zod` requieren subir `@crossmint/wallets-sdk` a una versión mayor.

---

## Medios

### Contratos y deploy

- **M1.** `backend/scripts/deployEscrow.mjs:62` escribe la variable `ESCROW_CONTRACT_BSC`, pero `backend/src/config/chains.js:150` lee `ESCROW_CONTRACT_ADDRESS_BSC`. Tras un redeploy en BSC el backend seguiría usando el contrato viejo.
- **M2.** `chains.js:178-190` usa por defecto modo nativo y 18 decimales en Polygon y Base, mientras el deploy escribe modo token y 6 decimales. Si falta una variable de entorno, se activa la vía de C4. Un `chainId` desconocido cae en silencio a la configuración de BSC.
- **M3.** `NeroCollateral` guarda el bloqueo de una orden sin registrar a qué vendedor pertenece (`:28`, `:118-147`); un error del backend penalizaría a un tercero.
- **M4.** `NeroGroupBuy`: si el precio final supera lo depositado por un miembro, su liberación revierte siempre y sus fondos quedan atrapados (`:301-303`). No existe reembolso por miembro. Hoy este contrato no está en el flujo activo.
- **M5.** Sin `SafeERC20` y sin lista de tokens permitidos.
- **M6.** El bytecode que se despliega sale de `backend/build/*.json` versionado, no de compilar el fuente, y ningún script verifica el contrato en el explorador.

### Backend

- **M7.** Peticiones salientes sin filtro de destino: `backend/src/controllers/tiendanubeController.js:89-95` acepta cualquier URL, y `myStoreController.js:155` valida el dominio con `includes`. Permiten apuntar al propio servidor o a su red interna.
- **M8.** Las rutas de `flaming`, `directcar` y `tiendanube` solo tienen `verifyAuth`, sin `attachUser` ni `isAdmin`.
- **M9.** `elitController.js:271` y `elitSyncService.js:252` actualizan precio y stock de cualquier producto sin filtrar por vendedor. Solo afecta a cuentas con acceso a Elit.
- **M10.** `backend/src/services/sendEmail.js` no escapa HTML. El formulario de contacto público y los títulos de producto permiten inyectar enlaces, por ejemplo otro CBU en el mail de datos para transferir.
- **M11.** El límite del formulario de contacto usa el primer valor de `X-Forwarded-For`, que controla el cliente (`contactRoutes.js:80`).
- **M12.** El comprobante de pago se guarda como URL sin validar en `orderController.js:1630` y se muestra como enlace al vendedor y al admin.
- **M13.** `adminCompleteOrder` (`orderController.js:2822-3044`) no es atómico: dos peticiones simultáneas pueden duplicar cashback, referidos y descuento de stock.
- **M14.** Si falla la lectura del RPC, el estado se trata como "ya liberado" (`orderController.js:1565` y `:2947`) y la orden se cierra en la base sin liberar el colateral on-chain.
- **M15.** Los montos se manejan como números de punto flotante y se convierten con `parseUnits(String(x))`; una suma como 10.299999999999999 hace fallar la confirmación de un pago real.
- **M16.** No se esperan confirmaciones ni se manejan reorganizaciones de la cadena; se usa un único RPC público por red.
- **M17.** Registrar la billetera no exige prueba de posesión (`userController.js:906`): se puede registrar la dirección de otro y bloquearle el alta.
- **M18.** Si Zipnova falla, el envío cae al costo fijo del producto, que suele ser 0 (`orderController.js:854-865`).
- **M19.** Sin `helmet`, sin manejador global de errores y sin límite de peticiones global. Muchos handlers devuelven `error.message` crudo.

### Frontend

- **M20.** `frontend/src/components/CryptoPaymentModal.jsx:169` y `:247`: los decimales del token valen 18 por defecto y el botón de pagar se habilita antes de leerlos; los tokens reales tienen 6 (verificado).
- **M21.** El mismo modal firma con el contrato y el token que devuelve el backend, sin cruzarlos contra una lista fija ni mostrarlos al usuario (`:180-199`, `:321-336`).
- **M22.** Las rutas `/auth-test` y `/wallet-test` están publicadas (`frontend/src/App.jsx:78` y `:80`) y escriben el token de sesión en la consola (verificado).
- **M23.** `frontend/index.html:27` carga un script de Cloudinary desde un CDN, sin verificación de integridad y sin que nadie lo use.
- **M24.** El preset de subida de Cloudinary no tiene firma y acepta cualquier tipo de archivo.
- **M25.** El texto del modal dice que el envío es aparte, pero el monto que se firma lo incluye (`CryptoPaymentModal.jsx:558`).

### Repositorio e infraestructura

- **M26.** `node_modules` de la raíz está versionado (4055 archivos), junto con logs y scripts temporales.
- **M27.** `AGENTS.md` publica la IP de producción y el acceso SSH como `root`; el deploy y probablemente la aplicación corren como root.

---

## Lo que está bien

- El token de sesión se valida contra Supabase en cada petición, sin decodificación local ni atajos.
- Todas las rutas de admin llevan `verifyAuth`, `attachUser` e `isAdmin` en el orden correcto.
- Precio, oferta, envío y conversión USD/ARS se recalculan desde la base; no se confía en totales del cliente (salvo la cantidad, C6).
- Los contratos impiden la doble liberación y no tienen reentrada explotable por terceros.
- Las aprobaciones de tokens del frontend son por monto exacto.
- El frontend no contiene claves privadas ni secretos de servidor.
- La actualización de perfil usa lista de campos permitidos: no se puede cambiar rol, aprobación de tienda ni billetera.
- Mensajes y notificaciones comprueban que quien llama sea participante.
- Las búsquedas con expresiones regulares escapan la entrada del usuario (salvo `userController.js:431`).
- El `.env` no está versionado ni aparece en el historial.

---

## Orden de arreglo sugerido

1. **Acciones urgentes** de la primera sección: billetera, credenciales de Transak y Supabase.
2. **Backend, cambios chicos:** `isAdmin` en `release-member` (C5), validar la cantidad (C6), dueño en el borrado de productos (A1), lista de campos en edición y carga masiva (A2, A3), cerrar los datos bancarios y el `PATCH` de órdenes (A4, A6), escapar HTML en checkout y mails (C7, M10), corregir el total con recompensas (C8), `npm audit fix` (A16).
3. **Backend, verificación on-chain:** comparar token, vendedor y comprador del escrow antes de marcar pagado (C3), rechazar escrows nativos (C4), consultar la cadena antes de cancelar (A7), límites para el gas (A8).
4. **Contratos, con redeploy:** token fijo en los tres contratos (C2, C3), `buyer = msg.sender` o firma del backend (C3), quitar o reescribir la vía nativa (C4), multisig y reembolso por tiempo vencido (A9).
5. **El resto de altos y medios**, empezando por la lógica de recompensas, referidos y grupos (A10 a A15, C9).

Los puntos 2 y 3 no requieren redesplegar contratos. El 4 cambia las direcciones de los contratos y necesita decisiones de diseño.
