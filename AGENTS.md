# AGENTS.md — Guía de contexto para agentes de IA

> **LEÉ ESTO PRIMERO** antes de explorar el repo. Resume la arquitectura, convenciones,
> dominios de negocio y trampas conocidas. Objetivo: ahorrar tokens y evitar errores
> repetidos. Si algo acá contradice al código, **gana el código** y actualizá este archivo.

Proyecto: **Mercado Nero / MVP** — marketplace con escrow cripto on-chain, colateral de
vendedores, compra grupal (pools), referidos y cashback. Mercado argentino (ARS/USD).

---

## 0. ESTADO DEL PROYECTO Y PRIORIDAD #1 (leer antes de proponer trabajo)

**Foco de NEGOCIO actual (2026-12): las ventas.** El sistema está construido
(contratos, checkout, colateral, agentes, solicitudes), pero **todavía no se vendió nada**.
Antes de agregar features, el trabajo prioritario es **cerrar el embudo de compra**:

1. **Entrada de comprador (barrera más alta).** Hoy `ProductDetail.handleBuyNow` hace
   `addToCart` + `navigate("/checkout/:sellerId")`, y `Checkout.jsx` corta con
   `if (!authenticated || !dbUser) return <AuthOnboarding .../>`: **para comprar HAY que
   crear cuenta Supabase + DNI + teléfono + dirección** ANTES de ver el precio final. Es lo
   último que se toca del embudo y lo primero que abandona el comprador.
2. **Vendedores.** Hoy vender es por invitación (`shop.approved`) y sin tienda propia
   habilitada no hay nada visible. Ver §5b.
3. **Cerrar el ciclo de una venta real end-to-end** (orden → pago → envío → confirmación
   → liberación del colateral) en producción, no en testnet.

> ⚠️ **Cambios de EMBUDO = decisión de producto, no de agente.** Tocar el checkout, la
> caja o el onboarding sin pedido explícito rompe flujos auditados (§9). Si la tarea es
> "mejorar la conversión", primero MEDIR: hoy no hay analítica de embudo; hay que elegir
> una herramienta (GA4 / Plausible) **antes** de reescribir el embudo.

### 0b. CHECKOUT — dónde están las barreras (mapa rápido)

| Paso | Archivo | Qué bloquea |
|---|---|---|
| "Comprar ahora" / "Agregar" | `pages/ProductDetail.jsx` (`handleBuyNow`, `handleAddToCart`) | Nada: agrega al carrito y navega al checkout. |
| Render del checkout | `pages/Checkout.jsx` (≈1468) | `if (!authenticated || !dbUser)` → monta `AuthOnboarding` (sin login no se ve el checkout). |
| Buyer auth (modal) | `components/AuthOnboarding.jsx` | 3 pasos: login (magic link/OAuth), nombre+apellido+DNI+teléfono (`validateStep2`), dirección con CP real (`validateStep3`). Guarda con `PUT /api/user/update-profile`. |
| Datos obligatorios | `Checkout.jsx` (`isProfileIncomplete`, `dataModalOpen`) | Si el perfil está incompleto abre un modal propio (paso 1: nombre/apellido/DNI/teléfono; paso 2: dirección). |
| Confirmación | `Checkout.jsx` (`handleFinalConfirm` / `handleCryptoConfirm`) | `POST /api/order/create` con `verifyAuth` + `attachUser`: el usuario **YA existe** en Mongo con datos válidos. |
| Métodos de pago | `Checkout.jsx` (`acceptsTransfer` / `acceptsCrypto`) | Requiere que TODOS los productos acepten el método (`product.payment`). |
| Cripto | `handleCryptoConfirm` | Wallet Crossmint creada + saldo en la red elegida + gas drip. **Es la barrera más técnica.** |

**Conclusión operativa:** *no existe* compra como invitado. El `buyer` de una `Order`
humana es siempre un `User._id`; el único camino sin cuenta es la Agent API
(`createdByAgent` + `buyerSnapshot`, §7c-bis). Un checkout de invitado exige definir a
quién se le reembolsa, quién puede disputar y cómo ve los datos bancarios: es un
**rediseño**, no un tweak.

---

## 1. Stack

- **Frontend:** React + Vite (`frontend/`). Entry en `src/`, rutas/estilos con Tailwind.
- **Backend:** Node + Express (ESM) + Mongoose (`backend/`). Entry `backend/index.js`.
- **DB:** MongoDB (Atlas).
- **Auth:** **Supabase Auth** — ÚNICA fuente (Privy ELIMINADO, ver §7).
- **Wallets / on-chain:** **Crossmint** (`@crossmint/wallets-sdk`) para firma de wallet.
- **Blockchain:** BSC, Base, Polygon — escrow (`NeroEscrow`), colateral (`NeroCollateral`)
  y compra grupal (`NeroGroupBuy`). ABIs en `backend/contracts/`.
- **Envío:** Zipnova (integrado desde backend). **Emails:** Resend.
- **Pagos:** transferencia bancaria (flujo colateral) o cripto (escrow USDT/USDC).

> ⚠️ **DOCS vs CÓDIGO.** Ver `backend/PENDIENTES_FINAL.TXT` (fuente viva del backlog).
> Ojo: `featureFlags.js` tiene `SOCIAL_SELLING_ENABLED = false` **y** `BannerCarousel.jsx`
> navega a **`/compras-grupales`**: si esa ruta redirige, esos banners (desktop y mobile)
> son callejones sin salida. Revisar antes de lanzar.

---

## 2. Cómo levantar

```shell
# Backend (puerto 3000)
cd backend && node index.js        # o: npm run dev (nodemon)
# Frontend
cd frontend && npm run dev          # Vite dev server (5173)
```

- El frontend usa `VITE_SERVER_URL=http://localhost:3000` (sin proxy de Vite).
- **CORS** en `backend/index.js` solo permite `localhost:5173` y dominios de prod.
- **Crons** (limpieza de órdenes, sync Elit) están DESACTIVADOS salvo env explícito.

---

## 2b. DESPLIEGUE — FLUJO OBLIGATORIO tras CUALQUIER cambio

> **REGLA.** Todo cambio que quede listo **se commitea, se pushea y se despliega al
> server de producción**. No alcanza con `git push`: el server NO se actualiza solo —
> tiene que correr el script de deploy. Trabajar solo en local y decir "listo" es un
> error: producción queda con la versión vieja y el bug "sigue existiendo".

### Acceso SSH (ya configurado — usá el alias)

```shell
ssh nero        # → root@31.220.90.55, con ~/.ssh/id_ed25519
```

- **IP de producción: `31.220.90.55`** (Contabo, host `vmi2740913`).
- La clave que AUTORIZA el server es **`id_ed25519`** (no `id_rsa`).
- `~/.ssh/config` define los alias `nero` (oficial), `server-gabi.vps` y
  `contaboServer` (legacy, re-apuntados al mismo host).
- ⚠️ Si otra sesión "no detecta" el server: casi siempre es porque usa una IP/clave
  vieja. Verificar el `~/.ssh/config` antes de tocar nada.
- ⚠️ Al reescribir `~/.ssh/config` usar **UTF-8 SIN BOM** ([System.IO.File]::WriteAllText
  con `UTF8Encoding($false)`): un BOM rompe el parseo (`Bad configuration option`) y
  deja el SSH inutilizable para TODAS las sesiones.

### Paso a paso

```shell
# 1) Verificar estado y que no haya otra cosa sin commitear de rebote
cd C:\dev\mercadonero && git status --short

# 2) Probar el cambio LOCALMENTE antes de commitear
cd frontend && npx vite build          # frontend: build limpio
# backend: node --check <archivo>      # para cada .js tocado

# 3) Commit (en bloques por tema, mensaje en español)
git add <archivos> && git commit -m "tipo(area): resumen" -m "por qué..."

# 4) Push a origin/main
git push origin main                   # esperado: "abc1234..def5678  main -> main"

# 5) Deploy en el server (pull + npm ci + build + pm2 + healthcheck)
ssh nero "cd /var/www/nero-mvp && bash deploy.sh 2>&1 | tail -40"

# 6) VERIFICAR que el server quedó en el commit nuevo
ssh nero "cd /var/www/nero-mvp && git log --oneline -1"
```

El script `deploy.sh` (en la raíz del repo, copiado en `/var/www/nero-mvp/`) hace:
guardar commit previo → `git fetch`/`reset --hard origin/main` → `npm ci` backend →
**verificar que todos los imports del backend resuelvan** → `npm ci` frontend (salteado
si el `package-lock.json` no cambió) → `npx vite build` → `pm2 restart nero-mvp` →
`systemctl reload nginx` → healthcheck (`http://127.0.0.1:4000/health`) → probe HTTPS.
**Si algo falla, hace ROLLBACK automático** al commit anterior.

### Verificaciones mínimas post-deploy

```shell
ssh nero "cd /var/www/nero-mvp && git log --oneline -1"        # commit correcto
ssh nero "curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4000/api/<ruta>"
#   401 = la ruta EXISTE y pide auth  ✅
#   404 = NO está registrada          ❌ (deploy no tomó / falta export)
```

- Para un cambio de **frontend**, confirmar que el texto nuevo está en el bundle:
  `grep -c '<texto nuevo>' frontend/dist/assets/index-*.js` en el server.
- Avisar al usuario que recargue con **Ctrl+Shift+R** (si no, ve el bundle cacheado).

### ⚠️ `backend/.env` NO viaja con el deploy

Está en `.gitignore` (correcto, es secreto). Si un cambio necesita una variable nueva,
**hay que agregarla A MANO en el server** y reiniciar con `pm2 restart nero-mvp --update-env`.
El script no la crea ni la valida. Síntoma típico: el código está deployado pero la feature
"no se ve" porque la env está vacía y el servicio es no-op silencioso.

### ⚠️ Scripts manuales NO se ejecutan solos

Los scripts de mantenimiento (`backend/scripts/*.mjs`, p.ej. `repriceElitProducts.mjs`,
`cleanElitProviderCategorySpecs.mjs`) modifican DATOS y son intencionalmente manuales:
el deploy no los corre. Correrlos aparte, primero sin `--apply` para ver el dry-run,
y con el usuario informado.

---

## 3. Convenciones de código

- **Idioma:** comentarios, mensajes de UI y de API en **español (es-AR)**. Código
  (variables/funciones) en inglés o español según el dominio; respetá el estilo local.
- **Estilo:** comentarios de bloque **explicativos del "por qué"** (hay mucho comentario
  contextual valioso; mantené ese estilo, no lo borres).
