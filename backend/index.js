import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import connectDB from './src/config/database.js';
import authRoutes from './src/routes/authRoutes.js';
import productRoutes from './src/routes/productRoutes.js';
import userRoutes from './src/routes/userRoutes.js';
import orderRoutes from './src/routes/orderRoutes.js';
import cartRoutes from './src/routes/cartRoutes.js';
import adminRoutes from './src/routes/adminRoutes.js';
import notificationRoutes from './src/routes/notificationRoutes.js';
import messageRoutes from './src/routes/messageRoutes.js';
import reviewRoutes from './src/routes/reviewRoutes.js';
import cashbackRoutes from './src/routes/cashbackRoutes.js';
import referralRoutes from './src/routes/referralRoutes.js';
import rewardsRoutes from './src/routes/rewardsRoutes.js';
import poolRoutes from './src/routes/poolRoutes.js';
import gasRoutes from './src/routes/gasRoutes.js';
import telegramRoutes from './src/routes/telegramRoutes.js';
import shippingRoutes from './src/routes/shippingRoutes.js';
import elitRoutes from './src/routes/elitRoutes.js';
import flamingRoutes from './src/routes/flamingRoutes.js';
import directcarRoutes from './src/routes/directcarRoutes.js';
import tiendanubeRoutes from './src/routes/tiendanubeRoutes.js';
import myStoreRoutes from './src/routes/myStoreRoutes.js';
import adminStoreRoutes from './src/routes/adminStoreRoutes.js';
import redirectRoutes from './src/routes/redirectRoutes.js';
// Contacto público + Botón de Arrepentimiento (Ley 24.240). No requiere auth.
import contactRoutes from './src/routes/contactRoutes.js';
// Prerender para bots / agentes de IA: Nginx nos manda acá cuando el
// User-Agent es un crawler, y servimos HTML con JSON-LD en vez de la SPA vacía.
import prerenderRoutes from './src/routes/prerenderRoutes.js';
// API DE AGENTES IA (Fase A: registro + wallet). Ver AGENTS.md §7c.
import agentRoutes from './src/routes/agentRoutes.js';
// DEMANDA INVERSA: pedidos de compra abiertos que ven los vendedores
// (ver modelos/Solicitud.js). Humano por JWT; agente por API key en /api/agents.
import solicitudRoutes from './src/routes/solicitudRoutes.js';
// SERVIDOR MCP (Model Context Protocol) para agentes IA: 4 tools (catálogo +
// demanda inversa). Transporte Streamable HTTP stateless en /mcp.
import mcpRoutes from './src/mcp/http.js';
// Discovery para agentes: llms.txt y well-known/ai-plugin.json.
import { buildLlmsTxt, buildAiPluginManifest } from './src/services/agentDiscoveryService.js';
// AGENTS.md público (guía para agentes IA). Distinto del AGENTS.md del repo.
import { buildAgentGuideMd } from './src/services/agentGuideService.js';
import startOrderCleanup from './src/services/orderCleanup.js';
import startElitSyncCron from './src/services/elitSyncCron.js';
import { getSitemap } from './src/controllers/seoController.js';
import { getEscrowPaymentOptions, getCollateralOptions } from './src/config/chains.js';

const PORT = process.env.PORT || 3000;
const app = express();

// TRUST PROXY: detras de Nginx, sin esto req.ip es siempre 127.0.0.1 y se
// rompen el rate-limit por IP y las auditorias de IP. 1 = un salto de proxy.
// NO usar true: confiaria en el X-Forwarded-For que manda el cliente.
app.set('trust proxy', 1);

const allowedOrigins = [
  'https://mercadonero.com',
  'https://www.mercadonero.com',
  'http://localhost:5173'
];

