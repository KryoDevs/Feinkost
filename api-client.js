/* Cliente de la API de pedidos (navegador). Sin dependencias.
 *
 * - createOrder(): POST /api/orders con {items, name, notes, pickupTime, clientToken}
 *   El servidor valida y recalcula precios; responde {id, shortCode, total}.
 * - getOrder(id): GET /api/order?id=  → estado actual (pending/preparing/...).
 * - sendFeedback(payload): POST /api/feedback → opinión o sugerencia (buzón).
 *
 * Si la API no está (p. ej. abriendo el HTML como archivo o sin red), las
 * funciones devuelven {ok:false, unavailable:true} y app.js sigue con el flujo
 * clásico de WhatsApp.
 */
const API_BASE = "";

const uuidv4 = () => {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
};

export const newClientToken = () => `web_${uuidv4().replace(/-/g, "").slice(0, 24)}`;

async function request(path, opts = {}, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...opts,
      signal: ctrl.signal,
      headers: { Accept: "application/json", ...(opts.headers || {}) },
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null, unavailable: true };
  } finally {
    clearTimeout(t);
  }
}

/**
 * Crea el pedido en el servidor.
 * @param {{items:Array<{key:string,qty:number}>, name?:string, notes?:string, pickupTime?:string, clientToken?:string}} payload
 *   pickupTime: "HH:MM" (24 h) o undefined = lo antes posible.
 */
export async function createOrder(payload) {
  const r = await request("/api/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (r.unavailable) return { ok: false, unavailable: true };
  if (r.ok && r.data && r.data.ok) return { ok: true, ...r.data };
  return {
    ok: false,
    status: r.status,
    error: r.data?.error || "request_failed",
    message: r.data?.message || "No pudimos registrar tu pedido.",
  };
}

/** Consulta el estado de un pedido (id = UUID que devolvió createOrder). */
export async function getOrder(id) {
  const r = await request(`/api/order?id=${encodeURIComponent(id)}`, { method: "GET" }, 6000);
  if (r.unavailable) return { ok: false, unavailable: true };
  if (r.ok && r.data && r.data.ok) return { ok: true, ...r.data };
  return { ok: false, status: r.status, error: r.data?.error || "request_failed" };
}

/** Catálogo desde el servidor (BD). Devuelve null si no está disponible. */
export async function getMenu() {
  const r = await request("/api/menu", { method: "GET" }, 6000);
  if (r.unavailable || !r.ok || !r.data?.ok) return null;
  return r.data;
}

/**
 * Envía una opinión o sugerencia (POST /api/feedback).
 * @param {{kind?:string, message:string, contact?:string, clientToken?:string}} payload
 *   kind: "suggestion" | "praise" | "complaint" | "other"
 */
export async function sendFeedback(payload) {
  const r = await request("/api/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (r.unavailable) return { ok: false, unavailable: true, message: "No hay conexión. Revisa tu internet e intenta de nuevo." };
  if (r.ok && r.data && r.data.ok) return { ok: true, ...r.data };
  return {
    ok: false,
    status: r.status,
    error: r.data?.error || "request_failed",
    message: r.data?.message || "No pudimos enviar tu opinión. Intenta de nuevo.",
  };
}

/** Convierte el carrito en memoria ({clave:cantidad}) al payload de la API. */
export const cartToItems = cart =>
  Object.entries(cart || {})
    .filter(([, q]) => Number.isFinite(q) && q > 0)
    .map(([key, qty]) => ({ key, qty }));
