import React, { useEffect, useState } from "react";
import {
  Plug,
  RefreshCw,
  Search,
  FileText,
  ShoppingBag,
  Eye,
  Users,
  AlertCircle,
} from "lucide-react";
import axios from "axios";
import { usePrivy } from "../Utils/authClient";

/**
 * Panel admin "Agentes (MCP)" — métricas del servidor MCP.
 *
 * Trae GET /api/admin/mcp-stats?days=30 y muestra:
 *  - KPIs: llamadas, pedidos, visitas, clientes únicos.
 *  - Llamadas por día (barras simples).
 *  - Clientes MCP (quién nos habla).
 *  - Uso por tool.
 *  - Búsquedas más frecuentes.
 *  - Búsquedas SIN resultados → demanda insatisfecha (qué falta en el catálogo).
 *
 * Es SOLO LECTURA. No expone datos sensibles (ni token, ni email, ni IP).
 */
const AdminMcp = () => {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [days, setDays] = useState(30);
  const { getAccessToken } = usePrivy();

  const fetchStats = async (d = days) => {
    setLoading(true);
    setError("");
    try {
      const token = await getAccessToken();
      const res = await axios.get(
        `${import.meta.env.VITE_SERVER_URL}/api/admin/mcp-stats?days=${d}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      setData(res.data || null);
    } catch (err) {
      console.error(err);
      setError("No se pudieron cargar las métricas del MCP.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStats(days);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days]);

  const kpis = [
    { label: "Llamadas", value: data?.totals?.calls ?? 0, icon: Plug },
    { label: "Pedidos", value: data?.totals?.requests ?? 0, icon: ShoppingBag },
    { label: "Visitas", value: data?.totals?.visits ?? 0, icon: Eye },
    { label: "IP únicas", value: data?.totals?.uniqueIps ?? 0, icon: Users },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-xl font-bold text-zinc-900 dark:text-white">
            Agentes IA — Servidor MCP
          </h2>
          <p className="text-sm text-zinc-500">
            Los agentes IA consumen el catálogo y publican pedidos por MCP
            (<code>{import.meta.env.VITE_SERVER_URL}/mcp</code>). Estas son las
            métricas de las últimas 24-720 horas.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-sm"
          >
            <option value={7}>7 días</option>
            <option value={30}>30 días</option>
            <option value={90}>90 días</option>
          </select>
          <button
            onClick={() => fetchStats(days)}
            className="p-2 rounded-xl border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            title="Refrescar"
          >
            <RefreshCw size={18} />
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 text-red-600 bg-red-50 dark:bg-red-950/30 rounded-xl p-3 text-sm">
          <AlertCircle size={18} /> {error}
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {kpis.map((k) => (
          <div
            key={k.label}
            className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4"
          >
            <div className="flex items-center gap-2 text-zinc-500 text-xs font-medium">
              <k.icon size={16} /> {k.label}
            </div>
            <div className="text-2xl font-bold text-zinc-900 dark:text-white mt-1">
              {loading ? "…" : k.value}
            </div>
          </div>
        ))}
      </div>

      {/* Clientes */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4">
          <h3 className="font-bold mb-3 text-zinc-900 dark:text-white">Clientes</h3>
          {loading ? (
            <p className="text-zinc-400">Cargando…</p>
          ) : (data?.clients?.length || 0) === 0 ? (
            <p className="text-zinc-400 text-sm">Todavía no hay clientes registrados.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {data.clients.map((c) => (
                <li key={c.client} className="flex justify-between">
                  <span className="text-zinc-700 dark:text-zinc-300">{c.client}</span>
                  <span className="text-zinc-500">{c.count}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Tools */}
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4">
          <h3 className="font-bold mb-3 text-zinc-900 dark:text-white">Tools usadas</h3>
          {loading ? (
            <p className="text-zinc-400">Cargando…</p>
          ) : (data?.tools?.length || 0) === 0 ? (
            <p className="text-zinc-400 text-sm">Sin uso todavía.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {data.tools.map((t) => (
                <li key={t.tool} className="flex justify-between">
                  <span className="text-zinc-700 dark:text-zinc-300">{t.tool}</span>
                  <span className="text-zinc-500">{t.count}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Búsquedas sin resultados */}
      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4">
        <h3 className="font-bold mb-1 text-zinc-900 dark:text-white flex items-center gap-2">
          <Search size={18} /> Búsquedas SIN resultados (demanda insatisfecha)
        </h3>
        <p className="text-xs text-zinc-500 mb-3">
          Lo que los agentes buscaron y no encontramos. Oportunidad para sumar productos/vendedores.
        </p>
        {loading ? (
          <p className="text-zinc-400">Cargando…</p>
        ) : (data?.zeroResultSearches?.length || 0) === 0 ? (
          <p className="text-zinc-400 text-sm">Sin búsquedas vacías en la ventana.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {data.zeroResultSearches.map((s) => (
              <li key={s.search} className="flex justify-between">
                <span className="text-zinc-700 dark:text-zinc-300">{s.search}</span>
                <span className="text-zinc-500">{s.count}×</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Top búsquedas */}
      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4">
        <h3 className="font-bold mb-3 text-zinc-900 dark:text-white flex items-center gap-2">
          <FileText size={18} /> Búsquedas más frecuentes
        </h3>
        {loading ? (
          <p className="text-zinc-400">Cargando…</p>
        ) : (data?.topSearches?.length || 0) === 0 ? (
          <p className="text-zinc-400 text-sm">Sin búsquedas todavía.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {data.topSearches.map((s) => (
              <li key={s.search} className="flex justify-between">
                <span className="text-zinc-700 dark:text-zinc-300">{s.search}</span>
                <span className="text-zinc-500">{s.count}×</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Cómo conectar */}
      <div className="bg-zinc-50 dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4 text-sm">
        <h3 className="font-bold mb-2 text-zinc-900 dark:text-white">Cómo conectar un agente</h3>
        <p className="text-zinc-600 dark:text-zinc-400 mb-2">
          Cualquier cliente que hable MCP (Claude Desktop, Cursor, un agente propio) puede
          conectarse a:
        </p>
        <pre className="bg-zinc-900 text-zinc-100 rounded-xl p-3 overflow-x-auto text-xs">
{`{
  "mcpServers": {
    "mercadonero": {
      "transport": "streamable-http",
      "url": "${import.meta.env.VITE_SERVER_URL}/mcp"
    }
  }
}`}
        </pre>
        <p className="text-zinc-500 text-xs mt-2">
          4 tools: <code>search_products</code>, <code>get_product</code>,{" "}
          <code>create_request</code>, <code>list_offers</code>. El MCP no compra ni
          mueve plata.
        </p>
      </div>
    </div>
  );
};

export default AdminMcp;
