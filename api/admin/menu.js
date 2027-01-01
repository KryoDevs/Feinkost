/**
 * GET  /api/admin/menu — lista plana del catálogo (id, nombre, categoría, precio, disponible).
 * GET  /api/admin/menu?check=1 — estado de la carta publicada frente a CATS
 *                         (¿coincide la BD con app.js? `inSync`, `drift`).
 * GET  /api/admin/menu?edit=1  — carta publicada como catálogo editable
 *                         (categorías con platos, variantes, extras y build).
 * POST /api/admin/menu  — tres acciones según el cuerpo:
 *   { "action": "sync", "force"?: true }  → publica CATS en la BD (atómico).
 *   { "action": "save", "catalog": [...], "force"?: true } → guarda la carta
 *                                          armada en el editor del panel.
 *   { "id": "<plato>", "available": true|false } → marca agotado/disponible.
 * Requiere admin (X-Admin-Token o sesión Supabase Auth de un admin_users).
 *
 * Con `sync` la carta queda publicada en un solo paso: ya no hace falta pegar
 * SQL a mano en Supabase tras editar CATS. El resto (agotar un plato) es en
 * caliente y /api/menu lo sirve en la siguiente carga.
 */
import { pgRpc, supaConfigured } from "../../server/supabase.js";
import { requireAdmin } from "../../server/admin.js";
import { jsonResponse, readJson } from "../../server/http.js";
import { listMenuItems } from "../menu.js";
import { menuStatus, publishMenu, publishCatalog, readPublishedCatalog } from "../../server/menu-sync.js";
import { prepareCatalog, catalogToRows } from "../../server/menu-editor.js";

export const config = { runtime: "nodejs" };

const cleanId = v => (typeof v === "string" ? v.trim() : "");

/**
 * Código HTTP para los errores del publicador. `would_shrink` es la protección
 * anti-borrado de la RPC (la carta nueva trae menos de la mitad de platos):
 * no es un fallo del servidor sino un conflicto con la carta publicada.
 */
export function syncErrorStatus(error) {
  if (error === "not_configured") return 503;
  if (error === "would_shrink") return 409;
  return 500;
}
const VALID_ID = /^[a-z0-9-]{1,40}$/i;

