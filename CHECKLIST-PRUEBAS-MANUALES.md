# Checklist de pruebas manuales (para el tester) — testnet

> **Qué es esto:** una guía para probar la app **como usuario real**, clickeando,
> con 2–3 cuentas distintas. No hace falta mirar código ni endpoints.
>
> **Dónde:** la app en producción (apunta a Base Sepolia = testnet). El dinero
> es de prueba, no se gasta nada real.
>
> **Cómo marcar:** `[ ]` sin probar · `[x]` anduvo bien · `[!]` falló → anotá
> abajo en "Problemas encontrados" qué pasó y en qué pantalla.
>
> ⚠️ Si algo falla, **no lo reintentes 10 veces**: anotá el caso y seguí. Al final
> lo revisamos. (Reintentar pagos/cancelaciones a veces ensucia el estado.)

---

## Antes de empezar — prepará las cuentas

Necesitás **3 cuentas** con emails distintos (podés usar emails de prueba tipo
`test1@...`, `test2@...`, `test3@...`):

| Cuenta | Rol que hace | Qué necesita tener listo |
|---|---|---|
| **A — Vendedor** | Publica productos y cobra | Perfil completo, wallet conectada, **colateral depositado**, un producto aprobado |
| **B — Comprador** | Compra | Perfil completo, wallet con (poco) gas y USDC de prueba |
| **C — Ayudante / Admin** | Prueba cancelaciones y el panel de admin | — (para el panel admin: la cuenta con permisos de admin) |

- [ ] Tengo las 3 cuentas y puedo loguearme con cada una.
- [ ] La cuenta **A** tiene un producto **publicado y aprobado** para comprar.
- [ ] La cuenta **A** tiene colateral depositado (sino, el flujo de garantía no anda).
- [ ] La cuenta **B** tiene algo de saldo (gas + USDC de prueba).

> 💡 Truco: usá una ventana normal para el comprador y **una ventana de incógnito**
> (o distinto navegador) para el vendedor, así no tenés que desloguearte cada vez.

---

## 1. Cosas básicas (que no estén rotas)

- [ ] La página principal carga y se ven productos en el catálogo.
- [ ] Entro con la cuenta A (vendedor) sin problemas.
- [ ] Entro con la cuenta B (comprador) sin problemas.
- [ ] Si entro con la cuenta admin, veo el **panel de administración**.

---

## 2. Comprar (comprador B) — pago por transferencia

- [ ] B abre un producto de A y hace **"Comprar"** con pago por **transferencia**.
- [ ] Aparecen los **datos bancarios de A** (CBU/alias/titular) para transferir.
- [ ] B sube el **comprobante** de pago.
- [ ] La orden queda **"pendiente"** / esperando confirmación, y no explota nada.

## 2b. Comprar (comprador B) — pago con cripto

- [ ] B hace **"Comprar"** con pago **cripto** de un producto de A.
- [ ] Aparece el botón para **fondear** (pagar) el escrow.
- [ ] B fondea el escrow con USDC y la orden pasa a **pagada**.
- [ ] (Probar una vez) Intentar pagar con la moneda nativa → la app **no** lo toma como pago válido.

---

## 3. Confirmar y cobrar (vendedor A)

- [ ] A entra a la orden y **gestión** la venta (marcar enviado / entregado según el flujo).
- [ ] B **confirma la recepción** de la orden.
- [ ] (Cuenta admin) Se **completa/cierra** la orden → A **recibe el pago** (o se libera el escrow).
- [ ] A ve que la orden quedó **"completada"**.

---

## 4. Cancelar una orden

- [ ] B crea una orden y la **cancela antes de pagar** → la orden queda **"cancelada"** y la garantía de A no queda trabada (A recupera su colateral).
- [ ] Una orden cripto **con pago ya hecho** que se intenta cancelar → **no desaparece como "impaga"**; queda para revisión del admin (no se pierde la plata).

---

## 5. Disputa (problema con la compra)

- [ ] Desde una orden pagada, **abrir una disputa** (reportar problema).
- [ ] La orden entra en **"en disputa"** y no se libera sola.
- [ ] (Cuenta admin) **Resolver la disputa** → la orden se cierra y el dinero va a donde corresponde (reembolso total o parcial).

---

## 6. Colateral del vendedor (garantía)

- [ ] A entra a su **"Mi Billetera" / colateral** y ve su saldo y cuánto tiene congelado.
- [ ] Al tener una orden activa, A ve el colateral **"bloqueado/congelado"**.
- [ ] Cuando la orden se completa o se cancela, ese colateral **se libera**.

---

## 7. Recompensas y referidos

> Si en el sitio las recompensas de checkout aparecen **apagadas**, esta sección
> es solo para ver que **no descuente** nada raro. Si están prendidas, probá el descuento.
- [ ] Una orden con saldo de recompensas NO descuenta de más ni cambia mal el total.
- [ ] Completar una orden con **código de referido** → el referidor y el comprador **reciben su parte**.
- [ ] Repetir el "completar" (volver a intentar) **no duplica** las recompensas.

---

## 8. Retiro de referidos (probándolo como ADMIN)

- [ ] En el panel de admin → **Solicitudes/Referidos**, un usuario aprobado **con saldo** muestra el botón **"Pagar/Retirar"**.
- [ ] Al abrirlo dice **cuánto puede retirar** (solo lo ganado como referidor).
- [ ] Registro un pago (monto + comprobante) → el saldo **baja** y queda registrado en el historial.
- [ ] Si cargo el **mismo comprobante dos veces** → me avisa que **ya fue registrado** (no descuenta doble).
- [ ] Si pongo un monto **más alto de lo retirable** → me avisa que no alcanza.

---

## 9. Perillas de seguridad (que nadie vea lo que no debe)

- [ ] Con la cuenta B, intento **ver los datos bancarios de un vendedor** con el que **no tengo ninguna compra** → **no** me los muestra.
- [ ] Intento **borrar un producto de otra persona** → **no** me deja.
- [ ] Entro a una página de **admin** con una cuenta que **no** es admin → **no** me deja.
- [ ] Edito mi producto y no puedo "colarme" como aprobado yo mismo (queda en revisión).

---

## 10. Cosas raras a prestar atención (reportá siempre)
- [ ] En ningún momento veo la pantalla **trabada/cargando para siempre**.
- [ ] Los montos muestran **siempre el símbolo correcto** (US$, no $ mezclado).
- [ ] Los botones de "pagar/confirmar" **no te dejan apretar dos veces** y arriesgar cobrar doble.
- [ ] Después de cada paso, si recargo la página, **el estado se mantiene**.

---

## Problemas encontrados
> Por cada `[!]`: qué cuenta usaste, qué pasos, qué esperabas y qué pasó. Si ves
> un número de orden o un hash, copialo.

| # | Cuenta | Pantalla / paso | Esperaba | Pasó | ¿Bloquea el lanzamiento? |
|---|---|---|---|---|---|
| 1 |  |  |  |  |  |
| 2 |  |  |  |  |  |

---

## Cuándo estámos listos
- [ ] Las secciones 1–9 probadas de punta a punta.
- [ ] No quedan problemas marcados como "bloquea el lanzamiento".
- [ ] Recién ahí se planea el salto a mainnet (se hace con la ayuda técnica, no lo hacés vos).
