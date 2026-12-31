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

/**
 * Lee el cuerpo JSON con un tope de tamaño (antes de parsear): evita gastar CPU
 * en cuerpos enormes. Devuelve {value} | {invalid:true} | {tooLarge:true}.
 */
export async function readJson(request, maxBytes = 16384) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > maxBytes) return { tooLarge: true };
  let text;
  try {
    text = await request.text();
  } catch {
    return { invalid: true };
  }
  // El tope es en BYTES (UTF-8), no en caracteres: un cuerpo lleno de
  // caracteres multibyte puede pesar el doble de lo que dice .length
  if (new TextEncoder().encode(text).length > maxBytes) return { tooLarge: true };
  if (!text) return { invalid: true };
  try {
    return { value: JSON.parse(text) };
  } catch {
    return { invalid: true };
  }
}

export function textResponse(status, text, contentType = "text/plain; charset=utf-8", extra = {}) {
  return new Response(text, {
    status,
    headers: { "Content-Type": contentType, "Cache-Control": "no-store", ...BASE_HEADERS, ...extra },
  });
}

/*
 * La API es solo del mismo origen (el sitio y /api/* comparten dominio), así
 * que no se emiten cabeceras CORS: el navegador bloquea cualquier otro origen
 * y no hay preflight que mantener.
 */
