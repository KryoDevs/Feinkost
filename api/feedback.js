/**
 * POST /api/feedback — buzón de opiniones (sugerencias, felicitaciones,
 * reclamos y otros). Lo que llega desde la portada y se lee en /admin.html.
 *
 * Seguridad:
 *  - Validación estricta (server/validate.js → validateFeedback).
 *  - Rate limit por IP (comparte el bucket del limitador con /api/orders).
 *  - Idempotencia por clientToken (la RPC devuelve el registro existente).
 *  - Nada se devuelve del buzón por esta vía: solo {ok, id, createdAt}.
 */
import { validateFeedback } from "../server/validate.js";
import { pgRpc, supaConfigured } from "../server/supabase.js";
import { jsonResponse, readJson } from "../server/http.js";
import { rateLimit } from "../server/ratelimit.js";

export const config = { runtime: "nodejs" };

export const RATE = { max: 12, windowMs: 10 * 60 * 1000 };

export async function fetch(request) {
  if (request.method !== "POST") {
    return jsonResponse(405, { error: "method_not_allowed", message: "Usa POST." }, { Allow: "POST" });
  }
  const limited = await rateLimit(request, RATE);
  if (!limited.ok) {
    return jsonResponse(429,
      { error: "rate_limited", message: "Demasiados mensajes seguidos. Espera unos minutos." },
      { "Retry-After": String(limited.retryAfter || 300) });
  }
  const parsed = await readJson(request);
  if (parsed.tooLarge) {
    return jsonResponse(413, { error: "payload_too_large", message: "El mensaje es demasiado grande." });
  }
  if (parsed.invalid) {
    return jsonResponse(400, { error: "invalid_json", message: "El cuerpo no es JSON válido." });
  }
  const body = parsed.value;

  const result = validateFeedback(body);
  if (!result.ok) return jsonResponse(422, { error: result.error, message: result.message });
  if (!supaConfigured()) {
    return jsonResponse(503, { error: "not_configured", message: "El buzón no está configurado." });
  }

  const { feedback } = result;
  try {
    const created = await pgRpc("submit_feedback", {
      p_kind: feedback.kind,
      p_message: feedback.message,
      p_contact: feedback.contact,
      p_client_token: feedback.clientToken,
    });
    if (created && created.ok === false) {
      return jsonResponse(422, {
        error: created.error || "invalid_feedback",
        message: created.error === "invalid_kind" ? "Elige un tipo de mensaje válido." : "Revisa tu mensaje e intenta de nuevo.",
      });
    }
    if (!created || !created.id) throw new Error("submit_feedback sin respuesta");
    const status = created.idempotent ? 200 : 201;
    return jsonResponse(status, {
      ok: true,
      id: created.id,
      createdAt: created.created_at,
      ...(created.idempotent ? { idempotent: true } : {}),
    });
  } catch {
    return jsonResponse(500, { error: "feedback_failed", message: "No pudimos guardar tu mensaje. Intenta de nuevo." });
  }
}

// Forma alternativa documentada por Vercel (Web handler con objeto).
export default { fetch };
