// backend/src/mcp/server.js
//
// ════════════════════════════════════════════════════════════════════════════
// SERVIDOR MCP — MERCADO NERO (4 tools)
// ────────────────────────────────────────────────────────────────────────────
// Expone el marketplace a agentes IA por el protocolo MCP (Model Context
// Protocol). El transporte HTTP (Streamable HTTP, stateless) está en
// `mcp/http.js`; acá vive la DEFINICIÓN de las tools.
//
// TOOLS (exactamente 4, por decisión de producto):
//   1. search_products  → catálogo con filtros      (análogo GET /api/product/products)
//   2. get_product      → ficha de un producto      (análogo GET /api/product/:id)
//   3. create_request   → publicar pedido de compra (análogo POST /api/agents/solicitudes)
//   4. list_offers      → ver ofertas de un pedido  (análogo GET /api/agents/solicitudes/:id)
//
// REGLAS DE ORO:
//   · NO toca órdenes, checkout, pagos ni on-chain. Es read + "intención"
//     (un pedido no mueve plata: la compra sigue siendo el checkout humano).
//   · La visibilidad/reglas son las MISMAS que la web (productQueryService,
//     solicitudService). No hay "backend para bots" paralelo.
//   · Todo error se devuelve como `isError: true` con un mensaje accionable
//     (mismo espíritu que `{success,error,message}` del REST).
//   · Telemetría en `mcp_events` (fire-and-forget). NUNCA el accessToken.
// ════════════════════════════════════════════════════════════════════════════

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { searchProducts } from "../services/productQueryService.js";
import { toPublicProduct } from "../services/productPublicShape.js";
import { findPublicProduct } from "./productLookup.js";
import {
  createMcpRequest,
  getMcpRequestOffers,
} from "../services/solicitudMcpService.js";
import { recordMcpEvent, hashIp } from "../services/mcpEventService.js";
import { getMcpContext } from "../services/mcpClientInfo.js";

const BASE_URL = process.env.PUBLIC_BASE_URL || "https://mercadonero.com";
// UTM que viaja en los links de producto para medir tráfico "desde un agente".
const UTM = "utm_source=mcp&utm_medium=agent";

// ── Helpers de respuesta ────────────────────────────────────────────────────
// Envolvemos el resultado en el shape de MCP: `content` (texto JSON) +
// `structuredContent` (para clientes que parsean datos). El texto JSON sigue
// siendo la fuente más portable: casi todos los clientes lo leen.
function okResult(payload) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
    isError: false,
  };
}

function errorResult(code, message, hint) {
  const payload = { success: false, error: code, message };
  if (hint) payload.hint = hint;
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
    isError: true,
  };
}

// Contexto de tracking de la request actual (client info + ipHash del HTTP).
function baseEvent() {
  const ctx = getMcpContext() || {};
  return {
    client: ctx.client || "desconocido",
    clientVersion: ctx.clientVersion || "",
    userAgent: ctx.userAgent || "",
    ipHash: ctx.ipHash || "",
    source: "mcp",
  };
}

// Registra el evento (no espera, no rompe la tool).
function track(event) {
  recordMcpEvent(event).catch(() => {});
}

// ── Construcción del servidor ──────────────────────────────────────────────
/**
 * Crea un McpServer con las 4 tools registradas.
 * Se instancia uno por request (transporte stateless): no hay estado compartido.
 */
