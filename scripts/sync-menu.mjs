#!/usr/bin/env node
/**
 * Publica la carta (CATS de app.js) en Supabase, sin pegar SQL a mano.
 *
 *   node scripts/sync-menu.mjs              → publica si hay deriva (no-op si ya está al día)
 *   node scripts/sync-menu.mjs --check      → solo informa (sale con 1 si hay deriva)
 *   node scripts/sync-menu.mjs --force      → publica aunque ya coincida
 *   node scripts/sync-menu.mjs --sql        → imprime el SQL de respaldo (para el editor SQL)
 *
 * Usa las mismas credenciales que la API:
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   (o .env.local)
 *   FEINKOST_MEMORY=1                          → backend en memoria (dev/tests, no toca red)
 *
 * Complementa al panel: en /admin.html el mismo publicador está en
 * «Carta y disponibilidad → Publicar carta».
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/* ---- .env.local (igual que scripts/serve.mjs) ---- */
function loadEnvLocal() {
  const file = join(root, ".env.local");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    const val = m[2].replace(/^["']|["']$/g, "");
    if (process.env[m[1]] == null) process.env[m[1]] = val;
  }
}
loadEnvLocal();

const args = new Set(process.argv.slice(2));
const wantSql = args.has("--sql");
const onlyCheck = args.has("--check");
const force = args.has("--force");

const { CATS } = await import("../app.js");
const { catalogPayload, diffCatalog, menuStatus, publishMenu } = await import("../server/menu-sync.js");
const { supaConfigured, memoryMode } = await import("../server/supabase.js");

/* Formato legible del informe de deriva. */
function reportText(st) {
  const d = st.drift || {};
  const lines = [];
  for (const name of ["categories", "items", "options"]) {
    const x = d[name] || {};
    const bits = [];
    if (x.missing?.length) bits.push(`faltan ${x.missing.length} (${x.missing.slice(0, 4).join(", ")}${x.missing.length > 4 ? "…" : ""})`);
    if (x.extra?.length) bits.push(`sobran ${x.extra.length} (${x.extra.slice(0, 4).join(", ")}${x.extra.length > 4 ? "…" : ""})`);
    if (x.changed?.length) bits.push(`${x.changed.length} cambiados (${x.changed.slice(0, 4).join(", ")}${x.changed.length > 4 ? "…" : ""})`);
    if (bits.length) lines.push(`  - ${name}: ${bits.join("; ")}`);
  }
  return lines.join("\n");
}

/* ---- --sql: genera el SQL de respaldo desde CATS (sin red) ---- */
if (wantSql) {
  const esc = s => String(s ?? "").replaceAll("'", "''");
  const q = s => (s == null ? "null" : `'${esc(s)}'`);
  const payload = catalogPayload(CATS);
  const out = [
    "-- Feinkost: carta completa (respaldo para Supabase → SQL Editor).",
    "-- Generado con: node scripts/sync-menu.mjs --sql",
    "-- Alternativa sin SQL: POST /api/admin/menu { action: 'sync' } o el botón «Publicar carta» del panel.",
    "begin;",
    "delete from public.menu_options;",
    "delete from public.menu_items;",
    "delete from public.menu_categories;",
  ];
  for (const c of payload.categories) {
    out.push(`insert into public.menu_categories(key, name, position) values (${q(c.key)}, ${q(c.name)}, ${c.position});`);
  }
  for (const i of payload.items) {
    out.push(`insert into public.menu_items(id, category_key, name, description, price, img, featured, available, position, build_min, build_max) values (${q(i.id)}, ${q(i.category_key)}, ${q(i.name)}, ${q(i.description)}, ${Number(i.price)}, ${q(i.img)}, ${i.featured}, ${i.available}, ${i.position}, ${i.build_min ?? "null"}, ${i.build_max ?? "null"});`);
  }
  for (const o of payload.options) {
    out.push(`insert into public.menu_options(id, item_id, kind, name, price, position) values (${q(o.id)}, ${q(o.item_id)}, '${o.kind}', ${q(o.name)}, ${Number(o.price)}, ${o.position});`);
  }
  out.push("commit;");
  out.push("select (select count(*) from public.menu_categories) as categorias, (select count(*) from public.menu_items) as platos, (select count(*) from public.menu_options) as opciones;");
  console.log(out.join("\n"));
  process.exit(0);
}

/* ---- --check / publicación ---- */
if (!supaConfigured()) {
  // En memoria se puede comprobar igual (útil en local y en CI)
  console.error("Falta SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (o usa FEINKOST_MEMORY=1 para el backend en memoria).");
  process.exit(2);
}

const st = await menuStatus();
if (!st.ok) {
  console.error(`No se pudo revisar la carta: ${st.error}`);
  process.exit(2);
}
const where = memoryMode() ? "memoria" : "Supabase";
console.log(`Carta en ${where}: ${st.dbCounts.categories} categorías · ${st.dbCounts.items} platos · ${st.dbCounts.options} opciones`);
console.log(`Carta del sitio (CATS): ${st.counts.categories} categorías · ${st.counts.items} platos · ${st.counts.options} opciones`);

if (st.inSync) {
  console.log("En sincronía: la carta publicada coincide con el sitio.");
} else {
  console.log("Hay diferencias:\n" + reportText(st));
}

if (onlyCheck) process.exit(st.inSync ? 0 : 1);

if (st.inSync && !force) {
  console.log("Nada que publicar (usa --force para reemplazar igual).");
  process.exit(0);
}

const res = await publishMenu({ force });
if (!res.ok) {
  console.error(`No se pudo publicar: ${res.error}${res.message ? " — " + res.message : ""}`);
  process.exit(1);
}
console.log(`Publicada (${res.via || res.source}): ${res.counts.categories} categorías · ${res.counts.items} platos · ${res.counts.options} opciones${res.changed ? "" : " (ya estaba al día)"}`);
process.exit(0);
