import fs from "node:fs";
import path from "node:path";

// Verificación post-deploy del bundle (se corre en el server, a mano).
// Confirma que el build de producción tiene las rutas y textos esperados.
const dir = "/var/www/nero-mvp/frontend/dist/assets";
const file = fs.readdirSync(dir).find((f) => /^index-.*\.js$/.test(f));
const s = fs.readFileSync(path.join(dir, file), "utf8");

const checks = [
  ["ruta /tienda/:slug", "/tienda/"],
  ["landing afiliados", "/afiliados"],
  ["landing marketing", "/marketing-de-afiliados"],
  ["landing tienda gratis", "/tienda-online-gratis"],
  ["USDC congelado (pool)", "congela tu saldo en USDC"],
  ["USDT congelado (viejo)", "congela tu saldo en USDT"],
  ["ruta /ofertas presente", "/ofertas"],
];

// Conteo global: USDC debe dominar. El texto del JSX se parte en nodos
// ("congela tu saldo en " + <b>USDC</b>), por eso no se puede buscar literal.
console.log("USDC total:", (s.match(/USDC/g) || []).length);
console.log("USDT total:", (s.match(/USDT/g) || []).length);

for (const [label, needle] of checks) {
  console.log(`${s.includes(needle) ? "✔" : "✘"} ${label} -> ${s.includes(needle)}`);
}
