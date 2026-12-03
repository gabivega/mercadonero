import React, { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search } from 'lucide-react'
import { allCategories } from '../data/allCategories.js'

// ── SUGERENCIAS DE BÚSQUEDA ────────────────────────────────────────────────
// Antes se armaban a partir de un dataset ESTÁTICO de Mercado Libre commiteado
// en el repo (`data/mercadolibre_productos.json`). Ese dataset se eliminó (el
// scraping de ML no se usa y sugería títulos que no existen en el catálogo).
// Ahora sugerimos desde las categorías y subcategorías OFICIALES de la
// plataforma (`allCategories`), que es contenido real y navegable.
const suggestionWords = (() => {
  const words = []
  const push = (text) => {
    String(text || '')
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .forEach((w) => {
        if (w.length > 2) words.push(w)
      })
  }
  allCategories.forEach((cat) => {
    push(cat.name)
    push(cat.slug)
    ;(cat.subcategories || []).forEach((sub) => {
      push(sub.name)
      push(sub.slug)
    })
  })
  // Dedupe y orden alfabético.
  return [...new Set(words)].sort()
})()
export default function SearchSuggestions({ onCloseMobileMenu = null }) {
  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState([])
  const [isOpen, setIsOpen] = useState(false)
  const navigate = useNavigate()
  const searchRef = useRef(null)

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (searchRef.current && !searchRef.current.contains(event.target)) {
        setIsOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    if (query.length < 2) {
      setSuggestions([])
      return
    }

    const filtered = suggestionWords
      .filter((word) => word.includes(query.toLowerCase()))
      .slice(0, 8)

    setSuggestions(filtered)
  }, [query])

  const handleInputChange = (e) => {
    setQuery(e.target.value)
    setIsOpen(true)
  }

  const handleSuggestionClick = (suggestion) => {
    setQuery(suggestion)
    setIsOpen(false)
    navigate(`/search?q=${encodeURIComponent(suggestion)}`)
    // Close mobile menu if prop is provided
    if (onCloseMobileMenu) {
      onCloseMobileMenu()
    }
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    if (query.trim()) {
      setIsOpen(false)
      navigate(`/search?q=${encodeURIComponent(query.trim())}`)
      // Close mobile menu if prop is provided
      if (onCloseMobileMenu) {
        onCloseMobileMenu()
      }
    }
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      setIsOpen(false)
    }
  }

  return (
    <div ref={searchRef} className="relative w-full max-w-2xl">
      <form onSubmit={handleSubmit} className="relative">
        <div className="relative">
          <input
            type="text"
            value={query}
            onChange={handleInputChange}
            onKeyDown={handleKeyDown}
            onFocus={() => setIsOpen(true)}
            placeholder="Buscar..."
            className="w-full px-4 py-2 pl-4 pr-4 mt-2 text-gray-900 dark:text-gray-100 bg-white dark:bg-[#2a2a2a] border border-gray-300 dark:border-zinc-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#F26722] focus:border-transparent transition-all duration-200"
          />
          {/* <Search className="absolute left-4 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" /> */}
          <Search className="absolute right-4 top-1/2 transform -translate-y-1 w-5 h-5 text-gray-400 cursor-pointer" 
            onClick={() => handleSuggestionClick(query)} />
        </div>
      </form>

      {isOpen && suggestions.length > 0 && (
        <div className="absolute top-full left-0 right-0 mt-1 bg-white dark:bg-[#2a2a2a] border border-gray-200 dark:border-zinc-700 rounded-lg shadow-lg z-50 max-h-60 overflow-y-auto">
          {suggestions.map((suggestion, index) => (
            <button
              key={index}
              onClick={() => handleSuggestionClick(suggestion)}
              className="w-full px-4 py-3 text-left text-gray-900 dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-[#333333] transition-colors duration-150 flex items-center gap-3 first:rounded-t-lg last:rounded-b-lg"
            >
              <Search className="w-4 h-4 text-gray-400 flex-shrink-0" />
              <span className="truncate">{suggestion}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

