/**
 * Cliente mínimo de la API REST de Supabase (PostgREST) usando fetch nativo.
 * Sin dependencias: funciona igual en Vercel Functions (Node 20+) y en Node local.
 *
 * Variables de entorno:
 *   SUPABASE_URL              https://<ref>.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY service_role key (solo servidor; nunca en el navegador)
 */

const env = () => ({
  url: (process.env.SUPABASE_URL || "").replace(/\/+$/, ""),
  key: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
});

/** RPC que la API puede invocar (lista cerrada; evita llamadas arbitrarias). */
export const RPC_ALLOWED = new Set([
  "create_order",
  "update_order_status",
  "bump_rate_limit",
  "submit_feedback",
  "mark_feedback_handled",
  "get_metrics",
  "get_metrics_daily",
  "set_menu_availability",
  "sync_menu_catalog",
]);

/** Modo memoria (solo dev/tests): FEINKOST_MEMORY=1 emula Supabase localmente. */
export const memoryMode = () => process.env.FEINKOST_MEMORY === "1";

export const supaConfigured = () => {
  if (memoryMode()) return true;
  const { url, key } = env();
  return Boolean(url && key);
};

async function memory() {
  return import("./memory.js");
}

/** GET /rest/v1/<path> con filtros tipo PostgREST. Devuelve JSON o lanza Error. */
export async function pgGet(path, { headers = {}, timeoutMs = 8000 } = {}) {
  if (memoryMode()) {
    const { memGet } = await memory();
    return memGet(path);
  }
  const { url, key } = env();
  if (!url || !key) throw new Error("Supabase no configurado");
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}/rest/v1/${path}`, {
      method: "GET",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
        ...headers,
      },
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`PostgREST ${res.status}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  } finally {
    clearTimeout(t);
  }
}

/**
 * Escritura PostgREST (POST/PATCH/DELETE sobre una tabla). Devuelve el JSON de
 * la respuesta (o null con Prefer: return=minimal). Lanza Error si no es 2xx.
 */
async function restWrite(method, path, body, { prefer = "" } = {}) {
  if (memoryMode()) throw new Error("restWrite no está disponible en modo memoria");
  const { url, key } = env();
  if (!url || !key) throw new Error("Supabase no configurado");
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`${url}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(prefer ? { Prefer: prefer } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`PostgREST ${method} ${res.status}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  } finally {
    clearTimeout(t);
  }
}

/** Inserta una o varias filas. Devuelve las filas insertadas o null. */
export const pgInsert = (table, rows, opts = {}) =>
  restWrite("POST", table, rows, { prefer: "return=representation", ...opts });

/** Actualiza filas con filtro PostgREST (p. ej. "menu_items?id=eq.r1"). */
export const pgPatch = (path, fields, opts = {}) =>
  restWrite("PATCH", path, fields, { prefer: "return=representation", ...opts });

/** Borra filas con filtro PostgREST. */
export const pgDelete = (path, opts = {}) =>
  restWrite("DELETE", path, undefined, { prefer: "return=minimal", ...opts });

/**
 * POST /rest/v1/rpc/<fn> (función SQL). Los errores de negocio se devuelven
 * como {ok:false, error, message} desde la propia función (no como excepción).
 */
export async function pgRpc(fn, body, { timeoutMs = 8000 } = {}) {
  if (!RPC_ALLOWED.has(fn)) throw new Error(`RPC no permitida: ${fn}`);
  if (memoryMode()) {
    const { memRpc } = await memory();
    return memRpc(fn, body);
  }
  const { url, key } = env();
  if (!url || !key) throw new Error("Supabase no configurado");
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body ?? {}),
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`RPC ${fn} ${res.status}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  } finally {
    clearTimeout(t);
  }
}

/* ---------- Supabase Storage: fotos del menú (bucket público `menu`) ---------- */

/** ¿Hay Supabase Storage disponible? (en modo memoria no existe: se emula). */
export const storageConfigured = () => supaConfigured() && !memoryMode() && Boolean(env().url && env().key);

/** URL pública de un objeto del bucket (formato /storage/v1/object/public/<bucket>/<name>). */
export const storagePublicUrl = (bucket, name) => `${env().url}/storage/v1/object/public/${bucket}/${name}`;

/**
 * Sube un archivo al bucket (POST /storage/v1/object/<bucket>/<name>).
 * Acepta bytes (Uint8Array/ArrayBuffer) o Buffer. Devuelve la URL pública.
 * Lanza Error si Storage responde error.
 */
export async function storageUpload(bucket, name, bytes, contentType, { timeoutMs = 10000 } = {}) {
  if (memoryMode()) throw new Error("Storage no está disponible en modo memoria");
  const { url, key } = env();
  if (!url || !key) throw new Error("Supabase no configurado");
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}/storage/v1/object/${bucket}/${name}`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": contentType,
        "x-upsert": "true",
      },
      body: bytes,
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Storage ${res.status}: ${text.slice(0, 300)}`);
    return storagePublicUrl(bucket, name);
  } finally {
    clearTimeout(t);
  }
}

/** Espera activa por otra función de Edge (realtime de un pedido). */
export function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}