- **Comentarios de sección:** usan separadores `// ═══...` en bloques importantes.
- **Mensajes al usuario:** en español, tono cercano/rioplatense ("tenés", "usá", "revisá").
- **API:** respuestas `{ success, message, ...data }`. No rompas ese contrato.
- **Errores:** devolvé `status` + `message` en español. Códigos de bloqueo con `blocked`
  (ej `blocked: "approval"`, `blocked: "wallet"`, `blocked: "onboarding"`).
- **Ediciones:** NO uses `read_file` a ciegas si sospechás desincronización (ver §9).

---

## 4. Arquitectura backend

### Rutas → `backend/src/routes/*.js`
Cada dominio: `product`, `order`, `cart`, `user`, `auth`, `admin`, `pool`, `shipping`,
`elit`, `flaming`, `directcar`, `tiendanube`, `my-store`, `cashback`, `referral`,
`rewards`, `review`, `notification`, `message`, `redirect`.

Montaje en `index.js`. **`/api/admin`** tiene dos routers: el principal y
`adminStoreRoutes` montado aparte en `/api/admin/store-connections`.

### Middlewares y ORDEN CRÍTICO
- `verifyAuth` → valida SOLO contra Supabase e inyecta `req.user = { did, email, authSource:"supabase" }`.
- `attachUser` → busca el User de Mongo (por `supabaseId`, fallback `email`) e inyecta
  `req.user._id`, `req.user.role`, `req.user.walletAddress`.
- `isAdmin` → `req.user.role === "admin"` o email en `ADMIN_EMAILS`. **Requiere `attachUser` ANTES.**
- `requireSellerOnboarding` → para CREAR/importar publicaciones (TODAS). Bloquea si:
  `blocked:"onboarding"` (falta onboarding), `blocked:"approval"` (tienda en lista de
  espera, sin aprobar) o `blocked:"wallet"` (producto de pago sin wallet). Aplica a
  `POST /create` y `POST /bulk-import`. Ver §5b (waiting list).

Orden típico en admin: `verifyAuth, attachUser, isAdmin, handler`.

- `requireElitAccess` → gate del CATÁLOGO DE PROVEEDORES (Elit). Deja pasar a
admins (`role` o `ADMIN_EMAILS`) **o** a emails en `ELIT_ALLOWED_EMAILS`
(`.env`, separados por coma, minúsculas). Se monta como
`[verifyAuth, attachUser, requireElitAccess]` en `elitRoutes.js`. Cierra la
brecha de que antes CUALQUIER user logueado podía pegarle a `/api/elit/*`.
En el front, `useUserStore.canUseElitCatalog` (admin o email en
`VITE_ELIT_ALLOWED_EMAILS`) muestra el link "Proveedor" y gatea la ruta.
⚠️ Compara contra el email de la JWT de Supabase (`req.user.email`), no el
del perfil. Cuenta habilitada hoy: `atomichardware@protonmail.com`.

### Modelos (`backend/src/models/`)
`User`, `Product`, `Order`, `Pool`, más configs (`ReferralConfig`, escrow, etc.).
- **User:** `supabaseId` (opcional, sparse) + `role`. El campo `privyDid` fue **eliminado**.
- **Product:** ver §5 (moderación) y `moderation`, `sale`, `socialSelling`, `referral`,
  `payment`, `shipping.delivery`, `providerRef`, virtual `availableStock`.
- **Order:** estados y campos de colateral/escrow/disputa (ver §6).

---

## 5. Aprobación en DOS niveles (CRÍTICO para visibilidad)

Hay **dos aprobaciones independientes** que NO hay que confundir:

| Nivel | Campo | Quién | Efecto |
|---|---|---|---|
| **Tienda** | `user.shop.approved` | Admin (`PATCH /api/admin/users/:id/shop`) | Permite al vendedor **PUBLICAR** |
| **Publicación** | `product.moderation.status` | Admin (`POST/PATCH /api/admin/products/...`) | Permite que **SE VEA** en catálogo |

- La aprobación de tienda exige onboarding (`shop.active === true`) para aprobar.
- Al **desactivar tienda** o **suspender cuenta**, se pausan sus productos `active→paused`.

### 5b. WAITING LIST (lista de espera) — flujo de acceso a vender
En esta etapa **vender es por invitación**. `shop.active=true` + `shop.approved=false`
se interpreta como **"en lista de espera"**. Reglas vigentes:
- **El onboarding es un MURO DE ENTRADA**, pero **el modal NO se abre solo**. Antes
  `CreateProduct` lo abría con un `useEffect` al detectar sesión sin `shop.active`, y eso
  tapaba la página de beneficios (propuesta de valor, comisión, condiciones) justo al
  usuario nuevo. Ahora se dispara **solo desde un CTA**: `handleWantToSell`
  ("Quiero vender" en `SellingBenefits`) o el botón "Completar mis datos" de la tarjeta
  de lista de espera. El bloqueo real se mantiene a nivel de render: sin
  `shop.approved === true` **NO se muestran formularios ni el selector de tipo**. Aplica
  a TODOS los tipos (productos, vehículos, inmuebles, servicios).
- **`VenderPage.jsx` fue BORRADO:** era código muerto (la ruta `/vender` apunta a
  `CreateProduct`) y tenía un `useEffect` después de un `return` (rompe las reglas de
  hooks) más un `navigate('/vender')` hacia la misma ruta. No lo resurrectes.
- **Onboarding = 2 pasos** (datos de usuario + datos de tienda). **YA NO pide datos
  bancarios** (se administran en el Perfil / `BankAccountSection`). Ver
  `completeSellerOnboarding` en `userController.js` y `requireSellerOnboarding.js`.
- Al completar: queda en lista de espera, mensaje *"Serás notificado cuando estés
  habilitado para vender"*. **No se reintenta publicar** (el draft/`force` se eliminó).
- **Wallet**: se sigue exigiendo, pero **solo para Productos de pago** (no clasificados)
  y recién al publicar (post-aprobación). Es manual desde "Mi Billetera".
- `requireSellerOnboarding` bloquea: `onboarding` (falta `shop.active`) → `approval`
  (hay `active` pero no `approved`) → `wallet` (producto de pago sin `walletAddress`).
- Modo `SellerOnboarding mode="edit"` (`SellerDashboard`): edita solo pasos 1-2, sin tocar
  bancarios (sin cambios de comportamiento).
- Publicación "editable": si un producto `approved` se edita, **vuelve a `pending`**.
- Visibilidad pública: `getProducts`/`getProductById` exigen
  `status:"active"` **Y** `moderation.status:"approved"` (y vendedor `accountStatus:"active"`).
- Nace en `pending` por defecto → los productos nuevos NO se ven hasta aprobarse.
- **Excepción:** los importadores de scraping (`importDirectcarToUser.mjs`, etc.) pueden
  crear con `moderation: { status: 'approved' }` deliberadamente (datos de test).

> **Blindaje resuelto:** la regla "tienda NO habilitada ⇒ nada visible" se REVALIDA
> en `getProducts`, `getProductById` y `getPublicUserProfile` mediante el helper
> `sellerCanSellPublicly` (`productController.js`). Exige `accountStatus:"active"` **Y**
> `shop.active` **Y** `shop.approved`. Es la segunda barrera: `PATCH /api/admin/users/:id/shop`
> ya pausa los productos (`active→paused`) al desactivar la tienda, pero así no depende de
> que nadie se acuerde de pausarlos (cubre scripts, importadores y bugs futuros).

### 5c. MENÚ DE CATEGORÍAS: derivado de PRODUCTOS EXISTENTES (no lista fija)

> **Regla:** si no hay productos visibles de la categoría X, **X no aparece en el menú**.
> No tiene sentido permitir navegar a una página que dice "todavía no hay productos".

- **Fuente de verdad del MENÚ = productos existentes.** `GET /api/product/categories`
  (`getVisibleCategories` en `productController.js`) devuelve los slugs de categoría con
  al menos un producto **visible**, aplicando la MISMA regla que `getProducts`
  (`status:"active"` + `moderation.status:"approved"` + `sellerCanSellPublicly` + wallet
  si es producto de pago). Devuelve solo slugs; el front los traduce a nombre con
  `data/allCategories.js`.
  - **Por qué no un `distinct` solo:** la visibilidad depende del vendedor (tienda/wallet),
    que no se puede evaluar en un `distinct`. Se usa `distinct` para acotar candidatas
    (≤32) y luego se valida por categoría con proyección mínima.
- **Front:** `Utils/useVisibleCategories.js` (hook con cache en módulo + suscriptores).
  Usado por `Header.jsx` (desktop y mobile). Muestra **spinner** mientras carga y un
  mensaje explícito si no hay ninguna categoría (nunca un dropdown vacío).
- **`frontend/src/data/categories.js` FUE BORRADO.** Era una lista fija con slugs que no
  existen en el catálogo (`supermercado`, `hogar-y-muebles`, `televisores`, `moda`,
  `para-tu-negocio`, `mas-vendidos`, `tiendas-oficiales`) → todos callejones sin salida a
  "Sin resultados". **No la resurrectes.**
- **⚠️ NO confundir las dos fuentes:** el menú es dinámico (productos), pero el **selector
  del formulario de publicación** sigue siendo `config/launchCategories.js` (lista FIJA).
  Si el selector se derivara de productos, un vendedor nuevo vería un dropdown vacío
  (problema del huevo y la gallina). Ver §5b.
- **Solo Productos** habilitado: Vehículos, Inmuebles y Servicios están con candado
  (`ListingTypeSelector`) y no deben aparecer en el menú. Como la regla es "sin productos
  no hay entrada", desaparecen solos.
- **⚠️ ORDEN DE RUTAS:** `GET /categories` va **antes** de `GET /:id` en `productRoutes.js`,
  si no Express lo matchea como un id y devuelve 404.
- **Cache:** es por sesión (módulo). Si se aprueba/publica un producto y querés ver la
  categoría nueva sin recargar, llamá `invalidateVisibleCategories()`.

---

## 6. Flujo de órdenes / pagos

- Estados (aprox.): `pending_payment`, `verifying_payment`, `paid`, `shipped`,
  `reception_confirmed`, `completed`, `cancelled`, `expired` (+ `awaiting_collateral`).
- **Colateral:** el vendedor bloquea garantía on-chain (BSC custom); su liberación exige
  verificar on-chain (`collateral-status`) y el buffer de seguridad antes de completar.
