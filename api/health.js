/**
 * GET /api/health — health check para monitoreo (UptimeRobot, Vercel checks).
 * Verifica configuración y, si está configurada, la conectividad con Postgres.
 * Devuelve 200 si todo está operativo, 503 si algo crítico falla.
 */
import { pgGet, pgRpc, supaConfigured } from "../server/supabase.js";
import { jsonResponse } from "../server/http.js";
import { CATS } from "../app.js";

export const config = { runtime: "nodejs" };

export async function fetch(request) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse(405, { error: "method_not_allowed" });
  }
  const checks = {
    api: "ok",
    db: supaConfigured() ? "unknown" : "not_configured",
    menuSnapshot: CATS.length > 0 ? "ok" : "missing",
    feedback: supaConfigured() ? "unknown" : "not_configured",
    metrics: supaConfigured() ? "unknown" : "not_configured",
  };
  if (supaConfigured()) {
    const started = Date.now();
    // Cada prueba es independiente: un fallo en las métricas no debe hacer
    // creer que la base de datos de pedidos está caída.
    const probe = async fn => {
      try { await fn(); return true; } catch { return false; }
    };
    checks.db = (await probe(() => pgGet("menu_items?select=id&limit=1", { timeoutMs: 2500 }))) ? "ok" : "error";
    checks.feedback = (await probe(() => pgGet("feedback?select=id&limit=1", { timeoutMs: 2500 }))) ? "ok" : "error";
    // La RPC de agregados del panel (get_metrics) debe existir y responder
    checks.metrics = (await probe(() => pgRpc("get_metrics", {}, { timeoutMs: 2500 }))) ? "ok" : "error";
    checks.dbLatencyMs = Date.now() - started;
  }
  const healthy = checks.api === "ok" && checks.menuSnapshot === "ok" && checks.db !== "error";
  return jsonResponse(healthy ? 200 : 503, {
    status: healthy ? "ok" : "degraded",
    service: "feinkost-web",
    version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || "local",
    time: new Date().toISOString(),
    checks,
  });
}

// Forma alternativa documentada por Vercel (Web handler con objeto).
export default { fetch };
