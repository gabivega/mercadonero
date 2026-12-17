#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
#  NERO MVP — Real-IP de Cloudflare en Nginx
#
#  PROBLEMA QUE ARREGLA:
#  mercadonero.com está detrás de Cloudflare (proxy naranja). Sin esto, nginx
#  ve `$remote_addr` = IP de Cloudflare, NO la del cliente. Consecuencias:
#    - El rate limiter EN MEMORIA del backend (middleware/rateLimit.js) usa
#      req.ip → hoy cuenta a TODO el mundo bajo un puñado de IPs de CF: un
#      bot y un usuario real comparten el mismo bucket (un abuso de uno
#      bloquea/quota al otro).
#    - Las auditorías de IP de la app (login, órdenes) registran IPs de CF.
#
#  QUÉ HACE:
#    - set_real_ip_from <todos los rangos de Cloudflare> (sólo confía en el
#      header si la conexión realmente viene de CF — no spoofeable desde afuera).
#    - real_ip_header CF-Connecting-IP (el header que CF pone con la IP real).
#  Con eso `$remote_addr` = IP real del cliente y el `X-Forwarded-For` que
#  reenviamos al backend lleva la IP real. Express (trust proxy 1) la toma.
#
#  ⚠️ NO pone rate limiting (limit_req) acá a propósito: el rate limit real
#  de borde va en Cloudflare (WAF/Rate Limiting Rules), que sí ve la IP real.
#  Este script sólo arregla la visibilidad de IP.
#
#  Idempotente (marker NERO-REAL-IP). Backups en /root/nginx-backups/.
#  Uso (en el server):  bash patch-nginx-realip.sh
# ════════════════════════════════════════════════════════════════════════════
set -euo pipefail

NGINX_CONF=/etc/nginx/nginx.conf
MARKER="NERO-REAL-IP"

if grep -q "$MARKER" "$NGINX_CONF"; then
  echo "Ya aplicado (marker $MARKER en nginx.conf). Nada que hacer."
  exit 0
fi

STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP_DIR="/root/nginx-backups/realip-$STAMP"
mkdir -p "$BACKUP_DIR"
cp "$NGINX_CONF" "$BACKUP_DIR/nginx.conf"
echo "Backup: $BACKUP_DIR/nginx.conf"

python3 - "$NGINX_CONF" <<'PYEOF'
import sys

path = sys.argv[1]
with open(path, "r", encoding="utf-8") as f:
    src = f.read()

# Rangos oficiales de Cloudflare (https://cloudflare.com/ips-v4 y /ips-v6).
# Si CF los cambia, se vuelve a correr este script (o se editan acá).
cf_v4 = [
    "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
    "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
    "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
    "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
]
cf_v6 = [
    "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32",
    "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
]

lines = [
    "\t# ── NERO-REAL-IP ─────────────────────────────────────────────────────────",
    "\t# Cloudflare esta delante de nginx. Sin esto $remote_addr = IP de CF y",
    "\t# el rate limiter del backend (req.ip) cuenta a todos bajo la misma IP.",
    "\t# Solo confiamos en CF-Connecting-IP si la conexion viene de un rango",
    "\t# de Cloudflare (no spoofeable golpeando directo a la IP del server).",
    "\t# Ver scripts/patch-nginx-realip.sh",
    "\treal_ip_header CF-Connecting-IP;",
]
for r in cf_v4:
    lines.append(f"\tset_real_ip_from {r};")
for r in cf_v6:
    lines.append(f"\tset_real_ip_from {r};")
lines.append("\t# ── NERO-REAL-IP (fin) ───────────────────────────────────────────────────")
lines.append("")
block = "\n".join(lines) + "\n"

anchor = "\tinclude /etc/nginx/conf.d/*.conf;"
if anchor not in src:
    raise SystemExit("No encontre el 'include /etc/nginx/conf.d/*.conf;' en nginx.conf")

src = src.replace(anchor, block + anchor, 1)
with open(path, "w", encoding="utf-8") as f:
    f.write(src)
print("real_ip de Cloudflare insertado en nginx.conf")
PYEOF

if ! nginx -t; then
  echo "❌ nginx -t FALLO — restaurando backup..."
  cp "$BACKUP_DIR/nginx.conf" "$NGINX_CONF"
  echo "Backup restaurado. No se recargo nada."
  exit 1
fi

nginx -s reload && echo "Nginx recargado OK"
echo ""
echo "── Verificación ──"
grep -nE 'real_ip_header|set_real_ip_from' "$NGINX_CONF" | head -30 | sed 's/^/  /'
