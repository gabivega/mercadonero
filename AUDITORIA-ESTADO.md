# Estado de la auditoría de seguridad — seguimiento

> **Documento de traspaso.** Leer esto ANTES de `AUDITORIA-SEGURIDAD-2026-11-27.md`.
> Ahí está el detalle técnico de cada hallazgo; acá está qué se hizo y qué falta.
>
> **Última actualización:** 29 de noviembre de 2026
> **Último commit:** `69847bb` (contratos v3 + fix de fallback en `chains.js`)

---

## 1. Resumen ejecutivo

| Categoría | Total | Cerrados | Abiertos |
|---|---|---|---|
| Críticos (C1–C9) | 9 | 3 completos + 2 parciales | 4 |
| Altos (A1–A17) | 17 | 1 parcial (A9 en contratos) | 17 |
| Medios (M1–M27) | 27 | 2 (M1, M5) | 25 |

**La conclusión de la auditoría sigue vigente:** el sistema **no está listo para mainnet**.
El escrow y el colateral ya son seguros a nivel contrato, pero el backend todavía confía
en datos del cliente en varios puntos y queda mucho de "altos" por delante.

**Lo que cambió de fondo:** los contratos se redesplegaron con las correcciones C2/C3/C4
y están verificados on-chain. Lo que falta son, sobre todo, **cambios de backend** (baratos,
sin redeploy) y las decisiones de diseño de A9 (multisig).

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

### Verificación realizada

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

