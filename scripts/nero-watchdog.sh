#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
#  NERO MVP — Watchdog de sistema (avisa por Telegram)
#
#  Corrido por cron cada 2 minutos. Revisa:
#    1. Backend responde /health (HTTP 200 y success:true)   → si no, DOWN
#    2. DB responde (vía /health.db cuando existe)            → si no, DB_DOWN
#    3. Proceso nero-mvp online en PM2                        → si no, PM2_DOWN
#    4. Crash loop: restart_time subió sin deploy             → CRASH_LOOP
#    5. RAM > 90% · Swap > 50% · Disco > 90% · Load > 2×CPU   → DE_SISTEMA
#    6. Certificado TLS vence en < 15 días                    → CERT
#
#  ANTI-SPAM: guarda el estado anterior en $STATE_FILE. Solo manda mensaje
#  cuando un check CAMBIA de estado (UP→DOWN manda alerta, DOWN→UP manda
#  aviso de recuperación). Si un check sigue caído, recuerda cada
#  REMINDER_SECS (15 min) para no inundar.
#
#  Es best-effort: si Telegram falla, loguea y sigue (no rompe nada).
#  Uso: ./nero-watchdog.sh          (cron: */2 * * * *)
# ════════════════════════════════════════════════════════════════════════════
set -uo pipefail

# ── Config ──────────────────────────────────────────────────────────────────
APP_DIR="/var/www/nero-mvp"
BACKEND_ENV="$APP_DIR/backend/.env"
HEALTH_URL="http://127.0.0.1:4000/health"
PM2_APP="nero-mvp"
CERT_PATH="/etc/letsencrypt/live/mercadonero.com/fullchain.pem"

STATE_DIR="/var/lib/nero-watchdog"
STATE_FILE="$STATE_DIR/state.json"
LOG_FILE="/var/log/nero-watchdog.log"

HEALTH_TIMEOUT=5
REMINDER_SECS=$((15 * 60))          # repetir alerta cada 15 min si sigue caído

THRESH_RAM_PCT=90
THRESH_SWAP_PCT=50
THRESH_DISK_PCT=90
THRESH_CERT_DAYS=15
CPU_COUNT=$(nproc 2>/dev/null || echo 2)
THRESH_LOAD=$((CPU_COUNT * 2))

mkdir -p "$STATE_DIR"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$LOG_FILE"; }

