# Estado de la auditoría de seguridad — seguimiento

## ⏭️ ARRANQUE DE LA PRÓXIMA SESIÓN (leer esto primero)

**Último estado:** A9-nonce y B7/A10 cerrados y **deployados** (`67b8104`).
El sistema **NO está listo para mainnet** (falta multisig A9, wallet de mainnet y
configs de mainnet en `chains.js`). Etapa actual: **pruebas manuales en testnet**.

**Lo que pidió el usuario (próxima sesión):** un **checklist de pruebas manuales con
2–3 cuentas de usuario** para ir probando la app clickeando. Ya está creado:
### 📄 `CHECKLIST-PRUEBAS-MANUALES.md` (raíz del repo).

**Plan concreto para la próxima sesión:**
1. **Entregar / repasar** `CHECKLIST-PRUEBAS-MANUALES.md` con el usuario y que empiece
   a probar con las cuentas A (vendedor), B (comprador) y C (admin).
2. **Acompañar las pruebas:** el usuario reporta fallos con pantalla + pasos; nosotros
   diagnosticamos en el código/server (`pm2 logs nero-mvp`, Mongo, txHash en el explorer
   de Base Sepolia).
3. **Recopilar bugs** en la tabla "Problemas encontrados" del checklist.
4. **Después** de las pruebas (si todo OK): recién ahí plantear la Sesión C (mainnet):
   wallet nueva + mainnets en `chains.js` + decisión A9/multisig (el usuario NO quiere
   multisig completo; explorar la **opción intermedia**: admin con `pendingAdmin`,
   hot wallet con lo justo para gas, cold wallet para fondos, pausable/timelock).

**⚠️ Multisig (A9): el usuario NO quiere implementarlo completo por ahora.** Sugerir la
opción intermedia simple cuando se plantee mainnet; no insistir con multisig full.

**Nota de este entorno:** `AGENTS.md` tiene caracteres corruptos (mojibake) por
encoding; no editarlo con las herramientas de edición (no matchea). Usar
`AUDITORIA-ESTADO.md` como documento de trabajo. Para editar texto con acentos/emojis
en estos `.md`, usar `.NET` (`[System.IO.File]::WriteAllLines` con UTF8 sin BOM), no
`Out-File`.

---

> **Documento de traspaso.** Leer esto ANTES de `AUDITORIA-SEGURIDAD-2026-11-27.md`.
> Ahí está el detalle técnico de cada hallazgo; acá está qué se hizo y qué falta.
>
> **Última actualización:** 2 de diciembre de 2026 (A9-nonce —serialización de nonces de la wallet admin— y B7/A10 —endpoint admin de retiro de referidos— cerrados. Ver §8).
> **Último commit:** `8de9600` — A9-nonce (serialización de nonces de la wallet admin) y B7/A10 (endpoint admin de retiro de referidos), ambos deployados.
> Cambios de Agent API: ver `AGENTS.md` §7c-bis.

> Commit anterior de cierre de hallazgos: `d372d04` (A1, A2, A4, A5, A6, M10, M12).

---

## 0. Qué se hizo en la sesión del 2026-11-30

Se cerró el **Bloque 2** del plan (backend, sin redeploy): **C5, C6, C7, C8, A1, A2, A3, A4,
A5, A6, C3 (parte backend), C4 (rechazo en backend), M10 y M12**. Todo con `node --check`
limpio, `vite build` limpio y deployado al server (`69847bb → d372d04`).

> ⚠️ **Algunos de estos hallazgos ya estaban cerrados en commits anteriores** (`a7a1619`,
> `544e2ce`, `9ab7a8d`) pero este archivo **no los había reflejado**: seguía marcándolos como
> abiertos. La tabla de abajo se corrigió **leye0.3202.30.30.ndo el código real**, no de memoria. Si algo no
> coincide, **gana el código** — verificar antes de "reabrir" un hallazgo.

---

## 1. Resumen ejecutivo

| Categoría | Total | Cerrados | Abiertos |
|---|---|---|---|
| Críticos (C1–C9 + C1b) | 10 | 7 (C2, C3, C4, C5, C6, C7, C8) | 3 (C1 parcial, C1b, C9) |
| Altos (A1–A17) | 17 | 7 (A1, A2, A3, A4, A5, A6, A7) | 10 (A9 parcial) |
| Medios (M1–M27) | 27 | 8 (M1, M5, M10, M12, M13, M14 + hardening de dirección) | 19 |

**Conclusión que sigue vigente:** el sistema **no está listo para mainnet**. Los contratos
son seguros a nivel contrato (v3) y la superficie de backend más barata ya se cerró, pero
**faltan casi todos los "altos" de dinero/blockchain** (A7, A8, A9, A10, A11…) y la
administración de fondos (multisig).

---

## 2. Contratos desplegados (Base Sepolia)

| Contrato | Address | Admin |
|---|---|---|
| **NeroCollateral** | `0x2928eB66a3Af3bC502C3bbE68Ac0a0f4131BdEC1` | `0xF15b...4A94` |
| **NeroEscrow** | `0x34313067A260c92e4A473E59BfCbFB95535171D7` | `0xF15b...4A94` |

