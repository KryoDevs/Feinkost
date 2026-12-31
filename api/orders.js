/**
 * POST /api/orders — crea un pedido validado y con precios recalculados en el
 * servidor. El cliente solo manda referencias (clave de línea + cantidad).
 *
 * Seguridad:
 *  - Validación estricta (server/validate.js) contra el catálogo real.
 *  - Rate limit por IP (hash) en ventana de 10 min (tabla rate_limits).
 *  - Idempotencia: si llega el mismo clientToken, devuelve el pedido existente.
 *  - El id del pedido es un UUID (capability) para consultar su estado.
 *  - El precio total NUNCA se acepta del cliente.
 */
import { validateOrder } from "../server/validate.js";
import { pgGet, pgRpc, supaConfigured } from "../server/supabase.js";
import { jsonResponse } from "../server/http.js";
import { loadCatalog } from "./menu.js";

export const config = { runtime: "nodejs" };

const RATE = { max: 20, windowMs: 10 * 60 * 1000 };

async function hashIp(request) {
  const fwd = request.headers.get("x-forwarded-for") || request.headers.get("x-real-vercel-forwarded-for") || "";
  const ip = fwd.split(",")[0].trim() || "unknown";
  const salt = process.env.RATE_LIMIT_SALT || "feinkost-rate";
  const data = new TextEncoder().encode(`${salt}:${ip}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function rateLimit(request) {
  if (!supaConfigured()) return { ok: true };
  try {
    const bucket = await hashIp(request);
    const windowStart = new Date(Math.floor(Date.now() / RATE.windowMs) * RATE.windowMs).toISOString();
    const count = await pgRpc("bump_rate_limit", { p_bucket: bucket, p_window: windowStart });
    if (Number(count) > RATE.max) {
      const retry = Math.ceil((RATE.windowMs - (Date.now() % RATE.windowMs)) / 1000);
      return { ok: false, retryAfter: retry };
    }
    return { ok: true };
  } catch {
    return { ok: true }; // si el limitador falla, no se tumban los pedidos
  }
}

export async function fetch(request) {
  if (request.method !== "POST") {
    return jsonResponse(405, { error: "method_not_allowed", message: "Usa POST." }, { Allow: "POST" });
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(400, { error: "invalid_json", message: "El cuerpo no es JSON válido." });
  }

  const limited = await rateLimit(request);
  if (!limited.ok) {
    return jsonResponse(429,
      { error: "rate_limited", message: "Demasiados pedidos seguidos. Espera unos minutos." },
      { "Retry-After": String(limited.retryAfter || 300) });
  }

  const { cats } = await loadCatalog();
  const result = validateOrder(body, cats);
  if (!result.ok) return jsonResponse(422, { error: result.error, message: result.message });

  const { order } = result;
  if (!supaConfigured()) {
    return jsonResponse(503, { error: "not_configured", message: "El servidor de pedidos no está configurado." });
  }

  // Idempotencia: mismo clientToken → mismo pedido (reintentos de red del cliente)
  if (order.clientToken) {
    try {
      const existing = await pgGet(
        `orders?select=id,short_code,status,total,created_at,pickup_time&client_token=eq.${encodeURIComponent(order.clientToken)}&limit=1`
      );
      if (existing && existing.length) {
        const o = existing[0];
        return jsonResponse(200, {
          ok: true, id: o.id, shortCode: o.short_code, status: o.status,
          total: o.total, createdAt: o.created_at, pickupTime: o.pickup_time || null, idempotent: true,
        });
      }
    } catch { /* sigue con la creación */ }
  }

  try {
    const created = await pgRpc("create_order", {
      p_name: order.name,
      p_notes: order.notes,
      p_items: JSON.stringify(order.lines),
      p_total: order.total,
      p_pickup_note: (body && typeof body.pickupNote === "string" ? body.pickupNote.slice(0, 120) : null),
      p_payment_method: (body && typeof body.paymentMethod === "string" ? body.paymentMethod.slice(0, 80) : null),
      p_client_token: order.clientToken,
      p_pickup_time: order.pickupTime,
    });
    if (!created || !created.id) throw new Error("create_order sin respuesta");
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
