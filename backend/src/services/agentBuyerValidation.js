// backend/src/services/agentBuyerValidation.js
//
// ════════════════════════════════════════════════════════════════════════════
// VALIDACIÓN DE DATOS DEL COMPRADOR (para órdenes creadas por AGENTES IA)
// ────────────────────────────────────────────────────────────────────────────
// Por qué existe: un agente puede correr en cualquier país. Para evitar que un
// bot extranjero compre y arme líos aduaneros/legales, exigimos que la orden
// traiga datos de entrega VÁLIDOS PARA ARGENTINA antes de crearla.
//
// Es la MISMA exigencia que el checkout humano (dirección + DNI + teléfono),
// pero aplicada en el backend para que el agente no pueda saltearla.
//
// Alcance de la validación:
//   · Validamos FORMA + coherencia (provincia real, CP de 4 dígitos, DNI 7-8).
//   · La verificación EXACTA de que un CP exista y pertenezca a una localidad
//     vive en el FRONTEND humano (lista completa de CPs). Acá no replicamos
//     8 KB de datos de CP: forma + provincia + 4 dígitos ya bloquea el abuso
//     realista sin inflar el backend.
//
// ⚠️ Todo devuelve `{ ok:false, code, hint }` con mensajes en español, para que
// el agente sepa QUÉ corregir (contrato de error del Agent API).
// ════════════════════════════════════════════════════════════════════════════

// Las 24 jurisdicciones de Argentina (23 provincias + CABA). Es la lista
// canónica: cualquier valor fuera de acá se rechaza. Normalizamos sin tildes
// para aceptar "Cordoba", "Córdoba", etc.
const PROVINCIAS_AR = [
  "Buenos Aires",
  "Ciudad Autónoma de Buenos Aires",
  "Catamarca",
  "Chaco",
  "Chubut",
  "Córdoba",
  "Corrientes",
  "Entre Ríos",
  "Formosa",
  "Jujuy",
  "La Pampa",
  "La Rioja",
  "Mendoza",
  "Misiones",
  "Neuquén",
  "Río Negro",
  "Salta",
  "San Juan",
  "San Luis",
  "Santa Cruz",
  "Santa Fe",
  "Santiago del Estero",
  "Tierra del Fuego",
  "Tucumán",
];

// Variantes comunes que un agente podría mandar (sin tildes, siglas, etc.).
const PROVINCIA_ALIASES = {
  "buenos aires": "Buenos Aires",
  "caba": "Ciudad Autónoma de Buenos Aires",
  "capital federal": "Ciudad Autónoma de Buenos Aires",
  "ciudad autonoma de buenos aires": "Ciudad Autónoma de Buenos Aires",
  "ciudad de buenos aires": "Ciudad Autónoma de Buenos Aires",
  catamarca: "Catamarca",
  chaco: "Chaco",
  chubut: "Chubut",
  cordoba: "Córdoba",
  corrientes: "Corrientes",
  "entre rios": "Entre Ríos",
  formosa: "Formosa",
  jujuy: "Jujuy",
  "la pampa": "La Pampa",
  "la rioja": "La Rioja",
  mendoza: "Mendoza",
  misiones: "Misiones",
  neuquen: "Neuquén",
  "rio negro": "Río Negro",
  salta: "Salta",
  "san juan": "San Juan",
  "san luis": "San Luis",
  "santa cruz": "Santa Cruz",
  "santa fe": "Santa Fe",
  "santiago del estero": "Santiago del Estero",
  "tierra del fuego": "Tierra del Fuego",
  tucuman: "Tucumán",
};

const sinTildes = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

/** Devuelve el nombre canónico de la provincia, o null si no es argentina. */
export function normalizarProvinciaAR(value) {
  const key = sinTildes(value);
  if (!key) return null;
  // Match exacto por alias primero.
  if (PROVINCIA_ALIASES[key]) return PROVINCIA_ALIASES[key];
  // Match contra la lista canónica normalizada (por si el alias no cubrió).
  const direct = PROVINCIAS_AR.find((p) => sinTildes(p) === key);
  return direct || null;
}

function fail(code, hint) {
  return { ok: false, code, hint };
}

/**
 * Valida el objeto `buyer` que manda el agente al crear una orden.
 *
 * Formato esperado:
 *   {
 *     fullName:  "Nombre Apellido",
 *     dni:       "30123456",           // 7-8 dígitos, sin puntos
 *     email:     "comprador@mail.com", // opcional pero recomendado
 *     phone:     "+5491123456789",
 *     address: {
 *       street:     "Av. Corrientes",
 *       number:     "1234",
 *       city:       "CABA",
 *       province:   "Ciudad Autónoma de Buenos Aires",
 *       postalCode: "1043"
 *     }
 *   }
 *
 * @returns {{ok:true, buyer:object} | {ok:false, code:string, hint:string}}
 */
