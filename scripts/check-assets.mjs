#!/usr/bin/env node
/**
 * Verifica que todos los assets referenciados existan:
 * - <img src>, <link href>, <script src>, favicon en index.html
 * - photos/*.svg referenciados en CATS (app.js)
 * Uso: npm run check  (se usa también en la CI)
 */
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const problems = [];

const html = readFileSync(join(root, "index.html"), "utf8");
const htmlRefs = [
  ...html.matchAll(/\b(?:src|href)\s*=\s*"([^"]+)"/g),
  ...html.matchAll(/property="og:image"\s+content="([^"]+)"/g),
]
  .map(m => m[1])
  .filter(r => !/^(https?:|#|mailto:)/.test(r)); // solo rutas locales

for (const r of htmlRefs) {
  if (!existsSync(join(root, r))) problems.push(`index.html → ${r} (no existe)`);
}

const app = readFileSync(join(root, "app.js"), "utf8");
for (const m of app.matchAll(/img:\s*"([^"]+)"/g)) {
  const r = `photos/${m[1]}`;
  if (!existsSync(join(root, r))) problems.push(`app.js → ${r} (no existe)`);
}

if (problems.length) {
  console.error("Assets faltantes:\n" + problems.map(p => " - " + p).join("\n"));
  process.exit(1);
}
console.log(`OK: ${htmlRefs.length} assets de HTML + fotos de menú verificados.`);