- **Escrow crypto:** el comprador fondea el contrato; fondos retenidos hasta
  `reception_confirmed`. Liberación manual (`release-escrow`) o cancelación/reembolso
  (`cancel-escrow`).
- **Buffer de seguridad:** `reception_confirmed` → `releaseEligibleAt`; `adminCompleteOrder`
  exige buffer cumplido salvo `force:true` (registra en auditoría).
- **Disputas:** `dispute.exists/status`; resolver con `resolve-payment-dispute`,
  `open-dispute`, `close-dispute`. Cerrar disputa NO mueve fondos (se hace aparte).
- **Grupos de compra (pools):** `createPool`/`joinPool` exigen wallet + saldo (fondeo
  on-chain). `closePool` crea órdenes; con 1 solo member → refund. `reservedStock` reserva
  unidades; `availableStock = stock - reservedStock` (virtual).

### 6b. BYPASS DE COLATERAL AL CREAR LA ORDEN (por vendedor, default OFF)

`user.shop.collateral.bypassOnCreate` (default `false`). Cuando es `true`, al crear una
orden por transferencia **NO se exige congelar el colateral del vendedor**: la orden nace
directo en `pending_payment`, sin pasar por `awaiting_collateral` y sin lock on-chain.

- **Por qué existe (decisión de negocio):** con el flujo normal el VENDEDOR debe depositar
  el colateral *antes* de que el comprador transfiera. Si alguien crea una orden de $3M ARS
  y nunca paga, el vendedor inmovilizó capital por una venta que no existió. El bypass deja
  que un vendedor de confianza (la tienda propia) no dependa de tener el capital en ese
  instante. **NO es un white label**: es un flag por vendedor.
- **Alcance ESTRICTO — solo saltea la CARGA al crear:**
  - El COMPRADOR no se entera: el checkout, el mensaje de respuesta (`"Orden creada con
    exito"`, **igual** en ambos caminos) y el mail son idénticos. No se expone el flag.
  - La liberación/cierre NO cambia: `getOrderLock` sobre un orderId que nunca se lockeó
    devuelve `lockUsd: 0` → `alreadyReleased === true` → no se reenvía tx. Es idempotente.
  - `collateralChainId` queda `null` en la orden de bypass (los handlers hacen
    `|| DEFAULT_CHAIN_ID`, así que no rompe nada).
- **Helper único:** `backend/src/services/collateralPolicy.js`
  (`sellerBypassesCollateralOnCreate`, `collateralAmountToLockUsd`). Compara
  `=== true` (un string `"true"` o `1` NO habilita el bypass).
- **Auditoría:** la orden guarda `financials.collateralAmountUsd = 0` y
  `financials.collateralBypassed = true` (visibles en el panel admin; NUNCA al comprador).
  ⚠️ Ambos DEBEN estar declarados en el schema de `Order`, si no Mongoose los descarta.
- **Cómo prenderlo:** `cd backend && node scripts/setCollateralBypass.mjs --email=<mail>`
  (dry-run). Con `--apply` lo aplica; `--off --apply` lo apaga. Es manual a propósito: no
  hay endpoint admin y el deploy NO lo corre.
- **⚠️ El flujo de agentes IA (`agentBankTransferService.js`) NO usa este flag todavía**: sus
  endpoints están apagados por `AGENT_TRANSFER_PURCHASES_ENABLED`. Si se prende, hay que
  pasarle el mismo helper.

### 6c. BADGE DE VERIFICACIÓN (azul / dorado) — solo prestigio visual

`user.verificationLevel` (`"none"|"blue"|"gold"`). **Hoy es SOLO gamificación**: no cambia
comisión, límites ni plazos. Las reglas del dorado se definirán más adelante; el objetivo
actual es que el badge EXISTA y se pueda asignar.

- **`verificationLevel` es la fuente de verdad.** `isVerified` (booleano legacy) se conserva
  en espejo: un hook `pre("save")` en `models/User.js` lo sincroniza
  (`isVerified === (level !== "none")`). Si alguien setea `isVerified: true` sin nivel, sube
  a `"blue"` (NUNCA a gold: el dorado es explícito).
  ⚠️ **`updateMany`/`findByIdAndUpdate` NO disparan el hook.** Si querés apagar el badge,
  seteá `level="none"` **y** `isVerified=false` en el mismo update, o usá `save()`.
- **El nivel se DERIVA en producto, no se copia.** `Product.sellerIsVerified` es un snapshot
  que se desactualiza al cambiar el vendedor. `getProducts`, `getProductsByIds` (`/featured`)
  y `getProductById` inyectan `sellerVerificationLevel` en tiempo real desde el `User`
  populado (los `select` incluyen `verificationLevel`). El front prioriza ese campo y cae a
  `sellerIsVerified` → "blue". ⚠️ Si se agrega un endpoint nuevo que devuelve productos
  (búsqueda, tienda, carrusel), hay que inyectarlo también o ese listado queda sin check.
- **Front:** `components/VerificationBadge.jsx` (única fuente de color). Usado en
  `ProductCard.jsx`, `ProductDetail.jsx` (junto a "Vendido por") y `UserProfilePage.jsx`
  (avatar + pill). `resolveVerificationLevel()`
  normaliza; `VERIFICATION_COLORS` tiene la paleta (azul `#3483FA`, dorado `#D4A017`).
- **Asignar:** `cd backend && node scripts/setVerificationLevel.mjs --email=<mail> --level=gold`
  (dry-run). Con `--apply` aplica. `--level=none --apply` lo quita. Manual, como el colateral.
- **Migración:** `scripts/migrateVerificationLevel.mjs` sube los `isVerified:true` existentes
  a `"blue"` (una sola vez, idempotente: dry-run → `--apply`).
- **El botón "Obtener Verificado" de `Profile.jsx`** sigue sin hacer nada a propósito (lee
  `profile.verification?.isVerified`, un objeto que el backend no devuelve). Se activará
  cuando exista el flujo de solicitud.

---

## 7. AUTH: Supabase (Privy ELIMINADO) — IMPORTANTE

**TODO EL RESIDUO DE PRIVY FUE LIMPIADO.** Detalle de lo que se hizo y por qué:

- **`verifyAuth`** valida SOLO contra Supabase. Se quitó el fallback a Privy.
  Inyecta `req.user = { did, email, authSource:"supabase" }`. El campo `did` se
  conserva como NOMBRE (es el uuid de Supabase) porque decenas de handlers hacen
  `req.user.did`; renombrarlo obligaría a tocar todo el backend sin ganar nada.
- **`supabaseId` NUNCA debe persistirse en `null`** (dejar AUSENTE): `sparse` excluye
  campos ausentes, pero `null` SÍ colisionaría en el índice único. Para asegurar los
  índices corré `cd backend && node scripts/fixUserIndexes.mjs` (**en cada entorno nuevo**).
- **`middleware/auth.js` fue BORRADO.** Era un `verifyPrivyToken` que NADIE importaba
  (0 usos). Si lo ves referenciado en algún doc viejo, está mal.
- **`@privy-io/server-auth` y `@privy-io/react-auth` fueron DESINSTALADOS** de ambos
  `package.json` y del `node_modules`. No los reinstales.
- **Modelo `User`:** el campo `privyDid` se **eliminó del schema**. El índice
  `privyDid_1` se borra de la DB con `fixUserIndexes.mjs`.
- **`ADMIN_PRIVY_ID` eliminado** de `isAdmin.js`. Admin = `role === "admin"` o email
  en `ADMIN_EMAILS`.

**Qué SE CONSERVA a propósito (NO lo borres):**

- `frontend/src/Utils/authClient.jsx`: es una capa de compatibilidad con la FORMA de
  la API de Privy (`usePrivy`, `AuthProvider`). Por debajo usa Supabase. **68 archivos**
  importan `authClient`. Reescribir esos imports no aporta nada y arriesga romper.
- `frontend/src/Utils/authWallets.jsx`: expone **solo `useWallets()`**, que 5 componentes
  usan y de donde leen `wallets?.[0]?.address`. **`useCreateWallet()` se borró** (era un
  no-op que nadie llamaba).

**La firma de wallet on-chain NUNCA usó Privy:** pasa por **Crossmint**
(`frontend/src/Utils/crossmintWallet.js`, `@crossmint/wallets-sdk`). Crear wallet =
`createUserWallet` / `ensureUserWallet`, NO `useCreateWallet`.

---

## 7b. GAS PATROCINADO (drip multi-chain) — leer antes de tocar wallets

**La plataforma paga el gas** de las smart wallets Crossmint (firma EVM 100% client-side).
NO hay gas sponsorship premium (Crossmint lo exige en plan pago, sin pricing público) y
**el pago de fee en USDC propio sólo existe en Solana smart wallets**, no en EVM.

- **Modelo:** DRIP. `backend/src/services/gasDripService.js` transfiere moneda nativa
  (BNB/POL/ETH) desde `WALLET_PK` (wallet admin) al user, just-in-time, si su balance
  nativo < `GAS_DRIP_MIN_NATIVE`. Es **multi-chain** (resuelve provider+admin por
  `chainId` vía `getEscrowChainConfig`). Anti-abuso propio: `GAS_DRIP_MAX_PER_DAY`
  (default 5) + auditoría en el modelo `GasDrip`.

- **TOPE GLOBAL + FAIL-CLOSED (A8, cerrado 2026-12):** ademas del tope por usuario, hay un
  **presupuesto diario en moneda nativa POR RED** (`GAS_DRIP_DAILY_BUDGET_<RED>_NATIVE`, ej.
  `GAS_DRIP_DAILY_BUDGET_BASE_SEPOLIA_NATIVE`) con **reserva atomica** en `GasDrip`
  (`globalReservation`), y un **colchon minimo de la wallet admin** (GAS_DRIP_ADMIN_MIN_BALANCE_<RED>_NATIVE).
  Si el admin no cubre drip+colchon, NO se firma nada y `/api/gas/ensure` responde **503 adminInsufficient**.
  La reserva global se crea ANTES de firmar (nunca contar y despues entregar). Se aplica IGUAL a
  `dripGas` y `dripGasForAgent` (misma wallet). 0/sin definir -> tope desactivado.

- **Nonce de la wallet admin:** `WALLET_PK` NO serializa txs. Dos drips concurrentes (o drip +
  liberacion) chocan con `nonce too low`; el que pierde queda `failed` (no consume presupuesto,
  es fail-safe) pero es DISPONIBILIDAD. Arreglar con una cola de firmas antes de mainnet.
