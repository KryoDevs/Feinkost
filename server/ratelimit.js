/**
 * Rate limit por IP hasheada en ventana fija (tabla rate_limits vía RPC
 * bump_rate_limit). Lo comparten /api/orders y /api/feedback: el bucket es el
 * mismo por IP, cada endpoint aplica su propio tope.
 *
 * Si el limitador falla (BD caída) se deja pasar: no se tumban los pedidos ni
 * el buzón por un fallo del contador.
 */
import { pgRpc, supaConfigured } from "./supabase.js";

export async function hashIp(request) {
  const fwd = request.headers.get("x-forwarded-for") || request.headers.get("x-real-vercel-forwarded-for") || "";
  const ip = fwd.split(",")[0].trim() || "unknown";
  const salt = process.env.RATE_LIMIT_SALT || "feinkost-rate";
  const data = new TextEncoder().encode(`${salt}:${ip}`);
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