- Token de pago y colateral: **USDC** `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (6 dec),
  habilitado en la whitelist de **ambos** contratos y seteado como `defaultToken` del colateral.
- Producción apunta a estas addresses (`ESCROW_CONTRACT_BASE` / `COLLATERAL_CONTRACT_BASE`
  en `/var/www/nero-mvp/backend/.env`, con backups `.env.bak.*`).
- **BSC y Polygon quedaron APAGADAS** (variables de contrato vacías) porque siguen con los
  contratos viejos vulnerables. No se ofrecen en la UI.

### Verificación realizada (sesión del 29/11)

- 18/18 checks on-chain (admin, whitelist, decimales, feeWallet, ausencia de funciones viejas).
- 5 pruebas funcionales con `staticCall` contra la chain: `depositCollateral` con token falso
  revierte, `fundOrder` con token falso revierte, `settle`/`releaseOrderCollateral` desde
  no-admin revierten, `transferAdmin` a sí mismo revierte.

### Scripts

- `backend/scripts/deployContractsV2.mjs` — deploy de ambos contratos + `allowToken` +
  `setDefaultToken` automáticos. Escribe addresses en `.env.deploy-<red>` (no toca el `.env`).
  Uso: `node scripts/deployContractsV2.mjs baseSepolia`
- Los `.v1.sol` en `backend/contracts/` son backups de las versiones previas.

---

## 3. Detalle por hallazgo

### Críticos

#### ❌ C1 — Frase semilla en el repositorio — **PARCIAL**

- El archivo `mtmsk.txt` **se borró** del repo (`586793c`), y la wallet se abandonó (se migró a
  `0xF15b...4A94` para los contratos).
- **PENDIENTE:** el contenido **sigue en el historial de git** (se agregó en `9bc31a7`,
  se borró en `586793c`). `git log --all -- mtmsk.txt` lo muestra.
- **Riesgo actual:** bajo (repo privado, wallet abandonada, sin fondos). **Sube a alto si
  el repo se hace público.**
- **Para cerrar:** `git filter-repo --path mtmsk.txt --invert-paths` + force-push +
  pedir a los colaboradores que re-clonen. Ver sección 5.

#### ❌ C1b — Credenciales de Transak en el historial — **ABIERTO**

- `API_KEY` y `API_SECRET` en `backend/src/routes/transakRoutes.js` (commit `ef1904f`,
  borrado en `fa879ae`). Siguen en el historial.
- **Para cerrar:** rotarlas en el panel de Transak. **No requiere código.**
- **⚠️ El archivo actual `transakRoutes.js` NO debe volver a tener claves hardcodeadas.**

#### ✅ C2 — `NeroCollateral` vaciable con token falso — **CERRADO**

- **Arreglo aplicado:** **whitelist** (`isAllowedToken` + `allowToken`/`disallowToken`)
  en vez del `immutable` que sugería la auditoría. Se eligió whitelist porque permite rotar
  el token sin redeploy y porque el mismo contrato sirve para varias redes.
- **Verificado:** `depositCollateral` con token no habilitado revierte con
  `"Token no permitido"` (probado con `staticCall` contra la chain).
- `tokenDecimals` también se lee de la whitelist (ya no hay 18 hardcodeado).

#### ✅ C3 — Fondeo del escrow sin validar token/vendedor/comprador — **CERRADO (contrato + backend)**

- **Contrato:** `fundOrder` toma **`buyer = msg.sender`** (ya no se declara) y exige
  **token habilitado en la whitelist**. Verificado con `staticCall`.
- **Backend (cerrado en `a7a1619`, confirmado en esta sesión):**
  `orderCryptoController.js` (bloque ~252-340) lee el escrow on-chain y **cruza
  `escrow.token`, `escrow.buyer` y `escrow.seller`** contra la orden antes de marcar pagado.
  Si no coinciden, no avanza.

#### ✅ C4 — Vía nativa del escrow rota — **CERRADO**

- **Contrato v3:** `fundOrderNative` **eliminada**, `receive()` revierte, `settle` sin rama nativa.
- **Backend (`a7a1619`):** `verifyOrderFunded` (`escrowServices.js` ~194-215) devuelve
  `funded: false` + `nativeRejected: true` si el escrow es nativo (`isNative`). La orden no
  avanza ni se marca pagada. Documentado con el "por qué" en el código.
- **Pendiente menor:** M2 (defaults `native`/18 dec en `chains.js`). Ya no es explotable
  porque el backend rechaza el nativo, pero conviene que los defaults sean seguros.

#### ✅ C5 — Cualquier miembro dispara una liberación firmada por el admin — **CERRADO**

- `backend/src/routes/poolRoutes.js:76-81` → `POST /api/pool/:id/release-member` ahora tiene
  **`verifyAuth, attachUser, isAdmin`** antes de `releasePoolMember`.

#### ✅ C6 — Cantidad de ítem no validada — **CERRADO**

- `orderController.js` (bloque "C6: VALIDACIÓN DE CANTIDAD", ~línea 642): se valida
  `quantity` como **entero entre 1 y 999**, se **deduplican** productos (mismo `productId` en
  dos líneas → 400) y se normaliza a número antes de multiplicar.
- **Modelo:** `Order.js:32-40` tiene `validate: (v) => Number.isInteger(v) && v >= 1`.

#### ✅ C7 — XSS almacenado en el checkout — **CERRADO**

- `frontend/src/pages/Checkout.jsx` ya usa el helper `escapeHtml` en **18 puntos** de
  interpolación en modales de SweetAlert (producto, titular, CBU, alias, banco, CUIT, pickup).
- **Hardening extra (`d372d04`):** `orderController.js` sanea `effectiveShippingAddress`
  antes de guardarla (quita `<`/`>`, recorta a 200 chars): lo persistido nunca trae markup.
- `ShippingStatusCard.jsx` (`d372d04`): el `html:` de error pasa por `escapeHtml` (el mensaje
  del backend puede traer el nombre de un producto controlado por el vendedor).
- **Pendiente menor:** CSP (no existe todavía). Ver M19.

#### ✅ C8 — Total con recompensas en USD tratado como ARS — **CERRADO**

- `backend/src/config/rewards.js:20-21`: `REWARDS_CHECKOUT_ENABLED` es **`false` por
  defecto** (antes era `true` si faltaba la env). El descuento de recompensas en checkout
  está **apagado** salvo que se active explícitamente en el `.env` del backend **y** el flag
  del front (`VITE_REWARDS_CHECKOUT_ENABLED`).
- **⚠️ Verificar en el `.env` de producción** que `REWARDS_CHECKOUT_ENABLED` NO esté en `true`
  (si alguien lo puso, el bug del total vuelve).

#### ❌ C9 — Grupos: miembros sin pagar cuentan para el descuento — **ABIERTO**

- `poolController.js:354-375, 1040-1065`; `groupBuyOrderController.js:400-456`.
- **Arreglo:** contar solo miembros que fondearon (precio, cupo y cierre).
- Baja prioridad mientras las compras grupales / `SOCIAL_SELLING` estén apagadas en la UI.

### Altos

| ID | Tema | Archivo | Estado |
|---|---|---|---|
| A1 | Cualquier usuario borra cualquier publicación | `productController.js` (`deleteProduct`) | ✅ **cerrado** (`d372d04`): filtra por `seller: req.user._id`; admin puede borrar cualquiera; 404 si no matchea |
| A2 | Vendedor se auto-aprueba la moderación al editar | `productController.js` (`updateProduct`) | ✅ **cerrado** (`d372d04`): **lista blanca** `EDITABLE_FIELDS`, rechaza claves con `.` / `$`, bloquea cambio de `seller` |
| A3 | Mismo agujero en carga masiva | `bulkImportController.js` | ✅ **cerrado**: construye el producto **campo por campo**; `moderation` nace `pending`, `referral` apagado, `sellerIsVerified`/`status` fuera |
| A4 | Datos bancarios de vendedores públicos | `userRoutes.js` | ✅ **cerrado** (`d372d04`): `verifyAuth, attachUser` + exige **orden en curso** con ese vendedor (dueño y admin pasan). 403 genérico |
| A5 | Posible toma de cuentas (email del body) | `authRoutes.js`, `attachUser.js` | ✅ **cerrado** (`d372d04`): la identidad sale **solo del JWT**; no se adoptan cuentas con otro `supabaseId` (409 en `sync-user`, 403 `IDENTITY_MISMATCH` en `attachUser`) |
| A6 | `PATCH /api/order/:orderId` no rechaza terceros | `orderController.js` (`updateOrder`) | ✅ **cerrado** (`d372d04`): **403** si no es comprador/vendedor/admin (mensaje genérico) |
| A7 | Cancelar orden cripto no consulta la cadena | `orderCryptoController.js` (`cancelOrder` / `rollbackCryptoOrder`) | ✅ **cerrado (B3, 2026-12-02)**: antes de cancelar o borrar se lee `getEscrow` on-chain. RPC caído → 502 `CHAIN_UNREACHABLE`; escrow fondeado → NO se borra/cancela como impago: se reconcilia a `paid`/`group_funded` y se registra `releaseRequest` para reembolso del admin (cancel-escrow). Solo sin depósito (o ya liberado) se borra/cancela. |
| A8 | Billetera de gas drenable | `gasDripService.js`, `gasRoutes.js` | ✅ **cerrado (B5, 2026-12-02)**: tope GLOBAL por red (`GAS_DRIP_DAILY_BUDGET_<RED>_NATIVE`) con **reserva atómica** en `GasDrip` (fila `pending`/`globalReservation` creada antes de firmar), compartido entre `dripGas` y `dripGasForAgent`; **fail-closed** (`GAS_DRIP_ADMIN_MIN_BALANCE_<RED>_NATIVE`) si la wallet admin no cubre drip+colchón (no se firma nada). Ver §7. |
| A9 | Una sola clave controla todo (sin multisig) | varios | ⚠️ **parcial** (contratos con admin en 2 pasos) |
| A10 | Retiro de referidos con condición de carrera | `referralService.js` | ✅ **cerrado (B7, 2026-12-02)**: endpoint público apagado (410) + **endpoint admin** `POST /api/admin/referral/users/:id/withdraw` con claim atómico + auditoría + **idempotencia por `txHash`** (409 si ya registrado) + `GET .../withdrawable`. Botón "Pagar/Retirar" en el panel admin. Probado contra DB real. Ver §8. |
| A11 | Doble gasto de recompensas | `orderController.js` | ✅ **cerrado** (mecanismo B0 + cuadre B4) |
| A12 | Abuso de referidos | `referralService.js` | ❌ abierto |
| A13 | Sin validar stock/estado/moderación al crear orden | `orderController.js` | ❌ abierto |
| A14 | Bloqueo de colateral ajeno a costo cero | `orderController.js` | ✅ **cerrado (B6, 2026-12-02)**: (1) la rama de cancelación de `updateOrder` ya NO cierra la orden dejando el lock on-chain vivo: si hay garantía congelada deja `releaseRequest` para el admin y audita `cancel_executed`; (2) `createOrder` impone un **cap de órdenes abiertas por comprador** (total `MAX_OPEN_ORDERS_PER_BUYER`=6 y por vendedor `MAX_OPEN_ORDERS_PER_BUYER_PER_SELLER`=2, 429 `TOO_MANY_OPEN_ORDERS*`). Índices `{buyer,status}` y `{buyer,seller,status}` en `Order`. Ver §8. |
| A15 | Reseñas de órdenes nunca pagadas | `reviewController.js` | ❌ abierto |
| A16 | Backend: 11 avisos npm, 2 críticos | `backend/package*.json` | ❌ abierto |
| A17 | Frontend: 23 avisos npm (`xlsx` sin parche) | `frontend/package*.json` | ❌ abierto |

### Medios

| ID | Tema | Estado |
|---|---|---|
| M1 | `deployEscrow.mjs` escribía `ESCROW_CONTRACT_BSC` pero `chains.js` lee otra | ✅ cerrado (el script v2 escribe las variables correctas) |
| M2 | Defaults `native`/18 dec en Polygon y Base; chainId desconocido cae a BSC | ❌ abierto (ya no explotable por C4, pero conviene cerrarlo) |
| M3 | `NeroCollateral` no registra a qué vendedor pertenece el bloqueo | ❌ abierto (requiere redeploy) |
| M4 | `NeroGroupBuy`: fondos atrapados si el precio final sube | ❌ abierto (contrato fuera del flujo activo) |
| M5 | Sin `SafeERC20` ni whitelist de tokens | ✅ cerrado (whitelist agregada, no `SafeERC20`) |
| M6–M9 | Bytecode versionado, SSRF, rutas sin `attachUser`/`isAdmin`, Elit sin filtro de vendedor | ❌ abiertos |
| M10 | `sendEmail.js` no escapa HTML | ✅ **cerrado** (`d372d04`): helper `esc()` + `buildProductsUl()` en **todas** las interpolaciones de datos de usuario (productos, titular, alias, CBU, proveedor, tracking, dirección, motivo, mensaje de contacto, txHash, pickup) |
| M11 | `X-Forwarded-For` controlable en el contacto | ❌ abierto |
| M12 | Comprobante de pago como URL sin validar | ✅ **cerrado** (`d372d04`): sólo `https?://` y ≤2000 chars |
| M13–M19 | Atomicidad de `adminCompleteOrder` (✅ M13 cerrado B1), RPC caído = "liberado" (✅ M14 cerrado B2), floats, confirmaciones, wallet sin prueba de posesión, Zipnova fallback, sin `helmet`/CSP/rate limit (M15–M19 ❌ abiertos) | ⚠️ parcial |
| M20–M25 | Frontend: decimales por defecto, contrato/token sin lista fija, `/auth-test`, Cloudinary sin SRI, preset sin firma, texto del modal | ❌ abiertos |
| M26–M27 | `node_modules` versionado; `AGENTS.md` publica IP/SSH root | ❌ abiertos |

