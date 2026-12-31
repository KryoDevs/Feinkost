/**
 * GET /api/admin/metrics — métricas de negocio (JSON) o formato Prometheus
 * con ?format=prom. Requiere admin (X-Admin-Token o sesión Supabase Auth).
 */
import { pgGet, supaConfigured } from "../../server/supabase.js";
import { requireAdmin } from "../../server/admin.js";
import { jsonResponse } from "../../server/http.js";

export const config = { runtime: "nodejs" };

export async function buildMetrics() {
  const out = {
    generatedAt: new Date().toISOString(),
    counters: {},
    orders: { total: 0, byStatus: {}, revenueCLP: 0, today: 0, todayRevenueCLP: 0 },
  };
  if (!supaConfigured()) return out;
  const [counters, orders] = await Promise.all([
    pgGet("metrics_counters?select=name,value"),
    pgGet("orders?select=status,total,created_at"),
  ]);
  for (const c of counters || []) out.counters[c.name] = Number(c.value);
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  for (const o of orders || []) {
    out.orders.total += 1;
    out.orders.byStatus[o.status] = (out.orders.byStatus[o.status] || 0) + 1;
    if (o.status !== "cancelled") out.orders.revenueCLP += Number(o.total) || 0;
    if (new Date(o.created_at) >= startOfDay) {
      out.orders.today += 1;
      if (o.status !== "cancelled") out.orders.todayRevenueCLP += Number(o.total) || 0;
    }
  }
  return out;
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
