#!/usr/bin/env node
/**
 * Verifica que todos los assets referenciados existan:
 * - <img src>, <link href>, <script src>, favicon en index.html
 * - url(...) locales en styles.css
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

// Assets referenciados en CSS (url(...) relativos)
const cssPath = join(root, "styles.css");
let cssRefs = [];
if (existsSync(cssPath)) {
  const css = readFileSync(cssPath, "utf8");
  cssRefs = [...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)]
    .map(m => m[1])
    .filter(r => !/^(https?:|data:)/.test(r));
  for (const r of cssRefs) {
    if (!existsSync(join(root, r))) problems.push(`styles.css → ${r} (no existe)`);
  }
} else {
  problems.push("styles.css (no existe)");
}

const app = readFileSync(join(root, "app.js"), "utf8");
for (const m of app.matchAll(/img:\s*"([^"]+)"/g)) {
  const r = `photos/${m[1]}`;
  if (!existsSync(join(root, r))) problems.push(`app.js → ${r} (no existe)`);
  if (r.endsWith(".svg")) problems.push(`app.js → ${r} (placeholder SVG: reemplazar por foto real)`);
}
if (existsSync(join(root, "photos")) && existsSync(join(root, "logo.svg"))) {
  problems.push("logo.svg (viejo placeholder: el logo real es logo.png)");
}

if (problems.length) {
  console.error("Assets faltantes:\n" + problems.map(p => " - " + p).join("\n"));
  process.exit(1);
}
console.log(
  `OK: ${htmlRefs.length} assets de HTML + ${cssRefs.length} de CSS + fotos de menú verificados.`
);