Además se cerró, no listado en la auditoría: **fallback legacy de `CONTRACT_ADDRESS`** en
`chains.js` (apagaba BSC en el `.env` pero la red reaparecía en silencio). Commit `9ab7a8d`.

---

## 4. Plan de trabajo sugerido (en este orden)

### Bloque 1 — Sin código, alto impacto (30 min)
1. **Rotar credenciales de Transak** (C1b).
2. **Revisar Supabase**: acceso anónimo y por teléfono apagados, confirmación de email prendida (A5).
3. **Verificar en el `.env` de producción** que `REWARDS_CHECKOUT_ENABLED` NO sea `true` (C8).

### Bloque 2 — Backend, cambios chicos — ✅ **COMPLETADO el 2026-11-30**

C5, C6, C7, C8, A1, A2, A3, A4, A5, A6, C3 (backend), C4 (backend), M10, M12.

### Bloque 3 — Backend, verificación on-chain (2–3 días) — **SIGUIENTE**

> ⚠️ **LEER §7 Y §8 PRIMERO.** Tras re-verificar el código, el orden de este bloque cambió:
> **M13 y M14 entran acá** (mueven dinero al cerrar la orden) y **A10 ya no es "carrera de
> saldo" sino "el retiro no paga"**. Los ítems de abajo siguen siendo válidos, pero el orden
> de ejecución está en §8 (Sesión B).
4. ~~Consultar la cadena antes de cancelar/borrar una orden cripto (**A7**).~~ ✅ **HECHO (B3,
   2026-12-02)**: ver §8 ítem 3.
