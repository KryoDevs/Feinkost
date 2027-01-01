/**
 * Publicador de la carta: CATS (app.js) → tablas menu_* de Supabase.
 *
 * Problema que resuelve: el navegador lee la carta de /api/menu, que sale de
 * la BD. Antes, tras editar CATS había que generar SQL con scripts/sync-menu.mjs
 * y pegarlo a mano en Supabase; si se olvidaba, el sitio seguía sirviendo la
 * carta vieja (o peor: código nuevo con datos viejos). Ahora la publicación es
 * una sola operación, verificable y expuesta en el panel del local:
 *
 *   GET  /api/admin/menu?check=1   → ¿coincide la BD con CATS? (drift)
 *   POST /api/admin/menu { action:"sync" }  → publica CATS en la BD
 *
 * La escritura usa la RPC transaccional `sync_menu_catalog` (todo o nada).
 * Si la RPC aún no está aplicada en la BD, cae al reemplazo por PostgREST.
 */
import { CATS } from "../app.js";
import { pgGet, pgRpc, pgInsert, pgDelete, supaConfigured, memoryMode } from "./supabase.js";
import { syncCatalog, memGet } from "./memory.js";
import { rowsToCatalog } from "./menu-editor.js";

/* RPC transaccional (supabase/migrations/..._sync_menu_catalog.sql). */
export const SYNC_RPC = "sync_menu_catalog";

/** CATS → filas de menu_categories / menu_items / menu_options. */
export function catalogPayload(cats = CATS) {
  const categories = [], items = [], options = [];
  cats.forEach((c, ci) => {
    categories.push({ key: c.k, name: c.n, position: ci });
    (c.items || []).forEach((it, ii) => {
      items.push({
        id: it.id, category_key: c.k, name: it.n, description: it.d || "",
        price: Number(it.p) || 0, img: it.img || null,
        featured: it.featured === true, available: it.available !== false,
        position: ii,
        build_min: it.build ? Number(it.build.min) : null,
        build_max: it.build ? Number(it.build.max) : null,
      });
      (it.variants || []).forEach((v, vi) => options.push({
        id: v.id, item_id: it.id, kind: "variant", name: v.n,
        price: Number(v.p) || 0, position: vi,
      }));
      (it.extras || []).forEach((e, ei) => options.push({
        id: e.id, item_id: it.id, kind: "extra", name: e.n,
        price: Number(e.p) || 0, position: ei,
      }));
    });
  });
  return { categories, items, options };
}

const normCat = c => [c.key, c.name, c.position];
const normItem = i => [
  i.id, i.category_key, i.name, i.description || "", Number(i.price) || 0,
  i.img || null, !!i.featured, i.available !== false, i.position ?? 0,
  i.build_min ?? null, i.build_max ?? null,
];
const normOpt = o => [o.item_id, o.id, o.kind, o.name, Number(o.price) || 0, o.position ?? 0];
/* menu_options tiene PK (item_id, id): el id solo no identifica una fila. */
const optKey = o => `${o.item_id}::${o.id}`;

/**
 * Compara la BD con el catálogo publicado. Devuelve un informe de deriva:
 * { matches, missing, extra, changed } con listas por tabla.
 * `missing` = está en CATS y falta en la BD; `extra` = sobra en la BD;
 * `changed` = mismo id pero distintos campos.
 */
export function diffCatalog(db, payload) {
  const byKey = (rows, keyOf) => new Map((rows || []).map(r => [keyOf(r), r]));
  const report = { matches: true, categories: { missing: [], extra: [], changed: [] }, items: { missing: [], extra: [], changed: [] }, options: { missing: [], extra: [], changed: [] } };

  const cmp = (name, keyOf, expRows, dbRows, norm) => {
    const dbMap = byKey(dbRows, keyOf);
    const expIds = new Set();
    for (const e of expRows) {
      const k = keyOf(e);
      expIds.add(k);
      const d = dbMap.get(k);
      if (!d) report[name].missing.push(k);
      else if (JSON.stringify(norm(d)) !== JSON.stringify(norm(e))) report[name].changed.push(k);
    }
    for (const d of dbRows || []) if (!expIds.has(keyOf(d))) report[name].extra.push(keyOf(d));
    if (report[name].missing.length || report[name].extra.length || report[name].changed.length) report.matches = false;
  };

  cmp("categories", c => c.key, payload.categories, db.categories, normCat);
  cmp("items", i => i.id, payload.items, db.items, normItem);
  cmp("options", optKey, payload.options, db.options, normOpt);
  return report;
}

