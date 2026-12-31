/**
 * GET /api/menu — catálogo público (categorías, platos, variantes, extras).
 * Fuente de verdad: Postgres en Supabase (tablas menu_*). Si la BD falla,
 * responde el snapshot estático de app.js para que la carta nunca se caiga.
 */
import { CATS, catalogEtag } from "../app.js";
import { pgGet, supaConfigured } from "../server/supabase.js";
import { buildCatalog } from "../server/validate.js";

export const config = { runtime: "nodejs" };

export async function loadCatalog() {
  if (!supaConfigured()) return { cats: CATS, source: "snapshot" };
  try {
    const [categories, items, options] = await Promise.all([
      pgGet("menu_categories?select=*&order=position.asc"),
      pgGet("menu_items?select=*&order=position.asc"),
      pgGet("menu_options?select=*&order=position.asc"),
    ]);
    const cats = buildCatalog({ categories, items, options });
    if (cats.length) return { cats, source: "db" };
  } catch { /* cae al snapshot */ }
  return { cats: CATS, source: "snapshot" };
}

/** Lista plana de platos (para el panel): id, nombre, categoría, precio y disponibilidad. */
export async function listMenuItems() {
  const { cats, source } = await loadCatalog();
  const items = [];
  for (const c of cats) {
    for (const it of c.items) {
      items.push({
        id: it.id,
        name: it.n,
        categoryKey: c.k,
        categoryName: c.n,
        price: it.p,
        available: it.available !== false,
      });
    }
  }
  return { items, source };
}

export async function fetch(request) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(JSON.stringify({ error: "method_not_allowed", message: "Usa GET." }), {
      status: 405,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", Allow: "GET" },
    });
  }
  const { cats, source } = await loadCatalog();
  const etag = catalogEtag(cats);
  const inm = request.headers.get("if-none-match");
  // 304: el cliente ya tiene esta versión exacta de la carta
  if (inm && inm.split(",").map(x => x.trim()).includes(etag)) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        "Cache-Control": CACHE_CONTROL,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  const body = request.method === "HEAD" ? null : JSON.stringify({
    ok: true,
    source,
    updatedAt: new Date().toISOString(),
    menu: cats,
  });
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": CACHE_CONTROL,
      ETag: etag,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/* La carta cambia con poca frecuencia y es igual para todos: se puede cachear
 * un rato en el borde, pero el ETag hace que el navegador valide barato. */
const CACHE_CONTROL = "public, max-age=30, stale-while-revalidate=300";

// Forma alternativa documentada por Vercel (Web handler con objeto).
export default { fetch };