5. Límites del gas drip: billetera separada, tope global, reserva atómica (**A8**); mover el
   rate limit por `opType` al backend (hoy vive en `localStorage`).
6. Condiciones de carrera en referidos/recompensas (**A10, A11**) — `findOneAndUpdate` con
   condición de saldo. ✅ **A11 cerrado (mecanismo + cuadre B4)**; A10 resuelto por B7 (retiro manual).
7. Endurecer la creación de órdenes: stock/estado/moderación (**A13**) y colateral (**A14**).
8. `npm audit fix` en backend (**A16**).

### Bloque 4 — Contratos (requiere redeploy y decisiones de diseño)
9. **A9:** admin en multisig + operador con permisos limitados + reembolso por tiempo
   vencido. NO es un cambio de una tarde; hay que decidir el esquema de firmas.
10. M3: registrar el vendedor en el bloqueo de colateral.
11. M2: defaults seguros en `chains.js` (fallar fuerte en vez de caer a BSC).

### Bloque 5 — Resto
12. C9 (grupos), A12, A15, M6–M9, M11, M13–M27.

---

## 5. Pendientes específicos que NO son de la auditoría

- **Polygon Amoy sin deployar.** La wallet vieja tiene 0.172 POL y el gas estaba a 247 gwei
  (se necesitaban ~0.77 POL). Cuando el gas baje: `node scripts/deployContractsV2.mjs polygonAmoy`.
  Requiere fondear la wallet de deploy en Amoy.