- El archivo `mtmsk.txt` **se borró** del repo, y la wallet se abandonó (se migró a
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

- **Arreglo aplicado:** se agregó **whitelist** (`isAllowedToken` + `allowToken`/`disallowToken`)
  en vez del `immutable` que sugería la auditoría. Se eligió whitelist porque permite rotar
  el token sin redeploy y porque el mismo contrato sirve para varias redes.
- **Verificado:** `depositCollateral` con token no habilitado revierte con
  `"Token no permitido"` (probado con `staticCall` contra la chain).
- `tokenDecimals` también se lee de la whitelist (ya no hay 18 hardcodeado).

#### ✅ C3 — Fondeo del escrow sin validar token/vendedor/comprador — **CERRADO (contrato), PARCIAL (backend)**

- **Contrato:** `fundOrder` toma **`buyer = msg.sender`** (ya no se declara) y exige
  **token habilitado en la whitelist**. Verificado con `staticCall`.
- **PENDIENTE (backend):** `escrowServices.js` / `orderCryptoController.js` **todavía no
  leen** `escrow.token`, `escrow.seller` ni `escrow.buyer` para cruzarlos contra la orden
  antes de marcarla pagada. El contrato ya impide el ataque de token falso y de vendedor
  falso (porque `buyer` es el que firma), pero **falta la verificación defensiva del backend**.
  - **Afecta a:** `backend/src/services/escrowServices.js:182-213`,
    `backend/src/controllers/orderCryptoController.js:251-266`.

#### ✅ C4 — Vía nativa del escrow rota — **CERRADO**

- `fundOrderNative` **eliminada**. `receive()` revierte. `settle` sin rama nativa.
- `fundingMode` en `chains.js`: BSC usa `"token"`, Base y Polygon usan `"token"` en el `.env`
  (el default del código sigue siendo `"native"` — ver M2, todavía abierto).

#### ❌ C5 — Cualquier miembro dispara liberación firmada por el admin — **ABIERTO (verificado 2026-11-29)**

- `backend/src/routes/poolRoutes.js:76` → `POST /api/pool/:id/release-member` sigue montada
  con solo `verifyAuth, attachUser` (**sin `isAdmin`**).
- ⚠️ El comentario en el código dice *"las compras grupales están deshabilitadas hoy: no rompe
  nada"*, pero **la ruta sigue activa en el servidor**. Si el flag de UI está apagado, un
  atacante que conozca el endpoint puede llamarlo igual con `curl`.
- **Arreglo:** una línea (`isAdmin`, o eliminar la ruta si la feature está apagada).
  **No requiere redeploy. Es el más barato de todos los críticos.**

#### ❌ C6 — Cantidad de ítem no validada — **ABIERTO**

- `orderController.js:704,718,792` y `Order.js:26`.
- **Arreglo:** entero entre 1 y un tope, deduplicar productos, `min: 1` + validador en el schema.

#### ❌ C7 — XSS almacenado en el checkout — **ABIERTO**

- `frontend/src/pages/Checkout.jsx:436, 661-665, 488, 912`.
- **Arreglo:** escapar interpolación en modales SweetAlert (helper o `textContent`),
  validar esos campos en el backend, agregar CSP.

#### ❌ C8 — Total con recompensas en USD tratado como ARS — **ABIERTO**

- `orderController.js:1107-1110`, `orderCryptoController.js:109-112`, `config/rewards.js:18-19`.
- **Arreglo:** convertir a ARS o guardar el descuento aparte. **Y** que
  `REWARDS_CHECKOUT_ENABLED` sea **falso por defecto** (hoy es verdadero si falta la env).
- **⚠️ Verificar en el `.env` de producción el valor actual del flag.**

#### ❌ C9 — Grupos: miembros sin pagar cuentan para el descuento — **ABIERTO**

- `poolController.js:354-375, 1040-1065`; `groupBuyOrderController.js:400-456`.
- **Arreglo:** contar solo miembros que fondearon (precio, cupo y cierre).

### Altos

Ninguno de los altos se cerró todavía, salvo lo que toca A9 dentro de los contratos
(`transferAdmin`/`acceptAdmin` en 2 pasos). Lista completa, sin cambios respecto a la
auditoría original:

| ID | Tema | Archivo | Estado |
|---|---|---|---|
| A1 | Cualquier usuario borra cualquier publicación | `productController.js:513-515` | abierto (verificado 2026-11-29: `findByIdAndUpdate(id, {status:"deleted"})` sin filtrar por seller) |
| A2 | Vendedor se auto-aprueba la moderación al editar | `productController.js:1137` | abierto |
| A3 | Mismo agujero en carga masiva | `bulkImportController.js:415` | abierto |
| A4 | Datos bancarios de vendedores públicos | `userRoutes.js:16` | abierto |
| A5 | Posible toma de cuentas (email del body) | `authRoutes.js:33`, `attachUser.js:27` | abierto |
| A6 | `PATCH /api/order/:orderId` no rechaza terceros | `orderController.js:1590-2012` | abierto |
| A7 | Cancelar orden cripto no consulta la cadena | `orderCryptoController.js:399-498` | abierto |
| A8 | Billetera de gas drenable | `gasDripService.js:146-153`, `gasRoutes.js:47` | abierto |
| A9 | Una sola clave controla todo (sin multisig) | varios | **parcial** (contratos en 2 pasos) |
| A10 | Retiro de referidos con condición de carrera | `referralService.js:359-369` | abierto |
| A11 | Doble gasto de recompensas | `orderController.js:960-983, 1247` | abierto |
| A12 | Abuso de referidos | `referralService.js:123-158` | abierto |
| A13 | Sin validar stock/estado/moderación al crear orden | `orderController.js:624` | abierto |
| A14 | Bloqueo de colateral ajeno a costo cero | `orderController.js:1999-2003` | abierto |
| A15 | Reseñas de órdenes nunca pagadas | `reviewController.js:37-49` | abierto |
| A16 | Backend: 11 avisos npm, 2 críticos | `backend/package*.json` | abierto |
| A17 | Frontend: 23 avisos npm (`xlsx` sin parche) | `frontend/package*.json` | abierto |

### Medios

| ID | Tema | Estado |
|---|---|---|
| M1 | `deployEscrow.mjs` escribía `ESCROW_CONTRACT_BSC` pero `chains.js` lee otra | **cerrado** (el script v2 escribe las variables correctas) |
| M2 | Defaults `native`/18 dec en Polygon y Base; chainId desconocido cae a BSC | **abierto** |
| M3 | `NeroCollateral` no registra a qué vendedor pertenece el bloqueo | **abierto** (requiere redeploy + cambio de backend) |
| M4 | `NeroGroupBuy`: fondos atrapados si el precio final sube | **abierto** (contrato fuera del flujo activo) |
| M5 | Sin `SafeERC20` ni whitelist de tokens | **cerrado** (whitelist agregada, no `SafeERC20`) |
| M6–M27 | Resto | **abiertos** |

Además se cerró, no listado en la auditoría: **fallback legacy de `CONTRACT_ADDRESS`** en
`chains.js` (apagaba BSC en el `.env` pero la red reaparecía en silencio). Commit `9ab7a8d`.

---

## 4. Plan de trabajo sugerido (en este orden)

### Bloque 1 — Sin código, alto impacto (30 min)
1. **Rotar credenciales de Transak** (C1b).
2. **Revisar Supabase**: acceso anónimo y por teléfono apagados, confirmación de email prendida (A5).
3. **Verificar en el `.env` de producción** `REWARDS_CHECKOUT_ENABLED` (C8).

### Bloque 2 — Backend, cambios chicos (1–2 días)
Todo sin redeploy. Empezar por los de una línea:
4. `isAdmin` en `release-member` (C5) — **una línea**.
5. Validar `quantity` entero 1..N + schema (C6).
6. Filtrar por dueño el borrado de productos (A1).
7. Lista de campos permitidos en edición y carga masiva (A2, A3).
8. Exigir sesión + orden abierta para datos bancarios (A4).
9. `403` si quien llama no es participante en `PATCH /api/order` (A6).
10. No usar el email del body en `authRoutes` (A5).
11. Escapar HTML en checkout y mails (C7, M10).
12. Corregir el total con recompensas (C8).
13. `npm audit fix` en backend (A16).

### Bloque 3 — Backend, verificación on-chain (2–3 días)
14. Cruzar `escrow.token`/`seller`/`buyer` contra la orden (C3, la parte del backend).
15. Consultar la cadena antes de cancelar/borrar una orden cripto (A7).
16. Límites del gas drip: billetera separada, tope global, reserva atómica (A8).
17. Condiciones de carrera en referidos/recompensas (A10, A11).

### Bloque 4 — Contratos (requiere redeploy y decisiones de diseño)
18. **A9:** admin en multisig + operador con permisos limitados + reembolso por tiempo
    vencido. Esto NO es un cambio de una tarde; hay que decidir el esquema de firmas.
19. M3: registrar el vendedor en el bloqueo de colateral.
20. M2: defaults seguros en `chains.js` (fallar fuerte en vez de caer a BSC).

### Bloque 5 — Resto
21. C9 (grupos), A12–A15, M6–M27.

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

---

## 6. Cómo retomar en la próxima sesión

```bash
# 1. Verificar que producción está en el commit correcto
ssh nero "cd /var/www/nero-mvp && git log --oneline -1"   # esperado: 69847bb o posterior

# 2. Verificar que solo Base está activa
ssh nero "grep -E '^(ESCROW|COLLATERAL)_CONTRACT_' /var/www/nero-mvp/backend/.env"

# 3. Verificar que los contratos responden
ssh nero "curl -s http://127.0.0.1:4000/api/config/collateral-options | head -c 400"
```

**Qué leer primero:** este archivo (secciones 3 y 4), y después el hallazgo puntual en
`AUDITORIA-SEGURIDAD-2026-11-27.md`.

**Orden recomendado:** arrancar por el **Bloque 2** — son los cambios más baratos, no
requieren redeploy y cierran 8 hallazgos (C5, C6, A1, A2, A3, A4, A6, A5).
