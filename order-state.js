/* Seguimiento del último pedido: persistencia y helpers puros (sin DOM).
 *
 * El pedido registrado se guarda en localStorage con caducidad para que el
 * cliente conserve su código (#XXXXXX) y su estado si recarga la página, cierra
 * la pestaña o vuelve más tarde. Se borra al vaciar el carrito o cuando expira.
 *
 * Lo usan app.js (portada) y admin.js (impresión de comanda, que abre
 * index.html?order=<uuid>). Funciones puras → tests en tests/app.test.mjs.
 */

export const STORE_LAST_ORDER = "feinkost.order.v1";

/** 24 h: pasado ese tiempo el pedido ya no se sigue (y el id caduca en la UI). */
export const ORDER_TTL_MS = 24 * 60 * 60 * 1000;

/** ¿Es un UUID v4 (id de pedido = capability)? */
export const isOrderId = v =>
  typeof v === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);

/**
 * Valida y normaliza un pedido guardado. Devuelve null si no sirve:
 * falta id, no es UUID, expiró o está más allá de su propio TTL.
 */
export function parseStoredOrder(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object") return null;
  if (!isOrderId(raw.id)) return null;
  const createdAt = typeof raw.createdAt === "string" ? raw.createdAt : null;
  const savedAt = Number.isFinite(Number(raw.savedAt)) ? Number(raw.savedAt) : 0;
  if (!savedAt) return null;
  const ttl = Number.isFinite(Number(raw.ttl)) && Number(raw.ttl) > 0 ? Number(raw.ttl) : ORDER_TTL_MS;
  if (now - savedAt > ttl) return null;
  return {
    id: raw.id,
    shortCode: typeof raw.shortCode === "string" ? raw.shortCode.slice(0, 12) : "",
    total: Number.isFinite(Number(raw.total)) ? Number(raw.total) : 0,
    createdAt,
    status: typeof raw.status === "string" ? raw.status.slice(0, 24) : "pending",
    pickupTime: typeof raw.pickupTime === "string" ? raw.pickupTime.slice(0, 5) : null,
    clientToken: typeof raw.clientToken === "string" ? raw.clientToken : null,
    savedAt,
    ttl,
  };
}

/** Lee el pedido guardado (sin romper si no hay storage o el JSON es basura). */
export function readLastOrder(storage, now = Date.now()) {
  try {
    const raw = storage && typeof storage.getItem === "function"
      ? storage.getItem(STORE_LAST_ORDER)
      : null;
    if (!raw) return null;
    const parsed = parseStoredOrder(JSON.parse(raw), now);
    if (!parsed) {
      try { storage.removeItem(STORE_LAST_ORDER); } catch {}
      return null;
    }
    return parsed;
  } catch {
    // JSON roto o almacenamiento inaccesible: se limpia y se sigue sin pedido
    try { storage && storage.removeItem && storage.removeItem(STORE_LAST_ORDER); } catch {}
    return null;
  }
}

/** Guarda el pedido (añade savedAt/ttl). No lanza si el almacenamiento falla. */
export function writeLastOrder(storage, order, now = Date.now()) {
  if (!order || !isOrderId(order.id)) return false;
  if (!storage || typeof storage.setItem !== "function") return false;
  try {
    storage.setItem(STORE_LAST_ORDER, JSON.stringify({
      ...order,
      savedAt: now,
      ttl: ORDER_TTL_MS,
    }));
    return true;
  } catch {
    return false;
  }
}

/** Borra el pedido guardado (al vaciar el carrito o si expiró). */
export function clearLastOrder(storage) {
  try {
    if (storage && typeof storage.removeItem === "function") storage.removeItem(STORE_LAST_ORDER);
  } catch {}
}

/** Parámetros de la URL: ?order=<uuid> (enlace recuperable del seguimiento). */
export function orderIdFromSearch(search = "") {
  try {
    const id = new URLSearchParams(String(search || "")).get("order");
    return isOrderId(id) ? id : null;
  } catch {
    return null;
  }
}

/** Texto corto de caducidad para el bloque de seguimiento («24 h»). */
export const orderTtlLabel = (ms = ORDER_TTL_MS) =>
  ms >= 3600000 ? `${Math.round(ms / 3600000)} h` : `${Math.max(1, Math.round(ms / 60000))} min`;

/** ¿Conviene seguir consultando este estado? Los cerrados ya no cambian. */
export const isTerminalStatus = status => status === "delivered" || status === "cancelled";