- **Contratos viejos de BSC y Polygon siguen on-chain con C2/C3/C4.** No son accesibles
  desde la app (redes apagadas), pero cualquiera puede llamarlos directo. Sin fondos reales.
- **Historial de git:** `mtmsk.txt` sigue recuperable. Ver C1.
- **Para mainnet:** la wallet `0xF15b...4A94` es de testnet. **Generar una nueva antes de
  producción** y definir el esquema de multisig (A9) ANTES de tocar fondos reales.
- ~~**Archivos sin versionar en el working tree.**~~ **RESUELTO (2026-12-02, `661da5f`):** se
  agregó un `.gitignore` en la raíz que ignora `_*.mjs`, los `*.xlsx/.xls/.csv` sueltos y los
  logs de build. Working tree limpio.

---

## 7. RE-VERIFICACIÓN 2026-12-02 (leyendo el código, no de memoria)

> Se revisó el código real de los hallazgos que mueven dinero antes de planificar el
> pre-lanzamiento. **Varios estados del §3 estaban desactualizados.** Resumen:

| ID | Dice la tabla (§3) | Estado REAL (verificado en código) |
|---|---|---|
| **A10** retiro de referidos | ❌ abierto (texto de §3) | ✅ **CERRADO (B7, 2026-12-02)**: el endpoint público responde 410 `WITHDRAW_DISABLED`, y el pago manual ahora se concilia con el **endpoint admin** (`POST .../withdraw`): claim atómico del saldo + auditoría + **idempotencia por `txHash`**. Front: botón "Pagar/Retirar". Probado contra la DB real. |
| **A11** doble gasto de recompensas | ❌ abierto | ✅ **CERRADO (mecanismo + cuadre)**: `reserveRewardsForOrder` (`rewardsService.js`) usa `findOneAndUpdate` condicional atómico (mecanismo), y B4 agregó el **recuadre**: si la reserva aplica menos de lo cotizado, `applyPendingRewards` recalcula `escrowAmountUsd`/`totalAmount`/`productsAmount`/`sellerCredit` con el valor realmente reservado (`computeRewardsAdjustedAmounts`). Cubre bank y crypto individuales. |
| **A13** stock/estado/moderación al crear orden | ❌ abierto | ⚠️ **Parcial**: el flujo de AGENTES sí valida (`agentOrderService` / `agentBankTransferService` chequean `status:"active"` + `moderation:"approved"` + stock). El flujo HUMANO (`orderController.createOrder`) **no** valida `status`/`moderation`/stock. Riesgo real BAJO: cada orden es de UN vendedor (no hay sobreventa multi-comprador) y el alcance es el propio stock del vendedor. |
| **A14** bloquear colateral ajeno a costo cero | ❌ abierto | ✅ **CERRADO (B6, 2026-12-02)**: la cancelación directa de `updateOrder` ya no deja el lock vivo (deja `releaseRequest` + audita), y `createOrder` limita las órdenes abiertas por comprador (total 6 / por vendedor 2, configurable por env). Es DoS económico; el cap corta el abuso trivial de una cuenta. Ver §8. |
| **A7** cancelar/rollback cripto sin consultar la cadena | ❌ abierto | ✅ **CERRADO (B3, 2026-12-02)**: `rollbackCryptoOrder` y `cancelCryptoOrder` leen `getEscrow` on-chain ANTES de borrar/cancelar. RPC caído → 502 `CHAIN_UNREACHABLE`; escrow fondeado → NO se borra/cancela como impago, se reconcilia a `paid`/`group_funded` y se registra `releaseRequest` para reembolso. Cierra el escrow huérfano por `findByIdAndDelete` prematuro. |
| **A8** gas drip drenable | ❌ abierto | ⚠️ El texto del plan propone "mover el rate limit al backend", pero **el riesgo principal es otro**: no hay **tope GLOBAL** de la wallet admin (`WALLET_PK`). Si se agota el gas, se caen los fondos de los compradores que dependen del drip. Sumado a A7 → escrow fondeado sin poder liberarse. |
| **M13** atomicidad de `adminCompleteOrder` | ❌ abierto | ✅ **CERRADO (B1, 2026-12-02)**: claim atómico `reception_confirmed → completing` antes de mover nada; segunda request concurrente → 409 `COMPLETION_IN_PROGRESS`; rollback del claim si falla antes de tocar on-chain. Ver §8 Sesión B. |
| **M14** RPC caído = "liberado" | ❌ abierto | ✅ **CERRADO (B2, 2026-12-02)**: en `adminCompleteOrder` (rama transferencia), `adminReleaseGuarantee`, `adminResolvePaymentDispute` y el helper de cancelación, `getOrderLock` con `success:false` ya NO se interpreta como "liberado". Ahora se **falla cerrado**: 502 `CHAIN_UNREACHABLE` y la orden/disputa NO se cierra ni libera. Solo `lockUsd === 0` (leído on-chain) cuenta como "ya liberado". |

