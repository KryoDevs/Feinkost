/**
 * Autenticación de administración para los endpoints internos (/api/admin/*).
 *
 * Dos formas:
 *  1) Cabecera `X-Admin-Token: <ORDER_WEBHOOK_TOKEN>` (curl, bots, automatización).
 *  2) Sesión Supabase Auth: `Authorization: Bearer <access_token>` cuyo usuario
 *     exista en la tabla `admin_users` (el local entra con email/contraseña en
 *     /admin.html).
 */
import { pgGet, supaConfigured } from "./supabase.js";

/** Comparación en tiempo constante (evita timing attacks). */
export function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(String(a));
  const bb = enc.encode(String(b));
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

export const bearer = req => {
  const h = req.headers.get("authorization") || "";
  return h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : "";
};

/** Verifica un access token de Supabase Auth y que el usuario sea admin. */
export async function verifySupabaseUser(token) {
  if (!token || !supaConfigured()) return null;
  const { url, key } = {
    url: (process.env.SUPABASE_URL || "").replace(/\/+$/, ""),
    key: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    let res;
    try {
      res = await fetch(`${url}/auth/v1/user`, {
        headers: { apikey: key, Authorization: `Bearer ${token}` },
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) return null;
    const user = await res.json();
    if (!user || !user.id) return null;
    const rows = await pgGet(`admin_users?select=email&user_id=eq.${user.id}&limit=1`);
    if (!rows || !rows.length) return null;
    return { id: user.id, email: rows[0].email };
  } catch {
    return null;
  }
}

/**
 * Devuelve { ok, via, user } si la petición está autorizada como admin.
 * via: "token" (cabecera) o "session" (Supabase Auth).
 */
export async function requireAdmin(req) {
  const expected = process.env.ORDER_WEBHOOK_TOKEN || "";
  const given = req.headers.get("x-admin-token") || "";
  if (expected && given && timingSafeEqual(given, expected)) {
    return { ok: true, via: "token", user: null };
  }
  const user = await verifySupabaseUser(bearer(req));
  if (user) return { ok: true, via: "session", user };
  return { ok: false, via: null, user: null };
}
