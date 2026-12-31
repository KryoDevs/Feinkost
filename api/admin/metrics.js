/**
 * GET /api/admin/metrics — métricas de negocio (JSON) o formato Prometheus
 * con ?format=prom. Requiere admin (X-Admin-Token o sesión Supabase Auth).
 *
 * Los agregados se calculan en Postgres con la RPC get_metrics(): así la
 * función no trae todas las filas de orders/feedback en cada petición.
 */
import { pgRpc, supaConfigured } from "../../server/supabase.js";
import { requireAdmin } from "../../server/admin.js";
import { jsonResponse } from "../../server/http.js";

export const config = { runtime: "nodejs" };

const emptyMetrics = () => ({
  counters: {},
  orders: { total: 0, byStatus: {}, revenueCLP: 0, today: 0, todayRevenueCLP: 0 },
  feedback: { total: 0, pending: 0, byKind: {} },
});

/** Normaliza la respuesta de get_metrics() con los tipos y valores por defecto. */
export function normalizeMetrics(raw) {
  const out = emptyMetrics();
  if (!raw || typeof raw !== "object") return out;
  const o = raw.orders || {};
  out.orders.total = Number(o.total) || 0;
  out.orders.today = Number(o.today) || 0;
  out.orders.revenueCLP = Number(o.revenueCLP) || 0;
  out.orders.todayRevenueCLP = Number(o.todayRevenueCLP) || 0;
  for (const [k, v] of Object.entries(o.byStatus || {})) out.orders.byStatus[k] = Number(v) || 0;
  const f = raw.feedback || {};
  out.feedback.total = Number(f.total) || 0;
  out.feedback.pending = Number(f.pending) || 0;
  for (const [k, v] of Object.entries(f.byKind || {})) out.feedback.byKind[k] = Number(v) || 0;
  for (const [k, v] of Object.entries(raw.counters || {})) out.counters[k] = Number(v) || 0;
  return out;
}

export async function buildMetrics() {
  const base = { generatedAt: new Date().toISOString(), ...emptyMetrics() };
  if (!supaConfigured()) return base;
  const raw = await pgRpc("get_metrics", {});
  return { ...base, ...normalizeMetrics(raw) };
}

/** Normaliza la respuesta de get_metrics_daily() (serie diaria, top de platos, ticket promedio). */
export function normalizeDaily(raw) {
  const out = { days: 0, timezone: "America/Santiago", daily: [], topItems: [], avgTicketCLP: 0 };
  if (!raw || typeof raw !== "object") return out;
  out.days = Number(raw.days) || 0;
  if (typeof raw.timezone === "string" && raw.timezone) out.timezone = raw.timezone;
  out.avgTicketCLP = Number(raw.avgTicketCLP) || 0;
  if (Array.isArray(raw.daily)) {
    out.daily = raw.daily
      .filter(d => d && typeof d.date === "string")
      .map(d => ({
        date: d.date.slice(0, 10),
        orders: Number(d.orders) || 0,
        revenueCLP: Number(d.revenueCLP) || 0,
        cancelled: Number(d.cancelled) || 0,
      }));
  }
  if (Array.isArray(raw.topItems)) {
    out.topItems = raw.topItems
      .filter(i => i && i.name != null)
      .map(i => ({ name: String(i.name), qty: Number(i.qty) || 0, revenueCLP: Number(i.revenueCLP) || 0 }));
  }
  return out;
}

export async function buildDaily(pDays = 14) {
  const days = Math.min(Math.max(parseInt(pDays, 10) || 14, 1), 90);
  const base = { days, timezone: "America/Santiago", daily: [], topItems: [], avgTicketCLP: 0 };
  if (!supaConfigured()) return base;
  const raw = await pgRpc("get_metrics_daily", { p_days: days });
  const out = normalizeDaily(raw);
  return { ...base, ...out, days: out.days || days };
}

function toPrometheus(m) {
  const lines = [
    "# HELP feinkost_orders_total Pedidos registrados.",
    "# TYPE feinkost_orders_total counter",
    `feinkost_orders_total ${m.orders.total}`,
    "# HELP feinkost_orders_today Pedidos de hoy.",
    "# TYPE feinkost_orders_today gauge",
    `feinkost_orders_today ${m.orders.today}`,
    "# HELP feinkost_revenue_clp Ingresos acumulados en CLP (sin cancelados).",
    "# TYPE feinkost_revenue_clp counter",
    `feinkost_revenue_clp ${m.orders.revenueCLP}`,
    "# HELP feinkost_revenue_today_clp Ingresos de hoy en CLP.",
    "# TYPE feinkost_revenue_today_clp gauge",
    `feinkost_revenue_today_clp ${m.orders.todayRevenueCLP}`,
    "# HELP feinkost_feedback_total Mensajes recibidos en el buzón de opiniones.",
    "# TYPE feinkost_feedback_total counter",
    `feinkost_feedback_total ${m.feedback.total}`,
    "# HELP feinkost_feedback_pending Mensajes del buzón sin atender.",
    "# TYPE feinkost_feedback_pending gauge",
    `feinkost_feedback_pending ${m.feedback.pending}`,
  ];
  for (const [status, n] of Object.entries(m.orders.byStatus)) {
    lines.push(`feinkost_orders_by_status{status="${status}"} ${n}`);
  }
  for (const [name, v] of Object.entries(m.counters)) {
    lines.push(`feinkost_counter{name="${name}"} ${v}`);
  }
  return lines.join("\n") + "\n";
}

export async function fetch(request) {
  if (request.method !== "GET") return jsonResponse(405, { error: "method_not_allowed" });
  const auth = await requireAdmin(request);
  if (!auth.ok) return jsonResponse(401, { error: "unauthorized", message: "Necesitas iniciar sesión de administración." });
  let m;
  try {
    m = await buildMetrics();
  } catch {
    return jsonResponse(500, { error: "metrics_failed" });
  }
  const url = new URL(request.url);
  if (url.searchParams.get("daily")) {
    try {
      const daily = await buildDaily(url.searchParams.get("daily") === "1" ? 14 : url.searchParams.get("daily"));
      return jsonResponse(200, { ok: true, via: auth.via, daily });
    } catch {
      return jsonResponse(500, { error: "metrics_failed" });
    }
  }
  if (url.searchParams.get("format") === "prom") {
    return new Response(toPrometheus(m), {
      status: 200,
      headers: {
        "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  return jsonResponse(200, { ok: true, via: auth.via, ...m });
}

// Forma alternativa documentada por Vercel (Web handler con objeto).
export default { fetch };
