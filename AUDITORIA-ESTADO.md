# Estado de la auditoría de seguridad — seguimiento

> **Documento de traspaso.** Leer esto ANTES de `AUDITORIA-SEGURIDAD-2026-11-27.md`.
> Ahí está el detalle técnico de cada hallazgo; acá está qué se hizo y qué falta.
>
> **Última actualización:** 30 de noviembre de 2026
> **Último commit:** `d372d04` — *"fix(seguridad): cierra hallazgos de la auditoria
> (A1, A2, A4, A5, A6, M10, M12)"* (deployado a producción; verificado con `401` en las rutas
> que ahora piden sesión).

---

## 0. Qué se hizo en la sesión del 2026-11-30

Se cerró el **Bloque 2** del plan (backend, sin redeploy): **C5, C6, C7, C8, A1, A2, A3, A4,
A5, A6, C3 (parte backend), C4 (rechazo en backend), M10 y M12**. Todo con `node --check`
limpio, `vite build` limpio y deployado al server (`69847bb → d372d04`).

> ⚠️ **Algunos de estos hallazgos ya estaban cerrados en commits anteriores** (`a7a1619`,
> `544e2ce`, `9ab7a8d`) pero este archivo **no los había reflejado**: seguía marcándolos como
> abiertos. La tabla de abajo se corrigió **leyendo el código real**, no de memoria. Si algo no
> coincide, **gana el código** — verificar antes de "reabrir" un hallazgo.

---

## 1. Resumen ejecutivo

| Categoría | Total | Cerrados | Abiertos |
|---|---|---|---|
| Críticos (C1–C9 + C1b) | 10 | 7 (C2, C3, C4, C5, C6, C7, C8) | 3 (C1 parcial, C1b, C9) |
| Altos (A1–A17) | 17 | 6 (A1, A2, A3, A4, A5, A6) | 11 (A9 parcial) |
| Medios (M1–M27) | 27 | 5 (M1, M5, M10, M12 + hardening de dirección) | 22 |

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
| A7 | Cancelar orden cripto no consulta la cadena | `orderCryptoController.js` (`cancelOrder` / `rollbackCryptoOrder`) | ❌ abierto |
| A8 | Billetera de gas drenable | `gasDripService.js`, `gasRoutes.js` | ❌ abierto |
| A9 | Una sola clave controla todo (sin multisig) | varios | ⚠️ **parcial** (contratos con admin en 2 pasos) |
| A10 | Retiro de referidos con condición de carrera | `referralService.js` | ❌ abierto |
| A11 | Doble gasto de recompensas | `orderController.js` | ❌ abierto |
| A12 | Abuso de referidos | `referralService.js` | ❌ abierto |
| A13 | Sin validar stock/estado/moderación al crear orden | `orderController.js` | ❌ abierto |
| A14 | Bloqueo de colateral ajeno a costo cero | `orderController.js` | ❌ abierto |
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
| M13–M19 | Atomicidad de `adminCompleteOrder`, RPC caído = "liberado", floats, confirmaciones, wallet sin prueba de posesión, Zipnova fallback, sin `helmet`/CSP/rate limit | ❌ abiertos |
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
4. Consultar la cadena antes de cancelar/borrar una orden cripto (**A7**):
   hoy, si el depósito ya estaba minado pero la orden no figura `funded`, se cancela solo en
   la base y los fondos quedan atrapados (`cancelOrder` / `rollbackCryptoOrder`).
5. Límites del gas drip: billetera separada, tope global, reserva atómica (**A8**); mover el
   rate limit por `opType` al backend (hoy vive en `localStorage`).
6. Condiciones de carrera en referidos/recompensas (**A10, A11**) — `findOneAndUpdate` con
   condición de saldo.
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
- **Archivos sin versionar en el working tree** (no son de la auditoría; decisión pendiente):
  `backend/scripts/_cleanMacrotecno.mjs`, el xlsx de precios de Macrotecno y
  `plantilla-importacion-productos.xlsx`.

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
mueven dinero, que hoy están todos abiertos (A7, A8, A10, A11, A13, A14).
