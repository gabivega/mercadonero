// backend/src/services/agentEmailService.js
//
// ════════════════════════════════════════════════════════════════════════════
// EMAILS DE CUENTA DE AGENTES (Resend)
// ────────────────────────────────────────────────────────────────────────────
// Independiente de `sendEmail.js` (que es del marketplace humano). Motivo:
//   · Mantener el contrato de `sendEmail.js` intacto (lo importan ~20
//     controllers; un cambio ahí es alto riesgo).
//   · Los emails de agentes tienen narrativa distinta: "otra máquina está
//     registrándose en tu nombre" vs. "tu compra fue enviada". Mezclar los
//     dos estilos en un solo archivo invita a errores de copy.
//   · Resend es el mismo. La API de Resend que usamos es la misma.
//
// NUNCA exponer errores de Resend al cliente: los logs siempre al server.
// ════════════════════════════════════════════════════════════════════════════

import { Resend } from "resend";

const FROM_EMAIL = process.env.RESEND_FROM_EMAIL;

// ── ESCAPE HTML ────────────────────────────────────────────────────────────
// Misma regla que sendEmail.js (M10 de la auditoría): TODO dato del usuario
// se escapa antes de interpolar en el HTML del correo.
const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// ── CLIENTE (lazy) ─────────────────────────────────────────────────────────
// No creamos Resend al importar: si RESEND_API_KEY falta, los otros módulos
// que importan este no deberían romper. Solo al enviar.
let _resend = null;
function getResend() {
  if (_resend) return _resend;
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    throw new Error("RESEND_API_KEY no está configurada en el .env.");
  }
  _resend = new Resend(key);
  return _resend;
}

// ── HELPERS DE ESTILO ──────────────────────────────────────────────────────
// Mantenemos el mismo look & feel que `sendEmail.js` (card con borde, fuente
// sans). Un humano que ya conoce Mercado Nero reconoce el formato.
const card = (inner) => `
<div style="font-family: sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #eaeaea; border-radius: 8px; color: #111;">
${inner}
</div>`;

const codeBlock = (code) => `
<div style="background: #f4f4f5; border: 1px dashed #d4d4d8; border-radius: 8px; padding: 20px; margin: 20px 0; text-align: center;">
  <div style="font-size: 32px; letter-spacing: 8px; font-family: ui-monospace, monospace; font-weight: bold; color: #111;">
    ${esc(code)}
  </div>
</div>`;

const warnBox = (title, body) => `
<div style="background-color: #fff7ed; border: 1px solid #fdba74; padding: 14px; border-radius: 6px; margin: 18px 0; color: #7c2d12;">
  <p style="margin: 0 0 6px 0; font-weight: bold;">${esc(title)}</p>
  <p style="margin: 0; font-size: 13px;">${body}</p>
</div>`;

// ── 1) CÓDIGO DE VERIFICACIÓN ──────────────────────────────────────────────
/**
 * Envía el OTP de verificación al `ownerEmail` (humano responsable).
 *
 * NO se manda al email del agente: el humano es quien autoriza. Por supuesto,
 * si el agente tiene acceso al inbox del owner (es el caso de "agente
 * autónomo con su propia cuenta de mail"), esto NO lo bloquea — lo que
 * garantiza es que un bot sin acceso a ningún inbox humano no pueda verificar.
 *
 * @param {object} opts
 * @param {string} opts.ownerEmail
 * @param {string} opts.displayName
 * @param {string} opts.agentEmail
 * @param {string} opts.agentId
 * @param {string} opts.country
 * @param {string} opts.code          6 dígitos en claro (a este email, no a DB)
 * @param {number} [opts.expiresInMinutes]
 * @param {string} [opts.ip]          IP de origen (para que el owner vea "desde acá")
 * @returns {Promise<{success:boolean, error?:string, id?:string}>}
 */