- **Endpoint puente:** `POST /api/gas/ensure` (`backend/src/routes/gasRoutes.js`, montado
  en `/api/gas`). Body `{ chain: "polygon-amoy"|"base-sepolia"|"bsc-testnet", opType }`.
  **Idempotente** (si ya tiene gas → `skipped`). 429 si superó el límite diario.
  Existe porque las tx NO pasan por el backend: el frontend pide el gas ANTES de firmar.
- **Frontend:** `Utils/ensureGas.js` (llama al endpoint), `config/opPolicy.js` (cuotas/hora
  + mínimos: send 2/h & mín US$1 · withdraw_collateral 2/h & mín US$5 · deposit_collateral
  5/h & mín US$20 · funding 15/h), `Utils/opRateLimit.js` (ventana deslizante 1h en
  localStorage por `address:chain:opType`).
- **Flujos enganchados:** `WalletPage.handleSend`, `CollateralManager.handleDeposit` y
  `handleWithdraw`. Patrón: mínimo → rate limit → `ensureGas` → firmar → `registerOp`.
- **⚠️ `OP_POLICY.enforce = false` HOY:** las cuotas solo AVISAN (no bloquean) en testnet.
  En producción → `true`. La barrera DURA actual es el **drip** + `GAS_DRIP_MAX_PER_DAY`.
  OJO: el rate limit vive en `localStorage` del navegador → es UX, NO seguridad; un script
  lo borra y lo saltea. Lo infalsificable hoy es el tope de drips del backend. Para cerrarlo
  de verdad, mover el conteo al backend (el `opType` YA llega a `/api/gas/ensure` y se
  descarta) contando por tipo en la colección `GasDrip`.
- **Sección "Garantías de Vendedor"** (`CollateralManager` en `WalletPage`): gateada por
  `isSeller && shopEnabled`, donde `shopEnabled = shop.active && shop.approved`. NO alcanza
  con `isSeller`/tener productos: un vendedor en lista de espera o con tienda desactivada
  puede conservar publicaciones viejas y NO debe ver la sección.
- **NO** "se puede pagar el gas de otra persona" firmando una tx propia: en ERC-4337 el
  `msg.sender` de la UserOp es la smart wallet del user. La única forma es **pre-drip**.
- Migración a producción: Base + USDC único; evaluar paymaster con spend cap
  (Pimlico/Alchemy); rate limit al backend. Ver `pendientes.txt` (sección ANTI-ABUSO).

---

## 7c. AGENT API — registro autónomo de agentes IA (Fase A)

**Objetivo del negocio:** que un LLM que llega a `mercadonero.com` se **registre**, consulte el
**catálogo** y **publique pedidos de compra** (demanda inversa), sin intervención humana salvo
el OTP (que es la barrera anti-abuso a propósito). La compra es **Fase B**, no existe aún.

> ⚠️ **AUTH = OTP POR ACCIÓN, NO API KEY.** El registro (`/verify`) NO emite `apiKey` ni wallet:
> deja la cuenta **activa**. Cada acción sensible pide un `agentId` + `otp` (6 dígitos al
> `ownerEmail`, TTL 5 min, single-use, atado a un `purpose`). El viejo `verifyAgentAuth`
> (Bearer `nero_sk_…`) existe pero **NO está montado en ningún endpoint**. Los docs públicos
> (`llms.txt`, `AGENTS.md` público, `ai-plugin.json`, `/docs`, manifest) dicen esto y DEBE
> seguir coincidiendo con el código (bug previo: prometían Bearer y nadie lo aceptaba).

### Piezas (backend puro — no hay frontend)
| Archivo | Rol |
|---|---|
| `models/AgentAccount.js` | Doc del agente. **Separado de `User`**: un agente NO es un usuario del marketplace. |
| `services/agentWalletService.js` | Crossmint **server agent wallet** (backend-only, autónomo). **Hoy no se usa en el registro** (sin wallet en Fase A). |
| `services/agentEmailService.js` | OTP de registro + OTP de acción + bienvenida + alerta admin (Resend). |
| `services/agentAccountService.js` | Registro, verify, resend, rate limits, circuit breaker. |
| `services/agentOtpService.js` | **OTP de ACCIÓN** (`requestAgentOtp` / `consumeAgentOtp`). Es la auth real. |
| `services/agentDiscoveryService.js` | `llms.txt`, `ai-plugin.json`, guía de onboarding. |
| `services/agentGuideService.js` | `AGENTS.md` **público** (lo que ve el LLM por HTTP). |
| `middleware/verifyAgentOtp.js` | Auth por OTP de acción (`agentId`+`otp`) → inyecta `req.agent`. **Es el que se usa.** |
| `middleware/verifyAgentAuth.js` | Auth por API key (`Bearer nero_sk_…`). **Existe pero SIN uso.** |
| `routes/agentRoutes.js` | Endpoints en `/api/agents`. |
| `scripts/fixAgentIndexes.mjs` | Índices (correr en cada entorno nuevo). |

### Endpoints
- `GET /llms.txt`, `GET /.well-known/ai-plugin.json`, `GET /AGENTS.md` → **discovery** (index.js, antes del prerender). El prerender inyecta `<link rel="alternate">` a llms.txt y ai-plugin.json en el `<head>` de bots.
- `GET /api/agents` → manifest JSON · `GET /api/agents/docs` → markdown · `GET /api/agents/onboarding` → "qué datos necesito".
- `POST /api/agents/register` → `{displayName, email, ownerEmail, country:"AR", acceptedTerms:true, idempotencyKey?}` → OTP al **ownerEmail**.
- `POST /api/agents/register/resend` · `POST /api/agents/verify` → `{agentId, code}` → **cuenta activa** (SIN apiKey, SIN wallet).
- `POST /api/agents/otp/request` → `{agentId, purpose}` (`read_order` | `create_order`) → OTP de acción al ownerEmail.
- `GET /api/agents/me` · `POST /api/agents/wallet/ensure-gas` → `agentId`+`otp` en body/query → `req.agent` (NO `req.user`).

### ⚠️ Trampas específicas de esta feature
- **⚠️ FLAGS declarados ARRIBA del manifest.** `AGENT_PURCHASES_ENABLED` y
  `AGENT_TRANSFER_PURCHASES_ENABLED` se declaran al inicio de `agentRoutes.js`, ANTES del
  handler `GET "/"`, porque el manifest los usa. Si se declaran más abajo (como estaban), en
  ESM el `const` cae en TDZ y el manifest tira `ReferenceError` → **500 en `GET /api/agents`**,
  que es el primer endpoint que consulta un agente. Bug real corregido 2026-12. **No los muevas.**
- **Crossmint server agent wallets** (solo si se retoma el registro con wallet): el patrón
  correcto es `createWallet({ chain, recoveryMethods: [{ type: "server", secret }], alias })`.
  **NO** `signer:` ni `owner:`. Recuperación con `getWallet("evm:alias:<alias>")` (prefijo `evm:`).
  Ver `backend/docs/crossmint-agentic-wallets.txt`.
- **Hash de OTP:** `sha256("otp:<purpose>:<code>" + AGENT_API_KEY_PEPPER)` para acción;
  `sha256("otp:<code>" + pepper)` para registro. Comparación con `timingSafeEqual`.
  (`apiKeyHash` sigue definido en el modelo por compat, pero ya no se emite.)
- **`idempotencyKey` con `default: undefined`** (NO `""`): si fuera `""`, varios docs sin
  key colisionarían en el índice unique sparse.
- **Rate limit de `/register` y `/verify` usa `skipFailed: true`**: un payload inválido u
  OTP mal tipeado NO debe consumir la cuota de IP. La protección real está en el service
  (rate limit por email + circuit breaker), no en el conteo de IP.
- **`index.js` monta `/api/agents` ANTES del prerender en `/`** (orden de rutas Express) y
  `llms.txt`/`.well-known` antes también.
- **`verifyAgentOtp` inyecta `req.agent`, nunca `req.user`**; son excluyentes.
- **`.env` requerido en el server:** `CROSSMINT_SERVER_SIDE_API_KEY`, `CROSSMINT_SIGNER_SECRET`
  (para wallet, si se usa), `AGENT_API_KEY_PEPPER` (**obligatorio**: sin pepper el OTP no se
  puede hashear y el registro/acciones fallan), `RESEND_*`. Sin `AGENT_API_KEY_PEPPER` el
  service tira error explícito (no falla silencioso).
- **Encoding roto:** `AgentAccount.js` y `telegramService.js` tienen acentos corruptos que el
  repo ya arrastraba; se editaron con `[System.IO.File]::WriteAllText` UTF-8 sin BOM. NO los
  reescribas con `Out-File`/`Set-Content`.

### 7c-bis. AGENT API — Fase B (COMPRAS) — CÓDIGO LISTO, ENDPOINTS APAGADOS

**Estado 2026-12:** el código del flujo de compra **está escrito y probado localmente**, pero
**los endpoints de compra están APAGADOS** por el feature flag `AGENT_PURCHASES_ENABLED`
(default `false`). Motivo: el flujo autónomo completo (firma de escrow server-side + gas drip
+ verificación on-chain) necesita mucho más testing end-to-end (fondeando wallets de agente en
testnet) del que hubo tiempo. Se deja el código listo para retomar.

**Qué existe (todo probado localmente, NO en prod):**
| Archivo | Rol |
|---|---|
| `services/agentOrderService.js` | `createAgentOrder` / `fundAgentOrder` / `getAgentOrder` (1 producto = 1 orden, sin carrito). El monto se calcula SIEMPRE en el backend desde el producto. |
| `services/agentBuyerValidation.js` | Valida datos del comprador **argentinos**: provincia real (24 jurisdicciones, normaliza alias "cordoba"→"Córdoba"), CP 4 dígitos (o CPA), DNI 7-8, teléfono. Rechaza direcciones extranjeras. |
| `gasDripService.dripGasForAgent()` | Drip de gas a wallet de AGENTE. `GasDrip.user` ahora **opcional** + `GasDrip.agentId`; hook `pre("validate")` exige `user` XOR `agentId`. Tope diario por agentId. |
| `models/Order.js` | Nuevos: `createdByAgent`, `buyerSnapshot`, `shippingPendingQuote`. `buyer` ahora **opcional**; hook `pre("validate")` exige `buyer` XOR `createdByAgent`. |
| `routes/agentRoutes.js` | `POST /orders`, `POST /orders/pay`, `GET /orders/:id`. Las 2 POST pasan por `requireAgentPurchases` (503 `FEATURE_DISABLED` si el flag off); `GET` siempre disponible. |
| `telegramService.js` | Evento `agent_order_created` (ON por defecto). |

