import express from "express";
const router = express.Router();
import User from "../models/User.js";
import verifyAuth from "../middleware/verifyAuth.js";
import { notifyAdmin, escapeTelegramHtml as tgEsc } from "../services/telegramService.js";

/**
 * Sincroniza (o crea) el usuario en Mongo a partir de la sesión autenticada
 * de SUPABASE (única fuente de auth tras eliminar Privy).
 *
 *   - `req.user.did` es el uuid de Supabase.
  *   - Buscamos por `supabaseId`, con fallbacks por `email` y `walletAddress`
 *     (para adoptar cuentas preexistentes sin duplicar).
 *
 * ⚠️ IMPORTANTE — LA WALLET NO SE ESCRIBE DESDE ACÁ (bug 2026-11):
 *   Antes este endpoint aceptaba `walletAddress` del body y lo guardaba en el
 *   usuario si el campo estaba vacío. Eso permitía que el CLIENTE dictara la
 *   wallet de una cuenta. Combinado con el `dbUser` de Zustand persistido en
 *   localStorage (que puede sobrevivir a un cambio de sesión sin logout),
 *   provocaba que un usuario NUEVO heredara la wallet del usuario ANTERIOR
 *   logueado. Visto en producción: `atomichardware@protonmail.com` quedó con
 *   la address del admin.
 *
 *   La wallet es un dato de NEGOCIO, no una identidad de auth: se vincula
 *   únicamente vía `POST /api/user/wallet` (saveWallet), que valida unicidad.
 *   Acá el `walletAddress` del body se usa SOLO como señal para detectar una
 *   colisión y responder 409; NUNCA para escribir en el documento.
 */
