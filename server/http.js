/**
 * Helpers HTTP comunes a las Vercel Functions (firma Web: Request → Response).
 */

const BASE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

export function jsonResponse(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...BASE_HEADERS,
      ...extra,
    },
  });
}

export function textResponse(status, text, contentType = "text/plain; charset=utf-8", extra = {}) {
  return new Response(text, {
    status,
    headers: { "Content-Type": contentType, "Cache-Control": "no-store", ...BASE_HEADERS, ...extra },
  });
}

/** Cabeceras CORS para respuestas de la API (mismo origen en producción). */
export function preflight() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "same-origin",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Admin-Token, Authorization",
      "Access-Control-Max-Age": "600",
    },
  });
}