**Re-ordenamiento de prioridades que esto implica:**

- A10 pasa de "carrera de saldo" (teórica) a **"el retiro no paga"** (funcional, seguro).
- M13 y M14 suben al **Bloque 3** junto a A7: los tres son "el admin cierra una orden y la
  plata queda mal".
- A13 baja: el riesgo real es mucho menor que lo que sugiere el texto original.

---

## 8. PLAN DE PRE-LANZAMIENTO (3 sesiones) — el orden importa

> **Regla:** nada de esto requiere redeploy de contratos, salvo el Bloque 3C (mainnet).

### Sesión A — cerrada el 2026-12-02 ✅
- Espacio en disco liberado (C: con ~500 MB → 3,7 GB) y working tree commiteado.
- Retiro del scraping/datasets de Mercado Libre (`f4fbd1a`).
- Agent API Fase B commiteada (`5427c9c`) + decisión D9 (`a27b04e`): **los agentes solo
  consultan catálogo**, las compras quedan post-lanzamiento.
- Página `/agentic-commerce` publicada (`b9b00ee`).
- `.gitignore` en la raíz (`661da5f`).

### Sesión B — los fixes de dinero (en curso)
Todos backend, sin contratos. En este orden (de mayor a menor gravedad):

1. **✅ B1 · M13 (CERRADO 2026-12-02)** — `adminCompleteOrder` idempotente y atómico.
   Se agregó el estado transitorio `completing` al enum de `Order.status`/`statusHistory`.
   Antes de mover cualquier fondo/recompensa se hace un **claim atómico** con
   `findOneAndUpdate({_id, status:"reception_confirmed"}, {$set:{status:"completing"}}, {new:true})`:
   ante dos requests concurrentes solo UNA gana y la otra recibe **409 `COMPLETION_IN_PROGRESS`**,
   así no se duplica cashback/referidos/stock. Si el cierre falla ANTES de mover dinero on-chain
   (settle/escrow sin fondear, vendedor sin wallet, montos inválidos), se **revierte el claim** a
   `reception_confirmed` para poder reintentar. Si el fallo ocurre después de mover on-chain, el
   estado `completing` queda para revisión manual (las acreditaciones ya son idempotentes por orden).
   Todo el cuerpo del handler ahora opera sobre el doc fresco devuelto por el claim.
2. **✅ B2 · M14 (CERRADO 2026-12-02)** — RPC caído ≠ liberado. En `adminCompleteOrder`
   (rama transferencia), `adminReleaseGuarantee`, `adminResolvePaymentDispute` y el helper
   `releaseCollateralOnCancelIdempotent`: si `getOrderLock` devuelve `success:false`, **no se
   cierra ni libera nada**; se responde **502 `CHAIN_UNREACHABLE`** para reintentar. La orden
   solo se considera "ya liberada" cuando se **leyó on-chain** y `lockUsd === 0`. Antes el
   patrón `!lockState.success || …` cerraba la orden en la DB dejando el colateral congelado.
3. **✅ B3 · A7 (CERRADO 2026-12-02)** — `rollbackCryptoOrder` y `cancelCryptoOrder` consultan
   la cadena (`getEscrow`) ANTES de borrar/cancelar. RPC caído → **502 `CHAIN_UNREACHABLE`**.
   Escrow fondeado → **NO se borra/cancela como impago**: se reconcilia a `paid`/`group_funded`
   y se registra `releaseRequest` para que el admin reembolse (cancel-escrow). Sin depósito
   on-chain (o ya liberado) → se procede. Cierra el escrow huérfano por cancelación prematura.
