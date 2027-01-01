/**
 * /api/photo — fotos del menú (una sola función para no pasar el límite de
 * 12 funciones por despliegue del plan Hobby de Vercel).
 *
 * POST /api/photo  { dataUrl }  (admin)
 *   Sube la foto de un plato a Supabase Storage. El panel recorta y comprime
 *   la imagen en el navegador (canvas → WebP) y manda un data URL. Aquí se
 *   valida de verdad: tipo por *magic bytes*, tamaño y nombre
 *   content-addressed (`menu-<sha256:16>.<ext>`), así que subir dos veces la
 *   misma foto reutiliza el mismo objeto.
 *   Bucket: `menu` (público, solo lectura anónima; ver migración
 *   `menu_photos_storage`).
 *
 * GET /api/photo?name=<archivo>  (pública)
 *   Sirve una foto subida en MODO MEMORIA (desarrollo/tests, sin Supabase). En
 *   producción las fotos viven en Supabase Storage (bucket público `menu`) y
 *   esta ruta responde 404: la URL de la foto es la de Storage, no esta.
 *   Solo acepta nombres con la forma `menu-<hex>.<webp|png|jpg>`.
 */
import { requireAdmin } from "../server/admin.js";
import { jsonResponse, readJson } from "../server/http.js";
import { supaConfigured, memoryMode, storageUpload } from "../server/supabase.js";

export const config = { runtime: "nodejs" };

export const PHOTO_LIMITS = { maxBytes: 900 * 1024, maxDataUrl: 1300 * 1024 };
const BUCKET = "menu";
const DATA_URL_RE = /^data:image\/(webp|png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/;
export const PHOTO_NAME_RE = /^menu-[a-z0-9]{1,32}\.(webp|png|jpg)$/i;

/** Extensión real según el contenido (no se confía en el mime declarado). */
export function sniffImage(bytes) {
  if (!bytes || bytes.length < 12) return null;
  const b = bytes;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { ext: "png", mime: "image/png" };
  // JPEG: FF D8 FF
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: "jpg", mime: "image/jpeg" };
  // WebP: "RIFF" .... "WEBP"
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return { ext: "webp", mime: "image/webp" };
  return null;
}

/** GET/HEAD: sirve la foto subida en modo memoria (en producción, 404). */
async function servePhoto(request, name) {
  if (!PHOTO_NAME_RE.test(name)) {
    return jsonResponse(404, { error: "not_found" }, {});
  }
  if (!memoryMode()) {
    // Producción: las fotos se sirven desde Supabase Storage
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const { memGetPhoto } = await import("../server/memory.js");
  const photo = memGetPhoto(name);
  if (!photo) {
    return jsonResponse(404, { error: "not_found" }, {});
  }
  const body = request.method === "HEAD" ? null : photo.bytes;
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": photo.mime,
      "Cache-Control": "public, max-age=60",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** POST: sube la foto del plato (admin) a Supabase Storage o a memoria. */
async function uploadPhoto(request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return jsonResponse(401, { error: "unauthorized", message: "Necesitas iniciar sesión de administración." });
  if (!supaConfigured()) return jsonResponse(503, { error: "not_configured", message: "Supabase no está configurado en este entorno." });

  const parsed = await readJson(request, PHOTO_LIMITS.maxDataUrl + 2048);
  if (parsed.tooLarge) {
    return jsonResponse(413, { error: "photo_too_large", message: "La foto es demasiado grande (máximo ~900 KB)." });
  }
  if (parsed.invalid) return jsonResponse(400, { error: "invalid_json", message: "El cuerpo no es JSON válido." });

  const dataUrl = typeof parsed.value?.dataUrl === "string" ? parsed.value.dataUrl.trim() : "";
  const m = DATA_URL_RE.exec(dataUrl);
  if (!m) {
    return jsonResponse(422, {
      error: "invalid_photo",
      message: "Manda una imagen WebP, PNG o JPEG como data URL (data:image/…;base64,…).",
    });
  }
  if (dataUrl.length > PHOTO_LIMITS.maxDataUrl) {
    return jsonResponse(413, { error: "photo_too_large", message: "La foto es demasiado grande (máximo ~900 KB)." });
  }

  let bytes;
  try {
    bytes = Buffer.from(m[2], "base64");
  } catch {
    return jsonResponse(422, { error: "invalid_photo", message: "La imagen no se pudo decodificar." });
  }
  if (!bytes.length) return jsonResponse(422, { error: "invalid_photo", message: "La imagen está vacía." });
  if (bytes.length > PHOTO_LIMITS.maxBytes) {
    return jsonResponse(413, { error: "photo_too_large", message: "La foto es demasiado grande (máximo ~900 KB)." });
  }
  const kind = sniffImage(bytes);
  if (!kind) {
    return jsonResponse(422, { error: "invalid_photo", message: "El archivo no es una imagen WebP, PNG o JPEG válida." });
  }

  // Nombre content-addressed: la misma foto no se sube dos veces
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = [...new Uint8Array(digest)].slice(0, 8).map(b => b.toString(16).padStart(2, "0")).join("");
  const name = `menu-${hash}.${kind.ext}`;

  // Modo memoria (desarrollo/tests): no hay Storage; la foto queda en memoria
  // y se sirve por /api/photo?name=…
  if (memoryMode()) {
    const { memPutPhoto } = await import("../server/memory.js");
    const url = memPutPhoto(name, bytes, kind.mime);
    return jsonResponse(200, { ok: true, via: auth.via, img: url, name, bytes: bytes.length, stored: false });
  }

  try {
    const url = await storageUpload(BUCKET, name, bytes, kind.mime);
    return jsonResponse(200, { ok: true, via: auth.via, img: url, name, bytes: bytes.length, stored: true });
  } catch (e) {
    const msg = String((e && e.message) || "");
    const missingBucket = /bucket.*not found|no such bucket|404|400/i.test(msg);
    return jsonResponse(502, {
      error: "upload_failed",
      message: missingBucket
        ? "No pudimos guardar la foto: falta el bucket «menu» en Supabase Storage (aplica la migración menu_photos_storage)."
        : "No pudimos guardar la foto en Supabase Storage. Inténtalo de nuevo.",
    });
  }
}

export async function fetch(request) {
  if (request.method === "POST") return uploadPhoto(request);
  if (request.method === "GET" || request.method === "HEAD") {
    const url = new URL(request.url);
    return servePhoto(request, url.searchParams.get("name") || "");
  }
  return jsonResponse(405, { error: "method_not_allowed", message: "Usa GET o POST." }, { Allow: "GET, POST" });
}

// Forma alternativa documentada por Vercel (Web handler con objeto).
export default { fetch };
