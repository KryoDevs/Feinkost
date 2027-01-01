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
 * - páginas legales: existen, tienen canonical, enlazan al inicio y al footer legal
 * - vercel.json: CSP y cabeceras de seguridad presentes
 * - index.html: canonical, enlaces legales y lang es-CL
 * Uso: npm run check  (se usa también en la CI)
 */
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const problems = [];
const ok = (cond, msg) => { if (!cond) problems.push(msg); };

/* ---- index.html ---- */
const html = readFileSync(join(root, "index.html"), "utf8");
const htmlRefs = [
  // (?!-) evita confundir atributos data-* tipo data-site-src="clave" con un src real
  ...html.matchAll(/(?<![\w-])(?:src|href)\s*=\s*"([^"]+)"/g),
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
ok(/<html lang="es-CL">/.test(html), "index.html: lang debe ser es-CL");
ok(/rel="canonical" href="https:\/\/feinkost\.vercel\.app\/"/.test(html), "index.html: falta canonical");
ok(/href="terminos\.html"/.test(html), "index.html: falta enlace a terminos.html");
ok(/href="privacidad\.html"/.test(html), "index.html: falta enlace a privacidad.html");
ok(/data-status/.test(html), "index.html: falta estado abierto/cerrado");

/* ---- JSON-LD horneado: debe coincidir con buildJsonLd() (app.js) ---- */
try {
  const { buildJsonLd } = await import(pathToFileURL(join(root, "app.js")).href);
  const m = html.match(/<script type="application\/ld\+json" id="ld">([\s\S]*?)<\/script>/);
  ok(!!m, "index.html: falta el bloque JSON-LD con id=ld");
  if (m) {
    let baked = null;
    try { baked = JSON.parse(m[1]); } catch { problems.push("index.html: el JSON-LD no es JSON válido"); }
    if (baked) {
      const expected = JSON.stringify(buildJsonLd());
      const actual = JSON.stringify(baked);
      if (actual !== expected) problems.push("index.html: el JSON-LD horneado quedó desincronizado de buildJsonLd() en app.js (vuelve a hornearlo)");
    }
  }
} catch (e) {
  problems.push(`JSON-LD horneado: no se pudo verificar (${e.message})`);
}