export function validateArgentineBuyer(raw, opts = {}) {
  // Modo de entrega: "shipping" (envío a domicilio) o "pickup" (retiro en el
  // local del vendedor). Default "shipping" para no romper llamadas viejas.
  // En PICKUP no se envía nada: el comprador retira. Por eso NO exigimos
  // calle/número/ciudad/CP (no tendría sentido), pero SÍ identidad (nombre,
  // DNI, teléfono) porque se entrega a una persona concreta.
  const deliveryMethod = opts.deliveryMethod === "pickup" ? "pickup" : "shipping";

  if (!raw || typeof raw !== "object") {
    return fail(
      "INVALID_BUYER_DATA",
      deliveryMethod === "pickup"
        ? "Falta el objeto 'buyer'. Mandá { fullName, dni, phone } (retiro en local)."
        : "Falta el objeto 'buyer'. Mandá { fullName, dni, phone, address:{street,number,city,province,postalCode} }.",
    );
  }

  const fullName = String(raw.fullName || "").trim();
  const dni = String(raw.dni || "").replace(/[.\s-]/g, "");
  const email = String(raw.email || "").trim().toLowerCase();
  const phone = String(raw.phone || "").replace(/[\s()-]/g, "");

  if (fullName.length < 3 || !fullName.includes(" ")) {
    return fail(
      "INVALID_BUYER_DATA",
      "'buyer.fullName' debe incluir nombre y apellido (mínimo 3 caracteres y un espacio).",
    );
  }
  if (!/^\d{7,8}$/.test(dni)) {
    return fail(
      "INVALID_BUYER_DATA",
      "'buyer.dni' debe tener 7 u 8 dígitos (sin puntos). Ej: \"30123456\".",
    );
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return fail(
      "INVALID_BUYER_DATA",
      "'buyer.email' tiene formato inválido (si lo enviás, debe ser un email válido).",
    );
  }
  // Teléfono argentino: aceptamos +54 9 ..., 0 11 ..., etc. Mínimo 8 dígitos
  // y opcionalmente prefijo +54. No exigimos forma exacta (hay muchos formatos).
  if (!/^\+?\d{8,15}$/.test(phone)) {
    return fail(
      "INVALID_BUYER_DATA",
      "'buyer.phone' debe ser un teléfono válido (8 a 15 dígitos). Mínimo requerido: es el contacto para la entrega.",
    );
  }

  // ── PICKUP: identidad basta, NO se pide dirección de envío. ──
  if (deliveryMethod === "pickup") {
    return {
      ok: true,
      buyer: {
        fullName,
        dni,
        email: email || "",
        phone,
        deliveryMethod: "pickup",
        // address ausente a propósito (retiro en local).
        address: null,
      },
    };
  }

  // ── SHIPPING: dirección completa obligatoria ──
  const addr = raw.address;
  if (!addr || typeof addr !== "object") {
    return fail(
      "INVALID_BUYER_DATA",
      "Falta 'buyer.address' con { street, number, city, province, postalCode }.",
    );
  }

  const street = String(addr.street || "").trim();
  const number = String(addr.number || "").trim();
  const city = String(addr.city || "").trim();
  const provinceCanonical = normalizarProvinciaAR(addr.province);
  const postalCode = String(addr.postalCode || "").replace(/[\s-]/g, "");

  if (street.length < 2) {
    return fail("INVALID_BUYER_DATA", "'buyer.address.street' es obligatorio (mínimo 2 caracteres).");
  }
  if (number.length < 1) {
    return fail("INVALID_BUYER_DATA", "'buyer.address.number' es obligatorio (altura o 'S/N').");
  }
  // Validamos PROVINCIA antes que city: es el chequeo de localización (país) y
  // da un error más útil que "city obligatorio" cuando alguien manda una
  // provincia extranjera (p. ej. "Texas").
  if (!provinceCanonical) {
    return fail(
      "INVALID_BUYER_DATA",
      "'buyer.address.province' no es una provincia argentina válida. Enviá el nombre completo (ej: \"Córdoba\", \"Ciudad Autónoma de Buenos Aires\", \"Buenos Aires\").",
    );
  }
  if (city.length < 2) {
    return fail("INVALID_BUYER_DATA", "'buyer.address.city' es obligatorio (localidad/ciudad).");
  }
  // CP argentino: 4 dígitos (sistema viejo). Aceptamos CPA (ej: C1043) también.
  if (!/^\d{4}$/.test(postalCode) && !/^[A-Za-z]\d{4}[A-Za-z]{0,3}$/.test(postalCode)) {
    return fail(
      "INVALID_BUYER_DATA",
      "'buyer.address.postalCode' debe ser un código postal argentino de 4 dígitos (ej: \"1043\").",
    );
  }

  return {
    ok: true,
    buyer: {
      fullName,
      dni,
      email: email || "",
      phone,
      address: {
        street,
        number,
        city,
        province: provinceCanonical,
        postalCode,
      },
    },
  };
}

export { PROVINCIAS_AR };
