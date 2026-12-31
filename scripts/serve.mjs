#!/usr/bin/env node
/**
 * Servidor statico local para develop (sin dependencias):
 *   npm run serve   →   http://localhost:3000
 * Serve ES modules correctamente (app.js es type="module").
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = process.env.PORT || 3000;

// Mismas cabeceras de seguridad que en producción (vercel.json)
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "SAMEORIGIN",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob: https://feinkost.vercel.app; font-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self' https://wa.me; object-src 'none'",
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
};

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  let path = normalize(decodeURIComponent(url.pathname));
  if (path === "/") path = "/index.html";
  const file = join(root, path);
  if (!file.startsWith(root)) { // protección básica contra path traversal
    res.writeHead(403).end("Forbidden");
    return;
  }
  try {
    const data = await readFile(file);
    const ext = extname(file);
    const noCache = ext === ".html" || file.endsWith("sw.js") || file.endsWith("webmanifest");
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
  console.log(`Feinkost en http://localhost:${PORT}`)
);
