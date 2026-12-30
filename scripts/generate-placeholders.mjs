#!/usr/bin/env node
/**
 * Genera logo.svg y los placeholders de photos/*.svg.
 * Los placeholders son SVGs limpios (no binarios) que muestran el nombre del
 * plato; se reemplazan por fotos reales sin tocar el código.
 * Uso: node scripts/generate-placeholders.mjs
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const photosDir = join(root, "photos");
mkdirSync(photosDir, { recursive: true });

const ESC = new Map([["&","&amp;"], ["<","&lt;"], [">","&gt;"], ['"',"&quot;"], ["'","&#39;"]]);
const esc = s => s.replace(/[&<>"']/g, c => ESC.get(c));

/** Paleta discreta por hash del nombre, para que cada plato tenga color. */
function colorFor(name){
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const hue = h % 360;
  return `hsl(${hue} 32% 22%)`;
}

function photoSvg(name){
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" role="img" aria-label="Foto de ${esc(name)}">
  <rect width="800" height="600" fill="${colorFor(name)}"/>
  <circle cx="400" cy="250" r="120" fill="rgba(255,255,255,.06)"/>
  <text x="400" y="270" text-anchor="middle" font-family="system-ui, sans-serif" font-size="34" font-weight="700" fill="#fff4e4" opacity=".92">${esc(name)}</text>
  <text x="400" y="560" text-anchor="middle" font-family="system-ui, sans-serif" font-size="20" fill="#fff4e4" opacity=".55">Photo placeholder — reemplace con foto real</text>
</svg>
`;
}

const photos = [
  "california", "futomaki", "kaito", "avocado", "kuliichi", "sakura", "golden",
  "handroll-queso", "handrolls", "onigiri", "kimbap", "sushiburger", "ramen", "pollopicante",
];
for (const p of photos) writeFileSync(join(photosDir, p + ".svg"), photoSvg(p), "utf8");

const logo = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" role="img" aria-label="Feinkost Foodtruck">
  <rect width="120" height="120" rx="26" fill="#0b0a09"/>
  <circle cx="60" cy="60" r="42" fill="none" stroke="#ffc12e" stroke-width="4"/>
  <text x="60" y="72" text-anchor="middle" font-family="system-ui, sans-serif" font-size="34" font-weight="900" fill="#ffc12e">F</text>
  <path d="M34 86h52" stroke="#d31820" stroke-width="5" stroke-linecap="round"/>
</svg>
`;
writeFileSync(join(root, "logo.svg"), logo, "utf8");

console.log(`Generados: logo.svg y ${photos.length} placeholders en photos/`);
