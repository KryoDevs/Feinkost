/**
 * POST /api/orders — crea un pedido validado y con precios recalculados en el
 * servidor. El cliente solo manda referencias (clave de línea + cantidad).
 *
 * Seguridad:
 *  - Validación estricta (server/validate.js) contra el catálogo real.
 *  - Rate limit por IP (hash) en ventana de 10 min (tabla rate_limits).
 *  - Idempotencia atómica: si llega el mismo clientToken, la RPC devuelve
 *    el pedido existente (índice único parcial + ON CONFLICT, sin carreras).
 *  - El id del pedido es un UUID (capability) para consultar su estado.
 *  - El precio total NUNCA se acepta del cliente.
 */
import { validateOrder } from "../server/validate.js";
import { pgRpc, supaConfigured } from "../server/supabase.js";
import { jsonResponse, readJson } from "../server/http.js";
import { rateLimit } from "../server/ratelimit.js";
import { loadCatalog } from "./menu.js";

export const config = { runtime: "nodejs" };

const RATE = { max: 20, windowMs: 10 * 60 * 1000 };

export async function fetch(request) {
  if (request.method !== "POST") {
    return jsonResponse(405, { error: "method_not_allowed", message: "Usa POST." }, { Allow: "POST" });
  }
  // El limitador va antes de parsear: un cuerpo enorme o basura no gasta CPU
  const limited = await rateLimit(request, RATE);
  if (!limited.ok) {
    return jsonResponse(429,
      { error: "rate_limited", message: "Demasiados pedidos seguidos. Espera unos minutos." },
      { "Retry-After": String(limited.retryAfter || 300) });
  }
  const parsed = await readJson(request);
  if (parsed.tooLarge) {
    return jsonResponse(413, { error: "payload_too_large", message: "El pedido es demasiado grande." });
  }
  if (parsed.invalid) {
    return jsonResponse(400, { error: "invalid_json", message: "El cuerpo no es JSON válido." });
  }
  const body = parsed.value;

  const { cats } = await loadCatalog();
  const result = validateOrder(body, cats);
  if (!result.ok) return jsonResponse(422, { error: result.error, message: result.message });

  const { order } = result;
  if (!supaConfigured()) {
    return jsonResponse(503, { error: "not_configured", message: "El servidor de pedidos no está configurado." });
  }

  try {
    // Idempotencia atómica en la BD: el índice único parcial sobre
    // orders.client_token + INSERT ... ON CONFLICT hacen que dos reintentos
    // simultáneos del mismo carrito devuelvan siempre un único pedido.
    const created = await pgRpc("create_order", {
      p_name: order.name,
      p_notes: order.notes,
      // Array real, NO JSON.stringify: p_items es jsonb y PostgREST guardaría
      // el string como un escalar jsonb (doble codificación → el pedido se
      // queda sin líneas visibles en el panel y en /api/order).
      p_items: order.lines,
      p_total: order.total,
      p_pickup_note: order.pickupNote,
      p_payment_method: order.paymentMethod,
      p_client_token: order.clientToken,
      p_pickup_time: order.pickupTime,
    });
    if (!created || !created.id) throw new Error("create_order sin respuesta");
    if (created.idempotent) {
      return jsonResponse(200, {
        ok: true,
        id: created.id,
        shortCode: created.short_code,
        status: created.status || "pending",
        total: created.total,
        createdAt: created.created_at,
        pickupTime: created.pickup_time || null,
        idempotent: true,
      });
    }
    return jsonResponse(201, {
      ok: true,
      id: created.id,
      shortCode: created.short_code,
      status: "pending",
      total: created.total,
      createdAt: created.created_at,
      pickupTime: order.pickupTime,
      lines: order.lines.length,
    });
  } catch {
    return jsonResponse(500, { error: "order_failed", message: "No pudimos guardar tu pedido. Intenta de nuevo." });
  }
}

// Forma alternativa documentada por Vercel (Web handler con objeto).
export default { fetch };
