/**
 * POST /api/order-status — alias de /api/admin/status pensado para
 * automatizaciones simples (curl, bots). Acepta las mismas credenciales que el
 * resto del panel: X-Admin-Token (ORDER_WEBHOOK_TOKEN) o sesión Supabase Auth
 * de un admin_users.
 * Body: { "id": "<uuid>", "status": "confirmed"|"preparing"|"ready"|"delivered"|"cancelled" }
 */
import { pgRpc, supaConfigured } from "../server/supabase.js";
import { isUuid } from "../server/validate.js";
import { jsonResponse, readJson } from "../server/http.js";
import { requireAdmin } from "../server/admin.js";

export const config = { runtime: "nodejs" };

const STATUSES = ["pending", "confirmed", "preparing", "ready", "delivered", "cancelled"];

export async function fetch(request) {
  if (request.method !== "POST") return jsonResponse(405, { error: "method_not_allowed" });
  const auth = await requireAdmin(request);
  if (!auth.ok) {
    return jsonResponse(401, { error: "unauthorized", message: "Token de administración inválido." });
  }
  if (!supaConfigured()) return jsonResponse(503, { error: "not_configured" });

  const parsed = await readJson(request, 4096);
  if (parsed.tooLarge) return jsonResponse(413, { error: "payload_too_large" });
  if (parsed.invalid) return jsonResponse(400, { error: "invalid_json" });
  const body = parsed.value;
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
