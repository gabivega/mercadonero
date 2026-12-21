import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Star,
  StarOff,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Eye,
  EyeOff,
  Save,
  ExternalLink,
  RotateCcw,
} from "lucide-react";
import axios from "axios";
import Swal from "sweetalert2";
import { usePrivy } from "../Utils/authClient";
import LoadingSpinner from "./LoadingSpinner";

/**
 * ADMIN · DESTACADOS DEL HOME
 *
 * Reemplaza al viejo `config/featuredProducts.js`: acá el admin BUSCA
 * publicaciones, las agrega o las quita, y ORDENA la lista (el orden es la
 * curaduría: lo primero sale primero en el carrusel del Home).
 *
 * DOS PANELES:
 *   1. Izquierda: buscador de TODAS las publicaciones (server-side) con un
 *      botón "Destacar" por fila.
 *   2. Derecha: la lista actual de destacados, con subir/bajar/quitar.
 *
 * ⚠️ DESTACAR NO GARANTIZA QUE SE VEA: la visibilidad la resuelve el catálogo
 * público (status active + moderación approved + tienda habilitada + wallet si
 * es producto de pago). Cada fila avisa si hoy NO se está mostrando y por qué.
 *
 * El backend además BARAJARÁ el orden en cada carga del Home (Fisher-Yates):
 * esta lista define el CONJUNTO, no un orden fijo entre visitas.
 */
