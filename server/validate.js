/**
 * Validación y precios del lado del servidor (puro, sin red ni BD → testeable).
 *
 * El cliente envía SOLO {items:[{key, qty}], name, notes, clientToken}.
 * El servidor nunca confía en precios ni en nombres: los recalcula desde el
 * catálogo (BD o snapshot estático) y rechaza cualquier combinación inválida.
 */

export const LIMITS = {
  maxLines: 50,
  maxQty: 99,
  maxName: 80,
  maxNotes: 500,
  tokenRe: /^[A-Za-z0-9_-]{8,64}$/,
  pickupRe: /^([01]\d|2[0-3]):[0-5]\d$/,
  maxFeedback: 600,
  maxContact: 80,
};

/** Caracteres de control no imprimibles (se conservan tabulador, salto de línea y retorno). */
export const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** Limpia texto de usuario: quita caracteres de control y recorta espacios. */
export const cleanText = v => String(v ?? "").replace(CONTROL_RE, "").trim();

/** Tipos de mensaje del buzón de opiniones (deben coincidir con app.js). */
export const FEEDBACK_KINDS = ["suggestion", "praise", "complaint", "other"];

/** "HH:MM" (24 h) o null si no es una hora válida. "asap" y vacíos → null. */
export const normalizePickupTime = v => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return LIMITS.pickupRe.test(t) ? t : null;
};

/** Busca un ítem por id en el catálogo (forma CATS: [{k,n,items:[...]}]). */
export function findInCatalog(cats, id) {
  for (const c of cats) {
    for (const it of c.items) if (it.id === id) return { item: it, cat: c };
  }
  return null;
}

const findVariant = (item, id) =>
  (item.variants || []).find(v => v.id === id) || null;
const findExtra = (item, id) =>
  (item.extras || []).find(e => e.id === id) || null;

/**
 * Parsea una clave de carrito del cliente: "r1" | "sb1|camaron|palta,cebollin".
 * Devuelve null si la forma es inválida.
 */
export function parseLineKey(key) {
  if (typeof key !== "string" || key.length === 0 || key.length > 160) return null;
  const parts = key.split("|");
  if (parts.length > 3) return null;
  const id = parts[0];
  const variant = parts[1] && parts[1] !== "-" ? parts[1] : null;
  const extrasRaw = parts[2] && parts[2] !== "-" ? parts[2] : "";
  const extras = extrasRaw ? extrasRaw.split(",").filter(Boolean) : [];
  if (!id || !/^[a-z0-9-]+$/i.test(id)) return null;
  return { id, variant, extras };
}

/**
 * Valida y normaliza un pedido completo contra el catálogo.
 *
 * @returns {{ok:true, order:{lines, total, name, notes, clientToken}} | {ok:false, error, message}}
 */