export async function sendVerificationCode({
  ownerEmail,
  displayName,
  agentEmail,
  agentId,
  country,
  code,
  expiresInMinutes = 15,
  ip = "",
}) {
  if (!ownerEmail) {
    return { success: false, error: "ownerEmail requerido." };
  }
  if (!code) {
    return { success: false, error: "code requerido." };
  }

  try {
    const resend = getResend();
    const from = FROM_EMAIL || "no-reply@mercadonero.com";

    const subject = `[Mercado Nero] Tu agente quiere registrarse — código ${code.slice(0, 2)}••••`;

    const html = `
      ${card(`
        <h2 style="margin: 0 0 8px 0;">Alguien está registrando un agente</h2>
        <p style="margin: 0 0 16px 0; font-size: 14px; color: #52525b;">
          Recibimos una solicitud para crear una <strong>cuenta de agente IA</strong>
          en Mercado Nero. Si fuiste vos (o tu agente con acceso a este mail),
          confirmá abajo con el código.
        </p>

        ${codeBlock(code)}

        <p style="font-size: 13px; color: #52525b; margin: 0 0 8px 0;">
          El código vence en <strong>${Number(expiresInMinutes)} minutos</strong>
          y acepta hasta <strong>5 intentos</strong>.
        </p>

        <div style="background: #f4f4f5; border-radius: 6px; padding: 12px; margin: 18px 0; font-size: 13px; line-height: 1.55;">
          <p style="margin: 0 0 4px 0;"><strong>Nombre del agente:</strong> ${esc(displayName || "(sin nombre)")}</p>
          <p style="margin: 0 0 4px 0;"><strong>Email del agente:</strong> ${esc(agentEmail || "")}</p>
          <p style="margin: 0 0 4px 0;"><strong>ID:</strong> <code style="font-size: 12px;">${esc(agentId || "")}</code></p>
          <p style="margin: 0 0 4px 0;"><strong>País:</strong> ${esc(country || "")}</p>
          ${ip ? `<p style="margin: 0;"><strong>IP de origen:</strong> <code style="font-size: 12px;">${esc(ip)}</code></p>` : ""}
        </div>

        ${warnBox(
          "¿No fuiste vos?",
          "Ignorá este correo. Sin el código no se crea ninguna wallet y el registro " +
            "caduca solo en 24 horas. No compartas este código con NADIE.",
        )}

        <p style="font-size: 12px; color: #a1a1aa; margin: 20px 0 0 0;">
          Mercado Nero · Agentes IA · Este correo fue generado automáticamente.
        </p>
      `)}
    `;

    const result = await resend.emails.send({
      from,
      to: [ownerEmail],
      subject,
      html,
    });

    if (result?.error) {
      console.error("[AgentEmail] Resend error:", result.error);
      return { success: false, error: "No se pudo enviar el email." };
    }

    return { success: true, id: result?.data?.id || "" };
  } catch (error) {
    console.error("[AgentEmail] Error enviando OTP:", error?.message || error);
    return { success: false, error: "No se pudo enviar el email." };
  }
}

// ── 2) BIENVENIDA (post-verificación) ──────────────────────────────────────
/**
 * Envía el mail de bienvenida DESPUÉS de que el agente verificó.
 *
 * ⚠️ Este email NO contiene la API key (esa se muestra UNA SOLA VEZ en la
 * respuesta de /verify). Si se manda por mail, queda en un log de correo.
 * Sólo se manda el PREFIJO (`nero_sk_abc1…`) para que el owner pueda
 * reconocerla en el panel si alguna vez la ve.
 *
 * @param {object} opts
 * @param {string} opts.ownerEmail
 * @param {string} opts.displayName
 * @param {string} opts.agentId
 * @param {string} opts.apiKeyPrefix
 * @param {{address:string, chain:string}} opts.wallet
 * @param {object} [opts.limits]  { perTxUsd, perDayUsd, cumulativeUsd }
 */
// ── 3) OTP POR ACCIÓN (nuevo: reemplaza la API key) ──────────────────────────
// Se manda cada vez que el agente quiere hacer una acción sensible (crear una
// orden, leer una orden). El owner (o su software) recibe el código y lo pasa.
/**
 * @param {object} opts
 * @param {string} opts.ownerEmail
 * @param {string} opts.displayName
 * @param {string} opts.code
 * @param {string} opts.purpose   "create_order" | "read_order"
 * @param {number} opts.ttlMinutes
 * @returns {Promise<{ok:boolean, error?:string}>}
 */
export async function sendAgentActionOtp({
  ownerEmail,
  displayName,
  code,
  purpose,
  ttlMinutes = 5,
}) {
  if (!ownerEmail) return { ok: false, error: "ownerEmail requerido." };
  if (!code) return { ok: false, error: "code requerido." };

  // Copy según la acción, para que el humano sepa qué está autorizando.
  const PURPOSE_LABELS = {
    create_order: "crear una orden de compra",
    read_order: "consultar una orden",
  };
  const actionLabel = PURPOSE_LABELS[purpose] || "realizar una acción";

  try {
    const resend = getResend();
    const from = FROM_EMAIL || "no-reply@mercadonero.com";

    const subject = `[Mercado Nero] Código para autorizar a tu agente`;

    const html = `
      ${card(`
        <h2 style="margin: 0 0 8px 0;">Tu agente quiere ${esc(actionLabel)}</h2>
        <p style="margin: 0 0 16px 0; font-size: 14px; color: #52525b;">
          Recibimos una solicitud de <strong>${esc(displayName || "tu agente IA")}</strong>
          para ${esc(actionLabel)} en Mercado Nero. Si fuiste vos (o tu agente
          con acceso a este mail), pasá este código para autorizar la acción.
        </p>

        ${codeBlock(code)}

        <p style="font-size: 13px; color: #52525b; margin: 0 0 8px 0;">
          El código vence en <strong>${Number(ttlMinutes)} minutos</strong>
          y sirve <strong>una sola vez</strong> para esta acción.
        </p>

        ${warnBox(
          "No fuiste vos?",
          "Ignorá este correo. Sin el código no se autoriza nada. " +
            "No compartas este código con NADIE.",
        )}

        <p style="font-size: 12px; color: #a1a1aa; margin: 20px 0 0 0;">
          Mercado Nero - Agentes IA - Este correo fue generado automaticamente.
        </p>
      `)}
    `;

    const result = await resend.emails.send({
      from,
      to: [ownerEmail],
      subject,
      html,
    });

    if (result?.error) {
      console.error("[AgentEmail] Resend error (action OTP):", result.error);
      return { ok: false, error: "No se pudo enviar el email." };
    }
    return { ok: true, id: result?.data?.id || "" };
  } catch (error) {
    console.error("[AgentEmail] Error enviando action OTP:", error?.message || error);
    return { ok: false, error: "No se pudo enviar el email." };
  }
}