export async function fetch(request) {
  if (request.method !== "GET" && request.method !== "POST") {
    return jsonResponse(405, { error: "method_not_allowed" });
  }
  const auth = await requireAdmin(request);
  if (!auth.ok) return jsonResponse(401, { error: "unauthorized", message: "Necesitas iniciar sesión de administración." });
  if (!supaConfigured()) return jsonResponse(503, { error: "not_configured" });

  if (request.method === "GET") {
    const url = new URL(request.url);
    if (url.searchParams.get("edit") === "1") {
      try {
        const res = await readPublishedCatalog();
        if (!res.ok) {
          return jsonResponse(502, { error: res.error, message: "No pudimos leer la carta publicada." });
        }
        return jsonResponse(200, {
          ok: true, via: auth.via, source: res.source,
          catalog: res.catalog,
          counts: {
            categories: res.rows.categories.length,
            items: res.rows.items.length,
            options: res.rows.options.length,
          },
        });
      } catch {
        return jsonResponse(500, { error: "read_failed", message: "No pudimos leer la carta publicada." });
      }
    }
    if (url.searchParams.get("check") === "1") {
      try {
        const st = await menuStatus();
        if (!st.ok) {
          return jsonResponse(st.error === "not_configured" ? 503 : 502,
            { error: st.error, message: st.error === "not_configured"
              ? "Supabase no está configurado en este entorno."
              : "No pudimos leer la carta publicada." });
        }
        return jsonResponse(200, {
          ok: true, via: auth.via, source: st.source,
          inSync: st.inSync !== false,
          counts: st.counts, dbCounts: st.dbCounts || st.counts,
          drift: st.drift || null,
        });
      } catch {
        return jsonResponse(500, { error: "check_failed", message: "No pudimos revisar la carta publicada." });
      }
    }
  }

  if (request.method === "POST") {
    // Un catálogo completo con fotos en modo memoria (data: URL) puede pesar:
    // el editor manda la carta entera. En producción las fotos son URLs.
    const parsed = await readJson(request, 512 * 1024);
    if (parsed.tooLarge) return jsonResponse(413, { error: "payload_too_large" });
    if (parsed.invalid) return jsonResponse(400, { error: "invalid_json" });
    const body = parsed.value;

    // Guardar la carta armada en el editor del panel (catálogo completo)
    if (body && body.action === "save") {
      if (body.force !== undefined && typeof body.force !== "boolean") {
        return jsonResponse(422, { error: "invalid_force", message: "force debe ser true o false." });
      }
      const prepared = prepareCatalog(body.catalog);
      if (!prepared.ok) {
        return jsonResponse(422, { error: prepared.error, message: prepared.message, where: prepared.where || null });
      }
      try {
        const rows = catalogToRows(prepared.catalog);
        const res = await publishCatalog(rows, { force: body.force === true });
        if (!res.ok) {
          return jsonResponse(syncErrorStatus(res.error), {
            error: res.error || "sync_failed",
            message: res.message || "No pudimos guardar la carta en la base de datos.",
          });
        }
        return jsonResponse(200, {
          ok: true, via: auth.via, source: res.source,
          changed: res.changed === true, inSync: true,
          counts: res.counts, dbCounts: res.dbCounts || res.counts,
          ...(res.via ? { how: res.via } : {}),
        });
      } catch (e) {
        return jsonResponse(500, { error: "sync_failed", message: String((e && e.message) || "").slice(0, 200) });
      }
    }

    // Publicar la carta (CATS → BD) de una sola vez
    if (body && body.action === "sync") {
      if (body.force !== undefined && typeof body.force !== "boolean") {
        return jsonResponse(422, { error: "invalid_force", message: "force debe ser true o false." });
      }
      try {
        const res = await publishMenu({ force: body.force === true });
        if (!res.ok) {
          const status = syncErrorStatus(res.error);
          return jsonResponse(status, {
            error: res.error || "sync_failed",
            message: res.message || "No pudimos publicar la carta en la base de datos.",
          });
        }
        return jsonResponse(200, {
          ok: true, via: auth.via, source: res.source,
          changed: res.changed === true, inSync: true,
          counts: res.counts, dbCounts: res.dbCounts || res.counts,
          ...(res.via ? { how: res.via } : {}),
        });
      } catch (e) {
        return jsonResponse(500, { error: "sync_failed", message: String((e && e.message) || "").slice(0, 200) });
      }
    }

    const id = cleanId(body && body.id);
    if (!VALID_ID.test(id)) {
      return jsonResponse(400, { error: "invalid_id", message: "Id de plato inválido." });
    }
    // Solo un booleano real cambia el estado: "false", 0 o null no valen
    if (body == null || typeof body.available !== "boolean") {
      return jsonResponse(422, { error: "invalid_available", message: "Indica available: true o false." });
    }
    try {
      const res = await pgRpc("set_menu_availability", { p_id: id, p_available: body.available });
      if (!res || res.ok === false) {
        return jsonResponse(404, { error: "not_found", message: "Ese plato ya no existe en la carta." });
      }
      return jsonResponse(200, { ok: true, id, available: res.available !== false });
    } catch {
      return jsonResponse(500, { error: "update_failed", message: "No pudimos actualizar la disponibilidad." });
    }
  }

  try {
    const { items, source } = await listMenuItems();
    return jsonResponse(200, { ok: true, via: auth.via, source, items });
  } catch {
    return jsonResponse(500, { error: "list_failed" });
  }
}

// Forma alternativa documentada por Vercel (Web handler con objeto).
export default { fetch };
