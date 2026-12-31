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
};

function seedMenu() {
  if (mem.categories.length) return;
  CATS.forEach((c, ci) => {
    mem.categories.push({ key: c.k, name: c.n, position: ci, updated_at: new Date().toISOString() });
    c.items.forEach((it, ii) => {
      mem.items.push({
        id: it.id, category_key: c.k, name: it.n, description: it.d || "", price: it.p,
        img: it.img || null, featured: !!it.featured, available: it.available !== false, position: ii,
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
        items: typeof body.p_items === "string" ? JSON.parse(body.p_items) : (body.p_items || []),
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
    case "prune_rate_limits":
      return null;
    default:
      throw new Error(`RPC no soportada en memoria: ${fn}`);
  }
}

/** Reinicia el estado (tests) */
export function memReset() {
  mem.categories = []; mem.items = []; mem.options = []; mem.orders = []; mem.feedback = [];
  mem.rate.clear(); mem.counters.clear();
}