export function buildMcpServer() {
  const server = new McpServer(
    {
      name: "mercadonero",
      version: "1.0.0",
    },
    {
      // Instrucciones que el cliente muestra al modelo cuando se conecta.
      instructions:
        "Mercado Nero es un marketplace argentino con protección al comprador. " +
        "Podés consultar el catálogo (search_products, get_product) y publicar un " +
        "PEDIDO de compra (create_request) para que los vendedores te ofrezcan " +
        "productos; luego leé las ofertas con list_offers usando el accessToken. " +
        "El MCP NO compra, NO paga y NO crea órdenes: la compra la hace el humano " +
        "por el checkout protegido.",
    },
  );

  // ═══════════════════════════════════════════════════════════════════════
  // 1) search_products
  // ═══════════════════════════════════════════════════════════════════════
  server.registerTool(
    "search_products",
    {
      title: "Buscar productos en el catálogo",
      description:
        "Busca productos publicados y visibles en Mercado Nero. " +
        "Devuelve una lista paginada con id, nombre, precio, moneda, stock, " +
        "condición, imágenes, vendedor (tienda + badge) y la URL pública. " +
        "Filtros: search (texto), category, subCategory, brand, minPrice, " +
        "maxPrice, sort (price_asc|price_desc|newest|sold_desc|rating_desc), " +
        "condition (new|used|refurbished), page y limit (máx 50). " +
        "Si no encontrás lo que buscás, usá create_request para publicar un pedido.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      inputSchema: {
        search: z.string().max(200).optional().describe("Texto a buscar (nombre, marca, categoría)"),
        category: z.string().max(80).optional().describe("Categoría (slug)"),
        subCategory: z.string().max(80).optional().describe("Subcategoría (slug)"),
        brand: z.string().max(80).optional().describe("Marca"),
        minPrice: z.number().nonnegative().optional().describe("Precio mínimo"),
        maxPrice: z.number().nonnegative().optional().describe("Precio máximo"),
        condition: z
          .enum(["new", "used", "refurbished"])
          .optional()
          .describe("Condición del producto"),
        sort: z
          .enum(["price_asc", "price_desc", "newest", "sold_desc", "rating_desc"])
          .optional()
          .describe("Orden de los resultados"),
        page: z.number().int().min(1).optional().describe("Página (desde 1)"),
        limit: z.number().int().min(1).max(50).optional().describe("Resultados por página (máx 50)"),
      },
    },
    async (args) => {
      const started = Date.now();
      const event = {
        ...baseEvent(),
        tool: "search_products",
        search: args.search || "",
        filters: {
          category: args.category || "",
          brand: args.brand || "",
          condition: args.condition || "",
          sort: args.sort || "",
          page: args.page || 0,
          limit: args.limit || 0,
          minPrice: args.minPrice || 0,
          maxPrice: args.maxPrice || 0,
        },
      };

      try {
        // La búsqueda compartida consume strings (como req.query). Pasamos los
        // valores no vacíos. `condition` NO se filtra (decisión: no cambiar el
        // comportamiento de la web en esta entrega) → se ignora a propósito.
        const query = {};
        if (args.search) query.search = args.search;
        if (args.category) query.category = args.category;
        if (args.subCategory) query.subCategory = args.subCategory;
        if (args.brand) query.brand = args.brand;
        if (args.minPrice != null) query.minPrice = String(args.minPrice);
        if (args.maxPrice != null) query.maxPrice = String(args.maxPrice);
        if (args.sort) query.sort = args.sort;
        query.limit = String(args.limit ?? 20);
        query.page = String(args.page ?? 1);

        const result = await searchProducts(query);

        // El service devuelve productos con el shape "web". Lo recortamos al
        // shape público (sin campos internos) y le agregamos la URL con UTM.
        const products = (result.products || []).map((p) => {
          const shaped = toPublicProduct(p, { includeDescription: false });
          if (shaped?.url) shaped.url = `${shaped.url}?${UTM}`;
          return shaped;
        });

        event.result = "ok";
        event.resultCount = products.length;
        event.durationMs = Date.now() - started;
        track(event);

        return okResult({
          success: true,
          total: result.total,
          hasMore: result.hasMore,
          page: args.page ?? 1,
          limit: args.limit ?? 20,
          products,
          filters: result.filters || { categories: [], subCategories: [], brands: [] },
        });
      } catch (err) {
        console.error("[mcp:search_products]", err?.message || err);
        event.result = "error";
        event.errorCode = "SEARCH_FAILED";
        event.durationMs = Date.now() - started;
        track(event);
        return errorResult(
          "SEARCH_FAILED",
          "No pudimos buscar en el catálogo en este momento.",
          "Reintentá en unos segundos.",
        );
      }
    },
  );

  // ═══════════════════════════════════════════════════════════════════════
  // 2) get_product
  // ═══════════════════════════════════════════════════════════════════════
  server.registerTool(
    "get_product",
    {
      title: "Ver la ficha de un producto",
      description:
        "Devuelve la ficha completa de un producto visible (por id o slug): " +
        "descripción, especificaciones, precio, stock, condición, envío, medios " +
        "de pago, vendedor (tienda + badge) y URL pública. " +
        "Si el producto no existe o no está visible, devuelve 404.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      inputSchema: {
        id: z
          .string()
          .min(1)
          .max(120)
          .describe("Id del producto (ObjectId) o slug SEO (ej. 'notebook-lenovo-10abc')"),
      },
    },
    async (args) => {
      const started = Date.now();
      const event = {
        ...baseEvent(),
        tool: "get_product",
        productId: String(args.id || "").slice(0, 64),
      };

      try {
        const product = await findPublicProduct(args.id);
        if (!product) {
          event.result = "error";
          event.errorCode = "PRODUCT_NOT_FOUND";
          event.durationMs = Date.now() - started;
          track(event);
          return errorResult(
            "PRODUCT_NOT_FOUND",
            "El producto no existe o ya no está disponible.",
            "Verificá el id/slug o buscá con search_products.",
          );
        }

        if (product.url) product.url = `${product.url}?${UTM}`;

        event.result = "ok";
        event.durationMs = Date.now() - started;
        track(event);
        return okResult({ success: true, product });
      } catch (err) {
        console.error("[mcp:get_product]", err?.message || err);
        event.result = "error";
        event.errorCode = "PRODUCT_LOOKUP_FAILED";
        event.durationMs = Date.now() - started;
        track(event);
        return errorResult(
          "PRODUCT_LOOKUP_FAILED",
          "No pudimos cargar el producto en este momento.",
          "Reintentá en unos segundos.",
        );
      }
    },
  );

  // ═══════════════════════════════════════════════════════════════════════
  // 3) create_request  (demanda inversa — SIN OTP, sin cuenta)
  // ═══════════════════════════════════════════════════════════════════════
  server.registerTool(
    "create_request",
    {
      title: "Publicar un pedido de compra (demanda inversa)",
      description:
        "Publicá un PEDIDO de lo que buscás para que los vendedores habilitados " +
        "te ofrezcan productos propios. NO es una compra: no paga ni crea órdenes. " +
        "Es público (no requiere cuenta ni OTP). " +
        "Necesitás: title (8-120 car.), description (20-3000 car.) y un `contact` " +
        "con email y/o teléfono del humano (obligatorio: es como te responden). " +
        "Opcionales: category, budget {min,max,currency}, quantity, delivery, deadline. " +
        "Devuelve un `accessToken` (se muestra UNA vez): guardalo y usalo en list_offers.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        title: z.string().min(8).max(120).describe("Título del pedido (mín. 8 caracteres)"),
        description: z
          .string()
          .min(20)
          .max(3000)
          .describe("Descripción de lo que buscás (mín. 20 caracteres)"),
        category: z.string().max(60).optional().describe("Categoría aproximada"),
        quantity: z.number().int().min(1).max(999).optional().describe("Cantidad (1-999)"),
        budget: z
          .object({
            min: z.number().nonnegative().optional(),
            max: z.number().nonnegative().optional(),
            currency: z.enum(["ARS", "USD"]).optional(),
          })
          .optional()
          .describe("Presupuesto (opcional)"),
        delivery: z
          .object({
            mode: z.enum(["shipping", "pickup", "any"]).optional(),
            city: z.string().max(80).optional(),
            province: z.string().max(80).optional(),
            postalCode: z.string().max(20).optional(),
            notes: z.string().max(300).optional(),
          })
          .optional()
          .describe("Zona de entrega (opcional)"),
        deadline: z
          .string()
          .optional()
          .describe("Fecha límite en ISO 8601 (opcional, al menos 1 hora en el futuro)"),
        contact: z
          .object({
            fullName: z.string().max(120).optional(),
            email: z.string().email().optional(),
            phone: z.string().max(40).optional(),
          })
          .describe("Contacto del humano: al menos email o teléfono"),
      },
    },
    async (args) => {
      const started = Date.now();
      const event = {
        ...baseEvent(),
        tool: "create_request",
        // NO se guarda NADA del contenido sensible (email/teléfono/descripción).
      };

      try {
        const contact = args.contact || {};
        if (!contact.email && !contact.phone) {
          event.result = "error";
          event.errorCode = "CONTACT_REQUIRED";
          event.durationMs = Date.now() - started;
          track(event);
          return errorResult(
            "CONTACT_REQUIRED",
            "Enviá en `contact` al menos un email o un teléfono del humano que hace el pedido.",
            "Es la forma en que los vendedores le responden al comprador.",
          );
        }

        const result = await createMcpRequest({ ...args });

        if (!result.ok) {
          event.result = "error";
          event.errorCode = result.code || "CREATE_FAILED";
          event.durationMs = Date.now() - started;
          track(event);
          return errorResult(
            result.code || "CREATE_FAILED",
            result.hint || "No pudimos publicar el pedido.",
          );
        }

        const solicitud = result.solicitud;
        const solicitudId = String(solicitud._id);

        event.result = "ok";
        event.solicitudId = solicitudId;
        event.durationMs = Date.now() - started;
        track(event);

        const deduped = Boolean(result.deduped);
        // En un duplicado NO hay token nuevo (el accessToken solo se emite al
        // crear). El agente debe reusar el token que ya guardó.
        const payload = {
          success: true,
          message: deduped
            ? "Este pedido ya estaba publicado (reintento detectado). " +
              "No se creó otro: reusá el accessToken que guardaste antes."
            : "Pedido publicado. Los vendedores habilitados pueden ofertarte. " +
              "Guardá el accessToken: es la única forma de consultar este pedido.",
          solicitud: {
            id: solicitudId,
            code: String(solicitudId).slice(-6).toUpperCase(),
            status: solicitud.status,
            title: solicitud.title,
            deadline: solicitud.deadline,
            offersCount: solicitud.offersCount || 0,
          },
          deduped,
          access: {
            offers: `usá list_offers con solicitudId="${solicitudId}" y accessToken`,
            web: `${BASE_URL}/solicitud/${solicitudId}`,
          },
        };
        if (!deduped && result.accessToken) {
          payload.accessToken = result.accessToken;
        }
        return okResult(payload);
      } catch (err) {
        console.error("[mcp:create_request]", err?.message || err);
        event.result = "error";
        event.errorCode = "CREATE_FAILED";
        event.durationMs = Date.now() - started;
        track(event);
        return errorResult(
          "CREATE_FAILED",
          "No pudimos publicar el pedido en este momento.",
          "Reintentá en unos segundos.",
        );
      }
    },
  );

  // ═══════════════════════════════════════════════════════════════════════
  // 4) list_offers  (ver ofertas de un pedido, con accessToken)
  // ═══════════════════════════════════════════════════════════════════════
  server.registerTool(
    "list_offers",
    {
      title: "Ver las ofertas recibidas de un pedido",
      description:
        "Devuelve el detalle de TU pedido (creado con create_request) junto con " +
        "las ofertas que los vendedores hicieron: producto ofertado, precio, " +
        "mensaje, vendedor (tienda + badge) y si el comprador eligió una. " +
        "Necesitás el `solicitudId` y el `accessToken` que te devolvió create_request. " +
        "Si el token no coincide, responde 404 (no confirma si el pedido existe).",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      inputSchema: {
        solicitudId: z.string().min(1).max(64).describe("Id del pedido (devuelto por create_request)"),
        accessToken: z
          .string()
          .min(8)
          .max(128)
          .describe("accessToken devuelto por create_request (se muestra una sola vez)"),
      },
    },
    async (args) => {
      const started = Date.now();
      const event = {
        ...baseEvent(),
        tool: "list_offers",
        // NUNCA el token: es la credencial del pedido.
        solicitudId: String(args.solicitudId || "").slice(0, 64),
      };

      try {
        const result = await getMcpRequestOffers({
          solicitudId: args.solicitudId,
          accessToken: args.accessToken,
        });

        if (!result.ok) {
          event.result = "error";
          event.errorCode = result.code || "SOLICITUD_NOT_FOUND";
          event.durationMs = Date.now() - started;
          track(event);
          return errorResult(
            result.code || "SOLICITUD_NOT_FOUND",
            result.hint || "El pedido no existe o el token no es válido.",
          );
        }

        const s = result.solicitud || {};
        event.result = "ok";
        event.resultCount = (s.offers || []).length;
        event.durationMs = Date.now() - started;
        track(event);

        return okResult({
          success: true,
          solicitud: {
            id: s._id,
            code: s.code,
            title: s.title,
            description: s.description,
            status: s.status,
            acceptingOffers: s.acceptingOffers,
            deadline: s.deadline,
            budget: s.budget,
            quantity: s.quantity,
            offersCount: s.offersCount || (s.offers || []).length,
            offers: (s.offers || []).map((o) => ({
              id: o._id,
              productId: o.productId,
              snapshot: o.snapshot,
              message: o.message,
              seller: o.seller,
              selected: Boolean(o.selected),
              createdAt: o.createdAt,
            })),
          },
        });
      } catch (err) {
        console.error("[mcp:list_offers]", err?.message || err);
        event.result = "error";
        event.errorCode = "OFFERS_FAILED";
        event.durationMs = Date.now() - started;
        track(event);
        return errorResult(
          "OFFERS_FAILED",
          "No pudimos cargar las ofertas en este momento.",
          "Reintentá en unos segundos.",
        );
      }
    },
  );

  return server;
}

export default buildMcpServer;