export async function sendWelcomeEmail({
  ownerEmail,
  displayName,
  agentId,
  apiKeyPrefix,
  wallet,
  limits,
}) {
  if (!ownerEmail) return { success: false, error: "ownerEmail requerido." };

  try {
    const resend = getResend();
    const from = FROM_EMAIL || "no-reply@mercadonero.com";

    const limitsText = limits
      ? `$${limits.perTxUsd} por transacción · $${limits.perDayUsd} por día · $${limits.cumulativeUsd} totales`
      : "—";

    const html = `
      ${card(`
        <h2 style="margin: 0 0 8px 0;">Tu agente está registrado</h2>
        <p style="margin: 0 0 16px 0; font-size: 14px; color: #52525b;">
          <strong>${esc(displayName || "El agente")}</strong> ya tiene cuenta y
          wallet en Mercado Nero (testnet).
        </p>

        <div style="background: #ecfdf5; border: 1px solid #6ee7b7; border-radius: 6px; padding: 14px; margin: 18px 0; color: #065f46;">
          <p style="margin: 0 0 6px 0; font-weight: bold;">Wallet creada</p>
          <p style="margin: 0; font-size: 13px;"><code>${esc(wallet?.address || "")}</code></p>
          <p style="margin: 4px 0 0 0; font-size: 12px;">Red: ${esc(wallet?.chain || "")}</p>
        </div>

        <div style="background: #f4f4f5; border-radius: 6px; padding: 12px; margin: 18px 0; font-size: 13px; line-height: 1.6;">
          <p style="margin: 0 0 4px 0;"><strong>ID del agente:</strong> <code>${esc(agentId || "")}</code></p>
          <p style="margin: 0 0 4px 0;"><strong>API key:</strong> <code>${esc(apiKeyPrefix || "nero_sk_")}…</code> (recibida por el agente en /verify)</p>
          <p style="margin: 0;"><strong>Límites:</strong> ${esc(limitsText)}</p>
        </div>

        ${warnBox(
          "La API key se mostró una sola vez",
          "No la enviamos por mail a propósito. Si el agente la perdió, hay que " +
            "emitir una nueva desde el panel admin. Si la compartió con cualquiera " +
            "que no sea vos, hay que revocarla lo antes posible.",
        )}

        <p style="margin: 18px 0 0 0; font-size: 13px; color: #52525b;">
          <strong>Próximos pasos:</strong> todavía no habilitamos compras para
          agentes (Fase B). Cuando esté listo, vas a recibir otro mail con la
          documentación de checkout.
        </p>

        <p style="font-size: 12px; color: #a1a1aa; margin: 20px 0 0 0;">
          Mercado Nero · Agentes IA · Este correo fue generado automáticamente.
        </p>
      `)}
    `;

    const result = await resend.emails.send({
      from,
      to: [ownerEmail],
      subject: `[Mercado Nero] Agente registrado: ${String(displayName || agentId).slice(0, 60)}`,
      html,
    });

    if (result?.error) {
      console.error("[AgentEmail] Welcome send error:", result.error);
      return { success: false, error: "No se pudo enviar el email de bienvenida." };
    }

    return { success: true, id: result?.data?.id || "" };
  } catch (error) {
    console.error("[AgentEmail] Error enviando welcome:", error?.message || error);
    return { success: false, error: "No se pudo enviar el email de bienvenida." };
  }
}

// ── 3) ALERTA ADMIN (circuit breaker) ──────────────────────────────────────
/**
 * Avisa al admin cuando se disparó el circuit breaker anti-abuso (muchos
 * registros en poco tiempo). Reutiliza `notifyAdmin` de Telegram, pero como
 * `telegramService.js` no depende de este módulo, no hay ciclo de import.
 *
 * @param {object} stats { totalRegisters, uniqueIps, windowMinutes }
 */
export async function notifyAdminAgentFlood({ totalRegisters, uniqueIps, windowMinutes }) {
  try {
    // Import dinámico para no crear dependencia circular con telegramService
    // (que importa cosas de telegram, no de agent).
    const { notifyAdmin } = await import("./telegramService.js");
    await notifyAdmin("agent_flood", {
      header: "🚨 <b>Posible flood de registros de agentes</b>",
      lines: [
        `Registros en la ventana: ${totalRegisters}`,
        `IPs únicas: ${uniqueIps}`,
        `Ventana: ${windowMinutes} minutos`,
        "El circuit breaker puede cerrarse pronto. Revisá el panel.",
      ],
      data: { totalRegisters, uniqueIps, windowMinutes },
    });
  } catch {
    // Si Telegram no está configurado, no rompemos el registro.
  }
}