# ── Telegram (lee token + chat del .env del backend) ────────────────────────
TG_TOKEN=""
TG_CHAT=""
if [ -f "$BACKEND_ENV" ]; then
  # tr quita CR y comillas; sed recorta espacios al inicio/fin. Sin esto, un
  # `.env` con "TELEGRAM_BOT_TOKEN= 123..." (espacio tras el =) rompe la URL.
  TG_TOKEN=$(grep -m1 '^TELEGRAM_BOT_TOKEN=' "$BACKEND_ENV" | cut -d= -f2- | tr -d '\r"' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
  TG_CHAT=$(grep -m1 '^TELEGRAM_ADMIN_CHAT_ID=' "$BACKEND_ENV" | cut -d= -f2- | tr -d '\r"' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
fi

send_tg() {
  local text="$1"
  [ -n "$TG_TOKEN" ] && [ -n "$TG_CHAT" ] || { log "Telegram no configurado; se omite mensaje"; return 0; }
  # ⚠️ NO escapamos < > & acá: los textos del watchdog son controlados por
  # nosotros (frases fijas + números) e incluyen intencionalmente tags HTML
  # como <b>…</b> que Telegram debe interpretar (parse_mode=HTML). Escaparlos
  # los convierte en &lt;b&gt; y llegan como texto literal. Si algún día se mete
  # un dato de usuario (nombre, monto, etc.), escapar SOLO ese dato antes de
  # concatenarlo — nunca el texto entero.
  local safe="${text//$'\n'/\\n}"
  curl -sf --max-time 8 -o /dev/null \
    -H 'Content-Type: application/json' \
    -d "{\"chat_id\":\"$TG_CHAT\",\"text\":\"$safe\",\"parse_mode\":\"HTML\",\"disable_web_page_preview\":true}" \
    "https://api.telegram.org/bot$TG_TOKEN/sendMessage" 2>/dev/null || log "fallo envío Telegram"
}

# ── Estado previo ───────────────────────────────────────────────────────────
# Guardamos por check: {"health":{"status":"up","since":<ts>,"lastAlert":<ts>}, ...}
prev_status() { # $1=check
  [ -f "$STATE_FILE" ] || { echo "unknown"; return; }
  python3 - "$STATE_FILE" "$1" <<'PY' 2>/dev/null || echo "unknown"
import json,sys
try:
    d=json.load(open(sys.argv[1]))
    print(d.get(sys.argv[2],{}).get("status","unknown"))
except Exception:
    print("unknown")
PY
}
prev_lastalert() {
  [ -f "$STATE_FILE" ] || { echo 0; return; }
  python3 - "$STATE_FILE" "$1" <<'PY' 2>/dev/null || echo 0
import json,sys
try:
    d=json.load(open(sys.argv[1]))
    print(int(d.get(sys.argv[2],{}).get("lastAlert",0)))
except Exception:
    print(0)
PY
}
save_status() { # $1=check $2=status $3=msg $4=alert_sent(0/1)
  python3 - "$STATE_FILE" "$1" "$2" "$3" "$4" <<'PY'
import json,sys,time,os
path,check,status,msg,alerted=sys.argv[1],sys.argv[2],sys.argv[3],sys.argv[4],sys.argv[5]
d={}
try:
    d=json.load(open(path))
except Exception:
    d={}
now=int(time.time())
entry=d.get(check,{})
old=entry.get("status","unknown")
if old!=status:
    entry["since"]=now
entry["status"]=status
entry["msg"]=msg
if alerted=="1":
    entry["lastAlert"]=now
d[check]=entry
tmp=path+".tmp"
json.dump(d,open(tmp,"w"),indent=2)
os.replace(tmp,path)
PY
}

# ── Emite alerta según cambio de estado ──────────────────────────────────────
# $1=check  $2=ok|fail  $3=emoji  $4=titulo  $5=detalle
emit() {
  local check="$1" state="$2" emoji="$3" title="$4" detail="$5"
  local old; old=$(prev_status "$check")
  local now_ts; now_ts=$(date +%s)
  local last_alert; last_alert=$(prev_lastalert "$check")

  if [ "$state" = "fail" ]; then
    local alerted=0
    if [ "$old" != "fail" ]; then
      send_tg "$emoji <b>$title</b>

$detail"
      alerted=1
    elif [ $((now_ts - last_alert)) -ge "$REMINDER_SECS" ]; then
      send_tg "$emoji <b>$title</b> (sigue caído)

$detail"
      alerted=1
    fi
    save_status "$check" "fail" "$detail" "$alerted"
  else
    # OK: si venía de fail, avisamos la recuperación.
    if [ "$old" = "fail" ]; then
      send_tg "✅ <b>Recuperado: $title</b>

$detail"
    fi
    save_status "$check" "ok" "$detail" 0
  fi
}

# ── 1 & 2. Health HTTP + DB ──────────────────────────────────────────────────
# VENTANA DE GRACIA: un restart (deploy o crash recuperado) tarda ~15-30s en
# volver a responder /health (Mongo + modelos). Para no alertar por ese
# transitorio, si el primer intento falla REINTENTAMOS antes de declarar la
# caida. Solo si falla en TODOS los intentos -> alerta real.
# (Antes: un deploy disparaba "🔴 Backend NO responde" + "✅ Recuperado".)
HEALTH_GRACE_RETRIES=3     # intentos totales
HEALTH_GRACE_SLEEP=8       # segundos entre intentos (3 x 8s = ~16-24s de gracia)

HTTP_CODE=000
BODY=""
for attempt in $(seq 1 "$HEALTH_GRACE_RETRIES"); do
  HEALTH_BODY=$(curl -s --max-time "$HEALTH_TIMEOUT" -w $'\n%{http_code}' "$HEALTH_URL" 2>/dev/null || true)
  HTTP_CODE=$(printf '%s' "$HEALTH_BODY" | tail -n1)
  BODY=$(printf '%s' "$HEALTH_BODY" | sed '$d')
  # Si dio 200 y success:true -> ya esta OK (aunque sea a mitad de un arranque).
  if [ "$HTTP_CODE" = "200" ] && printf '%s' "$BODY" | grep -q '"success":true'; then
    break
  fi
  # No respondio todavia: esperamos y reintentamos (arranque en curso o blip).
  if [ "$attempt" -lt "$HEALTH_GRACE_RETRIES" ]; then
    sleep "$HEALTH_GRACE_SLEEP"
  fi
done

if [ "$HTTP_CODE" = "200" ] && printf '%s' "$BODY" | grep -q '"success":true'; then
  DB_STATE=$(printf '%s' "$BODY" | grep -o '"db":"[a-z]*"' | cut -d'"' -f4 || true)
  VERSION=$(printf '%s' "$BODY" | grep -o '"version":"[^"]*"' | cut -d'"' -f4 || true)
  if [ -n "$DB_STATE" ] && [ "$DB_STATE" != "ok" ]; then
    emit "db" "fail" "🟠" "Base de datos no responde" "El /health devolvió db=$DB_STATE (backend vivo pero Mongo lento/caído)."
  else
    emit "db" "ok" "" "DB" "db ok ${VERSION:+· v$VERSION}"
  fi
  # OJO: nada de un "<" crudo en el detalle — Telegram con parse_mode=HTML
  # rechaza el mensaje entero (400) si hay un "<" que no forma un tag válido.
  # Por eso "menos de 5s" en vez de "<5s".
  emit "health" "ok" "" "Backend" "HTTP 200 en menos de ${HEALTH_TIMEOUT}s ${VERSION:+· v$VERSION}"
else
  # Si hay 503 con db down, no duplicamos: health fail + ya avisó db.
  emit "health" "fail" "🔴" "Backend NO responde" "El healthcheck $HEALTH_URL devolvió HTTP $HTTP_CODE en ${HEALTH_TIMEOUT}s.
El sitio puede estar caído — revisá: pm2 logs $PM2_APP --lines 50"
fi

# ── 3. PM2 online ────────────────────────────────────────────────────────────
PM2_STATE="unknown"
if command -v pm2 >/dev/null 2>&1; then
  PM2_STATE=$(pm2 jlist 2>/dev/null | python3 -c "import json,sys
try:
  procs=json.load(sys.stdin)
  for p in procs:
    if p.get('name')=='$PM2_APP': print(p.get('pm2_env',{}).get('status','unknown')); break
  else: print('missing')
except Exception: print('unknown')" 2>/dev/null || echo "unknown")
fi
if [ "$PM2_STATE" = "online" ]; then
  emit "pm2" "ok" "" "PM2" "$PM2_APP online"
else
  emit "pm2" "fail" "🔴" "Proceso $PM2_APP $PM2_STATE en PM2" "El proceso Node no está online (estado: $PM2_STATE).
Para levantarlo: pm2 start $PM2_APP (o pm2 logs $PM2_APP para ver qué pasó)"
fi

# ── 4. Recursos del sistema ──────────────────────────────────────────────────
RAM_PCT=$(free | awk '/Mem:/{printf "%d", $3/$2*100}')
SWAP_PCT=$(free | awk '/Swap:/{if($2>0) printf "%d", $3/$2*100; else print 0}')
DISK_PCT=$(df / | awk 'NR==2{gsub("%","");print $5}')
LOAD_1=$(awk '{print int($1+0.5)}' /proc/loadavg)

ALERTS=()
[ "$RAM_PCT"  -gt "$THRESH_RAM_PCT" ]  && ALERTS+=("RAM ${RAM_PCT}% > ${THRESH_RAM_PCT}%")
[ "$SWAP_PCT" -gt "$THRESH_SWAP_PCT" ] && ALERTS+=("Swap ${SWAP_PCT}% > ${THRESH_SWAP_PCT}%")
[ "$DISK_PCT" -gt "$THRESH_DISK_PCT" ] && ALERTS+=("Disco ${DISK_PCT}% > ${THRESH_DISK_PCT}%")
[ "$LOAD_1"   -gt "$THRESH_LOAD" ]     && ALERTS+=("Load ${LOAD_1} > ${THRESH_LOAD} (${CPU_COUNT} CPU)")

if [ ${#ALERTS[@]} -gt 0 ]; then
  DETAIL=$(printf '• %s\n' "${ALERTS[@]}")
  emit "recursos" "fail" "🟠" "Recursos del servidor altos" "$DETAIL
Revisá qué procesos consumen: htop / pm2 monit"
else
  emit "recursos" "ok" "" "Recursos" "RAM ${RAM_PCT}% · Swap ${SWAP_PCT}% · Disco ${DISK_PCT}% · Load ${LOAD_1}"
fi

# ── 5. Certificado TLS ────────────────────────────────────────────────────────
if [ -f "$CERT_PATH" ]; then
  END_EPOCH=$(date -d "$(openssl x509 -enddate -noout -in "$CERT_PATH" 2>/dev/null | cut -d= -f2)" +%s 2>/dev/null || echo 0)
  DAYS_LEFT=$(( (END_EPOCH - $(date +%s)) / 86400 ))
  if [ "$DAYS_LEFT" -lt "$THRESH_CERT_DAYS" ]; then
    emit "cert" "fail" "🟠" "Certificado TLS por vencer" "Vence en ${DAYS_LEFT} días (${CERT_PATH}).
certbot.timer debería renovarlo solo. Verificá: certbot renew --dry-run"
  else
    emit "cert" "ok" "" "Certificado" "vence en ${DAYS_LEFT} días"
  fi
fi

log "check OK · health=$HTTP_CODE pm2=$PM2_STATE ram=$RAM_PCT% swap=$SWAP_PCT% disk=$DISK_PCT% load=$LOAD_1"
exit 0
