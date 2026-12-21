import React, { useState, useMemo, useCallback, useRef } from 'react';
import { usePrivy } from '../Utils/authClient';
import Swal from 'sweetalert2';
import {
  RefreshCw,
  AlertTriangle,
  PackageCheck,
  Eye,
  Upload,
  FileSpreadsheet,
  X,
} from 'lucide-react';
import { InlineLoadingSpinner } from './LoadingSpinner.jsx';
import { SyncRow } from './ElitSyncPanel.jsx';
import { previewElitCsvSync, applyElitCsvSync } from '../Utils/elitSyncApi.js';
import { DEFAULT_MARKUP, priceWithMarkup } from '../Utils/elitAdapter.js';

// ─────────────────────────────────────────────────────────────────────────────
// ElitCsvSyncPanel
//
// Sincroniza stock y precios con Elit usando el CSV que Elit exporta desde
// Tiendanube (el mismo archivo que se descarga del panel del proveedor).
//
// POR QUÉ: el sync por API consulta Elit id por id (~200 requests HTTP con el
// catálogo lleno). Con el CSV son CERO llamadas: un archivo trae todo.
//
// El flujo es idéntico al panel por API (misma tabla de diff, mismo motor de
// aplicar en el backend): subir CSV → preview (no escribe) → seleccionar filas
// → aplicar.
// ─────────────────────────────────────────────────────────────────────────────