**Cómo funcionaría el flujo cripto (cuando se active):**
1. `POST /api/agents/orders` → crea `Order` `pending_payment` (payment.method=crypto, USDC base-sepolia).
2. `POST /api/agents/orders/pay` → `dripGasForAgent` (gas a la wallet del agente) + `approve` + `fundOrder` **firmados por el server signer de Crossmint** (`signWithAgent`). Verifica on-chain con `verifyOrderFunded`. **Tú (humano) compras firmando desde el browser; el agente firma desde el backend.**
3. `GET /api/agents/orders/:id` → estado.

**⚠️ Decisión: el camino de compra ADOPTADO es TRANSFERENCIA BANCARIA, no escrow cripto.**

### 7c-bis-1. TRANSFERENCIA BANCARIA — IMPLEMENTADO (flag propio)

Es más simple que el escrow (sin firma on-chain, sin gas, sin approve/fundOrder): el agente crea
la orden, el backend responde los datos bancarios del vendedor + monto, y el **owner humano
transfiere** (intervención natural, coherente con el OTP). Después el flujo es el MISMO que una
orden humana por transferencia (`verifying_payment` → `paid`).

| Archivo | Rol |
|---|---|
| `services/agentBankTransferService.js` | `createAgentBankTransferOrder()` — valida producto + comprador argentino, **congela colateral del vendedor** (`lockVendorCollateral`, 100% del monto), crea la `Order` `pending_payment` con `payment.method="bank_transfer"`. Devuelve `bankAccount` + `amount` + `payment.deadline` + `protection`. |
| `routes/agentRoutes.js` | `POST /api/agents/orders/bank-transfer` (flag **`AGENT_TRANSFER_PURCHASES_ENABLED`**, separado de `AGENT_PURCHASES_ENABLED`). `GET /orders/:id` sirve para ambos caminos. |

- **Flag SEPARADO a propósito:** se puede prender transferencia sin abrir la compra crypto.
- **Plazo de pago: 60 min** (`AGENT_TRANSFER_PAYMENT_MINUTES`, default 60). **Por qué 60 y no 15:**
  la orden congela saldo de garantía del VENDEDOR; con 2 holds activos no puede recibir más
  pedidos. Un plazo largo le congela garantía sin venta. El humano necesita tiempo para entrar al
  home banking; 60 min es el balance. **No toca** los 15 min hardcodeados del flujo humano.
- **Si el vendedor no tiene colateral suficiente → NO se crea la orden** (`SELLER_COLLATERAL_INSUFFICIENT`):
  no aceptamos compras sin protección.
- **Si el vendedor no tiene CBU/alias → NO se crea** (`SELLER_BANK_ACCOUNT_MISSING`). Se chequea
  ANTES de congelar colateral.
- **`orderCleanup.js`**: en la expiración hay guard `if (order.buyer)` — antes
  `User.findByIdAndUpdate(null, ...)` corría para órdenes de agente (`buyer: null`).
- **Discovery**: el manifest (`GET /api/agents`) y `/docs` explican el flujo completo (pago al
  vendedor, protección por colateral 100%, plazo de 60 min) — eso es lo que hace que un LLM entienda
  QUÉ está comprando y por qué es seguro.

#### Validado end-to-end el 2026-12-02 (orden real, NO deployado)

Se creo una orden real de agente por transferencia (`6b1087befe93eb753a5ff6d2`, Auricular,
$37.200 ARS, colateral US$21,33 congelado en Base Sepolia). Llegaron email + notif in-app al
seller y Telegram al admin. **Aprendizajes clave:**

- **CONTRATOS v3 = la UNICA fuente de verdad.** En Base Sepolia los contratos validos
  (admin `0xF15b...4A94`) son `NeroCollateral 0x2928eB66a3Af3bC502C3bbE68Ac0a0f4131BdEC1`
  y `NeroEscrow 0x34313067A260c92e4A473E59BfCbFB95535171D7`. Los **viejos pre-auditoria**
  (`0x43453f16...`, `0x072eC07...`, admin `0x4c9f...`) NO se usan; son inmutables on-chain,
  solo se dejan de referenciar. **Regla:** `COLLATERAL_CONTRACT_<RED>` / `ESCROW_CONTRACT_<RED>`
  DEBEN COINCIDIR entre local y server. Un desalineamiento hace que el backend vea **0 colateral**
  aunque el deposito exista en el contrato correcto (fue el bug de esta sesion: local apuntaba
  a los viejos). Verificar leyendo `getVendorCollateralMultiChain`.
- **Bug `financials` (corregido):** `agentBankTransferService.js` NO seteaba
  `sellerNetReleaseUsd` (required en `Order`) -> `order.save()` fallaba **despues** de congelar
  colateral, dejando un **lock huerfano** on-chain sin orden. Fix: setear
  `sellerNetReleaseUsd = totalUsd - platformFeeUsd` + `baseFeeUsd` + `referralFeeUsd`
  (espejo de `calculateOrderFinancials` en `OrderUtils.js`). **Regla:** todo `order.save()` de
  agente debe pasar el mismo shape de `financials` que el flujo humano. Si `save()` falla tras
  `lockOrderCollateral`, hay que liberar el lock a mano: leer el evento
  `CollateralLocked(vendor, orderId, amount)` y llamar `cancelVendorCollateral(orderId, vendor, chainId)`.
- **Orden de lectura de datos bancarios (seguridad):** `getSellerBankAccount` se lee DESPUES del
  chequeo de colateral, no antes. Asi el CBU/alias del vendedor **solo** se consulta cuando la
  orden se va a crear de verdad (evita enumerar CBU con ordenes que siempre rebotan).

#### PENDIENTE CRITICO antes de habilitar: el SELLER no puede ver la orden del agente

Las ordenes de agente viven en la coleccion `Order` (NO otro esquema), pero con `buyer: null`
(y `createdByAgent` + `buyerSnapshot`). Todo el codigo de ordenes **asume `buyer` no-null** y
eso rompe para el seller:

- **`getOrderById`** (`orderController.js`): hace `order.buyer._id.toString()` -> con `buyer: null`
  **lanza TypeError** -> catch -> responde **404 "Orden no encontrada"**. FIX: null-guard
  (`order.buyer?._id`) y permitir al `seller` ver cuando `createdByAgent != null`.
- **Front `mis-ordenes` / detalle:** muestra "Usuario eliminado" porque lee `order.buyer?.firstName`.
  FIX: si `buyer` es null y hay `buyerSnapshot`, mostrar `buyerSnapshot.fullName`.
- **Revisar TODO `order.buyer._id`** en handlers de orden (markAsPaid, updateOrder, dispute...):
  mismo riesgo de TypeError con `buyer: null`.

Mientras esto no se cierre, el feature queda **APAGADO** por `AGENT_TRANSFER_PURCHASES_ENABLED`
/ `AGENT_PURCHASES_ENABLED`. Detalle completo en `PENDIENTES_FINAL.TXT` (seccion "2026-12-02").

**PENDIENTE CRITICO -> RESUELTO (2026-12):** el seller ya ve las ordenes de agente
(null-guards en `getOrderById`, `markAsPaid`, `updateOrder`, `cancelOrder`,
`cancelCollateralHold`, `reportOrderIssue`, `openDispute`, `uploadPaymentProof`,
`retryCollateral`, `buyerConfirmsRefundReceived`; `getMyOrders` y el detalle del front
muestran `buyerSnapshot.fullName` en vez de "Usuario eliminado").

**ENVIO -> RESUELTO (2026-12).** `computeShippingArs` ya cotiza **de verdad**:
- Prioridad: `pickup` -> $0 · `shipping.free`/`isDigital` -> $0 · modo `fixed` -> precio
  del vendedor · modo `arrange` -> $0 · modo `zipnova` -> **`quoteShipment()` real**.
- **`price_incl_tax` viene EN PESOS, no en centavos** (verificado contra la API: 14320 =
  $14.320). El front lo usa igual, sin dividir. No lo dividas por 100.
- **Solo se cotiza ENVIO A DOMICILIO** (`isHomeDelivery` = sin `pickup_points`). Las
  opciones "Entrega en punto de entrega" (Correo Argentino) se descartan a proposito: el
  comprador del agente dio una direccion, no un punto. Decision de producto 2026-12.
- Si Zipnova falla -> `SHIPPING_QUOTE_UNAVAILABLE` (503). **Nunca** se crea la orden con
  envio en $0 "pendiente" (antes el comprador pagaba de menos).
- `shippingPendingQuote` quedo como campo legacy: el flujo de agente ya no lo setea.
- Se guarda `order.shippingDetails = { provider, serviceName, quotedPrice }`.

**IMPORTANTE: `order.shippingAddress` usa `streetNumber`** (no `number`). Con `number`
Mongoose descarta el campo en silencio y el vendedor no veia la altura.

#### ENVIO MULTIORIGEN - `shop.location.zipnovaOriginId`
Zipnova **no cotiza por par de CPs (origen->destino)**: cotiza contra un `origin_id` del
address book de NUESTRA cuenta (hoy `ZIPNOVA_ORIGIN_ID` en el `.env` = deposito propio).
Para vendedores de otras ciudades:
- `user.shop.location.zipnovaOriginId` (Number, default `null`).
- La cotizacion usa `seller.shop.location.zipnovaOriginId ?? ZIPNOVA_ORIGIN_ID`.
- Cargarlo: `node scripts/setSellerZipnovaOrigin.mjs --email=<mail> --origin=<id>` (dry-run)
  `--apply` aplica; `--off --apply` lo borra. Manual a proposito, el deploy NO lo corre.
- **Modo estricto:** `ENFORCE_SELLER_SHIPPING_ORIGIN=true` hace que un seller SIN origen
  propio no cotice (`SELLER_SHIPPING_ORIGIN_MISSING`). Prenderlo recien cuando haya
  vendedores en varias ciudades (si no, rompe a los que usan el default).
- Antes de sumar sellers de otras ciudades: crear el origen en el panel de Zipnova.
  **Nunca** cotizar con el origen de la tienda propia un despacho que sale de otro lado.

**Endpoint publico (sin OTP): `POST /api/agents/shipping-quote`** - el agente lo usa para
preguntarle a su owner como quiere recibir el pedido antes de comprar. Devuelve
`{ homeDelivery: { available, free, options[], recommendedArs }, pickup: { available } }`.
No crea orden ni congela colateral. Documentado en el manifest y en `/docs`.

