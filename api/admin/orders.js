/**
 * GET /api/admin/orders?status=&limit= — pedidos recientes para el local.
 * Requiere admin (X-Admin-Token o sesión Supabase Auth de un admin_users).
 */
import { pgGet, supaConfigured } from "../../server/supabase.js";
import { requireAdmin } from "../../server/admin.js";
import { toItemsArray } from "../../server/validate.js";
import { jsonResponse } from "../../server/http.js";

export const config = { runtime: "nodejs" };

const STATUSES = ["pending", "confirmed", "preparing", "ready", "delivered", "cancelled"];

export async function fetch(request) {
  if (request.method !== "GET") return jsonResponse(405, { error: "method_not_allowed" });
  const auth = await requireAdmin(request);
  if (!auth.ok) return jsonResponse(401, { error: "unauthorized", message: "Necesitas iniciar sesión de administración." });
  if (!supaConfigured()) return jsonResponse(503, { error: "not_configured" });

  const url = new URL(request.url);
  const status = url.searchParams.get("status") || "";
  const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "30", 10) || 30, 1), 100);
  if (status && !STATUSES.includes(status)) {
    return jsonResponse(422, { error: "invalid_status", message: `Estados válidos: ${STATUSES.join(", ")}.` });
  }
  try {
    const filter = status ? `&status=eq.${status}` : "";
    const rows = await pgGet(
      `orders?select=id,short_code,status,name,notes,items,total,pickup_time,payment_method,created_at,updated_at${filter}&order=created_at.desc&limit=${limit}`
    );
    return jsonResponse(200, {
      ok: true,
      via: auth.via,
      orders: (rows || []).map(o => ({
        id: o.id,
        shortCode: o.short_code,
        status: o.status,
        name: o.name,
        notes: o.notes,
        items: toItemsArray(o.items).map(l => ({ label: l.label, qty: l.qty, subtotal: l.subtotal })),
        total: o.total,
        pickupTime: o.pickup_time || null,
        paymentMethod: o.payment_method || null,
        createdAt: o.created_at,
        updatedAt: o.updated_at,
      })),
    });
  } catch {
    return jsonResponse(500, { error: "list_failed" });
  }
}

// Forma alternativa documentada por Vercel (Web handler con objeto).
export default { fetch };
