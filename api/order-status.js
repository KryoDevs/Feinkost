/**
 * POST /api/order-status — actualiza el estado de un pedido con el token de
 * administración (X-Admin-Token = ORDER_WEBHOOK_TOKEN). Es un alias de
 * /api/admin/status pensado para automatizaciones simples (curl, bots).
 * Body: { "id": "<uuid>", "status": "confirmed"|"preparing"|"ready"|"delivered"|"cancelled" }
 */
import { pgRpc, supaConfigured } from "../server/supabase.js";
import { isUuid } from "../server/validate.js";
import { jsonResponse } from "../server/http.js";
import { timingSafeEqual } from "../server/admin.js";

export const config = { runtime: "nodejs" };

const STATUSES = ["pending", "confirmed", "preparing", "ready", "delivered", "cancelled"];

export async function fetch(request) {
  if (request.method !== "POST") return jsonResponse(405, { error: "method_not_allowed" });
  const expected = process.env.ORDER_WEBHOOK_TOKEN || "";
  const given = request.headers.get("x-admin-token") || "";
  if (!expected || !given || !timingSafeEqual(given, expected)) {
    return jsonResponse(401, { error: "unauthorized", message: "Token de administración inválido." });
  }
  if (!supaConfigured()) return jsonResponse(503, { error: "not_configured" });

  let body;
  try { body = await request.json(); } catch { return jsonResponse(400, { error: "invalid_json" }); }
  const id = body && body.id;
  const status = body && body.status;
  if (!isUuid(id)) return jsonResponse(400, { error: "invalid_id", message: "Falta o es inválido el id del pedido." });
  if (!STATUSES.includes(status)) {
    return jsonResponse(422, { error: "invalid_status", message: `Estados válidos: ${STATUSES.join(", ")}.` });
  }
  try {
    const res = await pgRpc("update_order_status", { p_id: id, p_status: status });
    if (!res || res.ok === false) return jsonResponse(404, { error: "not_found", message: "No existe ese pedido." });
    return jsonResponse(200, { ok: true, id, status: res.status, updatedAt: res.updated_at });
  } catch {
    return jsonResponse(500, { error: "update_failed", message: "No pudimos actualizar el estado." });
  }
}

// Forma alternativa documentada por Vercel (Web handler con objeto).
export default { fetch };
