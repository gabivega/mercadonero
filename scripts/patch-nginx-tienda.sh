#!/bin/bash
# ══════════════════════════════════════════════════════════════════════════
#  NERO-TIENDA-PRERENDER (idempotente)
#  Agrega `/tienda/<username>` al location que manda a los BOTS al prerender.
#  Sin esto, un bot que pide /tienda/gabi recibe la SPA vacía en vez del HTML
#  prerender con JSON-LD (Organization + ItemList).
#  El humano NO cambia: sigue viendo la SPA (try_files ... /index.html).
# ══════════════════════════════════════════════════════════════════════════
set -euo pipefail

CONF=/etc/nginx/sites-enabled/neromvp
MARKER="NERO-TIENDA-PRERENDER"

if grep -q "$MARKER" "$CONF"; then
  echo "Ya aplicado (marker presente). Nada que hacer."
  exit 0
fi

# Backup con timestamp antes de tocar nada.
BAK="/root/neromvp.bak.tienda.$(date +%s)"
cp "$CONF" "$BAK"
echo "Backup: $BAK"

# Reemplaza el regex del location de producto/categoria para sumar `tienda/`.
# Reemplazo LITERAL (str.replace), sin regex: el regex de nginx tiene corchetes
# y barras que son un infierno de escapar. La línea actual es exactamente:
#   location ~ "^/(producto/[^/]+|c/[^/]+)/?$" {
python3 - <<'PY'
path = "/etc/nginx/sites-enabled/neromvp"
src = open(path, encoding="utf-8").read()

OLD = 'location ~ "^/(producto/[^/]+|c/[^/]+)/?$"'
NEW = 'location ~ "^/(producto/[^/]+|c/[^/]+|tienda/[^/]+)/?$" # NERO-TIENDA-PRERENDER'

if "NERO-TIENDA-PRERENDER" in src:
    print("marker ya presente, no-op")
elif OLD in src:
    src = src.replace(OLD, NEW, 1)
    open(path, "w", encoding="utf-8").write(src)
    print("location actualizado OK")
else:
    raise SystemExit("ERROR: no se encontró la línea de location esperada")
PY

nginx -t
systemctl reload nginx
echo "nginx recargado. Listo."
