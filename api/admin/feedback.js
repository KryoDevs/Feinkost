/**
 * GET  /api/admin/feedback?limit= — últimos mensajes del buzón de opiniones.
 * POST /api/admin/feedback       — marca un mensaje como atendido ({id, handled}).
 * Requiere admin (X-Admin-Token o sesión Supabase Auth de un admin_users).
 */
import { pgGet, pgRpc, supaConfigured } from "../../server/supabase.js";
import { requireAdmin } from "../../server/admin.js";
import { jsonResponse, readJson } from "../../server/http.js";
import { isUuid } from "../../server/validate.js";

export const config = { runtime: "nodejs" };

const mapFeedback = f => ({
  id: f.id,
  kind: f.kind,
  message: f.message,
  contact: f.contact || null,
  handled: !!f.handled,
  createdAt: f.created_at,
});

export async function fetch(request) {
  if (request.method !== "GET" && request.method !== "POST") return jsonResponse(405, { error: "method_not_allowed" });
  const auth = await requireAdmin(request);
  if (!auth.ok) return jsonResponse(401, { error: "unauthorized", message: "Necesitas iniciar sesión de administración." });
  if (!supaConfigured()) return jsonResponse(503, { error: "not_configured" });

  if (request.method === "POST") {
    const parsed = await readJson(request, 4096);
    if (parsed.tooLarge) return jsonResponse(413, { error: "payload_too_large" });
    if (parsed.invalid) return jsonResponse(400, { error: "invalid_json" });
    const body = parsed.value;
    const id = body && body.id;
    // Solo un booleano real marca el mensaje: "false", 0 o null no deben darlo por atendido
    if (body == null || typeof body.handled !== "boolean") {
      return jsonResponse(422, { error: "invalid_handled", message: "Indica handled: true o false." });
    }
    const handled = body.handled;
    if (!isUuid(id)) return jsonResponse(400, { error: "invalid_id", message: "Falta o es inválido el id del mensaje." });
    try {
      const res = await pgRpc("mark_feedback_handled", { p_id: id, p_handled: handled });
      if (res && res.ok === false) return jsonResponse(404, { error: "not_found", message: "Ese mensaje ya no existe." });
      return jsonResponse(200, { ok: true, id, handled });
    } catch {
      return jsonResponse(500, { error: "update_failed" });
    }
  }

  const url = new URL(request.url);
  const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "30", 10) || 30, 1), 100);
  try {
    const rows = await pgGet(`feedback?select=id,kind,message,contact,handled,created_at&order=created_at.desc&limit=${limit}`);
    return jsonResponse(200, { ok: true, via: auth.via, feedback: (rows || []).map(mapFeedback) });
  } catch {
    return jsonResponse(500, { error: "list_failed" });
  }
}

// Forma alternativa documentada por Vercel (Web handler con objeto).
export default { fetch };