/* ---- styles.css ---- */
const cssPath = join(root, "styles.css");
let cssRefs = [];
if (existsSync(cssPath)) {
  const css = readFileSync(cssPath, "utf8");
  // Los data: URI (si hubiera) no son archivos: se ignoran al buscar rutas locales
  const cssNoData = css.replace(/url\(\s*["']?data:[\s\S]*?\)/g, "");
  cssRefs = [...cssNoData.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)]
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
    ok(mf.id === "/", "manifest: falta id");
    ok(mf.lang === "es-CL", "manifest: lang debe ser es-CL");
    ok(Array.isArray(mf.shortcuts) && mf.shortcuts.length >= 1, "manifest: faltan shortcuts");
    for (const sc of mf.shortcuts || []) {
      ok(sc.url && sc.url.startsWith("/"), `manifest: shortcut con url inválida (${sc.name})`);
    }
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
  const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  for (const loc of locs) {
    ok(/^https:\/\/feinkost\.vercel\.app\//.test(loc), `sitemap.xml: URL fuera del dominio → ${loc}`);
  }
  ok(locs.includes("https://feinkost.vercel.app/terminos.html"), "sitemap.xml: falta terminos.html");
  ok(locs.includes("https://feinkost.vercel.app/privacidad.html"), "sitemap.xml: falta privacidad.html");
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

/* ---- páginas legales ---- */
for (const [file, canonical, mustHaveTitle] of [
  ["terminos.html", "https://feinkost.vercel.app/terminos.html", "Términos y condiciones"],
  ["privacidad.html", "https://feinkost.vercel.app/privacidad.html", "Política de privacidad"],
]) {
  const p = join(root, file);
  ok(existsSync(p), `${file} (no existe)`);
  if (!existsSync(p)) continue;
  const doc = readFileSync(p, "utf8");
  ok(doc.includes(`<link rel="canonical" href="${canonical}">`), `${file}: canonical incorrecto`);
  ok(doc.includes(mustHaveTitle), `${file}: falta el título "${mustHaveTitle}"`);
  ok(/<html lang="es-CL">/.test(doc), `${file}: lang debe ser es-CL`);
  ok(doc.includes('href="index.html"'), `${file}: falta enlace de vuelta al inicio`);
  ok(doc.includes('rel="stylesheet" href="styles.css"'), `${file}: no usa styles.css`);
  ok(!/<style>/.test(doc) && !/style="/.test(doc), `${file}: no debe tener estilos inline`);
  ok(/<script src="legal\.js" defer><\/script>/.test(doc), `${file}: debe cargar legal.js`);
  ok(!/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/.test(doc), `${file}: no debe tener scripts inline (CSP)`);
  ok(doc.includes('href="terminos.html"') && doc.includes('href="privacidad.html"'), `${file}: debe enlazar ambas páginas legales`);
  ok(doc.includes('name="robots" content="index, follow"'), `${file}: falta meta robots`);
  // Datos de contacto reales (no placeholders)
  ok(doc.includes("https://wa.me/56949063435"), `${file}: falta el WhatsApp de contacto`);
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
    const globalHeaders = Object.fromEntries(
      (v.headers.find(h => h.source === "/(.*)")?.headers || []).map(h => [h.key, h.value])
    );
    for (const k of ["Content-Security-Policy", "X-Content-Type-Options", "Referrer-Policy",
                     "X-Frame-Options", "Permissions-Policy", "Strict-Transport-Security"]) {
      ok(!!globalHeaders[k], `vercel.json: falta cabecera ${k}`);
    }
    const csp = globalHeaders["Content-Security-Policy"] || "";
    ok(csp.includes("default-src 'self'"), "vercel.json: CSP sin default-src");
    ok(csp.includes("script-src 'self';"), "vercel.json: CSP debe ser script-src 'self' (sin unsafe-inline)");
    ok(!csp.includes("unsafe-inline"), "vercel.json: CSP no debe usar unsafe-inline");
    ok(csp.includes("object-src 'none'"), "vercel.json: CSP sin object-src none");
    ok(csp.includes("frame-ancestors 'self'"), "vercel.json: CSP sin frame-ancestors");
    ok(csp.includes("form-action 'self' https://wa.me"), "vercel.json: CSP debe permitir wa.me en form-action");
    for (const src of ["/terminos.html", "/privacidad.html"]) {
      const h = v.headers.find(x => x.source === src);
      ok(!!h, `vercel.json: faltan cabeceras para ${src}`);
    }
    // Los módulos de server/ y los fuentes api/*.js se suben al despliegue
    // (los importan las funciones), pero no deben servirse como estáticos.
    // Con `routes` Vercel ignora el bloque `headers` (adiós CSP) y `rewrites`
    // se aplican después del filesystem, así que se bloquean con `redirects`
    // a 404, que sí se evalúan antes que los archivos.
    ok(!("routes" in v), "vercel.json: no usar `routes` (anula el bloque headers/CSP)");
    const block = Array.isArray(v.redirects) ? v.redirects : [];
    for (const src of ["/server/:path*", "/api/:file(.*\\.js)"]) {
      const r = block.find(x => x.source === src);
      ok(!!r, `vercel.json: falta el bloqueo 404 para ${src}`);
      if (r) ok(r.statusCode === 404 || r.status === 404, `vercel.json: ${src} debe responder 404`);
    }
  } catch (e) {
    problems.push(`vercel.json: JSON inválido (${e.message})`);
  }
}

/* ---- Backend: funciones de la API y panel del local ---- */
const apiFiles = [
  "api/menu.js", "api/orders.js", "api/order.js", "api/order-status.js", "api/feedback.js", "api/health.js", "api/photo.js",
  "api/admin/orders.js", "api/admin/status.js", "api/admin/metrics.js", "api/admin/feedback.js", "api/admin/menu.js",
  "server/validate.js", "server/supabase.js", "server/admin.js", "server/http.js", "server/memory.js", "server/ratelimit.js",
  "server/menu-sync.js", "server/menu-editor.js",
  "api-client.js", "theme.js", "theme-init.js", "admin.html", "admin.js", "menu-editor.js", "order-state.js",
];
for (const f of apiFiles) ok(existsSync(join(root, f)), `${f} (no existe)`);
for (const f of ["api/menu.js", "api/orders.js", "api/order.js", "api/health.js", "api/order-status.js", "api/feedback.js", "api/photo.js",
                 "api/admin/orders.js", "api/admin/status.js", "api/admin/metrics.js", "api/admin/feedback.js", "api/admin/menu.js"]) {
  const p = join(root, f);
  if (!existsSync(p)) continue;
  const src = readFileSync(p, "utf8");
  // En el runtime Node.js de Vercel, el Web handler documentado es `export fetch`
  ok(/export\s+(async\s+)?function\s+fetch\s*\(/.test(src), `${f}: falta export fetch(request)`);
  ok(/runtime:\s*"nodejs"/.test(src), `${f}: falta config runtime nodejs`);
  ok(!/unsafe-inline|eval\(/.test(src), `${f}: no debe usar eval/unsafe-inline`);
}
// El plan Hobby de Vercel admite como máximo 12 Serverless Functions por
// despliegue y cada archivo de api/ cuenta como una: si se supera, el deploy
// falla con "exceeded_serverless_functions_per_deployment". Las rutas se
// agrupan por recurso (p. ej. /api/photo hace POST y GET).
const FN_LIMIT = 12;
const fnFiles = [];
(function walk(dir, rel) {
  for (const name of readdirSync(join(root, dir))) {
    const full = rel ? `${rel}/${name}` : name;
    if (statSync(join(root, dir, name)).isDirectory()) walk(`${dir}/${name}`, full);
    else if (name.endsWith(".js")) fnFiles.push(full);
  }
})(join("api"), "api");
ok(fnFiles.length <= FN_LIMIT, `api/: ${fnFiles.length} funciones superan el límite de ${FN_LIMIT} del plan Hobby de Vercel`);

if (existsSync(join(root, "admin.html"))) {
  const doc = readFileSync(join(root, "admin.html"), "utf8");
  ok(/<meta name="robots" content="noindex, nofollow">/.test(doc), "admin.html: debe llevar noindex");
  ok(!/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/.test(doc), "admin.html: sin scripts inline (CSP)");
  ok(!/<style>/.test(doc) && !/style="/.test(doc), "admin.html: sin estilos inline (CSP)");
  ok(doc.includes('type="module" src="admin.js"'), "admin.html: debe cargar admin.js como módulo");
  ok(doc.includes('id="editor"'), "admin.html: falta el editor de la carta");
  ok(!/<dialog[^>]*style=/.test(doc), "admin.html: diálogos sin estilos inline");
}
if (existsSync(vercelPath)) {
  const v = JSON.parse(readFileSync(vercelPath, "utf8"));
  const csp = (v.headers.find(h => h.source === "/(.*)")?.headers || []).find(h => h.key === "Content-Security-Policy")?.value || "";
  ok(csp.includes("connect-src 'self' https://lnumczkramhhfsyfphgr.supabase.co"), "vercel.json: CSP connect-src debe permitir Supabase Auth (login del panel)");
  ok(csp.includes("img-src 'self' data: blob: https://feinkost.vercel.app https://lnumczkramhhfsyfphgr.supabase.co"), "vercel.json: CSP img-src debe permitir las fotos en Supabase Storage");
  const serveSrc = existsSync(join(root, "scripts/serve.mjs")) ? readFileSync(join(root, "scripts/serve.mjs"), "utf8") : "";
  ok(serveSrc.includes("img-src 'self' data: blob: https://feinkost.vercel.app https://lnumczkramhhfsyfphgr.supabase.co"), "serve.mjs: CSP img-src debe permitir Supabase Storage (paridad con producción)");
}
if (existsSync(join(root, "sw.js"))) {
  const sw = readFileSync(join(root, "sw.js"), "utf8");
  ok(sw.includes('startsWith("/api/")'), "sw.js: no debe cachear /api/*");
}

if (problems.length) {
  console.error("Problemas:\n" + problems.map(p => " - " + p).join("\n"));
  process.exit(1);
}
console.log(
  `OK: ${htmlRefs.length} assets de HTML + ${cssRefs.length} de CSS + fotos, manifest, sitemap, sw, vercel.json y API (${apiFiles.length} archivos + ${fnFiles.length}/${FN_LIMIT} funciones) verificados.`
);