// ── DEV: permitir el origen de LAN ───────────────────────────────────────
// El QR del kit promocional se escanea con un CELULAR, que abre el front por
// la IP de la maquina (ej. http://192.168.0.17:5173) y NO por localhost (en
// el telefono, "localhost" apunta al propio telefono).
//
// Sin esto el celular carga la pagina pero cada llamada a la API falla por
// CORS y la ficha queda vacia. Solo aplica en desarrollo.
//
// Se evalua como FUNCION (no como lista estatica) para aceptar cualquier IP
// privada sin reiniciar el server cuando cambia la IP de la maquina.
const isPrivateLanOrigin = (origin) => {
  if (process.env.NODE_ENV === "production") return false;
  // http://192.168.x.x:5173 / http://10.x.x.x:5173 / http://172.16-31.x.x:5173
  return /^http:\/\/(?:192\.168|10|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}:(?:5173|4173)$/.test(
    origin || ""
  );
};

// En tu server.js o app.js
const corsMiddleware = cors({
 origin: function (origin, callback) {
    // Permite peticiones sin origen (como apps móviles o curl)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin) || isPrivateLanOrigin(origin)) {
      return callback(null, true);
    }
    const msg = 'El cliente CORS para este sitio no permite el acceso desde el origen especificado.';
    return callback(new Error(msg), false);
  }, // La URL de tu app de Vite
  methods: ['GET', 'POST','PATCH','DELETE', 'PUT'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  // Sin exposedHeaders, el navegador NO deja leer cabeceras custom del
  // response cuando el origen es distinto (front 5173 -> API 3000). El kit
  // de referidos devuelve metadata util (URL corta y clicks) en headers,
  // asi que las exponemos explicitamente.
  exposedHeaders: ['X-Kit-Short-Url', 'X-Kit-Clicks', 'Retry-After', 'ETag']
});

// ⚠️ El MCP (/mcp) NO pasa por el CORS global: el servidor MCP valida su
// PROPIO Origin (lista blanca propia en src/mcp/http.js) y responde 403 JSON.
// Si el CORS global lo interceptara antes, un cliente MCP con Origin no-listed
// recibiría un 500 de cors en vez del 403 controlado. Por eso lo salteamos.
app.use((req, res, next) => {
  if (req.path === '/mcp' || req.path.startsWith('/mcp/')) return next();
  return corsMiddleware(req, res, next);
});
// Limite ampliado a 25mb: el sync de Elit por CSV envia el archivo completo en el body
// (~500KB el catalogo de 1900 productos). El default de 100kb da 413.
app.use(express.json({ limit: '25mb' }));