export function validateOrder(body, cats) {
  const fail = (error, message) => ({ ok: false, error, message });
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail("invalid_body", "El pedido no tiene un formato válido.");
  }
  const {
    items, name = "", notes = "", clientToken = null, pickupTime = null,
    pickupNote = null, paymentMethod = null,
  } = body;

  if (!Array.isArray(items) || items.length === 0) {
    return fail("no_items", "Tu pedido está vacío.");
  }
  if (items.length > LIMITS.maxLines) {
    return fail("too_many_lines", "El pedido tiene demasiadas líneas distintas.");
  }
  if (name != null && (typeof name !== "string" || name.length > LIMITS.maxName)) {
    return fail("name_too_long", `El nombre no puede superar ${LIMITS.maxName} caracteres.`);
  }
  if (notes != null && (typeof notes !== "string" || notes.length > LIMITS.maxNotes)) {
    return fail("notes_too_long", `Las notas no pueden superar ${LIMITS.maxNotes} caracteres.`);
  }
  if (clientToken != null && (typeof clientToken !== "string" || !LIMITS.tokenRe.test(clientToken))) {
    return fail("invalid_token", "Token de pedido inválido.");
  }
  if (pickupNote != null && typeof pickupNote !== "string") {
    return fail("invalid_body", "El pedido no tiene un formato válido.");
  }
  if (paymentMethod != null && typeof paymentMethod !== "string") {
    return fail("invalid_body", "El pedido no tiene un formato válido.");
  }
  if (pickupTime != null && pickupTime !== "" && pickupTime !== "asap" && !normalizePickupTime(pickupTime)) {
    return fail("invalid_pickup_time", "La hora de retiro no es válida (usa HH:MM).");
  }

  const lines = [];
  let total = 0;
  for (const raw of items) {
    if (!raw || typeof raw !== "object") return fail("invalid_body", "Línea de pedido inválida.");
    // Solo números enteros reales (o su forma decimal canónica): nada de true, [1] o basura
    const qty = typeof raw.qty === "number"
      ? raw.qty
      : (typeof raw.qty === "string" && /^(0|[1-9]\d{0,2})$/.test(raw.qty) ? Number(raw.qty) : NaN);
    if (!Number.isInteger(qty) || qty < 1 || qty > LIMITS.maxQty) {
      return fail("invalid_qty", `Cantidad fuera de rango (1–${LIMITS.maxQty}).`);
    }
    const parsed = parseLineKey(raw.key);
    if (!parsed) return fail("invalid_item", "Producto no reconocido.");
    const found = findInCatalog(cats, parsed.id);
    if (!found) return fail("invalid_item", "Uno de los productos ya no está en la carta.");
    const item = found.item;
    if (item.available === false) {
      return fail("unavailable", `«${item.n}» no está disponible hoy.`);
    }
    const hasVariants = !!(item.variants && item.variants.length);
    let variant = null;
    if (hasVariants) {
      variant = findVariant(item, parsed.variant);
      if (!variant) return fail("variant_required", `Elige una opción para «${item.n}».`);
    } else if (parsed.variant) {
      return fail("invalid_variant", `«${item.n}» no tiene opciones.`);
    }
    const extras = [];
    const seenExtras = new Set();
    for (const exId of parsed.extras) {
      const ex = findExtra(item, exId);
      if (!ex) return fail("invalid_extra", `Extra no válido para «${item.n}».`);
      if (seenExtras.has(ex.id)) continue; // duplicado en la clave: se ignora
      seenExtras.add(ex.id);
      extras.push({ id: ex.id, name: ex.n, price: ex.p || 0 });
    }
    // Armados «a tu gusto»: hay que elegir entre build.min y build.max ingredientes
    if (item.build){
      const { min, max } = item.build;
      if (extras.length < min){
        return fail("build_min", `Elige al menos ${min} ingredientes para «${item.n}».`);
      }
      if (extras.length > max){
        return fail("build_max", `Elige como máximo ${max} ingredientes para «${item.n}».`);
      }
    }

    const unitPrice = item.p + (variant ? (variant.p || 0) : 0) + extras.reduce((a, e) => a + e.price, 0);
    const labelParts = [item.n];
    if (variant) labelParts.push(variant.n);
    if (extras.length) labelParts.push((item.build ? "" : "+ ") + extras.map(e => e.name).join(", "));
    const lineKey = [item.id, variant ? variant.id : "-", extras.length ? extras.map(e => e.id).sort().join(",") : "-"].join("|");
    const line = {
      lineKey,
      itemId: item.id,
      itemName: item.n,
      variantId: variant ? variant.id : null,
      variantName: variant ? variant.n : null,
      extras,
      qty,
      unitPrice,
      subtotal: unitPrice * qty,
      label: labelParts.join(" · "),
    };
    lines.push(line);
    total += line.subtotal;
  }

  // Dos líneas con la misma clave se fusionan (defensa ante duplicados)
  const merged = new Map();
  for (const l of lines) {
    const prev = merged.get(l.lineKey);
    if (prev) {
      const q = prev.qty + l.qty;
      if (q > LIMITS.maxQty) return fail("invalid_qty", `Cantidad fuera de rango (1–${LIMITS.maxQty}).`);
      merged.set(l.lineKey, { ...prev, qty: q, subtotal: prev.unitPrice * q });
    } else merged.set(l.lineKey, l);
  }
  const finalLines = [...merged.values()];
  const finalTotal = finalLines.reduce((a, l) => a + l.subtotal, 0);

  return {
    ok: true,
    order: {
      lines: finalLines,
      total: finalTotal,
      name: cleanText(name) || null,
      notes: cleanText(notes) || null,
      pickupNote: pickupNote == null ? null : (cleanText(pickupNote).slice(0, 120) || null),
      paymentMethod: paymentMethod == null ? null : (cleanText(paymentMethod).slice(0, 80) || null),
      clientToken: clientToken || null,
      pickupTime: normalizePickupTime(pickupTime),
    },
  };
}