router.post("/sync-user", verifyAuth, async (req, res) => {
  try {
        const { did } = req.user;
    // ⛔ AUDITORÍA A5: TOMA DE CUENTAS.
    // Antes: `const email = (req.user.email || req.body?.email || "")`. Si el
    // JWT no traía email (login por teléfono / OTP), el endpoint confiaba en el
    // email del BODY, y más abajo adoptaba (y reescribía el supabaseId de)
    // cualquier usuario con ese email. Un atacante podía mandar el email de
    // un admin y quedarse con su cuenta. La identidad SOLO sale del JWT
    // validado contra Supabase; el body no puede dictar quién sos.
    const email = String(req.user.email || "").toLowerCase().trim();
        // Normalizamos la wallet a minúsculas (las EVM son case-insensitive). Solo
    // se usa para BUSCAR/validar colisiones; NO se persiste desde este endpoint.
    const walletAddress = req.body?.walletAddress
      ? String(req.body.walletAddress).trim().toLowerCase()
      : undefined;

        // 1. Buscamos por el id de Supabase.
    let user = did ? await User.findOne({ supabaseId: did }) : null;
    // 2. Fallback por email (vinculación de cuentas preexistentes).
    // ⛔ A5: el fallback por email SOLO sirve para adoptar cuentas HUÉRFANAS
    // (sin `supabaseId`). Si el email ya pertenece a una cuenta que tiene OTRO
    // supabaseId, esa cuenta es de otra identidad de auth: NO la tocamos y
    // devolvemos 409. Sin este chequeo, cualquier JWT cuyo email coincidiera
    // se quedaba con la cuenta (incluidos admins) y le pisaba el supabaseId.
    if (!user && email) {
      const byEmail = await User.findOne({ email });
      if (byEmail && byEmail.supabaseId && did && String(byEmail.supabaseId) !== String(did)) {
        return res.status(409).json({
          message:
            "Ese email ya está asociado a otra forma de inicio de sesión. Ingresá con el método con el que te registraste.",
          code: "EMAIL_ALREADY_LINKED",
        });
      }
      user = byEmail;
    }

    // 2.b Fallback por walletAddress.
    // ────────────────────────────────────────────────────────────────────
    // La wallet es una identidad ALTERNATIVA del usuario. Si llega un login
    // con otro email/supabaseId pero con una wallet YA registrada en otra
    // cuenta, NO debemos crear un user nuevo: eso dispara E11000 en el índice
    // único `walletAddress_1`. En su lugar, ADOPTAMOS la cuenta existente y le
    // vinculamos la nueva identidad de auth (igual lógica que el fallback por
    // email). Esto cubre el caso típico de "entrar con otro proveedor/mail
    // pero la misma billetera Crossmint".
    let byWallet = null;
    if (!user && walletAddress) {
      byWallet = await User.findOne({ walletAddress });
    }
    if (!user && byWallet) {
      user = byWallet;

      // Si la cuenta adoptada ya tenía OTRO email, no lo pisamos silenciosamente:
      // devolvemos 409 con contexto para que el front lo resuelva (o el usuario
      // confirme el vínculo). Evita fusionar identidades distintas de forma
      // accidental, que podría mezclar historial/órdenes.
      if (
        email &&
        user.email &&
        String(user.email).toLowerCase() !== email
      ) {
        return res.status(409).json({
          message:
            "Esta billetera ya está vinculada a otra cuenta. Iniciá sesión con el email asociado a la billetera.",
          code: "WALLET_ALREADY_LINKED",
          walletAddress,
        });
      }
    }

        if (!user) {
      // Generamos un username temporal a partir del uuid de Supabase.
      const shortId = String(did).replace(/[^a-z0-9]/gi, "").slice(-6) || "user";
      const tempUsername = `nero-${shortId}`;

            // ⚠️ El usuario NACE SIN WALLET (ver nota del encabezado). La wallet se
      // vincula luego con POST /api/user/wallet cuando crea su billetera.
      user = new User({
        email,
        username: tempUsername,
        role: "user",
        shop: {
          active: false,
          name: `Tienda de ${tempUsername}`,
        },
      });
    }

        // ── GUARD DE UNICIDAD DE WALLET (defensa en profundidad) ─────────────
    // Si el cliente nos manda una wallet que YA pertenece a OTRA cuenta, lo
    // rechazamos explícitamente. Sin esto, un `dbUser` viejo en localStorage
    // (del login anterior) podía hacer que sync-user intentara escribir la
    // address ajena. Devolvemos 409 para que el front limpie el estado y el
    // usuario vuelva a iniciar sesión / cree su propia billetera.
    if (walletAddress) {
      const owner = await User.findOne({ walletAddress }).select("_id");
      if (owner && String(owner._id) !== String(user._id)) {
        return res.status(409).json({
          message:
            "Esta billetera ya está vinculada a otra cuenta. Iniciá sesión con el email asociado a la billetera.",
          code: "WALLET_ALREADY_LINKED",
          walletAddress,
        });
      }
    }

        // 3. Persistimos el identificador del origen + migración pasiva de datos.
        //    ⚠️ `walletAddress` NO se asigna acá (ver nota del encabezado): la
        //    wallet sólo se vincula con POST /api/user/wallet.
            if (did) user.supabaseId = did;
        if (email && !user.email) user.email = email;

        // `isNew` = el documento NO existía en Mongo (Mongoose lo marca antes del
        // save). Lo capturamos ANTES de guardar porque después pasa a false.
        const isNewUser = user.isNew === true;

        await user.save();

        // ── Aviso al ADMIN por TELEGRAM: usuario nuevo ──
        // No bloquea ni afecta la respuesta (fire-and-forget).
        if (isNewUser) {
          notifyAdmin("user_registered", {
            header: "👤 <b>Nuevo usuario registrado</b>",
            lines: [`${tgEsc(user.email || "sin email")} · ${tgEsc(user.username || "")}`],
            data: { userId: user._id },
          }).catch(() => {});
        }

        res.status(200).json(user);
  } catch (error) {
    // ── Red de seguridad ante colisión de identidad (carrera entre find/save) ──
    // Si dos requests simultáneos intentan crear/actualizar el mismo user con
    // la misma wallet/email, el índice único puede saltar igual. Lo traducimos
    // a un 409 claro en vez de un 500 genérico.
    if (error?.code === 11000) {
      const field = Object.keys(error.keyPattern || {})[0] || "campo único";
      console.warn(
        `[sync-user] Colisión de clave única (${field}): ${JSON.stringify(error.keyValue)}`
      );
      return res.status(409).json({
        message:
          field === "walletAddress"
            ? "Esta billetera ya está vinculada a otra cuenta."
            : "Ya existe una cuenta con estos datos.",
        code: "DUPLICATE_KEY",
        field,
      });
    }

    console.log(error);
    res.status(500).json({ message: "Error al sincronizar usuario" });
  }
});

export default router;