try {
  await connectDB();
  app.use('/api/auth', authRoutes);
  app.use('/api/product', productRoutes);
  app.use('/api/user', userRoutes);
  app.use('/api/order', orderRoutes);
    app.use('/api/cart', cartRoutes);
  app.use('/api/admin', adminRoutes);
    app.use('/api/notification', notificationRoutes);
  app.use('/api/message', messageRoutes);
    app.use('/api/review', reviewRoutes);
  app.use('/api/cashback', cashbackRoutes);
  app.use('/api/referral', referralRoutes);
  app.use('/api/rewards', rewardsRoutes);
  app.use('/api/pool', poolRoutes);
  // Gas patrocinado (drip multi-chain): el frontend lo llama antes de firmar
  // send/colateral para asegurar que la smart wallet tenga gas nativo.
  app.use('/api/gas', gasRoutes);
  // Notificaciones de admin por Telegram. Solo admin.
  app.use('/api/telegram', telegramRoutes);
  app.use('/api/shipping', shippingRoutes);
  app.use('/api/elit', elitRoutes);
    app.use('/api/flaming', flamingRoutes);
  app.use('/api/directcar', directcarRoutes);
  app.use('/api/tiendanube', tiendanubeRoutes);
  // Importador de Tiendanube del USUARIO (scopeado a su StoreConnection verificada).
  app.use('/api/my-store', myStoreRoutes);
  // Gestión de ADMIN de las conexiones de tienda (habilitar/verificar por OTP).
  app.use('/api/admin/store-connections', adminStoreRoutes);
  // Enlaces cortos de referido: /r/<code> → /producto/<slug>?ref=<id>
  app.use('/r', redirectRoutes);
  // Contacto y Botón de Arrepentimiento (footer). Público (sin auth) con
  // rate limit en memoria; el mensaje se envía al admin por mail + Telegram.
  app.use('/api/contact', contactRoutes);
  // SOLICITUDES (demanda inversa): pedidos de compra abiertos a vendedores.
  // Mismo lugar que el resto de la API autenticada (antes de '/api/agents' y
  // del prerender de '/', por orden de rutas de Express).
  app.use('/api/solicitudes', solicitudRoutes);
    // AGENTES IA — registro autónomo (Fase A: solo registro y wallet).
  // Montado acá, ANTES del prerender en '/', por orden de rutas.
  app.use('/api/agents', agentRoutes);
  // ── SERVIDOR MCP (Model Context Protocol) ──
  // Los agentes IA consumen el catálogo y la demanda inversa por el protocolo
  // MCP (transporte Streamable HTTP stateless). Va ANTES del prerender en '/'
  // por orden de rutas. Ver AGENTS.md §7e.
  app.use('/mcp', mcpRoutes);
  // Config PÚBLICA de medios de pago crypto: redes con escrow desplegado y su
  // token de pago (USDT en BSC, USDC en Base, USDXM en Polygon). El Checkout
  // la consume para ofrecer al comprador en qué red/token pagar y mostrarle su
  // ── SITIOS PÚBLICOS PARA MÁQUINAS (bots, agentes, buscadores) ──
  // ⚠️ ORDEN IMPORTANTE: las rutas explícitas (sitemap) van ANTES del router
  // de prerender montado en '/'. Express evalúa en orden; si el router de
  // prerender se monta primero, captura /sitemap.xml y devuelve la SPA.

    // ─── DISCOVERY PARA AGENTES IA (llms.txt + well-known) ───
  // Un LLM que llega a mercadonero.com aterriza en la SPA vacia y no sabe
  // que existe /api/agents. Estas dos convenciones (llmstxt.org y
  // well-known) son las que usan hoy los agentes para descubrir APIs.
  // ORDEN: van ANTES del prerender montado en '/' (mismo motivo que sitemap).
  app.get('/llms.txt', (req, res) => {
    res.type('text/plain; charset=utf-8').send(buildLlmsTxt());
  });
    app.get('/.well-known/ai-plugin.json', (req, res) => {
    res.json(buildAiPluginManifest());
  });
  // ── MCP discovery (well-known) ──
  // Algunos clientes MCP buscan `/.well-known/mcp` (o `oauth-protected-resource`)
  // para descubrir el server. Publicamos la URL del endpoint. Cualquier OTRO
  // `/.well-known/<no-existe>` devuelve un **404 JSON** (no la SPA en HTML):
  // un agente que parsea `res.json()` no debe recibir un documento HTML.
  app.get('/.well-known/mcp', (req, res) => {
    res.json({
      mcpServers: {
        mercadonero: {
          transport: "streamable-http",
          url: `${process.env.PUBLIC_BASE_URL || 'https://mercadonero.com'}/mcp`,
          description:
            "Mercado Nero: catálogo de productos y pedidos de compra (demanda inversa) para agentes IA.",
        },
      },
    });
  });
  app.get('/.well-known/*splat', (req, res) => {
    res.status(404).json({
      success: false,
      error: 'NOT_FOUND',
      message: 'No existe ese recurso en /.well-known/.',
    });
  });
  // AGENTS.md: guía para agentes en Markdown (convención emergente: un repo o
  // sitio publica AGENTS.md con las reglas para que un LLM operen en él).
  // ⚠️ Existe el AGENTS.md del REPO (para desarrolladores); este es distinto:
  // es el que ve un agente que llega por HTTP. Se sirve desde acá para que el
  // Content-Type sea text/markdown (un .md estático en dist/ lo devuelve
  // Nginx como application/octet-stream o lo come el try_files de la SPA).
  app.get('/AGENTS.md', (req, res) => {
    res.type('text/markdown; charset=utf-8').send(buildAgentGuideMd());
  });
  // Sitemap dinámico para motores de búsqueda (SEO orgánico)
  app.get('/sitemap.xml', getSitemap);

  // PRERENDER PARA BOTS / AGENTES DE IA.
  // El frontend es una SPA: a un bot se le devuelve un <div id="root"> vacío.
  // Estas rutas sirven HTML con JSON-LD (schema.org/Product) en las MISMAS
  // URLs públicas que ve el humano (/producto/:slug, /c/:slug), así que el
  // HTML prerenderizado y la SPA comparten una única URL canónica.
  // Quién decide a QUÉ cliente mandar acá es Nginx (por User-Agent).
  app.use('/', prerenderRoutes);

  // saldo real. No expone secretos: solo direcciones de contratos públicos.
  app.get('/api/config/payment-options', (req, res) => {
    try {
      res.json({ success: true, options: getEscrowPaymentOptions() });
    } catch (error) {
      console.error('Error al obtener payment-options:', error);
      res.status(500).json({ success: false, message: error.message });
    }
  });
  // Config PÚBLICA de COLATERAL (redes donde un vendedor puede depositar su
  // garantía). Misma idea que payment-options: el backend es la ÚNICA fuente
  // de direcciones de contrato/token. Antes el front las tenía hardcodeadas en
  // 3 archivos con valores que NO coincidían entre sí, lo que producía
  // depósitos que no impactaban en el contrato esperado.
  //
  // Solo se listan redes con contrato Y token configurados: al cargar las
  // direcciones de mainnet en el .env, la red aparece sola en la UI.
  app.get('/api/config/collateral-options', (req, res) => {
    try {
      res.json({ success: true, options: getCollateralOptions() });
    } catch (error) {
      console.error('Error al obtener collateral-options:', error);
      res.status(500).json({ success: false, message: error.message });
    }
  });

      // Healthcheck: lo usa deploy.sh para rollback y el watchdog de la VPS para
  // avisar por Telegram si la app se cae o la DB no responde.
  //
  // CONTRATO: `success` y el status 200 quedan SIEMPRE iguales cuando todo
  // esta bien (deploy.sh no cambia). Si la DB no responde, devolvemos 503 con
  // success:false para que el watchdog lo detecte como DOWN.
  //
  // El ping a Mongo es rapido pero tiene timeout duro (1s): si la DB esta
  // colgada, NO queremos que /health se cuelgue (eso lo haria inutil).
  app.get('/health', async (req, res) => {
    let dbOk = false;
    try {
      if (mongoose.connection?.readyState === 1) {
        await Promise.race([
          mongoose.connection.db.admin().ping(),
          new Promise((_, rej) => setTimeout(() => rej(new Error('db ping timeout')), 1000)),
        ]);
        dbOk = true;
      }
    } catch (err) {
      console.error('[health] DB ping fallo:', err.message);
    }

    const payload = {
      success: dbOk,
      status: dbOk ? 'ok' : 'degraded',
      db: dbOk ? 'ok' : 'down',
      uptime: Math.floor(process.uptime()),
      // version = commit actual, util para verificar que el deploy tomo.
      version: process.env.GIT_SHA || 'dev',
      // instance = id de pm2 (util cuando pasemos a cluster mode).
      instance: process.env.pm_id ?? '0',
      timestamp: new Date().toISOString(),
    };
    res.status(dbOk ? 200 : 503).json(payload);
  });
    app.get('/', (req, res) => res.json({ success: true, message: 'API running' }));
  // BIND SOLO A LOOPBACK: el backend SOLO debe ser alcanzable por Nginx
  // (127.0.0.1:4000) y por el healthcheck/watchdog local. Antes escuchaba en
  // *:4000 (todas las interfaces) → cualquiera con la IP del server podia
  // pegarle directo al backend, saltando Nginx, Cloudflare y el rate limit.
  // Todo el trafico externo debe entrar por 443 (CF → Nginx → acá).
  app.listen(PORT, '127.0.0.1', () => console.log(`Server running on 127.0.0.1:${PORT}`));

    // Iniciar el servicio de limpieza de órdenes
  startOrderCleanup();

  // Iniciar el cron de sincronización con Elit (desactivado salvo env).
  startElitSyncCron();
} catch (err) {
  console.error('DB connection failed', err);
  process.exit(1);
}

