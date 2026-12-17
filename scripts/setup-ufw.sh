#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
#  NERO MVP — Firewall básico (ufw)
#
#  Política: DENY entrante por defecto, ALLOW saliente. Solo se abren los
#  puertos que realmente necesitan ser alcanzables desde internet:
#    - 22   SSH (IMPORTANTE: abrir ANTES de enable, o perdemos el acceso)
#    - 80   HTTP (redirect a HTTPS + challenge de certbot)
#    - 443  HTTPS (Cloudflare entra aca)
#    - 3001 pos-server (app de Ferrecentro en el mismo server)
#  El backend (4000) NO se abre: ademas bindea solo a 127.0.0.1.
#
#  ⚠️ La conexión SSH actual debe SOBREVIVIR al enable. ufw --force enable no
#  corta conexiones existentes (solo aplica a nuevas). Igual dejamos el allow
#  22 ANTES. Si algo sale mal, se corre `ufw disable` por tu consola de VPS.
#
#  Idempotente. Uso (en el server):  bash setup-ufw.sh
# ════════════════════════════════════════════════════════════════════════════
set -euo pipefail

echo "── Estado actual de ufw ──"
ufw status verbose || true
echo ""

# ── 1. Permitir SSH PRIMERO (siempre, incluso si ufw ya está activo) ─────────
ufw allow 22/tcp comment 'SSH'

# ── 2. Web ───────────────────────────────────────────────────────────────────
ufw allow 80/tcp  comment 'HTTP (redirect + certbot)'
ufw allow 443/tcp comment 'HTTPS (Cloudflare -> Nginx)'

# ── 3. Ferrecentro / pos-server ──────────────────────────────────────────────
ufw allow 3001/tcp comment 'pos-server (Ferrecentro)'

# ── 4. Política por defecto ──────────────────────────────────────────────────
ufw default deny incoming
ufw default allow outgoing

# ── 5. Habilitar (no corta conexiones SSH existentes) ────────────────────────
ufw --force enable

echo ""
echo "── Estado final ──"
ufw status verbose