export default function ElitCsvSyncPanel() {
  const { getAccessToken } = usePrivy();

  const [csvText, setCsvText] = useState('');
  const [fileName, setFileName] = useState('');
  // XLSX de precios (OPCIONAL): aporta el costo en ARS con IVA y cotización
  // ya aplicados. El CSV sigue siendo la fuente de stock.
  const [xlsxBase64, setXlsxBase64] = useState('');
  const [xlsxName, setXlsxName] = useState('');
  const xlsxInputRef = useRef(null);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyProgress, setApplyProgress] = useState(null);
  const [error, setError] = useState(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [summary, setSummary] = useState(null);
  const [meta, setMeta] = useState(null); // { fetchedAt, csvItems, csvUnmatched, csvSkipped, localCount }
  const [includeUnchanged, setIncludeUnchanged] = useState(false);
  const [selection, setSelection] = useState({});

  const fileInputRef = useRef(null);

  const selectedCount = useMemo(
    () => Object.values(selection).filter((s) => s.applyStock || s.applyPrice || s.markRemoved).length,
    [selection]
  );

  // ── Leer el archivo elegido (a texto) ──
  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setCsvText(text);
      setFileName(file.name);
      setError(null);
      // Al cambiar de archivo, invalidamos el preview anterior.
      setHasLoaded(false);
      setRows([]);
      setSummary(null);
      setMeta(null);
      setSelection({});
    } catch (err) {
      setError('No se pudo leer el archivo.');
    }
  };

  // Leer el XLSX de precios como base64 (se manda al backend en el preview).
  const handleXlsxChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      let binary = '';
      const bytes = new Uint8Array(buf);
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      setXlsxBase64(btoa(binary));
      setXlsxName(file.name);
      setHasLoaded(false);
    } catch (err) {
      Swal.fire({
        title: 'Error al leer el XLSX',
        text: 'No se pudo leer el archivo de precios.',
        icon: 'error',
        background: '#1A1A1A',
        color: '#ffffff',
        confirmButtonColor: '#F26722',
        customClass: { popup: 'rounded-3xl border border-gray-800' },
      });
    }
  };

  const clearXlsx = () => {
    setXlsxBase64('');
    setXlsxName('');
    setHasLoaded(false);
    if (xlsxInputRef.current) xlsxInputRef.current.value = '';
  };

  const clearFile = () => {
    setCsvText('');
    setFileName('');
    setRows([]);
    setSummary(null);
    setMeta(null);
    setHasLoaded(false);
    setSelection({});
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // ── Generar preview desde el CSV ──
  const loadPreview = useCallback(
    async (includeUnchangedOverride) => {
      // Cualquiera de los dos archivos alcanza: CSV (stock exacto) o XLSX
      // (costo real en ARS + stock "disponible"). Si faltan los dos, avisamos.
      if (!csvText && !xlsxBase64) {
        Swal.fire({
          title: 'Falta el archivo',
          text: 'Subí el CSV de Tiendanube o el XLSX de precios (cualquiera de los dos).',
          icon: 'info',
          background: '#1A1A1A',
          color: '#ffffff',
          confirmButtonColor: '#F26722',
          customClass: { popup: 'rounded-3xl border border-gray-800' },
        });
        return;
      }

      setLoading(true);
      setError(null);
      try {
        const token = await getAccessToken();
        const inc = includeUnchangedOverride ?? includeUnchanged;
        const data = await previewElitCsvSync(token, csvText || null, {
          includeUnchanged: inc,
          xlsxBase64: xlsxBase64 || undefined,
        });

        setRows(data?.rows || []);
        setSummary(data?.summary || null);
        setMeta({
          fetchedAt: data?.fetchedAt || null,
          csvItems: data?.csvItems ?? null,
          csvUnmatched: data?.csvUnmatched ?? null,
          csvSkipped: data?.csvSkipped ?? null,
          csvUnmatchedSample: data?.csvUnmatchedSample || [],
          localCount: data?.localCount ?? null,
          xlsxItems: data?.xlsxItems ?? null,
          xlsxUnmatched: data?.xlsxUnmatched ?? null,
          xlsxUsed: data?.xlsxUsed ?? false,
          csvUsed: data?.csvUsed ?? false,
          sourceMode: data?.sourceMode ?? null,
          costFromXlsx: data?.costFromXlsx ?? 0,
          defaultMarkup: data?.defaultMarkup ?? null,
        });
        setSelection({});
        setHasLoaded(true);
      } catch (err) {
        const msg =
          err.response?.data?.message ||
          err.message ||
          'No se pudo procesar el CSV de Elit.';
        setError(msg);
        setRows([]);
        setSummary(null);
        setMeta(null);
        Swal.fire({
          title: 'Error al procesar el CSV',
          text: msg,
          icon: 'error',
          background: '#1A1A1A',
          color: '#ffffff',
          confirmButtonColor: '#F26722',
          customClass: { popup: 'rounded-3xl border border-gray-800' },
        });
      } finally {
        setLoading(false);
      }
    },
    [csvText, xlsxBase64, getAccessToken, includeUnchanged]
  );

  // ── Selección (igual que el panel por API) ──
  const handleToggle = useCallback((productId, field) => {
    setSelection((prev) => {
      const current = prev[productId] || {};
      const next = { ...current, [field]: !current[field] };
      return { ...prev, [productId]: next };
    });
  }, []);

  const handleMarkupChange = useCallback((productId, markupPct) => {
    setSelection((prev) => {
      const current = prev[productId] || {};
      return {
        ...prev,
        [productId]: { ...current, markupPct, applyPrice: true },
      };
    });
  }, []);

  const selectAllOfStatus = (status) => {
    const next = { ...selection };
    rows
      .filter((r) => r.status === status)
      .forEach((r) => {
        const cur = next[r.productId] || {};
        if (status === 'removed') {
          next[r.productId] = { ...cur, markRemoved: true };
        } else if (status === 'cost_up' || status === 'cost_down') {
          const markupPct =
            cur.markupPct !== undefined
              ? cur.markupPct
              : Number(
                  ((r.markupAtual !== null && r.markupAtual !== undefined
                    ? r.markupAtual
                    : DEFAULT_MARKUP) * 100).toFixed(1)
                );
          next[r.productId] = { ...cur, applyPrice: true, markupPct };
        } else {
          next[r.productId] = {
            ...cur,
            applyStock: r.elitStock !== null,
            applyPrice: cur.applyPrice || false,
          };
        }
      });
    setSelection(next);
  };

  const countByStatus = useMemo(() => {
    const acc = {};
    for (const r of rows) acc[r.status] = (acc[r.status] || 0) + 1;
    return acc;
  }, [rows]);

  const clearSelection = () => setSelection({});

  // Seleccionar TODOS los productos visibles con un markup fijo (por defecto
  // 15%). Útil para la carga inicial: "aplicar 15% a todo".
  const selectAllWithMarkup = (pct = 15) => {
    const next = {};
    for (const r of rows) {
      if (r.status === 'removed') {
        next[r.productId] = { markRemoved: true };
      } else {
        next[r.productId] = { applyPrice: true, markupPct: pct };
      }
    }
    setSelection(next);
  };

  // ── Aplicar (mismo payload que el panel por API) ──
  const handleApply = async () => {
    const entries = Object.entries(selection).filter(
      ([, s]) => s.applyStock || s.applyPrice || s.markRemoved
    );

    if (entries.length === 0) {
      Swal.fire({
        title: 'Nada seleccionado',
        text: 'Marcá al menos un cambio para aplicar.',
        icon: 'info',
        background: '#1A1A1A',
        color: '#ffffff',
        confirmButtonColor: '#F26722',
        customClass: { popup: 'rounded-3xl border border-gray-800' },
      });
      return;
    }

    const confirm = await Swal.fire({
      title: `¿Aplicar ${entries.length} cambio(s)?`,
      text: 'Se actualiza el stock y/o el precio. Los productos quedan SOLO RETIRO EN SUCURSAL (central de Elit).',
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Sí, aplicar',
      cancelButtonText: 'Cancelar',
      background: '#1A1A1A',
      color: '#ffffff',
      confirmButtonColor: '#F26722',
      cancelButtonColor: '#3f3f46',
      customClass: { popup: 'rounded-3xl border border-gray-800' },
    });
    if (!confirm.isConfirmed) return;

    setApplying(true);
    try {
      const token = await getAccessToken();

      const changes = entries.map(([productId, s]) => {
        const row = rows.find((r) => r.productId === productId);
        const change = { productId };

        if (s.markRemoved) change.markRemoved = true;
        if (s.applyStock) {
          change.applyStock = true;
          change.elitStock = row?.elitStock;
        }
        if (s.applyPrice) {
          const cost = Number(row?.elitCost ?? row?.costPvpArs) || 0;
          const markup = (Number(s.markupPct) || 0) / 100;
          change.applyPrice = true;
          change.elitCost = cost;
          change.markup = markup;
          change.newPrice = priceWithMarkup(cost, markup);
        }
        return change;
      });

      const CHUNK = 200;
      const totalChanges = changes.length;
      setApplyProgress({ done: 0, total: totalChanges });
      let data = { updated: 0, skipped: 0, errors: 0 };
      for (let i = 0; i < changes.length; i += CHUNK) {
        const batch = changes.slice(i, i + CHUNK);
        const part = await applyElitCsvSync(token, batch);
        data = {
          updated: (data.updated || 0) + (part.updated || 0),
          skipped: (data.skipped || 0) + (part.skipped || 0),
          errors: (data.errors || 0) + (part.errors || 0),
        };
        setApplyProgress({ done: i + batch.length, total: totalChanges });
      }

      await Swal.fire({
        title: '¡Sincronización aplicada!',
        html:
          `<b>${data.updated}</b> producto(s) actualizado(s).` +
          (data.errors ? `<br><span style="color:#f87171">${data.errors} con error.</span>` : ''),
        icon: data.errors ? 'warning' : 'success',
        background: '#1A1A1A',
        color: '#ffffff',
        confirmButtonColor: '#F26722',
        customClass: { popup: 'rounded-3xl border border-gray-800' },
      });

      await loadPreview();
    } catch (err) {
      const msg =
        err.response?.data?.message || err.message || 'No se pudieron aplicar los cambios.';
      Swal.fire({
        title: 'Error al aplicar',
        text: msg,
        icon: 'error',
        background: '#1A1A1A',
        color: '#ffffff',
        confirmButtonColor: '#F26722',
        customClass: { popup: 'rounded-3xl border border-gray-800' },
      });
    } finally {
      setApplying(false);
      setApplyProgress(null);
    }
  };

  const hasRows = rows.length > 0;

  return (
    <div className="w-full bg-white dark:bg-[#1A1A1A] border border-gray-100 dark:border-gray-800 rounded-[24px] overflow-hidden">
      {/* Header */}
      <div className="p-5 border-b border-gray-100 dark:border-gray-800">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="p-2 rounded-xl bg-[#F26722]/10 text-[#F26722]">
            <FileSpreadsheet size={20} />
          </div>
          <div className="flex-1">
            <h2 className="font-black text-sm uppercase tracking-wider text-gray-800 dark:text-white">
              Sincronizar precios y stock con Elit
            </h2>
            <p className="text-[11px] text-gray-500 dark:text-gray-400">
              Subí el <b>XLSX de precios</b> (costo real en ARS) y/o el <b>CSV de Tiendanube</b> (stock exacto).
              Cualquiera de los dos alcanza. Cero llamadas a la API del proveedor.
            </p>
          </div>
        </div>

        {/* Upload */}
        <div className="mt-4 flex flex-col sm:flex-row gap-2 sm:items-center">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv,text/plain"
            onChange={handleFileChange}
            className="hidden"
            id="elit-csv-file"
          />

          {!fileName ? (
            <label
              htmlFor="elit-csv-file"
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-dashed border-gray-300 dark:border-white/15 text-xs font-bold text-gray-600 dark:text-gray-300 hover:border-[#F26722] hover:text-[#F26722] cursor-pointer transition-all"
            >
              <Upload size={15} />
              Elegir archivo CSV
            </label>
          ) : (
            <div className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-gray-100 dark:bg-white/5 border border-gray-200 dark:border-white/10">
              <FileSpreadsheet size={15} className="text-[#F26722] flex-shrink-0" />
              <span className="text-xs font-bold text-gray-700 dark:text-gray-200 truncate max-w-[220px]">
                {fileName}
              </span>
              <button
                type="button"
                onClick={clearFile}
                title="Quitar archivo"
                className="text-gray-400 hover:text-red-500 transition-all"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {/* XLSX de precios (opcional): corrige el costo con PRECIO EN ARS. */}
          <input
            ref={xlsxInputRef}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={handleXlsxChange}
            className="hidden"
            id="elit-xlsx-file"
          />
          {!xlsxName ? (
            <label
              htmlFor="elit-xlsx-file"
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-dashed border-gray-300 dark:border-white/15 text-xs font-bold text-gray-600 dark:text-gray-300 hover:border-[#F26722] hover:text-[#F26722] cursor-pointer transition-all"
              title="Listado de precios de Elit (.xlsx): trae el PRECIO EN ARS real (IVA + cotización). Sirve solo, sin el CSV."
            >
              <Upload size={15} />
              XLSX de precios
            </label>
          ) : (
            <div className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-green-500/10 border border-green-500/20">
              <FileSpreadsheet size={15} className="text-green-600 flex-shrink-0" />
              <span className="text-xs font-bold text-gray-700 dark:text-gray-200 truncate max-w-[180px]">
                {xlsxName}
              </span>
              <button
                type="button"
                onClick={clearXlsx}
                title="Quitar XLSX"
                className="text-gray-400 hover:text-red-500 transition-all"
              >
                <X size={14} />
              </button>
            </div>
          )}

          <button
            onClick={() => loadPreview()}
            disabled={loading || applying || (!csvText && !xlsxBase64)}
            className="flex items-center justify-center gap-2 px-4 py-2.5 bg-[#F26722] text-white rounded-xl font-bold text-xs uppercase tracking-tight hover:bg-[#d9531e] transition-all disabled:opacity-50"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            {hasLoaded ? 'Re-procesar' : 'Procesar'}
          </button>
        </div>

        {/* Filtro: incluir sin cambios */}
        {hasLoaded && (
          <label className="mt-3 inline-flex items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeUnchanged}
              onChange={(e) => {
                setIncludeUnchanged(e.target.checked);
                loadPreview(e.target.checked);
              }}
              className="accent-[#F26722]"
            />
            Mostrar también productos sin cambios
          </label>
        )}
      </div>

      {/* Cuerpo */}
      <div className="p-5">
        {loading && (
          <div className="py-16 flex justify-center">
            <InlineLoadingSpinner size="lg" text="Procesando CSV y comparando..." />
          </div>
        )}

        {!loading && error && (
          <div className="py-12 flex flex-col items-center gap-3 text-center">
            <div className="w-14 h-14 rounded-full bg-red-500/10 flex items-center justify-center">
              <AlertTriangle size={26} className="text-red-500" />
            </div>
            <p className="text-sm font-bold text-gray-700 dark:text-gray-200">
              No se pudo procesar el CSV
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400 max-w-sm">{error}</p>
            <button
              onClick={() => loadPreview()}
              className="mt-2 px-5 py-2.5 bg-[#F26722] text-white rounded-xl font-bold text-xs uppercase"
            >
              Reintentar
            </button>
          </div>
        )}

        {!loading && !error && !hasLoaded && (
          <div className="py-14 flex flex-col items-center gap-2 text-center">
            <div className="w-14 h-14 rounded-full bg-gray-500/10 flex items-center justify-center">
              <Eye size={26} className="text-gray-400" />
            </div>
            <p className="text-sm font-bold text-gray-700 dark:text-gray-200">
              Todavía no subiste ningún archivo
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400 max-w-sm">
              Subí el <b>XLSX de precios</b> de Elit (trae el costo real en ARS) y/o el
              <b> CSV de Tiendanube</b> (trae el stock exacto). Cualquiera de los dos
              alcanza: el sistema matchea por <b>id de Elit</b> o <b>SKU</b> y te muestra
              solo las diferencias. No se modifica nada hasta que confirmes.
            </p>
          </div>
        )}

        {!loading && !error && hasLoaded && (
          <>
            {/* Meta del CSV */}
            {meta && (
              <div className="mb-3 text-[11px] text-gray-500 dark:text-gray-400">
                <span>
                  {meta.csvUsed ? (
                    <>CSV con <b>{meta.csvItems ?? 0}</b> productos · </>
                  ) : null}
                  {meta.xlsxUsed ? (
                    <>XLSX con <b>{meta.xlsxItems ?? 0}</b> precios · </>
                  ) : null}
                  <b>{meta.localCount ?? 0}</b> vinculados en tu base
                </span>
                {meta.csvUnmatched > 0 && (
                  <span className="ml-2 text-amber-600 dark:text-amber-400">
                    · {meta.csvUnmatched} item(s) del CSV sin producto vinculado
                  </span>
                )}
                {meta.xlsxUnmatched > 0 && (
                  <span className="ml-2 text-amber-600 dark:text-amber-400">
                    · {meta.xlsxUnmatched} item(s) del XLSX sin producto vinculado
                  </span>
                )}
                {meta.sourceMode === 'xlsx' && (
                  <span className="ml-2 block mt-1 text-[10px] text-blue-600 dark:text-blue-400">
                    <b>Solo XLSX:</b> el costo sale del PRECIO EN ARS (real, con IVA y cotización).
                    El XLSX no trae cantidades, así que el stock NO se modifica: solo se pone en 1
                    si el producto figura en la lista y estaba sin stock. No se detectan bajas de
                    proveedor (para eso hace falta el CSV).
                  </span>
                )}
              </div>
            )}

            {/* Resumen */}
            {summary && (
              <div className="mb-4 flex flex-wrap gap-2">
                {summary.out_of_stock ? (
                  <span className="px-2.5 py-1 rounded-full bg-red-500/10 text-red-600 dark:text-red-400 text-[11px] font-bold">
                    {summary.out_of_stock} sin stock
                  </span>
                ) : null}
                {summary.stock_down ? (
                  <span className="px-2.5 py-1 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[11px] font-bold">
                    {summary.stock_down} bajó stock
                  </span>
                ) : null}
                {summary.stock_up ? (
                  <span className="px-2.5 py-1 rounded-full bg-green-500/10 text-green-600 dark:text-green-400 text-[11px] font-bold">
                    {summary.stock_up} subió stock
                  </span>
                ) : null}
                {summary.cost_up ? (
                  <span className="px-2.5 py-1 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 text-[11px] font-bold">
                    {summary.cost_up} subió costo
                  </span>
                ) : null}
                {summary.cost_down ? (
                  <span className="px-2.5 py-1 rounded-full bg-violet-500/10 text-violet-600 dark:text-violet-400 text-[11px] font-bold">
                    {summary.cost_down} bajó costo
                  </span>
                ) : null}
                {summary.removed ? (
                  <span className="px-2.5 py-1 rounded-full bg-gray-500/10 text-gray-500 dark:text-gray-400 text-[11px] font-bold">
                    {summary.removed} baja proveedor
                  </span>
                ) : null}
                {meta?.fetchedAt ? (
                  <span className="ml-auto text-[10px] text-gray-400">
                    Procesado: {new Date(meta.fetchedAt).toLocaleString('es-AR')}
                  </span>
                ) : null}
              </div>
            )}

            {/* Barra de acciones masivas */}
            {hasRows && (
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <button
                  onClick={() => selectAllOfStatus('out_of_stock')}
                  disabled={!countByStatus.out_of_stock}
                  className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-300 text-[11px] font-bold hover:bg-gray-200 dark:hover:bg-white/10 transition-all disabled:opacity-40"
                >
                  Todo "sin stock" ({countByStatus.out_of_stock || 0})
                </button>
                <button
                  onClick={() => selectAllOfStatus('stock_down')}
                  disabled={!countByStatus.stock_down}
                  className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-300 text-[11px] font-bold hover:bg-gray-200 dark:hover:bg-white/10 transition-all disabled:opacity-40"
                >
                  Todo "bajó stock" ({countByStatus.stock_down || 0})
                </button>
                <button
                  onClick={() => selectAllOfStatus('stock_up')}
                  disabled={!countByStatus.stock_up}
                  className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-300 text-[11px] font-bold hover:bg-gray-200 dark:hover:bg-white/10 transition-all disabled:opacity-40"
                >
                  Todo "subió stock" ({countByStatus.stock_up || 0})
                </button>
                <button
                  onClick={() => selectAllOfStatus('cost_up')}
                  disabled={!countByStatus.cost_up}
                  className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-300 text-[11px] font-bold hover:bg-gray-200 dark:hover:bg-white/10 transition-all disabled:opacity-40"
                >
                  Todo "subió costo" ({countByStatus.cost_up || 0})
                </button>
                <button
                  onClick={() => selectAllOfStatus('cost_down')}
                  disabled={!countByStatus.cost_down}
                  className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-300 text-[11px] font-bold hover:bg-gray-200 dark:hover:bg-white/10 transition-all disabled:opacity-40"
                >
                  Todo "bajó costo" ({countByStatus.cost_down || 0})
                </button>
                <button
                  onClick={() => selectAllOfStatus('removed')}
                  disabled={!countByStatus.removed}
                  className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-300 text-[11px] font-bold hover:bg-gray-200 dark:hover:bg-white/10 transition-all disabled:opacity-40"
                >
                  Todo "baja proveedor" ({countByStatus.removed || 0})
                </button>
                <button
                  onClick={() => selectAllWithMarkup(15)}
                  disabled={!hasRows}
                  title="Selecciona TODOS los productos con markup 15% (y marca los dados de baja)"
                  className="px-3 py-1.5 rounded-lg bg-[#F26722] text-white text-[11px] font-bold hover:bg-[#d9531e] transition-all disabled:opacity-40"
                >
                  Todo con markup 15%
                </button>
                <button
                  onClick={clearSelection}
                  className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-300 text-[11px] font-bold hover:bg-gray-200 dark:hover:bg-white/10 transition-all"
                >
                  Limpiar selección
                </button>

                <button
                  onClick={handleApply}
                  disabled={applying || selectedCount === 0}
                  className="ml-auto flex items-center gap-2 px-4 py-2 rounded-xl bg-green-600 text-white text-xs font-bold uppercase tracking-tight hover:bg-green-700 transition-all disabled:opacity-40"
                >
                  <RefreshCw size={15} className={applying ? 'animate-spin' : ''} />
                  {applying && applyProgress
                    ? `Actualizando ${applyProgress.done}/${applyProgress.total}`
                    : `Aplicar seleccionados (${selectedCount})`}
                </button>
              </div>
            )}

            {/* Progreso del apply */}
            {applying && (
              <div className="mb-3 flex items-center gap-3 px-4 py-3 rounded-2xl bg-[#F26722]/10 border border-[#F26722]/20">
                <RefreshCw size={16} className="text-[#F26722] animate-spin flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-gray-800 dark:text-white">
                    {applyProgress
                      ? `Actualizando ${applyProgress.done}/${applyProgress.total}…`
                      : 'Aplicando cambios…'}
                  </p>
                  <p className="text-[10px] text-gray-500 dark:text-gray-400">
                    No cierres ni recargues esta página.
                  </p>
                </div>
              </div>
            )}

            {/* Listado */}
            {hasRows ? (
              <div className="flex flex-col gap-1.5">
                {rows.map((row) => (
                  <SyncRow
                    key={row.productId}
                    row={row}
                    selection={selection[row.productId] || {}}
                    onToggle={handleToggle}
                    onMarkupChange={handleMarkupChange}
                  />
                ))}
              </div>
            ) : (
              <div className="py-14 flex flex-col items-center gap-2 text-center">
                <div className="w-14 h-14 rounded-full bg-green-500/10 flex items-center justify-center">
                  <PackageCheck size={26} className="text-green-500" />
                </div>
                <p className="text-sm font-bold text-gray-700 dark:text-gray-200">
                  Todo en orden
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 max-w-sm">
                  No hay diferencias entre tu stock/precios y el CSV de Elit.
                  {includeUnchanged ? '' : ' Marcá "Mostrar sin cambios" para ver todos.'}
                </p>
              </div>
            )}
          </>
        )}
      </div>

      {/* Nota */}
      <div className="px-5 py-3 bg-blue-500/5 border-t border-gray-100 dark:border-gray-800 flex items-start gap-2">
        <AlertTriangle size={13} className="text-blue-500 flex-shrink-0 mt-0.5" />
        <p className="text-[10px] text-gray-500 dark:text-gray-400 leading-relaxed">
          Esta vista <b>no modifica nada</b> hasta que presiones
          <b> Aplicar seleccionados</b>. El stock nunca baja por debajo de las
          unidades reservadas por compras grupales. Podés editar el <b>markup</b> o el
          <b>precio final</b> (si fijás el precio a mano, ese manda). Al aplicar, los
          productos quedan <b>solo retiro en sucursal</b> (central de Elit).
        </p>
      </div>
    </div>
  );
}
