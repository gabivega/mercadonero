import React, { useMemo } from "react";
import ProductCarousel from "../components/ProductCarousel";
import BannerCarousel from "../components/BannerCarousel";
import HowToBuy from "../components/HowToBuy";
// DEMANDA INVERSA: carrusel de pedidos abiertos ("lo que la gente busca").
// Se auto-oculta si no hay pedidos o si SOLICITUDES_ENABLED está apagada.
import SolicitudesCarousel from "../components/SolicitudesCarousel";
// Lista MANUAL de destacados (ids de Mongo). Ver el archivo para instrucciones.
// Si está vacía, el carousel se auto-oculta (no rompe el Home).
import { featuredProductIds, FEATURED_LIMIT } from "../config/featuredProducts";

// Nota histórica: el Home armaba "Novedades" y "Ofertas Destacadas" repitiendo
// un dataset ESTÁTICO de Mercado Libre commiteado en el repo. Ese dataset se
// eliminó (el scraping de ML no se usa y esas tarjetas no llevaban a ninguna
// compra real). Ahora esos carruseles leen del backend:
//   - "Ofertas Destacadas" → categoría especial `offers` (sale activa).
//   - "Novedades" → recientes del catálogo (random para variar por carga).
// Los carruseles se auto-ocultan si no hay productos visibles, así que el Home
// no queda con títulos pelados mientras el catálogo está vacío.

export default function Home() {
  // Slice defensivo: el backend también lo acota, pero así no pedimos de más.
  const featuredIds = useMemo(
    () => featuredProductIds.slice(0, FEATURED_LIMIT),
    [],
  );

  return (
    <div className="space-y-8">
      {/* Banner Carousel */}
      <BannerCarousel />

      {/* ── DESTACADOS (curaduría manual) ──
          Va PRIMERO: es el espacio premium / monetizable. El orden sale de
          `config/featuredProducts.js`. Si no hay ids, o ninguno es visible, el
          componente se auto-oculta y el Home sigue de largo. */}
            <ProductCarousel
        title="Destacados"
        sectionId="featured"
        ids={featuredIds}
        // SIN "Explorar todo": es una curaduría manual por ids y no existe una
        // página que liste SOLO estos destacados. Con exploreTo="/search" el
        // botón llevaba al catálogo completo, que no tiene relación con lo que
        // se está mostrando. Cuando haya una ruta de destacados, se agrega acá.
      />
        <HowToBuy />

            {/* "Novedades": recientes del catálogo real (no un JSON estático).
          `random` hace que cada carga muestre una selección distinta. Sin
          "Explorar todo" porque `recently-added` NO es una categoría real. */}
            <ProductCarousel
        title="Novedades"
        sectionId="recently-added"
        random
      />

      {/* ── PEDIDOS BUSCADOS (demanda inversa) ──
          Va justo después de Novedades: el comprador ya vio el stock; acá ve
          lo que la plataforma NO tiene todavía y que un vendedor podría ofrecer.
          Se auto-oculta si no hay pedidos abiertos. */}
      <SolicitudesCarousel />

      {/* ── CAROUSELS TEMÁTICOS ──
          Cada uno se auto-oculta si no tiene productos (ProductCarousel hace
          `return null` cuando la lista queda vacía). Así no aparecen títulos
          con carousels pelados mientras el catálogo no tiene stock del rubro.
          ⚠️ Los slugs están verificados contra `data/allCategories.js`. */}
      <ProductCarousel
        title="Monitores"
        category="computacion"
        subCategory="monitores-y-accesorios"
        sectionId="monitores"
        exploreTo="/c/computacion?subCategory=monitores-y-accesorios"
      />

      <ProductCarousel
        title="Notebooks"
        category="computacion"
        subCategory="notebooks-y-accesorios"
        sectionId="notebooks"
        exploreTo="/c/computacion?subCategory=notebooks-y-accesorios"
      />

      <ProductCarousel
        title="Parlantes y Auriculares"
        category="electronica-audio-y-video"
        subCategory="audio"
        sectionId="audio"
        exploreTo="/c/electronica-audio-y-video?subCategory=audio"
      />

      {/* Placares: el catálogo NO tiene subcategoría de placas de video ni de
          madre (se verificó contra allCategories). Se usan búsquedas por nombre,
          que es lo mejor disponible hoy. Si mañana se crean esas subcategorías,
          se cambia `exploreTo` y se agrega subCategory. */}
      <ProductCarousel
        title="Placas de Video y Motherboards"
        sectionId="placas"
        exploreTo="/search?q=placa%20de%20video"
      />

            {/* Ofertas Destacadas: lee la categoría especial `offers` del backend
          (productos con `sale.active`). Se auto-oculta si no hay ofertas. */}
      <ProductCarousel
        title="Ofertas Destacadas"
        sectionId="offers"
        category="offers"
      />


      {/* ⚠️ Se quitó el carousel duplicado de "Notebooks y Accesorios" (ahora
          está arriba como "Notebooks", en el bloque temático). */}

      <ProductCarousel
        title="Consolas y Accesorios"
        category="consolas-y-videojuegos"
        sectionId="consolas-y-videojuegos"
      />


      <ProductCarousel
        title="Hogar muebles y Jardin"
        category="hogar-muebles-y-jardin" // El nombre exacto que pusimos en el Seed
        sectionId="tools-home"
        />
      <ProductCarousel
        title="Vehiculos"
        category="autos-motos-y-otros"
        sectionId="vehiculos"
        />
      <ProductCarousel
        title="Joyas y Relojes"
        category="joyas-y-relojes"
        sectionId="joyasyrelojes"
        />
              {/* Inmuebles Carousel */}
      <ProductCarousel
        title="Inmuebles"
        category="inmuebles"
        sectionId="inmuebles"
      />

            {/* Sección de Red Social — DESHABILITADA hasta post-lanzamiento.
          Reels, posts y feed quedan fuera del Home por ahora.
          Para reactivar: descomentar los imports y los componentes. */}
      {/* <SocialVideoCarousel title="Reels" /> */}
      {/* <SocialPostCarousel posts={posts} /> */}
            {/* <div className="max-w-2xl mx-auto w-full">
        <SocialPostFeed posts={posts} />
      </div> */}
    </div>
  );
}