### 7c-bis-2. AVISO DE PAGO DEL AGENTE (cerró el ciclo de la venta) — 2026-12

**El bug de negocio que cerró:** el agente creaba la orden, su owner transfería, y
**nadie se enteraba**. El único camino era que el VENDEDOR entrara a la app y
confirmara a mano (parche en `markAsPaid`). Si no miraba, la orden expiraba a los
60 min con una transferencia REAL hecha y liberando su propio colateral.

`POST /api/agents/orders/:orderId/payment-reported` (_service_
`services/agentPaymentReportService.js`, flag `AGENT_TRANSFER_PURCHASES_ENABLED`).

- **La regla del negocio:** el owner le dice al agente *"ya transferí"* → el agente
  lo avisa. **Es la confirmación escrita del owner la que autoriza**, no el agente
  por su cuenta. Eso debe decirse explícitamente en los docs (está en los 4 canales).
- **NO marca `paid`.** Mueve `pending_payment → verifying_payment` y notifica al
  **vendedor** (mail + in-app + Telegram al admin). `paid` lo pone el vendedor.
- **Idempotente:** si la orden ya está en `verifying_payment`/`paid` responde
  **200 con `alreadyReported: true`** (no duplica mails). Importante: un agente
  con timeout de red reintenta.
- **Auth:** reusa el OTP `purpose: "create_order"` de la creación. Es el paso
  siguiente de la misma compra; un segundo código durante una venta de 60 min
  generaría ~2 OTP por compra. ⚠️ PENDIENTE (§0 pendientes): un `purpose`
  propio (`report_payment`) o la ventana de auth de 24 h.
- **Guardas** (`scripts/testAgentPaymentReport.mjs`, sin DB): orden de OTRO agente
  → 403 · crypto → 400 (el escrow se acredita solo) · `awaiting_collateral` → 409
  · estado avanzado → 409 `INVALID_STATE` · `expiresAt` vencido → 409 `ORDER_EXPIRED`.
- **Campos nuevos en `Order`** (si los borrás, Mongoose los descarta en silencio):
  `paymentNotifiedBy` (`"buyer"|"seller"|"agent"`) y `agentPaymentReport.{reference,
  reportedAt, agentId}`. El texto del owner va a `statusHistory[].comment`.
- El flujo HUMANO (`markAsPaid`/`updateOrder`) **no se tocó**: sigue idéntico.

### 7c-ter. GAS DRIP A AGENTES (detalle)
- `dripGasForAgent({ agentId, walletAddress, reason:"agent_order", refId, chainId })` en
  `gasDripService.js`. Mismo tope `GAS_DRIP_MAX_PER_DAY` que un usuario, contado por `agentId`.
- **Se llama en `/orders/pay`, NUNCA en `/orders`**: un bot sin intención real de comprar no
  puede consumirnos gas. (Probado: transfiere ETH de testnet correctamente, tx confirmada.)
- `GasDrip` guarda `agentId` (sparse) y ya NO exige `user`. Índice `{ agentId, createdAt }`.
- Índices nuevos a crear en cada entorno nuevo: correr `node scripts/fixAgentIndexes.mjs` y
  Mongoose crea `agentId_1` (GasDrip) y `createdByAgent_1` (Order) al arrancar (`autoIndex`).

### 7d. DEMANDA INVERSA (SOLICITUDES) — compradores publican, vendedores ofertan

> **Si cambias esto, actualizá esta sección.** Es la feature más nueva del repo.

**Qué es:** un comprador (humano o **agente IA**) publica un PEDIDO de lo que
quiere comprar (título, descripción, presupuesto, zona, plazo). Los vendedores
habilitados ven el feed y **ofertan un LINK A UN PRODUCTO PROPIO**. El comprador
elige una oferta y compra el producto por el **checkout normal** (colateral +
escrow). **No hay precio libre ni subasta**: la oferta es un link; el precio es
el del producto. Esa es la decisión central, no la cambies sin discutirla.

| Archivo | Rol |
|---|---|
| `models/Solicitud.js` | Modelo. **Ya existía** (statuses open/fulfilled/closed/expired/removed, `offers[]`, `visibility`). |
| `services/solicitudService.js` | TODA la regla de negocio (validación, topes, visibilidad del producto, notificaciones, plazos). |
| `controllers/solicitudController.js` | Delgado: arma `actor` desde `req.user`/`req.agent`, traduce a `{success,...}`. |
| `routes/solicitudRoutes.js` | `/api/solicitudes` (humano: JWT Supabase). |
| `routes/agentRoutes.js` | `/api/agents/solicitudes*` (agente: OTP). Reusa el MISMO controller. |
| `frontend/src/Utils/solicitudesApi.js` | Cliente (`authFetch`). |
| `frontend/src/pages/Solicitudes.jsx` | Feed "Pedidos buscados" (`/pedidos-buscados`). |
| `frontend/src/pages/SolicitudDetail.jsx` | Detalle + form de oferta / gestión del dueño. |
| `frontend/src/pages/dashboard/MySolicitudes.jsx` | `/mis-pedidos`: publicar + seguir mis pedidos. |
| `frontend/src/Utils/featureFlags.js` | `SOLICITUDES_ENABLED` (default `true`) gatea menú y avisos. |

**El `actor` normalizado:** `{kind:"human", userId}` o `{kind:"agent", agentId}`.
El service NO autentica: **el autor NUNCA sale del body**. `author` o
`createdByAgent` son excluyentes (hook `pre("validate")` en el modelo).

### 7d-bis. PUBLICAR UN PEDIDO NO PIDE OTP (agente anónimo) — 2026-12

**Decisión de producto:** publicar un pedido **no mueve plata**. Elegir una oferta
NO crea una orden; la compra sigue siendo el checkout normal con colateral/escrow.
Por eso `POST /api/agents/solicitudes` es **público**: sin OTP, sin cuenta de
agente, sin wallet. Se pide sólo el `contact` del humano (email o teléfono).
El OTP se reserva para **concretar** (`/api/agents/orders/*`).

**Cómo funciona:**
- `actor = { kind: "agent_anon" }` → no setea `author` ni `createdByAgent`.
- El hook `pre("validate")` del modelo acepta el tercer caso **sólo si hay
  `accessTokenHash`** (si no, es una solicitud huérfana que nadie podría consultar).
- El POST devuelve **`accessToken`** (32 bytes hex) **una sola vez**. Con él:
  - `GET /api/agents/solicitudes/:id?token=…` → detalle con ofertas
  - `POST /api/agents/solicitudes/:id/close` (body `{token}`) → cerrar
  - `GET /api/agents/solicitudes?token=…` → mis pedidos
  - `GET /api/agents/solicitudes?email=…` → si perdió el token (lista liviana, sin ofertas)
- Se guarda **hasheado** (sha256 + `AGENT_API_KEY_PEPPER`) y con `select:false`.
- `tokenMatches` usa `crypto.timingSafeEqual` y devuelve **404** tanto si no
  existe como si el token no coincide (no filtra existencia).

**⚠️ `isAgent` es AUTODECLARACIÓN, no un dato de confianza.** Desde HTTP no se
puede distinguir un agente de una persona con `curl` (un agente *es* un script
HTTP; el `User-Agent` se falsifica). Lo único distinguible es el **camino**:
`/api/solicitudes` exige JWT de Supabase (usuario real garantizado);
`/api/agents/solicitudes` es público. Sirve para **métricas**, no para autorizar.

**Pendientes que esto abre:**
- Sin `agentId` no hay `AgentAccount` → tope "5 abiertos" pasa a contar por
  `authorSnapshot.email` (y si no hay email, no cuenta). El freno real es el
  rate limit por IP (`rlOrder`). Revisar si aparece abuso.
- Sin `ownerEmail`/cuenta, **nadie se entera cuando llega una oferta**: al
  comprador humano le llega in-app/Telegram al admin, al agente anónimo no
  (solo ve sus ofertas si consulta con el token). Pendiente: mail al
  `contact.email`.
- El `accessToken` es la ÚNICA credencial de ese pedido → nunca loguearlo ni
  exponerlo en listados.

**Smoke test:** `cd backend && node scripts/probeSolicitudesAnon.mjs` (crea, consulta
con token, rechaza token inválido, cierra y **borra**).

**Reglas duras del service (si las tocás, rompés negocio):**
- Un vendedor **no puede ofertar su propia** solicitud.
- Dedupe `seller+product` idempotente (devuelve `duplicate:true`, no crea error).
- Topes: 50 ofertas/solicitud, 3 por vendedor, 5 solicitudes abiertas por comprador.
- Plazo por defecto: `SOLICITUD_DEFAULT_DEADLINE_DAYS` (14) + 7 días de margen.
- Contacto: **al menos email o teléfono** (sin eso, un vendedor no puede cerrar la venta).
- El comprador **no** crea una orden al elegir: solo marca `fulfilled`. La compra sigue
  siendo el checkout con protección. **No agregues un "comprar desde acá".**

**Visibilidad:** `listOpenSolicitudes` exige `status:"open"` + `visibility:"public"` y
descarta las que ya vencieron. El detalle exige: abierta → público; cerrada/vencida →
solo autor, agente dueño, admin o quien ofertó.

**`isMine`:** el backend marca la solicitud y cada oferta con `isMine` según el que mira
(evita comparar ObjectIds en el front). La UI lo usa para mostrar "Elegir esta oferta" y
"Cerrar pedido" **solo al dueño**.

**Conexión con el resto del sistema (no lo olvides):**
- Ofertar pasa por la **misma** regla `sellerCanSellPublicly` (accountStatus + shop
  active + approved) y exige wallet si es producto de pago. Copiada en el service; si
  cambia `productController`, hay que tocar los dos.
- Notificación in-app al comprador (`type:"general"`, porque `solicitud_offer` no está
  en el enum de `Notification`) + `notifyAdmin` a Telegram (`solicitud_created`,
  `solicitud_offer`).

**Smoke test:** `cd backend && node scripts/probeSolicitudes.mjs` (crea y **borra** una
solicitud de prueba; valida el XOR, el contacto obligatorio, el feed y que no se filtre
`createdByAgent`).

---

## 7e. SERVIDOR MCP (Model Context Protocol) — agentes IA

> **Tercera superficie** para agentes IA, junto a la Agent API HTTP (§7c) y la
> demanda inversa (§7d). Es la alternativa MCP a los endpoints HTTP que dejamos
> para los bots: los agentes que hablan MCP consumen el catálogo y publican
> pedidos sin leer docs ni armar requests a mano.

