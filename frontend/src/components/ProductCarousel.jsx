import React, { useEffect, useState } from 'react'
import { Swiper, SwiperSlide } from 'swiper/react'
import { Navigation } from 'swiper/modules'
import 'swiper/css'
import 'swiper/css/navigation'
import ProductCard from './ProductCard'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import axios from 'axios'
import { useUserStore } from '../store/useUserStore';
import { useNavigate } from 'react-router-dom';

export default function ProductCarousel({ title, category, subCategory, sectionId = 'carousel', random = false, exploreTo, ids, featured = false, nameIn }) {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const { dbUser } = useUserStore()
  const navigate = useNavigate()

    // Mezcla aleatoria (Fisher–Yates). Trabaja sobre una copia, no muta el original.
  const shuffle = (arr) => {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };

      // ── CLAVE ESTABLE PARA LA DEPENDENCIA DEL useEffect ──
  // `ids` suele venir de una constante (config), pero si llegara como array
  // literal inline en el JSX, cambiaría de REFERENCIA en cada render y el
  // useEffect se dispararía en loop (fetch infinito). Derivamos una string y
  // dependemos de ESA, así el efecto solo corre si los ids cambian DE VERDAD.
  const idsKey = Array.isArray(ids) ? ids.join(',') : '';
  // Clave estable para `nameIn` (misma razón que idsKey: evita re-fetch en loop
  // si el caller pasa un array literal inline).
  const nameInKey = Array.isArray(nameIn) ? nameIn.join(',') : (nameIn || '');

    useEffect(() => {
    const fetchProducts = async () => {
      try {
        setLoading(true);

        // ── MODO DESTACADOS SIN IDS (curaduría desde el panel de admin) ──
        // El backend lee la lista guardada en Mongo (SiteConfig), aplica la
        // misma visibilidad pública y la devuelve BARAJADA en cada carga.
        // `featured` hace que el carrusel use este modo aunque no reciba ids.
        if (featured && !Array.isArray(ids)) {
          const response = await axios.get(
            `${import.meta.env.VITE_SERVER_URL}/api/product/featured`,
          );
          const allProducts = response.data.products || [];
          // Anti-autocompra: mismo criterio que el resto del catálogo.
          const filtered = dbUser?._id
            ? allProducts.filter(
                (p) => (p.seller?._id || p.seller) !== dbUser._id,
              )
            : allProducts;
          setProducts(filtered);
          return;
        }

        // ── MODO DESTACADOS (lista manual de ids) ──
        // Cuando llega `ids`, no filtramos por categoría: pedimos exactamente
        // esos productos. El backend los devuelve ya visibles (descarta los
        // pausados, pendientes, eliminados o de tiendas no habilitadas) y EN EL
        // ORDEN de la lista, que es la curaduría.
        if (Array.isArray(ids)) {
          if (ids.length === 0) {
            setProducts([]);
            return;
          }
          const response = await axios.get(
            `${import.meta.env.VITE_SERVER_URL}/api/product/featured`,
            { params: { ids: ids.join(',') } },
          );
          const allProducts = response.data.products || [];
          // Anti-autocompra: mismo criterio que el resto del catálogo.
          const filtered = dbUser?._id
            ? allProducts.filter(
                (p) => (p.seller?._id || p.seller) !== dbUser._id,
              )
            : allProducts;
          setProducts(filtered);
          return;
        }

        // Volvemos a la llamada simple (sin tokens ni headers por ahora)
                const response = await axios.get(`${import.meta.env.VITE_SERVER_URL}/api/product/products`, {
          params: {
            category,
            subCategory,
            // Carruseles temáticos que NO son una categoría exacta (p.ej.
            // "Placas de Video y Motherboards"): el backend deja solo los
            // productos cuyo nombre matchee alguno de estos términos.
            ...(nameIn ? { nameIn: Array.isArray(nameIn) ? nameIn.join(',') : nameIn } : {}),
            limit: 20 // Pedimos un poco más porque vamos a filtrar algunos
          }
        });

        // --- EL FILTRO MÁGICO EN EL FRONT ---
        const allProducts = response.data.products;

        // Si hay usuario logueado, filtramos sus productos. Si no, mostramos todo.
        // seller puede venir como ObjectId plano o como objeto poblado (con _id).
        const filtered = dbUser?._id
          ? allProducts.filter(
              (p) => (p.seller?._id || p.seller) !== dbUser._id,
            )
          : allProducts;

        // Si `random` está activo, mezclamos los resultados antes de recortar, para
        // que cada carga del carrusel muestre una selección distinta (12 al azar
        // entre los primeros 20). Si no, respetamos el orden del backend
        // (más recientes primero).
        const ordered = random ? shuffle(filtered) : filtered;


        // FALLBACK: si el filtro por `nameIn` no dejo NADA (p.ej. un
        // producto cuyo nombre no comparte palabras con el resto del
        // catalogo), reintentamos SIN terminos para no dejar la seccion
        // vacia. Solo aplica cuando hay nameIn: los carruseles tematicos
        // del Home (Placas de Video) si quieren quedarse vacios.
        if (nameIn && ordered.length === 0) {
          const respFb = await axios.get(
            `${import.meta.env.VITE_SERVER_URL}/api/product/products`,
            { params: { category, subCategory, limit: 20 } },
          );
          const fb = respFb.data.products || [];
          const fbFiltered = dbUser?._id
            ? fb.filter((p) => (p.seller?._id || p.seller) !== dbUser._id)
            : fb;
          setProducts(fbFiltered.slice(0, 12));
          return;
        }

        setProducts(ordered.slice(0, 12)); // Nos quedamos con los 12 finales
      } catch (error) {
        console.error("Error:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchProducts();
    // Dependemos de idsKey (string estable), no de `ids` (posible array inline).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, subCategory, idsKey, featured, nameInKey]);

    if (!loading && products.length === 0) return null;

  // "Explorar todo" SOLO si hay un destino con sentido:
  //   · exploreTo explícito (ej: /c/computacion?subCategory=notebooks), o
  //   · una category (fallback histórico `/search?category=...`).
  // En modo DESTACADOS (curaduría por `ids`) no hay ninguno de los dos, así
  // que el botón se oculta: antes apuntaba a `/search` y traía TODO el catálogo,
  // sin relación con lo mostrado. También evita `/search?category=undefined`
  // en carruseles que no declaran category (ej: Novedades).
  const hasExploreTarget = Boolean(exploreTo) || Boolean(category);
  const exploreHref = exploreTo || `/search?category=${category}`;

  return (
    <section className="mb-12 px-0">
      <div className="flex items-center justify-between mb-6">
        <div className="flex flex-col">
           <h2 className="text-2xl font-black italic uppercase tracking-tighter text-gray-900 dark:text-white leading-none">
            {title}
          </h2>
          <div className="h-1 w-12 bg-[#F26722] mt-1" />
        </div>
              {hasExploreTarget && (
  <button 
  onClick={() => navigate(exploreHref)} 
  className="text-[#F26722] text-xs font-black uppercase tracking-widest hover:opacity-80 transition-opacity bg-transparent border-none p-0 cursor-pointer inline-flex items-center"
>
  Explorar todo →
</button>
              )}
      </div>

      <div className="relative group">
        {loading ? (
          // Skeleton simple mientras carga
          <div className="flex gap-5 overflow-hidden">
            {[1, 2, 3, 4, 5, 6 ,7,8,9,10,11,12].map(i => (
              <div key={i} className="min-w-[160px] h-64 bg-gray-100 dark:bg-zinc-800 animate-pulse rounded-[32px]" />
            ))}
          </div>
        ) : (
          <>
          <div className="relative w-full overflow-x-clip px-0 -mx-0">
            <Swiper
              modules={[Navigation]}
              navigation={{
                prevEl: `.swiper-button-prev-${sectionId}`,
                nextEl: `.swiper-button-next-${sectionId}`,
              }}
              slidesPerView="auto"
              spaceBetween={20}
              className="w-full !overflow-visible"
            >
              {products.map((product) => (
                <SwiperSlide key={product._id} style={{ width: '180px' }}>
                  <ProductCard product={product} />
                </SwiperSlide>
              ))}
            </Swiper>
            </div>

            {/* Navigation Buttons */}
            <button
              className={`swiper-button-prev-${sectionId} absolute left-0 top-1/2 -translate-y-1/2 -translate-x-6 z-20 bg-white dark:bg-zinc-900 border border-gray-100 dark:border-zinc-800 rounded-full p-3 shadow-xl hover:scale-110 transition-all hidden group-hover:flex items-center justify-center`}
            >
              <ChevronLeft className="w-6 h-6 text-gray-900 dark:text-white" />
            </button>
            <button
              className={`swiper-button-next-${sectionId} absolute right-0 top-1/2 -translate-y-1/2 translate-x-6 z-20 bg-white dark:bg-zinc-900 border border-gray-100 dark:border-zinc-800 rounded-full p-3 shadow-xl hover:scale-110 transition-all hidden group-hover:flex items-center justify-center`}
            >
              <ChevronRight className="w-6 h-6 text-gray-900 dark:text-white" />
            </button>
          </>
        )}
      </div>
    </section>
  )
}