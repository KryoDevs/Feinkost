/**
 * Rate limit por IP hasheada en ventana fija (tabla rate_limits vía RPC
 * bump_rate_limit). Lo comparten /api/orders y /api/feedback: el bucket es el
 * mismo por IP, cada endpoint aplica su propio tope.
 *
 * Si el limitador falla (BD caída) se deja pasar: no se tumban los pedidos ni
 * el buzón por un fallo del contador.
 */
import { memoryMode, pgRpc, supaConfigured } from "./supabase.js";

/**
 * IP del cliente. En Vercel el edge sobrescribe x-forwarded-for/x-real-ip;
 * x-vercel-forwarded-for es el específico de Vercel y no lo toca un proxy
 * delante. El último valor de X-Forwarded-For es el que vio el proxy más
 * cercano (nunca el primero, que lo puede escribir el cliente).
 */
export function clientIp(headers) {
  const get = name => (headers && typeof headers.get === "function" ? headers.get(name) : "") || "";
  const vercel = get("x-vercel-forwarded-for").split(",")[0].trim();
  if (vercel) return vercel;
  const real = get("x-real-ip").trim();
  if (real) return real;
  const xff = get("x-forwarded-for").split(",").map(s => s.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : "unknown";
}

/** Sal de reserva: solo en desarrollo. En producción, sin RATE_LIMIT_SALT se usa
 *  una sal aleatoria por proceso (nunca una constante pública conocida). */
let fallbackSalt = "";
function saltForHash() {
  if (process.env.RATE_LIMIT_SALT) return process.env.RATE_LIMIT_SALT;
  if (memoryMode()) return "feinkost-dev";
  if (!fallbackSalt) fallbackSalt = crypto.randomUUID();
  return fallbackSalt;
}

export async function hashIp(request) {
  const ip = clientIp(request.headers);
  const data = new TextEncoder().encode(`${saltForHash()}:${ip}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");
}

/**
 * @param {Request} request
 * @param {{max:number, windowMs:number}} opts
 * @returns {Promise<{ok:true}|{ok:false, retryAfter:number}>}
 */
export async function rateLimit(request, { max, windowMs } = {}) {
  if (!supaConfigured()) return { ok: true };
  if (!Number.isFinite(max) || max <= 0 || !Number.isFinite(windowMs) || windowMs <= 0) return { ok: true };
  try {
    const bucket = await hashIp(request);
    const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs).toISOString();
    const count = await pgRpc("bump_rate_limit", { p_bucket: bucket, p_window: windowStart });
    if (Number(count) > max) {
      const retry = Math.ceil((windowMs - (Date.now() % windowMs)) / 1000);
      return { ok: false, retryAfter: retry };
    }
    return { ok: true };
  } catch {
    return { ok: true };
  }
}
