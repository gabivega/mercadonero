// backend/test/mcp/productPublicShape.test.mjs
// Tests unitarios (node:test, sin dependencias) del recorte público de producto.
// Correr:  cd backend && node --test test/mcp/
import { test } from "node:test";
import assert from "node:assert/strict";
import { toPublicProduct } from "../../src/services/productPublicShape.js";

const RAW = {
  _id: "6b1b11111111111111111111",
  name: "Notebook Lenovo IdeaPad",
  slug: "notebook-lenovo-ideapad-10abc",
  price: 850000,
  currency: "ARS",
  condition: "new",
  stock: 3,
  brand: "Lenovo",
  subCategory: "notebooks",
  category: "computacion",
  listingType: "product",
  images: [{ url: "https://res.cloudinary.com/x/a.jpg", isMain: true }],
  description: "Una descripcion larga",
  specifications: [{ key: "RAM", value: "16GB" }],
  rating: 4.5,
  sold: 2,
  location: { city: "Rosario", province: "Santa Fe" },
  // ── campos que NO deben salir ──
  providerRef: { provider: "elit", costPvpArs: 700000, codigo_producto: "X" },
  moderation: { status: "approved", reviewedBy: "admin", reason: "" },
  __v: 0,
  sellerIsVerified: true,
  seller: {
    username: "tienda1",
    name: "Tienda Uno",
    shop: { name: "Tienda Uno SA" },
    verificationLevel: "gold",
    walletAddress: "0xSECRETADDRESS",
    accountStatus: "active",
  },
};

test("toPublicProduct recorta campos internos", () => {
  const out = toPublicProduct(RAW, { includeDescription: true });
  assert.equal(out.providerRef, undefined);
  assert.equal(out.moderation, undefined);
  assert.equal(out.__v, undefined);
  assert.equal(out.seller.walletAddress, undefined);
  assert.equal(out.seller.accountStatus, undefined);
});

test("toPublicProduct conserva los campos públicos", () => {
  const out = toPublicProduct(RAW, { includeDescription: true });
  assert.equal(out._id, RAW._id);
  assert.equal(out.name, RAW.name);
  assert.equal(out.price, 850000);
  assert.equal(out.slug, RAW.slug);
  assert.equal(out.seller.shopName, "Tienda Uno SA");
  assert.equal(out.seller.verificationLevel, "gold");
  assert.equal(out.url, "https://mercadonero.com/producto/notebook-lenovo-ideapad-10abc");
});

test("includeDescription=false omite description (búsqueda)", () => {
  const out = toPublicProduct(RAW, { includeDescription: false });
  assert.equal(out.description, undefined);
});

test("nunca devuelve null/undefined como producto válido", () => {
  assert.equal(toPublicProduct(null), null);
  assert.equal(toPublicProduct(undefined), null);
});

test("deriva verificationLevel del badge verde/azul", () => {
  const raw = {
    ...RAW,
    seller: { username: "u", isVerified: true, shop: { name: "T" } },
    sellerIsVerified: true,
  };
  const out = toPublicProduct(raw);
  assert.equal(out.seller.verificationLevel, "blue");
});
