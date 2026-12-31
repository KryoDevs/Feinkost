#!/usr/bin/env node
/**
 * Genera el SQL para sembrar/actualizar el menú de Postgres desde CATS (app.js).
 *   node scripts/sync-menu.mjs > seed.sql
 * Luego se pega en Supabase → SQL Editor (o vía MCP execute_query).
 * Es idempotente: upsert por clave y borra lo que ya no está.
 */
import { CATS } from "../app.js";

const esc = s => String(s ?? "").replaceAll("'", "''");
const q = s => (s == null ? "null" : `'${esc(s)}'`);

const out = [
  "-- Feinkost: sincronizar menú (idempotente). Pegar en Supabase → SQL Editor.",
  "begin;",
  "delete from public.menu_options;",
  "delete from public.menu_items;",
  "delete from public.menu_categories;",
];
CATS.forEach((c, ci) => {
  out.push(`insert into public.menu_categories(key, name, position) values (${q(c.k)}, ${q(c.n)}, ${ci});`);
  c.items.forEach((it, ii) => {
    const bMin = it.build ? Number(it.build.min) : "null";
    const bMax = it.build ? Number(it.build.max) : "null";
    out.push(`insert into public.menu_items(id, category_key, name, description, price, img, featured, available, position, build_min, build_max) values (${q(it.id)}, ${q(c.k)}, ${q(it.n)}, ${q(it.d || "")}, ${Number(it.p)}, ${q(it.img || null)}, ${!it.featured ? "false" : "true"}, ${it.available === false ? "false" : "true"}, ${ii}, ${bMin}, ${bMax});`);
    (it.variants || []).forEach((v, vi) =>
      out.push(`insert into public.menu_options(id, item_id, kind, name, price, position) values (${q(v.id)}, ${q(it.id)}, 'variant', ${q(v.n)}, ${Number(v.p || 0)}, ${vi});`));
    (it.extras || []).forEach((e, ei) =>
      out.push(`insert into public.menu_options(id, item_id, kind, name, price, position) values (${q(e.id)}, ${q(it.id)}, 'extra', ${q(e.n)}, ${Number(e.p || 0)}, ${ei});`));
  });
});
out.push("commit;");
out.push("select (select count(*) from public.menu_categories) as categorias, (select count(*) from public.menu_items) as platos, (select count(*) from public.menu_options) as opciones;");
console.log(out.join("\n"));
