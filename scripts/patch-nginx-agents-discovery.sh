#!/bin/bash
# Inserta las locations para el discovery de agentes (AGENTS.md + ai-plugin.json)
# en nginx. Idempotente: si ya existen, no hace nada.
set -euo pipefail

CONF=/etc/nginx/sites-enabled/neromvp
MARKER="NERO-AGENT-DISCOVERY"

if grep -q "$MARKER" "$CONF"; then
  echo "Ya aplicado (marker encontrado). Nada que hacer."
  exit 0
fi

python3 - "$CONF" <<'PYEOF'
import sys

path = sys.argv[1]
with open(path, "r", encoding="utf-8") as f:
    lines = f.readlines()

block = """
    # NERO-AGENT-DISCOVERY
    # AGENTS.md y ai-plugin.json los genera el BACKEND (text/markdown y json).
    # Sin estas locations, `try_files $uri $uri/ /index.html` servia la SPA y
    # un agente recibia HTML en vez de markdown/JSON. llms.txt ya tiene la suya.
    location = /AGENTS.md {
        proxy_pass http://nero_api;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
    location = /agents.md {
        proxy_pass http://nero_api;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
    location = /.well-known/ai-plugin.json {
        default_type application/json;
        charset utf-8;
        proxy_pass http://nero_api;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
"""

# Insertar ANTES del bloque "location / {" de la SPA (el que tiene try_files).
insert_at = None
for i, line in enumerate(lines):
    if line.strip() == "location / {" and "try_files $uri $uri/ /index.html;" in lines[i + 1]:
        insert_at = i
        break

if insert_at is None:
    raise SystemExit("No encontre el location / de la SPA")

lines.insert(insert_at, block)
with open(path, "w", encoding="utf-8") as f:
    f.writelines(lines)
print("Bloque insertado en la linea", insert_at + 1)
PYEOF

nginx -t && nginx -s reload && echo "Nginx recargado OK"
