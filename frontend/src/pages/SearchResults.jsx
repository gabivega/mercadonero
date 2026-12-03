import React, { useEffect, useState } from 'react';
import { useSearchParams, useParams, Link } from 'react-router-dom';
import axios from 'axios';
import ProductCard from '../components/ProductCard';
import FilterSidebar from '../components/FilterSidebar'; // Importamos tu componente unificado
import { SlidersHorizontal } from 'lucide-react';
import LoadingSpinner from '../components/LoadingSpinner';
import { useUserStore } from '../store/useUserStore';
// Nombres legibles de categoría (el backend filtra por slug; acá mostramos texto).
import { allCategories } from '../data/allCategories';

// Tamaño de página estándar de la industria para grids de resultados
// (~48 = 4 columnas x 12 filas, similar al default de los principales marketplaces).
const PAGE_SIZE = 48;

const SearchResults = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  // Vista por categoría (/c/:categorySlug). Si estamos en /search, es undefined.
  // Reutilizamos este mismo componente para categorías para tener exactamente
  // la misma lógica (anti-autocompra, paginación, facetas, empty state).
  const { categorySlug } = useParams();
  // Usuario logueado: lo usamos para NO mostrarle sus propias publicaciones
  // (anti-autocompra), igual que hace el Home con ProductCarousel.
  const { dbUser } = useUserStore();
  const currentUserId = dbUser?._id || null;
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [products, setProducts] = useState([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [nextPage, setNextPage] = useState(1);
  const [filtersList, setFiltersList] = useState({
    categories: [],
    subCategories: [],
    brands: []
  });
  
    // Estado de filtros sincronizado con la URL.
  // ⚠️ `freeShipping` se hidrata desde la URL: sin esto, recargar o compartir
  // un link con el toggle "Envío gratis" activo lo perdía (el backend filtraba
  // pero el checkbox aparecía apagado y el próximo cambio lo borraba).
  // La URL lo guarda como string "true"; acá lo normalizamos a booleano para
  // que el switch del sidebar (que compara `!filters.freeShipping`) funcione.
  const [filters, setFilters] = useState({
    minPrice: searchParams.get('minPrice') || '',
    maxPrice: searchParams.get('maxPrice') || '',
    sort: searchParams.get('sort') || 'newest',
    brand: searchParams.get('brand') || '',
    subCategory: searchParams.get('subCategory') || '',
    freeShipping: searchParams.get('freeShipping') === 'true',
  });

  const query = searchParams.get('q');
  const sellerId = searchParams.get('sellerId');
  const sellerName = searchParams.get('sellerName');

  // Título contextual: si venimos del perfil de un vendedor, mostramos
  // "Publicaciones de @..." en vez de una búsqueda genérica.
  const isSellerView = Boolean(sellerId);

    // Vista por categoría: derivamos un nombre legible desde el slug.
  // Si el slug está en el catálogo oficial usamos su nombre real ("Electrónica,
  // Audio y Video" en vez de "Electronica Audio Y Video"); si no, prettificamos
  // el slug como fallback (categorías legacy fuera del catálogo).
  const isCategoryView = Boolean(categorySlug);
  const formatSlug = (slug) =>
    (slug || "")
      .replace(/-/g, " ")
      .replace(/\b\w/g, (l) => l.toUpperCase());
  const categoryLabel = isCategoryView
    ? allCategories.find((c) => c.slug === categorySlug)?.name ||
      formatSlug(categorySlug)
    : "";

  // Función de fetch con paginación (segmentada de a PAGE_SIZE resultados)
  const fetchPage = async (pageNumber, append = false) => {
    if (append) {
      setLoadingMore(true);
    } else {
      setLoading(true);
    }

    // Capturamos todos los params actuales de la URL
    const params = Object.fromEntries(searchParams.entries());

    const backendParams = {
      ...params,
      search: params.q || '',
      page: pageNumber,
      limit: PAGE_SIZE,
    };

    // Vista por categoría: el slug de la ruta manda el filtro de categoría.
    // (En /search no hay categorySlug, así que no se agrega.)
    if (categorySlug) {
      backendParams.category = categorySlug;
    }

    // Anti-autocompra: pedimos al backend que excluya nuestras publicaciones.
    // Se filtra en la DB para que `total`, paginación y facetas sean correctos.
    // EXCEPCIÓN: en la vista del perfil de un vendedor (isSellerView) NO
    // excluimos, porque si entro a MI propio perfil debo ver mis publicaciones.
    if (currentUserId && !isSellerView) {
      backendParams.excludeSellerId = currentUserId;
    }

    try {
      const response = await axios.get(`${import.meta.env.VITE_SERVER_URL}/api/product/products`, {
        params: backendParams
      });

      // Refuerzo en el front: si por cualquier motivo (backend desactualizado o
      // respuesta cacheada) viniera alguno de nuestros productos, lo quitamos.
      // El seller puede venir como ObjectId plano o como objeto poblado (_id).
      // No aplicamos el filtro en la vista del perfil de un vendedor.
      const isOwnProduct = (p) =>
        currentUserId &&
        !isSellerView &&
        String(p?.seller?._id || p?.seller) === String(currentUserId);

      const newProducts = (response.data.products || []).filter(
        (p) => !isOwnProduct(p),
      );
      setProducts(append ? (prev) => [...prev, ...newProducts] : newProducts);
      setTotal(response.data.total ?? newProducts.length);
      setHasMore(Boolean(response.data.hasMore));
      setNextPage(pageNumber + 1);

      // Facetas (marcas / subcategorías disponibles) siempre se refrescan
      // con la respuesta (el back las calcula sobre el total filtrado completo).
      if (response.data.filters) {
        setFiltersList(response.data.filters);
      }
    } catch (err) {
      console.error("Error en fetch:", err);
      setProducts(append ? products : []);
      if (!append) setTotal(0);
      setHasMore(false);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  // Carga inicial / cambio de filtros, URL o usuario logueado: reiniciamos a
  // la página 1. Incluimos `currentUserId` porque el store puede hidratarse
  // después del primer render; al conocerse el usuario re-fetcheamos para
  // aplicar bien el filtro anti-autocompra.
  useEffect(() => {
    fetchPage(1, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, currentUserId, categorySlug]);

  // "Cargar más": trae la siguiente "página" de resultados y la acumula
  const handleLoadMore = () => {
    if (hasMore && !loading && !loadingMore) {
      fetchPage(nextPage, true);
    }
  };

  // Esta función se pasa al FilterSidebar para que actualice la URL
  const handleFilterChange = (newFilters) => {
    const newParams = new URLSearchParams(searchParams);
    
    // Actualizamos los params en la URL basados en el objeto que viene del Sidebar
    Object.keys(newFilters).forEach(key => {
      if (newFilters[key]) {
        newParams.set(key, newFilters[key]);
      } else {
        newParams.delete(key);
      }
    });

    setSearchParams(newParams);
    setFilters(newFilters); // Sincronizamos estado local
  };

  return (
    <div className="max-w-[1300px] mx-auto px-4 py-6 flex flex-col md:flex-row gap-8 bg-white dark:bg-[#121212] transition-colors min-h-screen">
      
      {/* SIDEBAR REUTILIZABLE */}
      <div className="w-full md:w-72 shrink-0">
        <FilterSidebar 
          filters={filters} 
          onFilterChange={handleFilterChange} 
          totalResults={total}
          // Pasamos los filtros que vienen del backend para que el sidebar sepa qué mostrar
          availableBrands={filtersList.brands || []}
          availableSubCategories={filtersList.subCategories || []}
          categoryName={
            isSellerView
              ? `Publicaciones de @${sellerName || "vendedor"}`
              : isCategoryView
                ? categoryLabel
                : query
                  ? `Búsqueda: ${query}`
                  : "Resultados"
          }
        />
      </div>

      {/* RESULTADOS */}
      <main className="flex-1">
        <div className="mb-6">
          <h1 className="text-2xl font-black dark:text-white uppercase tracking-tighter">
            {isSellerView
              ? `Publicaciones de @${sellerName || "vendedor"}`
              : isCategoryView
                ? categoryLabel
                : query
                  ? `"${query}"`
                  : "Explorar productos"}
          </h1>
          <p className="text-gray-500 dark:text-zinc-500 text-sm font-medium">
            {total} artículos encontrados
          </p>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center py-20">
            <LoadingSpinner size="lg" text="Buscando productos..." />
            <p className="mt-4 text-zinc-500 font-bold uppercase text-xs tracking-widest">Cargando...</p>
          </div>
        ) : (
          <>
            {Array.isArray(products) && products.length > 0 ? (
              <>
                                {/* MOBILE (<md): UNA columna de cards HORIZONTALES full-width.
                    Una card vertical de 170px dejaba enorme aire a los costados
                    en el celular; la variante "row" (imagen izq. + detalle der.)
                    aprovecha todo el ancho y se apila en filas fáciles de leer.
                    DESKTOP (≥md): grid de ancho fijo (170px = card vertical),
                    con auto-fill metiendo tantas columnas como entren. */}
                <div className="flex flex-col gap-3 md:grid md:grid-cols-[repeat(auto-fill,170px)] md:gap-6 md:justify-center flex-1 w-full">
                  {products.map((p) => (
                    <div key={p._id} className="w-full md:w-[170px]">
                      {/* ProductCard con variant: "row" solo aplica en mobile.
                          En desktop le pasamos "grid" para ignorar el layout
                          horizontal (no podemos condicionar por CSS porque el
                          markup cambia, no solo los estilos). */}
                      <div className="md:hidden">
                        <ProductCard product={p} variant="row" />
                      </div>
                      <div className="hidden md:block">
                        <ProductCard product={p} />
                      </div>
                    </div>
                  ))}
                </div>

                {/* CARGAR MÁS (paginación en el front) */}
                {hasMore && (
                  <div className="flex justify-center mt-10">
                    <button
                      onClick={handleLoadMore}
                      disabled={loadingMore}
                      className="px-8 py-3 bg-zinc-900 dark:bg-white dark:text-black text-white rounded-xl font-bold text-xs uppercase tracking-widest hover:scale-105 transition-transform disabled:opacity-60 disabled:hover:scale-100 disabled:cursor-not-allowed"
                    >
                      {loadingMore ? "Cargando..." : "Cargar más"}
                    </button>
                  </div>
                )}
              </>
            ) : (
              /* Pantalla de No Results */
              <div className="text-center py-20 bg-gray-50 dark:bg-zinc-900/30 rounded-[2rem] border-2 border-dashed border-gray-100 dark:border-zinc-800">
                <div className="mb-4 flex justify-center">
                  <SlidersHorizontal className="w-12 h-12 text-zinc-700" />
                </div>
                <h3 className="text-xl font-black dark:text-white uppercase">
                  {isCategoryView ? "Todavía no hay productos" : "Sin resultados"}
                </h3>
                <p className="text-gray-500 dark:text-zinc-500 max-w-xs mx-auto mt-2 text-sm">
                  {isCategoryView
                    ? `Aún no hay publicaciones en ${categoryLabel}. Podés ser el primero en publicar.`
                    : "No hay coincidencias. Probá ajustando los filtros o cambiando la búsqueda."}
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    onClick={() => {
                      if (isSellerView) {
                        setSearchParams({
                          sellerId,
                          sellerName: sellerName || "",
                        });
                      } else if (isCategoryView) {
                        // Dejamos solo la categoría (sin filtros) para mostrar
                        // todos los productos disponibles de esa categoría.
                        setSearchParams({});
                      } else {
                        setSearchParams(query ? { q: query } : {});
                      }
                    }}
                    className="px-6 py-2 bg-zinc-900 dark:bg-white dark:text-black text-white rounded-xl font-bold text-xs uppercase tracking-widest hover:scale-105 transition-transform"
                  >
                    {isCategoryView ? "Quitar filtros" : "Limpiar filtros"}
                  </button>
                  <Link
                    to="/vender"
                    className="px-6 py-2 bg-[#F26722] text-white rounded-xl font-bold text-xs uppercase tracking-widest hover:scale-105 transition-transform"
                  >
                    Publicar
                  </Link>
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
};

export default SearchResults;