4. **✅ B4 · A11-cuadre (CERRADO)** — `applyPendingRewards` ya no se limita a guardar
   `rewardsReservedUsd`: si la reserva aplica MENOS de lo cotizado (carrera), **recalcula y
   persiste** los montos de la orden con el valor realmente reservado (`res.applied`). Se
   agregó `computeRewardsAdjustedAmounts(order, applied)` en `orderController.js`, que recalcula
   `financials.escrowAmountUsd`/`rewardsUsedUsd`/`sellerCreditUsd`, `totalAmount`,
   `productsAmount` y (en crypto) `payment.amountUsdRetained`/`sellerNetUsd` con las mismas
   fórmulas que usan los handlers al construir la orden. Cubre los flujos **bank y crypto
   individuales** de `createOrder` y `orderCryptoController` (ambos llaman a `applyPendingRewards`).
   El group buy queda fuera (no usa recompensas a propósito). **Alcance limitado:** con
   `REWARDS_CHECKOUT_ENABLED=false` (default) el camino no se ejecuta; queda correcto para cuando
   se habilite el gasto de recompensas.
5. **✅ B5 · A8 (CERRADO 2026-12-02)** — tope GLOBAL de gas drip + fail-closed.
   `gasDripService.js` ahora aplica, POR RED, un **presupuesto diario en moneda
   nativa** (`GAS_DRIP_DAILY_BUDGET_<RED>_NATIVE`, ej.
   `GAS_DRIP_DAILY_BUDGET_BASE_SEPOLIA_NATIVE`; 0/sin definir → tope desactivado) y un
   **colchón de seguridad de la wallet admin** (`GAS_DRIP_ADMIN_MIN_BALANCE_<RED>_NATIVE`).
   Antes de firmar: (1) `checkAdminCanPay` lee el balance del admin y, si no cubre
   `drip + colchón` (o si el RPC no responde), **fail-closed**: no se envía ninguna tx y se
   devuelve un mensaje claro (503 `adminInsufficient`); (2) `reserveGlobalBudget` crea una
   fila `pending`/`globalReservation` en `GasDrip`, vuelve a sumar los wei de las últimas 24h
   y, si supera el presupuesto, **borra la fila y corta** — evita el "contar y después entregar"
   (la misma carrera de A10/A11). Se aplica IGUAL a `dripGas` y `dripGasForAgent`: comparten la
   MISMA wallet admin, así que proteger solo a uno dejaría el agujero abierto por el otro.
   `GasDrip` suma `chainId` + `globalReservation` (el hook user-XOR-agentId permite la fila de
   reserva sin dueño). `gasRoutes` mapea los nuevos errores a 503 y avisa al admin por Telegram
   (`gas_drip_rate_limited`). **Probado contra la DB real**: fail-closed, tope global y concurrencia
   (10 requests en paralelo → nunca más drips que el presupuesto; sin filas huérfanas).
   ⚠️ **Alcance**: la reserva se confirma releyendo el total (no una transacción de Mongo): ante
   un exceso muy ajustado puede entregarse como máximo UN drip de más antes de cortar. Es
   suficiente como cota de gasto; no es contabilidad exacta.
6. **✅ A9-nonce (CERRADO 2026-12-02)** — `WALLET_PK` no gestionaba nonces: dos `sendTransaction` concurrentes (dos
   drips a la vez, o drip + liberación de escrow) chocaban con `nonce too low`/`already used` y una fallaba
   (falla cerrado —el drip quedaba `failed` sin consumir presupuesto— pero rompía la disponibilidad).
   **Arreglo:** nuevo `backend/src/services/adminNonceManager.js` con (1) un **mutex** (`runExclusive`) que
   serializa la firma+envío de todas las txs del admin, y (2) un **contador de nonce propio** que reemplaza
   `wallet.getNonce` (ethers v6 pide el nonce vía `getNonce("pending")` en `populateTransaction`). Se aplica a
   los **3 módulos** que usan la wallet admin: `escrowServices`, `blockchainServices` y `gasDripService`. La
   firma+envío va DENTRO del mutex; el `tx.wait()` queda FUERA (no se serializa la espera de minado). Ante un
   error de nonce se re-siembra el contador desde la cadena. **Probado** con provider simulado. ⚠️ La cola es
   en memoria / por proceso: con PM2 `fork` (1 instancia, como hoy) alcanza; si se pasa a `cluster`/varias
   instancias hay que usar un lock distribuido.
