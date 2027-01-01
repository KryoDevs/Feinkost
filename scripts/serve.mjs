#!/usr/bin/env node
/**
 * Servidor local (sin dependencias): estáticos + funciones /api.
 *   npm run serve   →   http://localhost:3000
 *
 * - Sirve ES modules correctamente (app.js es type="module").
 * - Ejecuta las mismas funciones de api/*.js que Vercel, para probar el
 *   backend en local (npm run smoke:api).
 * - Carga .env.local si existe (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 *   ORDER_WEBHOOK_TOKEN, RATE_LIMIT_SALT) — nunca se commitea.
 */
import { createServer } from "node:http";
import { readFile, access } from "node:fs/promises";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = process.env.PORT || 3000;

/* ---- .env.local (opcional) ---- */
async function loadEnvLocal() {
  const file = join(root, ".env.local");
  try {
    await access(file);
    const txt = await readFile(file, "utf8");
    for (const line of txt.split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!m) continue;
      const val = m[2].replace(/^["']|["']$/g, "");
      if (process.env[m[1]] == null) process.env[m[1]] = val;
    }
  } catch { /* sin .env.local: se usan las variables del entorno */ }
}
await loadEnvLocal();
// Sin Supabase configurado, el servidor local usa el backend en memoria
// para que el flujo completo de pedidos se pueda probar sin red externa.
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  process.env.FEINKOST_MEMORY = "1";
  console.log("Modo desarrollo: API con backend en memoria (FEINKOST_MEMORY=1)");
}

// Mismas cabeceras de seguridad que en producción (vercel.json)
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "SAMEORIGIN",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob: https://feinkost.vercel.app https://lnumczkramhhfsyfphgr.supabase.co; font-src 'self'; connect-src 'self' https://lnumczkramhhfsyfphgr.supabase.co; frame-ancestors 'self'; base-uri 'self'; form-action 'self' https://wa.me; object-src 'none'",
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

/* ---- Adaptador de funciones Vercel (Request → handler → Response) ---- */
async function runApi(req, res, url) {
  const parts = url.pathname.replace(/^\/api\//, "").split("/").filter(Boolean);
  if (!parts.length || parts.some(p => !/^[a-z0-9-]+$/i.test(p))) {
    res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "not_found" }));
    return;
  }
  const file = join(root, "api", ...parts) + ".js";
  if (!file.startsWith(join(root, "api"))) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  let mod;
  try {
    mod = await import(pathToFileURL(file).href);
  } catch {
    res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "not_found" }));
    return;
  }
  const handler = mod.fetch || mod.default;
  if (typeof handler !== "function") {
    res.writeHead(500, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "invalid_function" }));
    return;
  }
  // Construir un Request estándar (Node 20+)
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) headers.set(k, v.join(", "));
    else if (v != null) headers.set(k, String(v));
  }
  let body;
  if (!["GET", "HEAD"].includes(req.method)) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    body = Buffer.concat(chunks);
  }
  const request = new Request(url.toString(), { method: req.method, headers, body });
  try {
    const out = await handler(request);
    // Soporta handlers Web (Response) y planos {status, headers, body}
    if (out instanceof Response) {
      const h = { ...SECURITY_HEADERS };
      out.headers.forEach((v, k) => { h[k] = v; });
      res.writeHead(out.status, h);
      if (req.method === "HEAD") res.end();
      else res.end(await out.text());
      return;
    }
    const h = { ...SECURITY_HEADERS };
    if (out.headers && typeof out.headers.forEach === "function") {
      out.headers.forEach((v, k) => { h[k] = v; });
    } else if (out.headers) {
      Object.assign(h, out.headers);
    }
    res.writeHead(out.status || 200, h);
    if (req.method === "HEAD") res.end();
    else res.end(out.body ?? "");
  } catch (e) {
    // El detalle queda en la consola local; al cliente solo un error genérico.
    console.error("[api] error en la función:", e);
    res.writeHead(500, { "Content-Type": "application/json" })
      .end(JSON.stringify({ error: "function_error", message: "Error interno de la función." }));
  }
}

/* Rutas que en producción no se publican (.vercelignore): tests, scripts,
 * workflows, documentación, paquete y archivos de entorno. En local se
 * responden 404 igual que allí, para que dev y producción se comporten igual. */
const isPrivate = rel => {
  const p = rel.replace(/^\/+/, "");
  const base = p.split("/").pop() || "";
  if (/^(tests|scripts|\.github|node_modules|server)(\/|$)/.test(p)) return true;
  // Los fuentes de las funciones (api/*.js) se importan en servidor: en
  // producción los bloquea vercel.json (redirects a 404) y aquí se iguala.
  if (/^api\/.*\.js$/i.test(p)) return true;
  if (/\.md$/i.test(base)) return true;
  // package.json se sube al despliegue (Vercel lee type=module), pero no se
  // sirve como estático: en producción es 404. Aquí se iguala.
  if (base === "package.json" || base === "package-lock.json") return true;
  if (base === "vercel.json") return true;
  if (base === ".gitignore" || base === ".vercelignore") return true;
  if (/^\.env(\.|$)/.test(base)) return true;
  return false;
};

createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("400 — Solicitud inválida");
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    await runApi(req, res, url);
    return;
  }
  let path;
  try {
    path = normalize(decodeURIComponent(url.pathname));
  } catch {
    // URI malformada (p. ej. /%E0%A4%A): 400, nunca tumbar el proceso
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("400 — Ruta inválida");
    return;
  }
  if (path === "/") path = "/index.html";
  // Atajo /admin → /admin.html (en producción lo hace vercel.json)
  if (path === "/admin") {
    res.writeHead(308, { Location: "/admin.html" }).end();
    return;
  }
  if (path.includes("\0")) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("400 — Ruta inválida");
    return;
  }
  if (isPrivate(path)) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("404 — No encontrado");
    return;
  }
  const file = join(root, path);
  if (!file.startsWith(root)) { // protección básica contra path traversal
    res.writeHead(403).end("Forbidden");
    return;
  }
  try {
    const data = await readFile(file);
    const ext = extname(file);
    const noCache = ext === ".html" || file.endsWith("sw.js") || file.endsWith("webmanifest") || file.endsWith("admin.js") || file.endsWith("theme-init.js") || file.endsWith("legal.js");
    const cache = noCache ? "no-cache" : "public, max-age=300";
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": cache,
      ...SECURITY_HEADERS,
    });
    res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("404 — No encontrado");
  }
}).listen(PORT, "0.0.0.0", () =>
  console.log(`Feinkost en http://localhost:${PORT}  (estáticos + /api)`)
);
