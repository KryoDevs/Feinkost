/**
 * Backend en memoria — SOLO para desarrollo local y tests (no se usa en
 * producción). Emula la interfaz de server/supabase.js (pgGet / pgRpc) con las
 * mismas tablas y funciones SQL, para poder recorrer el flujo completo de
 * pedidos sin conectarse a Supabase.
 *
 * Se activa con FEINKOST_MEMORY=1 (scripts/serve.mjs lo hace solo si no hay
 * SUPABASE_URL configurada).
 */
import { CATS } from "../app.js";

export const mem = {
  categories: [],
  items: [],
  options: [],
  orders: [],
  feedback: [],
  rate: new Map(),
  counters: new Map(),
  photos: new Map(), // fotos subidas en desarrollo: name -> { bytes, mime }
};

export function seedMenu() {
  if (mem.categories.length) return;
  CATS.forEach((c, ci) => {
    mem.categories.push({ key: c.k, name: c.n, position: ci, updated_at: new Date().toISOString() });
    c.items.forEach((it, ii) => {
      mem.items.push({
        id: it.id, category_key: c.k, name: it.n, description: it.d || "", price: it.p,
        img: it.img || null, featured: !!it.featured, available: it.available !== false, position: ii,
        build_min: it.build ? it.build.min : null, build_max: it.build ? it.build.max : null,
        updated_at: new Date().toISOString(),
      });
      (it.variants || []).forEach((v, vi) =>
        mem.options.push({ id: v.id, item_id: it.id, kind: "variant", name: v.n, price: v.p || 0, position: vi }));
      (it.extras || []).forEach((e, ei) =>
        mem.options.push({ id: e.id, item_id: it.id, kind: "extra", name: e.n, price: e.p || 0, position: ei }));
    });
  });
}

const parseEq = v => v.replace(/^eq\./, "");
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Emula GET /rest/v1/<tabla>?select=&filtros&order=&limit= */
export function memGet(path) {
  seedMenu();
  const [table, qs = ""] = path.split("?");
  const params = new URLSearchParams(qs);
  let rows;
  switch (table) {
    case "menu_categories": rows = [...mem.categories]; break;
    case "menu_items": rows = [...mem.items]; break;
    case "menu_options": rows = [...mem.options]; break;
    case "orders": rows = [...mem.orders]; break;
    case "feedback": rows = [...mem.feedback]; break;
    case "metrics_counters": rows = [...mem.counters.entries()].map(([name, value]) => ({ name, value })); break;
    default: rows = [];
  }
  for (const [k, v] of params.entries()) {
    if (["select", "order", "limit"].includes(k)) continue;
    if (v.startsWith("eq.")) rows = rows.filter(r => String(r[k]) === parseEq(v));
  }
  const order = params.get("order");
  if (order) {
    const [col, dir] = order.split(".");
    rows.sort((a, b) => cmp(a[col], b[col]) * (dir === "desc" ? -1 : 1));
  }
  const limit = Number(params.get("limit"));
  if (Number.isFinite(limit) && limit > 0) rows = rows.slice(0, limit);
  // "select" se ignora: devolver columnas de más no molesta a los handlers
  return JSON.parse(JSON.stringify(rows));
}

const shortCode = id => id.slice(0, 6).toUpperCase();

/** Las líneas del pedido llegan como array (jsonb). Si por compatibilidad
 *  llega un string JSON (como hacía antes la API), se desenvuelve una vez. */
const normalizeItems = v => {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") {
    try {
      const parsed = JSON.parse(v);
      if (Array.isArray(parsed)) return parsed;
      if (typeof parsed === "string") {
        const again = JSON.parse(parsed);
        if (Array.isArray(again)) return again;
      }
    } catch {}
  }
  return [];
};