/** Lee las tres tablas del menú de la BD (o null si no se pudo). */
async function readDbMenu() {
  try {
    const [categories, items, options] = await Promise.all([
      pgGet("menu_categories?select=*&order=position.asc"),
      pgGet("menu_items?select=*&order=position.asc"),
      pgGet("menu_options?select=*&order=position.asc"),
    ]);
    return {
      categories: Array.isArray(categories) ? categories : [],
      items: Array.isArray(items) ? items : [],
      options: Array.isArray(options) ? options : [],
    };
  } catch {
    return null;
  }
}

/** Estado de la carta publicada frente a CATS (para el panel y el smoke). */
export async function menuStatus() {
  const payload = catalogPayload();
  const counts = { categories: payload.categories.length, items: payload.items.length, options: payload.options.length };
  if (memoryMode()) {
    const db = {
      categories: memGet("menu_categories?select=*&order=position.asc"),
      items: memGet("menu_items?select=*&order=position.asc"),
      options: memGet("menu_options?select=*&order=position.asc"),
    };
    // La disponibilidad en caliente (agotados del panel) no es «deriva»:
    // se compara lo que se publicaría, que ya respeta esos agotados.
    const report = diffCatalog(db, keepAvailability(payload, db.items));
    return {
      ok: true, source: "memory", counts, inSync: report.matches, drift: report,
      dbCounts: { categories: db.categories.length, items: db.items.length, options: db.options.length },
    };
  }
  if (!supaConfigured()) return { ok: false, source: "none", counts, error: "not_configured" };
  const db = await readDbMenu();
  if (!db) return { ok: false, source: "db", counts, error: "db_unreachable" };
  const report = diffCatalog(db, keepAvailability(payload, db.items));
  return {
    ok: true, source: "db", counts, inSync: report.matches, drift: report,
    dbCounts: { categories: db.categories.length, items: db.items.length, options: db.options.length },
  };
}

/**
 * Conserva el estado operativo de disponibilidad: si el local marcó un plato
 * como agotado en el panel, publicar la carta (que sale de CATS con todo
 * disponible) no debe volver a habilitarlo. CATS solo puede *añadir* un
 * `available:false` explícito (decisión de carta); nunca quitar uno de la BD.
 */
export function keepAvailability(payload, dbItems) {
  if (!Array.isArray(dbItems) || !dbItems.length) return payload;
  const off = new Map(dbItems.map(i => [i.id, i.available === false]));
  return {
    ...payload,
    items: payload.items.map(i => (off.get(i.id) === true ? { ...i, available: false } : i)),
  };
}

/**
 * Publica un catálogo ya armado (filas de menu_*) en la BD. Lo usa el editor
 * de la carta del panel (`POST /api/admin/menu {action:"save"}`) y el
 * publicador de CATS. A diferencia de `publishMenu`, respeta la disponibilidad
 * tal cual viene en `payload` (el editor manda la carta completa).
 *
 * Devuelve { ok, changed, counts, via } o { ok:false, error, message }.
 */
export async function publishCatalog(payload, { force = false } = {}) {
  const counts = {
    categories: payload.categories.length,
    items: payload.items.length,
    options: payload.options.length,
  };
  if (memoryMode()) {
    const db = {
      categories: memGet("menu_categories?select=*&order=position.asc"),
      items: memGet("menu_items?select=*&order=position.asc"),
      options: memGet("menu_options?select=*&order=position.asc"),
    };
    if (!force && diffCatalog(db, payload).matches) {
      return { ok: true, source: "memory", counts, changed: false, inSync: true };
    }
    const res = await pgRpc(SYNC_RPC, {
      p_categories: payload.categories,
      p_items: payload.items,
      p_options: payload.options,
      p_force: force === true,
    });
    if (res && res.ok === false) {
      return { ok: false, source: "memory", counts, error: res.error || "sync_failed", message: res.message || null };
    }
    return { ok: true, source: "memory", counts, changed: true, via: "rpc", dbCounts: res?.counts || counts };
  }
  if (!supaConfigured()) return { ok: false, source: "none", counts, error: "not_configured" };

  const db = await readDbMenu();
  if (!force && db && diffCatalog(db, payload).matches) {
    return { ok: true, source: "db", counts, changed: false, inSync: true };
  }

  try {
    const res = await pgRpc(SYNC_RPC, {
      p_categories: payload.categories,
      p_items: payload.items,
      p_options: payload.options,
      p_force: force === true,
    });
    if (res && res.ok !== false) {
      return { ok: true, source: "db", counts, changed: true, via: "rpc", dbCounts: res?.counts || counts };
    }
    if (res && res.error) return { ok: false, source: "db", counts, error: res.error, message: res.message || null };
  } catch (e) {
    const msg = String((e && e.message) || "");
    if (!/does not exist|PGRST202|schema cache|404/i.test(msg)) {
      return { ok: false, source: "db", counts, error: "rpc_failed", message: msg.slice(0, 200) };
    }
  }

  // Sin la RPC (migración pendiente): reemplazo por PostgREST, sin transacción
  try {
    await pgDelete("menu_options?id=neq.__none__");
    await pgDelete("menu_items?id=neq.__none__");
    await pgDelete("menu_categories?key=neq.__none__");
    await pgInsert("menu_categories", payload.categories);
    if (payload.items.length) await pgInsert("menu_items", payload.items);
    if (payload.options.length) await pgInsert("menu_options", payload.options);
    return { ok: true, source: "db", counts, changed: true, via: "rest" };
  } catch (e) {
    return { ok: false, source: "db", counts, error: "rest_failed", message: String((e && e.message) || "").slice(0, 200) };
  }
}

