/**
 * GET  /api/admin/menu — lista plana del catálogo (id, nombre, categoría, precio, disponible).
 * POST /api/admin/menu  — marca un plato como agotado o disponible en caliente.
 *                         Body: { "id": "<id del plato>", "available": true|false }
 * Requiere admin (X-Admin-Token o sesión Supabase Auth de un admin_users).
 *
 * El cambio queda en menu_items.available: /api/menu lo sirve en la siguiente
 * carga (cache 60 s) y /api/orders lo valida con el mismo catálogo.
 */
import { pgRpc, supaConfigured } from "../../server/supabase.js";
import { requireAdmin } from "../../server/admin.js";
import { jsonResponse, readJson } from "../../server/http.js";
import { listMenuItems } from "../menu.js";

export const config = { runtime: "nodejs" };

const cleanId = v => (typeof v === "string" ? v.trim() : "");
const VALID_ID = /^[a-z0-9-]{1,40}$/i;

export async function fetch(request) {
  if (request.method !== "GET" && request.method !== "POST") {
    return jsonResponse(405, { error: "method_not_allowed" });
  }
  const auth = await requireAdmin(request);
  if (!auth.ok) return jsonResponse(401, { error: "unauthorized", message: "Necesitas iniciar sesión de administración." });
  if (!supaConfigured()) return jsonResponse(503, { error: "not_configured" });

  if (request.method === "POST") {
    const parsed = await readJson(request, 4096);
    if (parsed.tooLarge) return jsonResponse(413, { error: "payload_too_large" });
    if (parsed.invalid) return jsonResponse(400, { error: "invalid_json" });
    const body = parsed.value;
    const id = cleanId(body && body.id);
    if (!VALID_ID.test(id)) {
      return jsonResponse(400, { error: "invalid_id", message: "Id de plato inválido." });
    }
    // Solo un booleano real cambia el estado: "false", 0 o null no valen
    if (body == null || typeof body.available !== "boolean") {
      return jsonResponse(422, { error: "invalid_available", message: "Indica available: true o false." });
    }
    try {
      const res = await pgRpc("set_menu_availability", { p_id: id, p_available: body.available });
      if (!res || res.ok === false) {
        return jsonResponse(404, { error: "not_found", message: "Ese plato ya no existe en la carta." });
      }
      return jsonResponse(200, { ok: true, id, available: res.available !== false });
    } catch {
      return jsonResponse(500, { error: "update_failed", message: "No pudimos actualizar la disponibilidad." });
    }
  }

  try {
    const { items, source } = await listMenuItems();
    return jsonResponse(200, { ok: true, via: auth.via, source, items });
  } catch {
    return jsonResponse(500, { error: "list_failed" });
  }
}

// Forma alternativa documentada por Vercel (Web handler con objeto).
export default { fetch };
