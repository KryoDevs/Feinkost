/**
 * GET /api/order?id=<uuid> — estado de un pedido (id = capability no adivinable).
 * Devuelve solo lo necesario para mostrar el seguimiento: código corto,
 * estado, total, líneas y fechas. No expone nombre/notas/token.
 */
import { pgGet, supaConfigured } from "../server/supabase.js";
import { isUuid } from "../server/validate.js";
import { jsonResponse } from "../server/http.js";

export const config = { runtime: "nodejs" };

export async function fetch(request) {
  if (request.method !== "GET") return jsonResponse(405, { error: "method_not_allowed" });
  const url = new URL(request.url);
  const id = url.searchParams.get("id") || "";
  if (!isUuid(id)) return jsonResponse(400, { error: "invalid_id", message: "El código de pedido no es válido." });
  if (!supaConfigured()) return jsonResponse(503, { error: "not_configured" });

  try {
    const rows = await pgGet(
      `orders?select=id,short_code,status,total,currency,items,created_at,updated_at,pickup_time&id=eq.${id}&limit=1`
    );
    const o = rows && rows[0];
    if (!o) return jsonResponse(404, { error: "not_found", message: "No encontramos ese pedido." });
    return jsonResponse(200, {
      ok: true,
      id: o.id,
      shortCode: o.short_code,
      status: o.status,
      total: o.total,
      currency: o.currency,
      createdAt: o.created_at,
      updatedAt: o.updated_at,
      pickupTime: o.pickup_time || null,
      lines: Array.isArray(o.items) ? o.items.map(l => ({ label: l.label, qty: l.qty, subtotal: l.subtotal })) : [],
    });
  } catch {
    return jsonResponse(500, { error: "lookup_failed", message: "No pudimos consultar tu pedido." });
  }
}

// Forma alternativa documentada por Vercel (Web handler con objeto).
export default { fetch };
