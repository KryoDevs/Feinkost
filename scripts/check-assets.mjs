#!/usr/bin/env node
/**
 * Verifica que todos los assets referenciados existan y que el proyecto sea
 * autoconsistente:
 * - <img src>, <link href>, <script src>, favicon y og:image en index.html
 * - url(...) locales en styles.css
 * - fotos referenciadas en CATS (app.js)
 * - manifest.webmanifest: JSON válido y todos sus iconos existen
 * - sitemap.xml: XML con URLs bajo el dominio esperado
 * - sw.js: todos los assets precacheados existen
 * Uso: npm run check  (se usa también en la CI)
 */
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const problems = [];
const ok = (cond, msg) => { if (!cond) problems.push(msg); };

/* ---- index.html ---- */
const html = readFileSync(join(root, "index.html"), "utf8");
const htmlRefs = [
  ...html.matchAll(/\b(?:src|href)\s*=\s*"([^"]+)"/g),
  ...html.matchAll(/property="og:image"\s+content="([^"]+)"/g),
  ...html.matchAll(/name="twitter:image"\s+content="([^"]+)"/g),
]
  .map(m => m[1])
  .filter(r => !/^(https?:|#|mailto:)/.test(r)); // solo rutas locales

for (const r of htmlRefs) {
  if (!existsSync(join(root, r))) problems.push(`index.html → ${r} (no existe)`);
}
ok(/rel="manifest"/.test(html), "index.html: falta <link rel=\"manifest\">");
ok(/rel="apple-touch-icon"/.test(html), "index.html: falta apple-touch-icon");
ok(/property="og:url"/.test(html), "index.html: falta og:url");
ok(/og:image:width/.test(html) && /og:image:height/.test(html), "index.html: falta og:image width/height");

/* ---- styles.css ---- */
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

/* ---- fotos del menú ---- */
const app = readFileSync(join(root, "app.js"), "utf8");
for (const m of app.matchAll(/img:\s*"([^"]+)"/g)) {
  const r = `photos/${m[1]}`;
  if (!existsSync(join(root, r))) problems.push(`app.js → ${r} (no existe)`);
  if (r.endsWith(".svg")) problems.push(`app.js → ${r} (placeholder SVG: reemplazar por foto real)`);
}
ok(!existsSync(join(root, "logo.svg")), "logo.svg (viejo placeholder: el logo real es logo.png)");

/* ---- manifest ---- */
const manifestPath = join(root, "manifest.webmanifest");
if (existsSync(manifestPath)) {
  try {
    const mf = JSON.parse(readFileSync(manifestPath, "utf8"));
    ok(mf.name && mf.short_name, "manifest: faltan name/short_name");
    ok(mf.start_url === "/" && mf.scope === "/", "manifest: start_url/scope deben ser /");
    ok(mf.display === "standalone", "manifest: display debe ser standalone");
    ok(Array.isArray(mf.icons) && mf.icons.length >= 2, "manifest: faltan iconos");
    for (const ic of mf.icons || []) {
      if (!existsSync(join(root, ic.src))) problems.push(`manifest → ${ic.src} (no existe)`);
      if (!/^\d+x\d+$/.test(ic.sizes || "")) problems.push(`manifest → ${ic.src}: sizes inválido`);
    }
    const sizes = (mf.icons || []).map(i => i.sizes);
    ok(sizes.includes("192x192") && sizes.includes("512x512"), "manifest: faltan iconos 192 y/o 512");
  } catch (e) {
    problems.push(`manifest.webmanifest: JSON inválido (${e.message})`);
  }
} else {
  problems.push("manifest.webmanifest (no existe)");
}

/* ---- robots.txt y sitemap.xml ---- */
const robots = join(root, "robots.txt");
ok(existsSync(robots), "robots.txt (no existe)");
if (existsSync(robots)) {
  const rb = readFileSync(robots, "utf8");
  ok(/Sitemap:\s*https:\/\/feinkost\.vercel\.app\/sitemap\.xml/.test(rb), "robots.txt: falta Sitemap");
}
const sitemap = join(root, "sitemap.xml");
ok(existsSync(sitemap), "sitemap.xml (no existe)");
if (existsSync(sitemap)) {
  const sm = readFileSync(sitemap, "utf8");
  ok(/^<\?xml/.test(sm.trim()), "sitemap.xml: falta declaración XML");
  ok(/<urlset/.test(sm) && /<url>/.test(sm), "sitemap.xml: estructura inválida");
  for (const loc of [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1])) {
    ok(/^https:\/\/feinkost\.vercel\.app\//.test(loc), `sitemap.xml: URL fuera del dominio → ${loc}`);
  }
}

/* ---- service worker ---- */
const swPath = join(root, "sw.js");
ok(existsSync(swPath), "sw.js (no existe)");
if (existsSync(swPath)) {
  const sw = readFileSync(swPath, "utf8");
  const list = sw.match(/const PRECACHE = \[([\s\S]*?)\];/);
  ok(!!list, "sw.js: no se encontró la lista PRECACHE");
  if (list) {
    const urls = [...list[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
    ok(urls.length >= 10, "sw.js: PRECACHE sospechosamente corto");
    for (const u of urls) {
      const rel = u === "/" ? "index.html" : u.replace(/^\//, "");
      if (!existsSync(join(root, rel))) problems.push(`sw.js PRECACHE → ${u} (no existe)`);
    }
    // Todas las fotos del menú deben estar precacheadas
    for (const m of app.matchAll(/img:\s*"([^"]+)"/g)) {
      ok(urls.includes(`/photos/${m[1]}`), `sw.js PRECACHE: falta /photos/${m[1]}`);
    }
  }
}

/* ---- vercel.json ---- */
const vercelPath = join(root, "vercel.json");
ok(existsSync(vercelPath), "vercel.json (no existe)");
if (existsSync(vercelPath)) {
  try {
    const v = JSON.parse(readFileSync(vercelPath, "utf8"));
    ok(typeof v.buildCommand === "string", "vercel.json: falta buildCommand");
    ok(v.outputDirectory === ".", "vercel.json: outputDirectory debe ser \".\"");
    ok(Array.isArray(v.headers) && v.headers.length > 0, "vercel.json: faltan headers de caché");
  } catch (e) {
    problems.push(`vercel.json: JSON inválido (${e.message})`);
  }
}

if (problems.length) {
  console.error("Problemas:\n" + problems.map(p => " - " + p).join("\n"));
  process.exit(1);
}
console.log(
  `OK: ${htmlRefs.length} assets de HTML + ${cssRefs.length} de CSS + fotos, manifest, sitemap, sw y vercel.json verificados.`
);