/**
 * Valida un mensaje del buzón de opiniones (/api/feedback).
 * Body: {kind?, message, contact?, clientToken?}
 * @returns {{ok:true, feedback:{kind,message,contact,clientToken}} | {ok:false, error, message}}
 */
export function validateFeedback(body) {
  const fail = (error, message) => ({ ok: false, error, message });
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail("invalid_body", "El mensaje no tiene un formato válido.");
  }
  const { kind = "suggestion", message, contact = "", clientToken = null } = body;
  if (typeof kind !== "string" || !FEEDBACK_KINDS.includes(kind)) {
    return fail("invalid_kind", `Tipos válidos: ${FEEDBACK_KINDS.join(", ")}.`);
  }
  if (message != null && typeof message !== "string") {
    return fail("invalid_body", "El mensaje no tiene un formato válido.");
  }
  const msg = cleanText(message);
  if (!msg) return fail("empty_message", "Escribe tu mensaje antes de enviar.");
  if (msg.length > LIMITS.maxFeedback) {
    return fail("message_too_long", `El mensaje no puede superar ${LIMITS.maxFeedback} caracteres.`);
  }
  if (contact != null && typeof contact !== "string") {
    return fail("invalid_contact", "El contacto no tiene un formato válido.");
  }
  const c = cleanText(contact);
  if (c.length > LIMITS.maxContact) {
    return fail("contact_too_long", `El contacto no puede superar ${LIMITS.maxContact} caracteres.`);
  }
  if (clientToken != null && (typeof clientToken !== "string" || !LIMITS.tokenRe.test(clientToken))) {
    return fail("invalid_token", "Token inválido.");
  }
  return {
    ok: true,
    feedback: { kind, message: msg, contact: c || null, clientToken: clientToken || null },
  };
}

/**
 * Construye el catálogo con forma CATS a partir de filas de la BD
 * (menu_categories / menu_items / menu_options).
 */
export function buildCatalog({ categories, items, options }) {
  const byItem = new Map();
  for (const o of options || []) {
    const entry = byItem.get(o.item_id) || { variants: [], extras: [] };
    const opt = { id: o.id, n: o.name, p: o.price || 0 };
    if (o.kind === "variant") entry.variants.push(opt);
    else if (o.kind === "extra") entry.extras.push(opt);
    byItem.set(o.item_id, entry);
  }
  return (categories || []).map(c => ({
    k: c.key,
    n: c.name,
    items: (items || [])
      .filter(it => it.category_key === c.key)
      .map(it => {
        const opts = byItem.get(it.id) || { variants: [], extras: [] };
        const out = {
          id: it.id,
          n: it.name,
          p: it.price,
          d: it.description || "",
        };
        if (it.img) out.img = it.img;
        if (it.featured) out.featured = true;
        if (it.available === false) out.available = false;
        if (opts.variants.length) out.variants = opts.variants;
        if (opts.extras.length) out.extras = opts.extras;
        // Armado «a tu gusto»: rango obligatorio de ingredientes (menu_options kind='extra')
        if (Number.isInteger(it.build_min) && it.build_min > 0){
          out.build = { min: it.build_min, max: Number.isInteger(it.build_max) ? it.build_max : it.build_min };
        }
        return out;
      }),
  })).filter(c => c.items.length > 0);
}

/**
 * Las líneas de un pedido tal como vienen de la BD. `orders.items` es jsonb,
 * pero durante un tiempo la API lo escribió doble codificado (un string JSON
 * dentro de jsonb). Se desenvuelve una vez por compatibilidad para que el
 * panel y /api/order nunca pinten un pedido sin líneas.
 */
export function toItemsArray(raw) {
  let v = raw;
  for (let i = 0; i < 2 && typeof v === "string"; i++) {
    try { v = JSON.parse(v); } catch { return []; }
  }
  return Array.isArray(v) ? v : [];
}

/** ¿Es un UUID v4 válido? (id de pedido = capability no adivinable) */
export const isUuid = s =>
  typeof s === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);
