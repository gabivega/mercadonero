// backend/ecosystem.config.cjs
// ════════════════════════════════════════════════════════════════════════════
//  NERO MVP — configuración de PM2
//
//  Por qué existe: el proceso corriendo historicamente se levanto a mano con
//  `pm2 start index.js --name nero-mvp` (fork mode, 1 instancia). Este archivo
//  lo hace reproducible y versionado, y pasa a CLUSTER de 2 instancias.
//
//  CLUSTER (2 instancias): si una instancia se traba (event loop bloqueado por
//  un aggregate pesado / una firma / un pico de CPU), la otra sigue atendiendo.
//  PM2 balancea round-robin en el puerto 4000 (el master de PM2 bindea y
//  reparte). Sin estado compartido entre instancias.
//
//  ⚠️ CAVEATS al pasar de 1 -> 2 instancias (leer antes de tocar):
//   1. CRONS EMBEBIDOS: cada instancia correria su propio cron → DOBLE
//      ejecucion. Hoy startOrderCleanup y startElitSyncCron estan APAGADOS
//      (solo corren si ENABLE_ORDER_CLEANUP_CRON / ENABLE_ELIT_SYNC_CRON ===
//      'true'). Si alguna vez se prenden con cluster, gatear por
//      process.env.pm_id === '0' (o un lock) para que solo una instancia corra.
//   2. RATE LIMITER EN MEMORIA (middleware/rateLimit.js): 2 mapas separados →
//      el limite efectivo se DUPLICA. Aceptable a este volumen; si se
//      escala mas, migrar a Redis.
//
//  Uso (from backend/):
//      pm2 start ecosystem.config.cjs          # levanta/realinea segun este file
//      pm2 reload ecosystem.config.cjs         # zero-downtime (instancia x instancia)
//      pm2 restart nero-mvp --update-env       # como hace deploy.sh
// ════════════════════════════════════════════════════════════════════════════
module.exports = {
  apps: [
    {
      name: "nero-mvp",
      script: "/var/www/nero-mvp/backend/index.js",
      cwd: "/var/www/nero-mvp/backend",
      interpreter: "node",

      // ── Cluster: 2 instancias, round-robin en el puerto 4000 ──
      instances: 2,
      exec_mode: "cluster",

      // ── Memoria: tope por proceso para que un leak no se coma la RAM ──
      // --max-old-space-size: limite de heap de V8 por instancia.
      // max_memory_restart: PM2 reinicia la instancia si supera ese RSS.
      node_args: "--max-old-space-size=1024",
      max_memory_restart: "1200M",

      // ── Arranque / cierre ──
      // El backend tarda ~10-15s en conectar Mongo y levantar modelos: le damos
      // margen a PM2 antes de considerarlo "no arranco".
      listen_timeout: 15000,
      // Al recargar/reiniciar, le damos hasta 5s a terminar requests en vuelo.
      kill_timeout: 5000,
      autorestart: true,
      // Si crashea repetido, PM2 deja de reintentar a los 15 (evita loop infinito).
      max_restarts: 15,

      // ── Env ──
      // El resto de la config (Mongo, tokens, etc.) sale del .env via dotenv.
      // GIT_SHA lo exporta deploy.sh antes del `pm2 restart --update-env`; aca
      // lo leemos del entorno al cargar este file para pasarlo a las instancias.
      env: {
        NODE_ENV: process.env.NODE_ENV || "production",
        GIT_SHA: process.env.GIT_SHA || "dev",
      },
    },
  ],
};