/** Día calendario (YYYY-MM-DD) en la zona horaria del negocio (America/Santiago). */
export const chileDay = (d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(d instanceof Date ? d : new Date(d));

/** Fecha de hoy en Chile desplazada n días (para series diarias). */
const shiftDay = (dayStr, delta) => {
  const [y, m, d] = dayStr.split("-").map(Number);
  const base = new Date(Date.UTC(y, m - 1, d));
  base.setUTCDate(base.getUTCDate() + delta);
  return base.toISOString().slice(0, 10);
};

/** Emula public.get_metrics_daily(p_days): serie diaria, top de platos y ticket promedio. */
function memMetricsDaily(pDays = 14) {
  const days = Math.min(Math.max(Number(pDays) || 14, 1), 90);
  const today = chileDay();
  const start = shiftDay(today, -(days - 1));
  const byDay = new Map();
  for (let i = 0; i < days; i++) {
    const day = shiftDay(start, i);
    byDay.set(day, { date: day, orders: 0, revenueCLP: 0, cancelled: 0 });
  }
  const top = new Map();
  let sum = 0, count = 0;
  for (const o of mem.orders) {
    const day = chileDay(o.created_at);
    const row = byDay.get(day);
    if (!row) continue;
    row.orders += 1;
    if (o.status === "cancelled") { row.cancelled += 1; continue; }
    row.revenueCLP += Number(o.total) || 0;
    sum += Number(o.total) || 0;
    count += 1;
    for (const li of normalizeItems(o.items)) {
      const name = li.itemName || li.label || "—";
      const cur = top.get(name) || { name, qty: 0, revenueCLP: 0 };
      cur.qty += Number(li.qty) || 0;
      cur.revenueCLP += Number(li.subtotal) || 0;
      top.set(name, cur);
    }
  }
  return {
    days,
    timezone: "America/Santiago",
    daily: [...byDay.values()],
    topItems: [...top.values()].sort((a, b) => b.qty - a.qty || b.revenueCLP - a.revenueCLP).slice(0, 10),
    avgTicketCLP: count ? Math.round(sum / count) : 0,
  };
}

/** Emula public.get_metrics(): agregados calculados en "SQL" (en memoria). */
function memMetrics() {
  const orders = mem.orders;
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const byStatus = {};
  let revenue = 0, today = 0, todayRevenue = 0;
  for (const o of orders) {
    byStatus[o.status] = (byStatus[o.status] || 0) + 1;
    if (o.status !== "cancelled") {
      revenue += Number(o.total) || 0;
      if (new Date(o.created_at) >= startOfDay) todayRevenue += Number(o.total) || 0;
    }
    if (new Date(o.created_at) >= startOfDay) today += 1;
  }
  const byKind = {};
  let pending = 0;
  for (const f of mem.feedback) {
    byKind[f.kind] = (byKind[f.kind] || 0) + 1;
    if (!f.handled) pending += 1;
  }
  return {
    orders: { total: orders.length, byStatus, revenueCLP: revenue, today, todayRevenueCLP: todayRevenue },
    feedback: { total: mem.feedback.length, pending, byKind },
    counters: Object.fromEntries(mem.counters.entries()),
  };
}

/**
 * Reemplaza el catálogo en memoria con el que se publica (CATS).
 * Misma semántica que la RPC sync_menu_catalog de Postgres.
 */
export function syncCatalog({ categories = [], items = [], options = [] } = {}) {
  mem.categories = categories.map(c => ({
    key: c.key, name: c.name, position: c.position ?? 0,
    updated_at: new Date().toISOString(),
  }));
  mem.items = items.map(i => ({
    id: i.id, category_key: i.category_key, name: i.name,
    description: i.description || "", price: Number(i.price) || 0,
    img: i.img || null, featured: !!i.featured, available: i.available !== false,
    position: i.position ?? 0,
    build_min: i.build_min ?? null, build_max: i.build_max ?? null,
    updated_at: new Date().toISOString(),
  }));
  mem.options = options.map(o => ({
    id: o.id, item_id: o.item_id, kind: o.kind, name: o.name,
    price: Number(o.price) || 0, position: o.position ?? 0,
  }));
  return {
    ok: true, changed: true,
    categories: mem.categories.length, items: mem.items.length, options: mem.options.length,
  };
}

/** Cambia campos escalares de un ítem ya publicado (patch de precio/nombre). */
export function patchItem(id, fields = {}) {
  seedMenu();
  const it = mem.items.find(x => x.id === id);
  if (!it) return { ok: false, error: "not_found" };
  for (const k of ["name", "description", "price", "img", "featured", "available"]) {
    if (k in fields) it[k] = fields[k];
  }
  it.updated_at = new Date().toISOString();
  return { ok: true, id, item: { ...it } };
}

/** Emula las funciones SQL (create_order, update_order_status, bump_*). */
export function memRpc(fn, body = {}) {
  switch (fn) {
    case "bump_rate_limit": {
      const key = `${body.p_bucket}|${body.p_window}`;
      const n = (mem.rate.get(key) || 0) + 1;
      mem.rate.set(key, n);
      return n;
    }
    case "create_order": {
      // Idempotencia atómica (índice único parcial en client_token): si el
      // token ya existe, la RPC devuelve el pedido original sin crear otro.
      const token = body.p_client_token || null;
      if (token) {
        const prev = mem.orders.find(o => o.client_token === token);
        if (prev) {
          return {
            id: prev.id, created_at: prev.created_at, short_code: prev.short_code,
            total: prev.total, status: prev.status, pickup_time: prev.pickup_time,
            idempotent: true,
          };
        }
      }
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const order = {
        id, short_code: shortCode(id), status: "pending",
        name: body.p_name ? String(body.p_name).trim() : null,
        notes: body.p_notes ? String(body.p_notes).trim() : null,
        items: normalizeItems(body.p_items),
        total: body.p_total, currency: "CLP",
        pickup_note: body.p_pickup_note || null,
        payment_method: body.p_payment_method || null,
        client_token: token,
        pickup_time: body.p_pickup_time || null,
        source: "web", created_at: now, updated_at: now,
      };
      mem.orders.push(order);
      mem.counters.set("orders_created", (mem.counters.get("orders_created") || 0) + 1);
      return {
        id, created_at: now, short_code: order.short_code,
        total: order.total, status: order.status, pickup_time: order.pickup_time,
      };
    }
    case "update_order_status": {
      const o = mem.orders.find(x => x.id === body.p_id);
      if (!o) return { ok: false, error: "not_found" };
      o.status = body.p_status;
      o.updated_at = new Date().toISOString();
      mem.counters.set("status_" + body.p_status, (mem.counters.get("status_" + body.p_status) || 0) + 1);
      return { ok: true, id: o.id, status: o.status, updated_at: o.updated_at };
    }
    case "bump_metric": {
      mem.counters.set(body.p_name, (mem.counters.get(body.p_name) || 0) + 1);
      return null;
    }
    case "submit_feedback": {
      const kind = String(body.p_kind || "suggestion");
      if (!["suggestion", "praise", "complaint", "other"].includes(kind)) {
        return { ok: false, error: "invalid_kind" };
      }
      const message = String(body.p_message || "").trim().slice(0, 600);
      if (!message) return { ok: false, error: "empty_message" };
      const token = body.p_client_token || null;
      if (token) {
        const prev = mem.feedback.find(f => f.client_token === token);
        if (prev) return { ok: true, id: prev.id, created_at: prev.created_at, idempotent: true };
      }
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      mem.feedback.push({
        id, kind, message,
        contact: body.p_contact ? String(body.p_contact).trim().slice(0, 80) : null,
        source: "web", client_token: token, handled: false, created_at: now,
      });
      mem.counters.set("feedback_received", (mem.counters.get("feedback_received") || 0) + 1);
      return { ok: true, id, created_at: now };
    }
    case "mark_feedback_handled": {
      const f = mem.feedback.find(x => x.id === body.p_id);
      if (!f) return { ok: false, error: "not_found" };
      f.handled = body.p_handled !== false;
      return { ok: true, id: f.id, handled: f.handled };
    }
    case "get_metrics":
      return memMetrics();
    case "get_metrics_daily":
      return memMetricsDaily(body.p_days);
    case "set_menu_availability": {
      seedMenu();
      const it = mem.items.find(x => x.id === body.p_id);
      if (!it) return { ok: false, error: "not_found" };
      it.available = body.p_available !== false;
      it.updated_at = new Date().toISOString();
      return { ok: true, id: it.id, available: it.available };
    }
    case "sync_menu_catalog": {
      // Misma protección anti-borrado que la RPC de Postgres: si el catálogo
      // nuevo trae menos de la mitad de platos que el actual, se niega salvo
      // p_force = true.
      seedMenu();
      const incoming = Array.isArray(body.p_items) ? body.p_items : [];
      if (mem.items.length > 0 && body.p_force !== true && incoming.length * 2 < mem.items.length) {
        return {
          ok: false, error: "would_shrink",
          message: `El catálogo nuevo tiene ${incoming.length} platos y la carta actual ${mem.items.length}; usa force si es intencional.`,
        };
      }
      return syncCatalog({
        categories: body.p_categories || [],
        items: incoming,
        options: body.p_options || [],
      });
    }
    case "prune_rate_limits":
      return null;
    default:
      throw new Error(`RPC no soportada en memoria: ${fn}`);
  }
}

/** Reinicia el estado (tests) */
export function memReset() {
  mem.categories = []; mem.items = []; mem.options = []; mem.orders = []; mem.feedback = [];
  mem.rate.clear(); mem.counters.clear(); mem.photos.clear();
}

/** Guarda una foto subida en modo memoria (la sirve GET /api/photo). */
export function memPutPhoto(name, bytes, mime) {
  mem.photos.set(name, { bytes, mime });
  return `/api/photo?name=${name}`;
}

/** Lee una foto subida en modo memoria: { bytes, mime } o null. */
export function memGetPhoto(name) {
  return mem.photos.get(name) || null;
}