const AdminFeatured = () => {
  // ── buscador ──
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [results, setResults] = useState([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [searching, setSearching] = useState(false);

  // ── lista de destacados ──
  const [featured, setFeatured] = useState([]); // items con estado
  const [loadingFeatured, setLoadingFeatured] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busyIds, setBusyIds] = useState(() => new Set());

  const { getAccessToken } = usePrivy();
  const LIMIT = 12;
  const authHeaders = useCallback(async () => {
    const token = await getAccessToken();
    return { Authorization: `Bearer ${token}` };
  }, [getAccessToken]);

  // ── Debounce de la búsqueda ──
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 400);
    return () => clearTimeout(t);
  }, [search]);

  // ── Cargar destacados ──
  const loadFeatured = useCallback(async () => {
    setLoadingFeatured(true);
    try {
      const headers = await authHeaders();
      const res = await axios.get(
        `${import.meta.env.VITE_SERVER_URL}/api/admin/featured`,
        { headers },
      );
      setFeatured(res.data?.items || []);
      setDirty(false);
    } catch (err) {
      console.error(err);
      Swal.fire({
        title: "Error",
        text: "No se pudieron cargar los destacados.",
        icon: "error",
        background: "#1A1A1A",
        color: "#fff",
      });
    } finally {
      setLoadingFeatured(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    loadFeatured();
  }, [loadFeatured]);

  // ── Buscar publicaciones ──
  useEffect(() => {
    const run = async () => {
      setSearching(true);
      try {
        const headers = await authHeaders();
        const res = await axios.get(
          `${import.meta.env.VITE_SERVER_URL}/api/admin/products-search`,
          { headers, params: { search: debouncedSearch, page, limit: LIMIT } },
        );
        setResults(res.data?.products || []);
        setTotal(res.data?.pagination?.total || 0);
        setTotalPages(res.data?.pagination?.totalPages || 1);
      } catch (err) {
        console.error(err);
      } finally {
        setSearching(false);
      }
    };
    run();
  }, [debouncedSearch, page, authHeaders]);

  // Ids ya destacados (para pintar el estado de los resultados).
  const featuredIds = useMemo(
    () => new Set(featured.map((i) => i._id)),
    [featured],
  );

  // ── Guardar la lista completa (el ORDEN es la curaduría) ──
  const save = useCallback(
    async (nextList) => {
      setSaving(true);
      try {
        const headers = await authHeaders();
        const res = await axios.put(
          `${import.meta.env.VITE_SERVER_URL}/api/admin/featured`,
          { productIds: nextList.map((i) => i._id) },
          { headers },
        );
        // El backend devuelve la lista normalizada + el estado de cada uno.
        setFeatured(res.data?.items || []);
        setDirty(false);

        Swal.fire({
          toast: true,
          position: "top-end",
          title: "Destacados actualizados",
          icon: "success",
          showConfirmButton: false,
          timer: 1600,
          background: "#1A1A1A",
          color: "#fff",
        });
      } catch (err) {
        console.error(err);
        Swal.fire({
          title: "Error",
          text:
            err?.response?.data?.message ||
            "No se pudieron guardar los destacados.",
          icon: "error",
          background: "#1A1A1A",
          color: "#fff",
        });
      } finally {
        setSaving(false);
      }
    },
    [authHeaders],
  );

  // ── Operaciones sobre la lista local ──
  const addProduct = (p) => {
    if (featuredIds.has(p._id)) return;
    const next = [...featured, p];
    setFeatured(next);
    save(next);
  };

  const removeProduct = (id) => {
    const next = featured.filter((i) => i._id !== id);
    setFeatured(next);
    save(next);
  };

  // Mover: el orden importa. Reordena en memoria y guarda.
  const move = (index, dir) => {
    const target = index + dir;
    if (target < 0 || target >= featured.length) return;
    const next = [...featured];
    [next[index], next[target]] = [next[target], next[index]];
    setFeatured(next);
    save(next);
  };

  const handlePreview = (p) => {
    const seg = p?.slug || p?._id;
    if (seg) window.open(`/producto/${seg}`, "_blank", "noopener,noreferrer");
  };

  const mainImage = (p) =>
    p?.images?.find((i) => i.isMain)?.url || p?.images?.[0]?.url || "";

  const fmtPrice = (p) => {
    const value =
      p?.sale?.active && p?.sale?.price > 0 ? p.sale.price : p?.price || 0;
    return `${p?.currency === "ARS" ? "$" : "USD"} ${Number(value).toLocaleString("es-AR")}`;
  };

  return (
    <div className="space-y-6">
      {/* ── HEADER ── */}
      <div className="bg-white dark:bg-zinc-900 rounded-[2.5rem] border border-zinc-200 dark:border-zinc-800 shadow-sm p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-black italic uppercase tracking-tighter">
              Destacados del Home
            </h2>
            <p className="text-sm text-zinc-500">
              Buscá publicaciones y elegí cuáles se muestran arriba del Home.
              El orden de la lista lo define el carrusel (se baraja en cada
              carga). Solo se muestran los productos visibles en el catálogo.
            </p>
          </div>
          <button
            onClick={loadFeatured}
            disabled={loadingFeatured}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 text-xs font-black uppercase tracking-widest hover:text-[#F26722] disabled:opacity-50"
          >
            <RotateCcw size={14} /> Recargar
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* ════════ IZQUIERDA: BUSCADOR DE PUBLICACIONES ════════ */}
        <div className="bg-white dark:bg-zinc-900 rounded-[2.5rem] border border-zinc-200 dark:border-zinc-800 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-zinc-100 dark:border-zinc-800">
            <h3 className="text-sm font-black uppercase tracking-widest text-zinc-700 dark:text-zinc-200 mb-3">
              Buscar publicaciones
            </h3>
            <div className="relative">
              <Search
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Nombre, marca, categoría o SKU..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl outline-none focus:ring-2 focus:ring-[#F26722] dark:text-zinc-100"
              />
            </div>
            <p className="text-xs text-zinc-400 mt-2">
              {total} publicación(es)
            </p>
          </div>

          {searching ? (
            <div className="p-10">
              <LoadingSpinner size="md" text="Buscando..." />
            </div>
          ) : results.length === 0 ? (
            <p className="p-8 text-center text-sm text-zinc-400">
              No se encontraron publicaciones.
            </p>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800 max-h-[560px] overflow-y-auto">
              {results.map((p) => {
                const isFeatured = featuredIds.has(p._id);
                return (
                  <li
                    key={p._id}
                    className="flex items-center gap-3 p-4 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                  >
                    <div className="w-12 h-12 rounded-xl overflow-hidden bg-zinc-100 dark:bg-zinc-800 flex-shrink-0 border border-zinc-100 dark:border-zinc-800">
                      {mainImage(p) ? (
                        <img
                          src={mainImage(p)}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                      ) : null}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-zinc-800 dark:text-zinc-200 line-clamp-1">
                        {p.name}
                      </p>
                      <p className="text-xs text-zinc-500 line-clamp-1">
                        {fmtPrice(p)} · {p.category}
                        {p.seller?.name ? ` · ${p.seller.name}` : ""}
                      </p>
                      {!p.visible && (
                        <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5 flex items-center gap-1">
                          <EyeOff size={11} /> {p.hiddenReason}
                        </p>
                      )}
                    </div>
                    <button
                      onClick={() => addProduct(p)}
                      disabled={isFeatured || saving}
                      className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-colors whitespace-nowrap ${
                        isFeatured
                          ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-400 cursor-default"
                          : "bg-[#F26722] hover:bg-[#d8561a] text-white"
                      }`}
                    >
                      {isFeatured ? (
                        <>
                          <Star size={13} /> Destacado
                        </>
                      ) : (
                        <>
                          <Star size={13} /> Destacar
                        </>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {totalPages > 1 && (
            <div className="p-4 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between">
              <span className="text-xs text-zinc-500">
                Página {page} de {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1}
                  className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-500 hover:text-[#F26722] disabled:opacity-30"
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                  className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-500 hover:text-[#F26722] disabled:opacity-30"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* ════════ DERECHA: LISTA ACTUAL DE DESTACADOS ════════ */}
        <div className="bg-white dark:bg-zinc-900 rounded-[2.5rem] border border-zinc-200 dark:border-zinc-800 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-zinc-100 dark:border-zinc-800 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-black uppercase tracking-widest text-zinc-700 dark:text-zinc-200">
                Destacados actuales
              </h3>
              <p className="text-xs text-zinc-400 mt-1">
                {featured.length} producto(s) · el orden se baraja en el Home
              </p>
            </div>
            {saving && (
              <span className="flex items-center gap-2 text-xs text-zinc-400">
                <Loader2 size={14} className="animate-spin" /> Guardando...
              </span>
            )}
          </div>

          {loadingFeatured ? (
            <div className="p-10">
              <LoadingSpinner size="md" text="Cargando destacados..." />
            </div>
          ) : featured.length === 0 ? (
            <p className="p-8 text-center text-sm text-zinc-400">
              Todavía no hay destacados. Buscá una publicación y tocá
              &quot;Destacar&quot;.
            </p>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800 max-h-[560px] overflow-y-auto">
              {featured.map((p, index) => (
                <li
                  key={p._id}
                  className="flex items-center gap-3 p-4 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                >
                  {/* Orden */}
                  <div className="flex flex-col items-center gap-1 flex-shrink-0">
                    <button
                      onClick={() => move(index, -1)}
                      disabled={index === 0 || saving}
                      className="p-1 rounded text-zinc-400 hover:text-[#F26722] disabled:opacity-20"
                      title="Subir"
                    >
                      <ChevronLeft size={14} className="rotate-90" />
                    </button>
                    <span className="text-[10px] font-black text-zinc-400">
                      {index + 1}
                    </span>
                    <button
                      onClick={() => move(index, 1)}
                      disabled={index === featured.length - 1 || saving}
                      className="p-1 rounded text-zinc-400 hover:text-[#F26722] disabled:opacity-20"
                      title="Bajar"
                    >
                      <ChevronRight size={14} className="rotate-90" />
                    </button>
                  </div>

                  <div className="w-12 h-12 rounded-xl overflow-hidden bg-zinc-100 dark:bg-zinc-800 flex-shrink-0 border border-zinc-100 dark:border-zinc-800">
                    {mainImage(p) ? (
                      <img
                        src={mainImage(p)}
                        alt=""
                        className="w-full h-full object-cover"
                      />
                    ) : null}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-zinc-800 dark:text-zinc-200 line-clamp-1">
                      {p.missing ? `${p._id} (no existe)` : p.name}
                    </p>
                    <p className="text-xs text-zinc-500 line-clamp-1">
                      {p.missing ? "Eliminada de la base" : `${fmtPrice(p)} · ${p.category}`}
                    </p>
                    {p.missing ? (
                      <p className="text-[11px] text-rose-500 mt-0.5">
                        {p.hiddenReason}
                      </p>
                    ) : p.visible ? (
                      <p className="text-[11px] text-green-600 dark:text-green-400 mt-0.5 flex items-center gap-1">
                        <Eye size={11} /> Se muestra en el Home
                      </p>
                    ) : (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5 flex items-center gap-1">
                        <EyeOff size={11} /> No se muestra: {p.hiddenReason}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1 flex-shrink-0">
                    {!p.missing && (
                      <button
                        onClick={() => handlePreview(p)}
                        className="p-2 rounded-lg text-zinc-400 hover:text-[#F26722] hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        title="Ver publicación"
                      >
                        <ExternalLink size={15} />
                      </button>
                    )}
                    <button
                      onClick={() => removeProduct(p._id)}
                      disabled={saving}
                      className="p-2 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 disabled:opacity-40"
                      title="Quitar de destacados"
                    >
                      <StarOff size={16} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="p-4 border-t border-zinc-100 dark:border-zinc-800 text-xs text-zinc-400">
            Los cambios se guardan solos: no hace falta apretar &quot;Guardar&quot;.
          </div>
        </div>
      </div>
    </div>
  );
};

export default AdminFeatured;
