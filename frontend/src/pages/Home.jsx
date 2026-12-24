import React from "react";
import ProductCarousel from "../components/ProductCarousel";
import BannerCarousel from "../components/BannerCarousel";
import HowToBuy from "../components/HowToBuy";
// FAQ del Home (al final): texto indexable + FAQPage JSON-LD para SEO/LLMs.
import HomeFaq from "../components/HomeFaq";
// DEMANDA INVERSA: carrusel de pedidos abiertos ("lo que la gente busca").
// Se auto-oculta si no hay pedidos o si SOLICITUDES_ENABLED está apagada.
import SolicitudesCarousel from "../components/SolicitudesCarousel";
// ── DESTACADOS ──
// Ya NO se leen de un archivo del front: la curaduría vive en la base y el
// admin la maneja desde el panel (Admin → Destacados del Home). El carrusel
// pide `/api/product/featured` SIN ids y el backend resuelve la lista.
// `featuredProductIds` quedó SOLO como fallback histórico para el primer
// arranque (si todavía no hay config guardada en Mongo): ver
// `backend/src/services/featuredService.js`.
// (Sin import de ids: ver comentario arriba.)

// Nota histórica: el Home armaba "Novedades" y "Ofertas Destacadas" repitiendo
// un dataset ESTÁTICO de Mercado Libre commiteado en el repo. Ese dataset se
// eliminó (el scraping de ML no se usa y esas tarjetas no llevaban a ninguna
// compra real). Ahora esos carruseles leen del backend:
//   - "Ofertas Destacadas" → categoría especial `offers` (sale activa).
//   - "Novedades" → recientes del catálogo (random para variar por carga).
// Los carruseles se auto-ocultan si no hay productos visibles, así que el Home
// no queda con títulos pelados mientras el catálogo está vacío.

export default function Home() {
  // ── DESTACADOS: curaduría desde el panel de admin (Mongo) ──
  // Antes: una sola fuente (el archivo del front). Ahora:
  //   1) pedimos el CONTEO de la config al backend (ver ProductCarousel).
  //   2) El carrusel llama a /api/product/featured y el backend devuelve los
  //      productos visibles, BARAJADOS en cada carga.
  // El archivo del front queda como fallback si la config no existe todavía
  // (primer deploy) — por eso Home ya no manda ids: deja que el backend decida.
  // ⚠️ Si `featuredProductIds` está vacío y no hay config, el carrusel se
  // auto-oculta (ProductCarousel hace `return null` si no hay productos).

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
              featured
              // SIN `ids`: el carrusel le pide la lista al backend, que la resuelve
              // desde la curaduría guardada en Mongo (panel de admin) y la devuelve
              // BARAJADA en cada carga.
              // SIN "Explorar todo": es una curaduría manual y no existe una página
              // que liste SOLO estos destacados. Con exploreTo="/search" el botón
              // llevaba al catálogo completo, que no tiene relación con lo mostrado.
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

      {/* ── USADOS ──
          Productos usados o refurbished (`product.condition`). Sección
          transversal (cualquier categoría). Se auto-oculta si no hay ninguno
          (hoy arranca vacío: el carrusel aparece solo cuando empiecen a
          publicarse usados). */}
      <ProductCarousel
        title="Usados"
        sectionId="usados"
        category="used"
      />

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
          madre. Antes se usaba `/search?q=placa de video`: el matcher difuso de
          búsqueda traía CUALQUIER cosa con "placa". Ahora se acota a la real
          categoría (`computacion`) + filtro por NOMBRE (`nameIn`), que deja
          solo placas de video y motherboards (mismo subCategory de la base:
          componentes-de-pc, donde también viven los water coolers). */}
      <ProductCarousel
        title="Placas de Video y Motherboards"
        sectionId="placas"
        category="computacion"
        nameIn={["placa de video", "motherboard"]}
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
      {/* OTRAS CATEGORIAS (productos no tech, cajon `otras-categorias`).
          Va AL FINAL a proposito: es el comodin para lo que no entra en
          los rubros habilitados. Se auto-oculta si no hay productos. */}
      <ProductCarousel
        title="Otras categorías"
        category="otras-categorias"
        sectionId="otras-categorias"
        exploreTo="/c/otras-categorias"
      />

          <HomeFaq />
    </div>
  );
}