/** Lee la carta publicada como catálogo editable (filas de la BD → panel). */
export async function readPublishedCatalog() {
  const read = memoryMode()
    ? {
        categories: memGet("menu_categories?select=*&order=position.asc"),
        items: memGet("menu_items?select=*&order=position.asc"),
        options: memGet("menu_options?select=*&order=position.asc"),
      }
    : await readDbMenu();
  if (!read) return { ok: false, source: memoryMode() ? "memory" : "db", error: "db_unreachable" };
  return {
    ok: true,
    source: memoryMode() ? "memory" : "db",
    rows: read,
    catalog: rowsToCatalog(read),
  };
}

/** Publica CATS en la BD. `force` reemplaza aunque ya coincida. */
export async function publishMenu({ force = false } = {}) {
  let payload = catalogPayload();
  let counts = { categories: payload.categories.length, items: payload.items.length, options: payload.options.length };

  if (memoryMode()) {
    const db = {
      categories: memGet("menu_categories?select=*&order=position.asc"),
      items: memGet("menu_items?select=*&order=position.asc"),
      options: memGet("menu_options?select=*&order=position.asc"),
    };
    payload = keepAvailability(payload, db.items);
    if (!force && diffCatalog(db, payload).matches) {
      return { ok: true, source: "memory", counts, changed: false, inSync: true };
    }
    const res = syncCatalog(payload);
    return { ok: true, source: "memory", counts, changed: res.changed !== false };
  }
  if (!supaConfigured()) return { ok: false, source: "none", counts, error: "not_configured" };

  const db = await readDbMenu();
  if (db) payload = keepAvailability(payload, db.items);

  // Comparar contra la BD tal como es (incluida la disponibilidad en caliente)
  if (!force && db && diffCatalog(db, payload).matches) {
    return { ok: true, source: "db", counts, changed: false, inSync: true };
  }

  // 1) Camino preferido: RPC transaccional (todo o nada)
  try {
    const res = await pgRpc(SYNC_RPC, {
      p_categories: payload.categories,
      p_items: payload.items,
      p_options: payload.options,
      p_force: force === true,
    });
    if (res && res.ok !== false) {
      return { ok: true, source: "db", counts, changed: true, via: "rpc", dbCounts: res.counts || counts };
    }
    if (res && res.error) {
      return { ok: false, source: "db", counts, error: res.error, message: res.message || null };
    }
  } catch (e) {
    const msg = String((e && e.message) || "");
    // Solo si la función no existe (migración pendiente) probamos la vía REST.
    if (!/does not exist|PGRST202|schema cache|404/i.test(msg)) {
      return { ok: false, source: "db", counts, error: "rpc_failed", message: msg.slice(0, 200) };
    }
  }

  // 2) Vía alternativa: reemplazo por PostgREST (sin transacción)
  try {
    // PostgREST exige un filtro en DELETE: neq con un valor imposible borra todo.
    await pgDelete("menu_options?id=neq.__none__");
    await pgDelete("menu_items?id=neq.__none__");
    await pgDelete("menu_categories?key=neq.__none__");
    await pgInsert("menu_categories", payload.categories);
    if (payload.items.length) await pgInsert("menu_items", payload.items);
    if (payload.options.length) await pgInsert("menu_options", payload.options);
    return { ok: true, source: "db", counts, changed: true, via: "rest" };
  } catch (e) {
    return { ok: false, source: "db", counts, error: "rest_failed", message: String((e && e.message) || "").slice(0, 200) };
  }
}