**Qué es:** un servidor MCP montado en `/mcp` dentro del **mismo Express**
(`backend/index.js`, **antes del prerender**), transporte **Streamable HTTP
stateless** (`sessionIdGenerator: undefined`). Un `McpServer` por request.

**4 tools (exactamente, por decisión de producto):**

| Tool | Qué hace | Análogo HTTP |
|---|---|---|
| `search_products` | catálogo con filtros | `GET /api/product/products` |
| `get_product` | ficha por id o slug | `GET /api/product/:id` |
| `create_request` | publica pedido (demanda inversa) → `accessToken` | `POST /api/agents/solicitudes` |
| `list_offers` | ofertas de un pedido con `accessToken` | `GET /api/agents/solicitudes/:id` |

| Archivo | Rol |
|---|---|
| `mcp/server.js` | `McpServer` + `registerTool` de las 4 tools |
| `mcp/http.js` | transporte Streamable HTTP stateless + Origin + rate limit + IP hash |
| `mcp/productLookup.js` | lectura pública de un producto (misma visibilidad que la web) |
| `services/productQueryService.js` | búsqueda compartida **web + MCP** (extraída de `productController`) |
| `services/productPublicShape.js` | **lista blanca** de campos del producto (no sale `providerRef`/`moderation`/`walletAddress`) |
| `services/solicitudMcpService.js` | fachada sobre `solicitudService` + dedupe 10 min |
| `services/mcpEventService.js` | telemetría en `mcp_events` + agregados del panel |
| `models/McpEvent.js` | colección `mcp_events` (TTL 180 días) |
| `services/mcpClientInfo.js` | `clientInfo` del handshake por request (AsyncLocalStorage) |

**Decisiones duras (no las cambies sin discutir):**
- **El MCP NO toca `Order`/checkout/pagos/on-chain.** Es read + "intención" (un
  pedido no mueve plata). La compra sigue siendo el checkout humano. (Decisión
  2026-12: la parte de órdenes se agrega después.)
- **Misma visibilidad y reglas que la web.** `search_products`/`get_product` usan
  `productQueryService`/`sellerCanSellPublicly`; `create_request`/`list_offers`
  usan `solicitudService`. No hay "backend para bots" paralelo que se desfase.
- **`condition` NO se filtra** en la búsqueda (se ignora a propósito): cambiarlo
  afectaría también a la web, está fuera de alcance de esta entrega.
- **Nunca se expone un campo interno** del producto: el shape sale de la lista
  blanca de `productPublicShape` (fail-closed).
- **Telemetría sin datos sensibles:** `mcp_events` nunca guarda `accessToken`,
  email, teléfono ni textos del pedido; la IP se guarda sólo como HMAC
  (`MCP_IP_HMAC_SECRET`). `sanitizeEvent` tiene lista blanca.

**Seguridad (capas):**
- **Origin** (spec MCP): si viene `Origin`, tiene que estar permitido
  (`mercadonero.com`/`www`/localhost dev). Si no → **403 JSON**. Sin Origin (cliente
  nativo) se permite.
- **Rate limit** por IP en `/mcp` (`MCP_RATE_MAX`=60, `MCP_RATE_WINDOW_MS`=60000,
  env). Usa `rateLimit` del proyecto.
- **IP real** con `CF-Connecting-IP` si viene de Cloudflare (`MCP_TRUST_CLOUDFLARE`,
  default true) → si no, `req.ip`.
- **NO es auth.** El MCP es público (igual que `/api/agents/solicitudes`): consultar
  y publicar pedidos no mueve plata. El `accessToken` protege la LECTURA de las
  ofertas de UN pedido.

**Discovery / claves:**
- `GET /.well-known/mcp` → `{ mcpServers: { mercadonero: { url: ".../mcp" } } }`.
- `GET /.well-known/<cualquier-otra>` → **404 JSON** (no la SPA HTML).
- `llms.txt`, `/AGENTS.md` público y `/api/agents` mencionan el MCP.
- Env nuevos (agregar **a mano** en el server, §2b): `MCP_IP_HMAC_SECRET` (si falta
  cae a `AGENT_API_KEY_PEPPER`), `MCP_RATE_MAX`, `MCP_RATE_WINDOW_MS`,
  `MCP_TRUST_CLOUDFLARE`. El `trust proxy` sigue en 1 salto; el MCP usa
  `CF-Connecting-IP` cuando aplica.

**Panel admin:** pestaña "Agentes IA (MCP)" (`AdminMcp.jsx`), datos de
`GET /api/admin/mcp-stats?days=30` (`getMcpStatsHandler`): llamadas, pedidos,
visitas, IP únicas, clientes, tools, búsquedas frecuentes y **búsquedas SIN
resultados** (demanda insatisfecha). `orders` queda en 0 a propósito (no tocamos
Order).

**Smoke test:** `cd backend && node scripts/probeMcp.mjs` (levanta un Express
efímero, habla JSON-RPC como un cliente MCP, valida las 4 tools, dedupe, token
inválido 404, Origin 403, telemetría; limpia lo que crea).
**Tests unitarios:** `cd backend && node --test test/mcp/*.test.mjs`.

**Agregar una tool (si algún día se autoriza):** registrar en `mcp/server.js`
con `inputSchema` zod + `annotations`; si lee Mongo, reusar los services (no
duplicar reglas); si registra percativo, agregar el evento a `EVENT_CATALOG`
(§7c). Si toca órdenes/pagos → es otro tema (OTP, auditoría, §9b).

---

## 8. Frontend

- Auth: importá siempre desde `Utils/authClient` (NO existe `@privy-io/...`, fue desinstalado).
- Wallet/firma: `Utils/crossmintWallet.js` (o las utilidades de wallet del proyecto).
- Gas (pre-firma): `Utils/ensureGas.js` + `config/opPolicy.js` + `Utils/opRateLimit.js`.
- `Utils/axiosAuth.js`: manejo global de 401 (refresca token Supabase / maneja expiración).
- `store/useUserStore.js`: estado de usuario; admin según `role` del backend + `VITE_ADMIN_EMAILS`.
- Panel admin: `components/Admin*.jsx` (tablas de usuarios, órdenes, productos, etc.).
  Tablas usan scroll interno + sticky header + paginación (patrón replicado en
  `AdminOrdersTable.jsx`, `AdminUsersTable.jsx`).

---

## 9. Trampas conocidas (leer antes de editar)

- **⚠️ `$set: { campo: undefined }` BORRA el campo** (no es un no-op). Es la trampa que
  rompió la foto de perfil y casi rompe los datos personales (2026-12). `updateProfile`
  (`userController.js`) metía `firstName/lastName/dni/phone/avatar` SIEMPRE en el `$set`,
  aunque no vinieran en el body: un guardado parcial los borraba. Ahora cada campo se
  incluye solo si `!== undefined`. **Regla:** en cualquier `findByIdAndUpdate` con `$set`,
  construir el objeto campo por campo con guardas.
- **El uploader de imágenes NO persiste nada solo.** `NeroUploader` sube a Cloudinary y
  devuelve la URL por `onUploadComplete`; quien lo usa DEBE llamar al backend para
  guardarla. `Profile.jsx` hacía solo `setProfile({avatar})` → la foto se veía hasta
  recargar y nunca quedaba en la BD. Síntoma: "se sube bien pero no se guarda".
- **El badge del vendedor se resuelve en CADA endpoint que devuelve productos.**
  `sellerVerificationLevel` no viene del documento: se inyecta al responder. Hay que
  agregarlo en **`getProducts`, `getProductsByIds` (`/featured`) y `getProductById`**, y
  cada `populate` del seller debe pedir `verificationLevel`. Olvidarlo en uno solo deja
  ese listado sin check (fue el bug de `/featured`: los destacados del Home no lo mostraban).
- **`ProductDetail.jsx` no tenía ningún badge.** El check vive en `ProductCard` (card),
  `ProductDetail` (junto a "Vendido por") y `UserProfilePage` (avatar + pill). Al tocar el
  sistema de verificación, revisar los TRES.
- **⚠️ Disco lleno (síntoma real 2026-12):** con muy poco espacio libre en `C:`
  (se detectó con ~1,8 GB), las escrituras de archivos pueden quedar a medias o
  desincronizadas: `read_file` devuelve una versión distinta a la del disco,
  `node --check` pasa pero el archivo no cambia, y el backend sirve código viejo
  (síntoma: **404 en una ruta que el editor muestra como existente**). NO es
  OneDrive (el repo ya se movió a `C:\dev\mercadonero`). Diagnóstico:
  `Get-PSDrive C` y comparar el conteo real con
  `[regex]::Matches((Get-Content archivo -Raw), "patrón")` en PowerShell.
    Mitigación: liberar espacio y, tras editar un archivo crítico, VERIFICAR en
  disco con PowerShell (no solo con `read_file`/`node --check`).
- **`escape` de strings multilínea:** NUNCA metas el string de búsqueda dentro del
  `new_string` al usar `single_find_and_replace` con bloques de varias líneas: si el
  `old_string` corta a mitad de línea, se pierde el resto del texto. Después de CUALQUIER
  edición multilínea, verificar con `git diff -- <archivo>` antes de seguir.
- **⚠️ ARCHIVOS CON BASE64/EMOJIS: NO reescribirlos con PowerShell.** Archivos como
  `Checkout.jsx` tienen acentos/emojis que en el disco están codificados de forma rara.
  `Get-Content`/`Out-File`/`File.WriteAllText` LEEN BIEN y ESCRIBEN MAL: al guardar se
  pierden caracteres y el archivo se **trunca** (síntoma: `ERROR: Expected "}" but found
  end of file` en `vite build`, con el archivo cortado a mitad de una línea). Si ya lo
  rompiste: `git checkout -- <archivo>` y reaplicá los cambios con las herramientas de
  edición. Si necesitás corregir indentación, hacelo con `[System.IO.File]::ReadAllLines`
  **+ WriteAllLines línea por línea** (conserva las otras líneas intactas), nunca un
  "leer todo → concatenar → escribir todo".
- **Validación de pago en órdenes (fix 2026-11):** `updateOrder`/`markAsPaid`/admin
  complete solo deben mover una orden a `paid`/`completed` si HAY pago. En cripto la
  prueba es `order.payment.status === "funded"` (escrow fondeado); en transferencia, que
  la orden haya pasado por `paid`. Los bloques de "notificar pago" y "comprador confirma
  recepción" ahora exigen `isBuyer && !isSeller` / `isSeller && !isBuyer`: antes un
  usuario que era ambos (o el comprador con el vendedor) podía cerrar su propia venta sin
  pagar y liberar el colateral del vendedor gratis.