6. **✅ B6 · A14 (CERRADO 2026-12-02)** — bloqueo de colateral ajeno a costo cero. Dos
   mitades:
   - **Cancelación sin liberar:** `updateOrder` (rama `updates.status === "cancelled"` con la
     orden en `pending_payment`) marcaba `cancelled` y dejaba el lock del vendedor vivo hasta
     que el admin lo notara (o nunca). Ahora, si hay garantía congelada (`collateralTxHash` o
     `collateralHold.status === "fulfilled"`), deja una `releaseRequest` (pending) para que el
     admin libere on-chain — igual que `cancelOrder` Caso A, porque la liberación sigue siendo
     política del admin — y registra `cancel_executed` en `orderActions`. Se agregó `cancelledAt`
     a la raíz del schema `Order` (antes se escribía pero Mongoose lo descartaba en silencio).
   - **Cap de órdenes abiertas:** `createOrder` cuenta las órdenes ABIERTAS del comprador
     (`awaiting_collateral, pending_payment, verifying_payment, group_funded, paid, shipped,
     reception_confirmed, completing`) antes de crear una nueva y devuelve **429** si supera
     `MAX_OPEN_ORDERS_PER_BUYER` (default 6) en total, o `MAX_OPEN_ORDERS_PER_BUYER_PER_SELLER`
     (default 2) contra un mismo vendedor. `0` (o vacío) desactiva el límite. Corta el abuso
     trivial de saturar holds/locks de un vendedor desde una cuenta. **No** reemplaza la
     barrera definitiva (antigüedad/identidad de cuenta = decisión de negocio); ver B6-future.
7. **✅ B7 · A10 (CERRADO 2026-12-02)** — endpoint de ADMIN para liquidar un retiro de referidos a mano. `POST /api/admin/referral/users/:id/withdraw` con `{ amountUsd, txHash, note? }`: descuenta con **claim atómico** (`findOneAndUpdate` con condición de saldo y sin el mismo `txHash` ya registrado), escribe auditoría en `referral.transactions` (tipo `withdrawn`, `txHash`, nota) y suma a `referral.withdrawn`. Respeta el tope real `computeReferrerWithdrawable`. **Idempotente por `txHash`** (409 si ya registrado → no acredita dos veces). `GET .../withdrawable` indica cuánto transferir. Se agregó `txHash` (String) al subdoc de transacciones (el `refId` es ObjectId). Frontend: botón "Pagar/Retirar" en `AdminReferralRequests`. **Probado contra la DB real**: tope, idempotencia y concurrencia OK.

### Sesión C — el salto a mainnet
7. **A9 / multisig** — decisión de NEGOCIO, no técnica. Con quién, cuántas firmas, qué se
   opera desde el server.
8. **Wallet nueva** — `0xF15b...4A94` es de testnet. Generar una nueva ANTES de tocar fondos reales.
9. **`chains.js` no tiene mainnets** — no hay entrada para Base 8453 / BNB 56 / Polygon 137 en
   `CHAINS` ni `ESCROW_CHAINS`. Lo bueno: la regla **D7** (mainnet nunca hereda defaults de
   testnet, `getGasDripParams` LANZA) ya está implementada y va a fallar fuerte si falta config.
10. **`npm audit fix`** en backend (A16) y frontend (A17, ojo con `xlsx` que no tiene parche).
11. **C1/C1b** — si el repo se va a hacer público: `git filter-repo` para `mtmsk.txt` y rotar
    las credenciales de Transak.

### Verificación en el server antes de lanzar (no requiere código)
```bash
ssh nero "grep -E '^(REWARDS_CHECKOUT_ENABLED|AGENT_PURCHASES_ENABLED|AGENT_TRANSFER_PURCHASES_ENABLED|GAS_DRIP_ENABLED)' /var/www/nero-mvp/backend/.env"
#   REWARDS_CHECKOUT_ENABLED  -> NO debe estar en true (C8)
#   AGENT_*_PURCHASES_ENABLED -> deben estar ausentes o false (D9)
#   GAS_DRIP_ENABLED          -> decidir si se prende en el launch
ssh nero "grep -E '^(ESCROW|COLLATERAL)_CONTRACT_' /var/www/nero-mvp/backend/.env"
#   Solo Base; BSC y Polygon deben estar VACÍAS
```

---

## 6. Cómo retomar en la próxima sesión

```bash
# 1. Verificar que producción está en el commit correcto
ssh nero "cd /var/www/nero-mvp && git log --oneline -1"   # esperado: d372d04 o posterior

# 2. Verificar que solo Base está activa
ssh nero "grep -E '^(ESCROW|COLLATERAL)_CONTRACT_' /var/www/nero-mvp/backend/.env"

# 3. Verificar que los contratos responden
ssh nero "curl -s http://127.0.0.1:4000/api/config/collateral-options | head -c 400"

# 4. Verificar que las rutas cerradas piden auth (401 = existe y pide sesión)
ssh nero "curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4000/api/user/bank-accounts/000000000000000000000000"
```

**Qué leer primero:** este archivo (secciones 3 y 4), y después el hallazgo puntual en
`AUDITORIA-SEGURIDAD-2026-11-27.md`.

**Antes de dar por cerrado C8:** confirmar en el server que `REWARDS_CHECKOUT_ENABLED`
no está en `true`.

**Orden recomendado:** arrancar por el **Bloque 3** — no requiere redeploy y son los que
mueven dinero. A7/A8/A10/A11/A14 y A9-nonce ya cerrados; quedan **A13** (validación al crear orden modo humano) y **A9 (multisig)** — decisión de negocio.