- **404 silencioso por import faltante:** si una ruta usa un handler que **no está
  exportado/importado**, Express registra `undefined` y responde **404** (no 500). Si una
  ruta "no existe" pero el código la tiene, revisá exports/imports.
- **Encoding:** algunos archivos tienen acentos rotos (`moderaci屈n`) por el entorno. Evitá
  re-guardar con otro encoding que rompa más; usá UTF-8.
- **Slug:** se genera en hook `pre-save` (`buildProductSlug`). En `updateProduct` (usa
  `findByIdAndUpdate`, NO dispara pre-save) se regenera a mano si cambia el `name`.
- **Duplicados de índice:** `Product` declara `views`/`sold` con default (hay `views`
  repetido en el schema; ojo al tocarlo). Hay warning de índice duplicado en `SellerCredit`.
- **`escape` de strings multilínea:** NUNCA metas el string de búsqueda dentro del
  `new_string` al usar `single_find_and_replace` con bloques de varias líneas: si el
  `old_string` corta a mitad de línea, se pierde el resto del texto. Después de CUALQUIER
  edición multilínea, verificar con `git diff -- <archivo>` antes de seguir.
- **Reemplazar una cadena que TERMINA en `);`:** si hacés `X(...).select("-campo");` →
  `X(...);` hay riesgo de comerse un `)` o una línea del bloque siguiente. Después de
  tocar cadenas de query, correr SIEMPRE `node --check <archivo>` (no alcanza con mirar).
- **Migrar un campo de la DB:** antes de borrar un campo del schema, contar cuántos docs
  lo usan y si son la ÚNICA identidad de alguno (`db.users.countDocuments({campo:{$exists:true}})`).
  Si nadie depende de él, se borra; si hay docs que solo tienen ese id, se migran primero.
- **⚠️ `walletAddress` JAMÁS se escribe desde `sync-user`** (bug crítico 2026-11). El
  endpoint `POST /api/auth/sync-user` aceptaba `walletAddress` del body y la guardaba si el
  campo estaba vacío. Como `useSyncUser` mandaba `user.wallet.address` —que `authClient`
  arma desde `dbUser.walletAddress` del store de Zustand **persistido en localStorage**—
  un cambio de sesión SIN `logout()` (otra pestaña, magic link con otro mail, expiración +
  re-login) hacía que el usuario NUEVO heredara la wallet del ANTERIOR. Incidente real:
  `atomichardware@protonmail.com` quedó con la address del admin. FIX aplicado en 3 capas:
  1. **backend `authRoutes.js`**: `sync-user` NUNCA asigna `walletAddress`; el body solo
     sirve para detectar colisión → 409 `WALLET_ALREADY_LINKED`. Un user nuevo nace SIN wallet.
  2. **frontend `authClient.jsx`**: solo expone `user.wallet` si `dbUser.supabaseId ===
     session.user.id`; si detecta store de otra sesión, lo limpia (`clearUser` +
     `clearWalletCache`).
  3. **frontend `userSync.jsx`**: `resolveWalletAddress()` devuelve `undefined` si el store
     no corresponde a la sesión activa.
  Regla: la wallet es dato de **negocio** y solo se vincula por `POST /api/user/wallet`
  (`saveWallet`, que valida formato + unicidad). Auditoría: `node scripts/auditWalletCollisions.mjs`
  (solo lectura; `--fix` quita la wallet a no-admins que tengan la de un admin).
- **Store `user-storage` (Zustand) sobrevive al cambio de sesión:** `logout()` sí lo limpia,
  pero cambiar de usuario de Supabase sin pasar por `logout()` NO. Todo dato de negocio
  leído desde `dbUser` debe validarse contra `session.user.id` (ver punto anterior).
- **⚠️ `Checkout.jsx`: funciones ANIDADAS de 300+ líneas — cuidado con el SCOPE** (bug real
  2026-12 que rompió el modal de pago con crypto en producción). `handleFinalConfirm`
  (≈366-749) y `handleCryptoConfirm` (≈758-1142) son **funciones hermanas**, cada una con su
  propio scope; `buildSwalHtml`, `renderOptionCard` y `selectedOptionInList` se declaran
  DENTRO de `handleCryptoConfirm`. Consecuencias:
  - Una variable declarada en una **NO existe** en la otra, ni en un helper definido en la
    otra función. Hay que declararla en **cada** función que la use.
  - En los templates de `Swal.fire` (backticks) **cualquier identificador fuera de scope
    explota en RUNTIME, no en el build**: `vite build` compila verde y el error aparece recién
    al abrir el modal (`ReferenceError: X is not defined`) → **el modal no se abre**. Build
    verde NO prueba nada acá; hay que probar el flujo en el navegador.
  - Tampoco sirven los `const` del componente declarados **más abajo** (ej. `sellerName`, en
    ≈1456): son TDZ y quedan fuera del closure. Lo que SÍ está disponible es lo declarado
    ANTES en el cuerpo del componente (`sellerProducts`, `total`, `shippingTotal`…). Al
    necesitar un dato así, derivarlo de esos valores **dentro de cada función**.
  - **Verificación:** contar cada uso y cada declaración y validar que el uso cae dentro del
    rango de la función que declara. Contar líneas de cierre "a ojo" ENGAÑA (los `};`
    intermedios cierran callbacks): ubicar la línea con exactamente 2 espacios de indentación.
  - En un template string, **el comentario `<!-- -->` NO es válido** (y el archivo tiene
    encoding roto con emojis): usar `${/* ... */""}`.

---

## 9b. SEGURIDAD — estado de la auditoría (LEER ANTES DE TOCAR CONTRATOS O PAGOS)

> **Fuente viva:** `AUDITORIA-ESTADO.md` (raíz del repo). Ahí está qué se cerró y qué falta,
> hallazgo por hallazgo. El detalle técnico completo está en `AUDITORIA-SEGURIDAD-2026-11-27.md`.

Resumen al 2026-11-30 (commit `d372d04`):

- **Contratos v3 desplegados en Base Sepolia** — `NeroCollateral 0x2928eB66...`,
  `NeroEscrow 0x34313067...`, admin `0xF15b...4A94`, token USDC habilitado en ambos.
  Cierran C2 (whitelist de tokens), C3 en contrato (`buyer = msg.sender`) y C4
  (se eliminó `fundOrderNative` y `receive()` revierte).
- **BSC y Polygon están APAGADAS** (variables de contrato vacías en el `.env`): sus contratos
  viejos siguen on-chain con las vulnerabilidades. No se ofrecen en la UI.
- **CERRADO en `d372d04`** (Bloque 2, backend sin redeploy): C5 (`isAdmin` en
  `POST /api/pool/:id/release-member`), C6 (cantidad entera 1..999 + dedup de ítems),
  C7 (escape HTML en checkout + saneo de dirección), C8 (`REWARDS_CHECKOUT_ENABLED`
  false por defecto), A1 (borrado por dueño), A2 (lista blanca al editar), A3 (import
  campo por campo), A4 (bank-accounts exige sesión + orden), A5 (identidad solo por JWT),
  A6 (403 a terceros en PATCH /api/order), C3/C4 en backend (verifica token/buyer/seller
  on-chain y rechaza escrow nativo), M10 (escape HTML en mails), M12 (solo http(s) en el
  comprobante).
- **Sigue vigente:** el sistema **no está listo para mainnet**. Faltan los "altos" que mueven
  dinero (A7 cancelación sin consultar la cadena, A8 gas drip, A10/A11 carreras de saldo,
  A13/A14 creación de órdenes) y A9 (multisig).
- **Para mainnet:** generar una wallet nueva (la actual es de testnet) y definir multisig
  (A9) ANTES de tocar fondos reales.

## 10. Pendientes técnicos (backlog relevante)

- [ ] **Paginación server-side de órdenes admin:** `/api/admin/orders` devuelve TODAS las
      órdenes; la tabla pagina en cliente (50/100). Migrar a `page`/`limit` si el volumen crece.
- **Fase 2 auth:** setear `role="admin"` real en la BD (hoy el admin entra por
      `ADMIN_EMAILS`). `testAuthRoutes.js` y `@privy-io` ya NO existen.
- [ ] Ver `backend/PENDIENTES_FINAL.TXT` para el backlog funcional completo (fuente viva).

---

## 11. Entorno de desarrollo (Windows)

- **Repositorio:** `C:\dev\mercadonero`. Ya NO está en OneDrive (migrado).
- **⚠️ Disco C: es el límite.** El entorno vive con muy poco espacio libre
  (~2 GB al momento de escribir esto). Eso NO es un detalle: produce los
  síntomas de §9 (escrituras a medias, `read_file` desincronizado, `node --check`
  verde pero el archivo sin cambiar). Antes de una sesión larga de edición,
  chequear `Get-PSDrive C`; si hay menos de ~2 GB, liberar espacio primero.
- **`.env`:** `backend/.env` y `frontend/.env` NO están versionados. Al clonar
  en una máquina nueva hay que copiarlos a mano. `git status --ignored` los lista.
- **Deps:** `npm install` en `backend/` y `frontend/` (node_modules no se clona).

---

## 12. Reglas de oro para el agente

1. **Leé este archivo y el código real antes de asumir.** Si `read_file` parece raro,
   contrastá con PowerShell (`Select-String`, `Get-Content`).
2. **No rompas contratos de API** (`{success, message, ...}`) ni el shape compat de auth.
3. **No expongas secretos** (`.env`, claves, wallets privadas) en el cliente ni en logs.
4. **Comentá el "por qué"** en español, manteniendo el estilo del repo.
5. **Al mover/editar, verificá que el cambio quedó en disco** (node --check / relanzar).
6. **Si encontrás una trampa nueva, agregala a §9.** Este archivo es memoria compartida.
7. **Un cambio NO está terminado hasta estar en producción.** Después de implementar:
   build local → commit → push → `ssh nero` + `deploy.sh` → verificar commit y ruta.
   Ver **§2b**. No digas "listo" con el server en el commit viejo.
8. **Verificá, no supongas.** Un `401` en una ruta nueva prueba que existe; `404` prueba
   que el deploy no la tomó. Un `git push` NO despliega nada por sí solo.
9. **Cuidado con el encoding al reescribir archivos.** No reescribas archivos con
   `Out-File`/`Set-Content` de PowerShell (rompen los acentos: `publicación` →
   `publicaciÃ³n`). Usá las herramientas de edición del agente.
