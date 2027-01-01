/**
 * Editor de la carta: convierte entre las filas de la BD (menu_categories /
 * menu_items / menu_options) y el catálogo editable del panel, y valida lo que
 * llega antes de publicarlo. Puro: sin red ni BD → testeable.
 *
 * Forma del catálogo editable (la que usa el panel):
 *   [{ key, name, items: [{
 *      id, name, description, price, img, featured, available,
 *      build: {min,max}|null,
 *      variants: [{id,name,price}], extras: [{id,name,price}]
 *   }] }]
 *
 * La foto (`img`) puede ser:
 *   - null (sin foto)
 *   - un archivo del repo: "california.webp" (photos/)
 *   - una subida a Supabase Storage: URL pública del bucket `menu`
 *   - en modo memoria (desarrollo/tests): un data: URL
 */

export const EDITOR_LIMITS = {
  maxCategories: 20,
  maxItems: 300,
  maxOptions: 30,
  maxName: 80,
  maxDescription: 300,
  maxCategoryName: 50,
  maxOptionName: 60,
  maxPrice: 2000000,
  maxBuild: 20,
};

const KEY_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const IMG_LOCAL_RE = /^[a-z0-9][a-z0-9._-]{0,80}\.(webp|png|jpe?g)$/i;
/** URL pública del bucket `menu` de Supabase Storage (sin dominios arbitrarios). */
const IMG_STORAGE_RE = /^https:\/\/[a-z0-9.-]+\/storage\/v1\/object\/public\/menu\/[a-z0-9][a-z0-9._-]{0,90}\.(webp|png|jpe?g)$/i;
/** Subida en modo memoria (desarrollo/tests): la sirve /api/photo. */
const IMG_MEM_RE = /^\/api\/photo\?name=[a-z0-9][a-z0-9._-]{0,80}\.(webp|png|jpe?g)$/i;
/** data: URL (solo la produce el modo memoria de desarrollo/tests). */
const IMG_DATA_RE = /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
export const MAX_DATA_URL = 2200000;

/** ¿Es una referencia de foto aceptable (archivo local, Storage o modo memoria)? */
export const isImgRef = v => typeof v === "string"
  && (IMG_LOCAL_RE.test(v) || IMG_STORAGE_RE.test(v) || IMG_MEM_RE.test(v)
      || (v.length <= MAX_DATA_URL && IMG_DATA_RE.test(v)));

const str = v => (typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim());
const int = v => {
  if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === "string" && /^-?\d{1,9}$/.test(v.trim())) return parseInt(v.trim(), 10);
  return NaN;
};
const bool = (v, fallback) => (typeof v === "boolean" ? v : v === "true" ? true : v === "false" ? false : fallback);

/** Filas de la BD → catálogo editable (con variantes/extras y build anidados). */
export function rowsToCatalog({ categories = [], items = [], options = [] } = {}) {
  const optsByItem = new Map();
  for (const o of options || []) {
    const cur = optsByItem.get(o.item_id) || { variants: [], extras: [] };
    const opt = { id: o.id, name: o.name, price: Number(o.price) || 0 };
    if (o.kind === "variant") cur.variants.push(opt);
    else if (o.kind === "extra") cur.extras.push(opt);
    optsByItem.set(o.item_id, cur);
  }
  const sorted = [...(categories || [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || String(a.key).localeCompare(String(b.key)));
  const allItems = [...(items || [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || String(a.id).localeCompare(String(b.id)));
  return sorted.map(c => ({
    key: c.key,
    name: c.name,
    items: allItems.filter(it => it.category_key === c.key).map(it => {
      const o = optsByItem.get(it.id) || { variants: [], extras: [] };
      const build = Number.isInteger(it.build_min) && it.build_min > 0
        ? { min: it.build_min, max: Number.isInteger(it.build_max) ? it.build_max : it.build_min }
        : null;
      return {
        id: it.id,
        name: it.name,
        description: it.description || "",
        price: Number(it.price) || 0,
        img: it.img || null,
        featured: it.featured === true,
        available: it.available !== false,
        build,
        variants: o.variants,
        extras: o.extras,
      };
    }),
  }));
}

/** Catálogo editable → filas para la RPC sync_menu_catalog. Acepta la lista o {categories}. */
export function catalogToRows(catalog = []) {
  const list = Array.isArray(catalog) ? catalog : (catalog && Array.isArray(catalog.categories) ? catalog.categories : []);
  const categories = [], items = [], options = [];
  list.forEach((c, ci) => {
    categories.push({ key: c.key, name: c.name, position: ci });
    (c.items || []).forEach((it, ii) => {
      items.push({
        id: it.id,
        category_key: c.key,
        name: it.name,
        description: it.description || "",
        price: Number(it.price) || 0,
        img: it.img || null,
        featured: it.featured === true,
        available: it.available !== false,
        position: ii,
        build_min: it.build ? it.build.min : null,
        build_max: it.build ? it.build.max : null,
      });
      (it.variants || []).forEach((v, vi) => options.push({
        id: v.id, item_id: it.id, kind: "variant", name: v.name, price: Number(v.price) || 0, position: vi,
      }));
      (it.extras || []).forEach((e, ei) => options.push({
        id: e.id, item_id: it.id, kind: "extra", name: e.name, price: Number(e.price) || 0, position: ei,
      }));
    });
  });
  return { categories, items, options };
}

/**
 * Limpia y normaliza el catálogo recibido (sin validar reglas de negocio).
 * Acepta la lista de categorías directamente (`[...]`) o `{categories:[...]}`.
 */
export function normalizeCatalog(raw) {
  const list = Array.isArray(raw) ? raw : (raw && typeof raw === "object" && Array.isArray(raw.categories) ? raw.categories : null);
  if (!list) return null;
  const opt = o => ({
    id: str(o && o.id),
    name: str(o && o.name),
    price: int(o && o.price),
  });
  return {
    categories: list.map(c => ({
      key: str(c && c.key),
      name: str(c && c.name),
      items: (Array.isArray(c && c.items) ? c.items : []).map(it => {
        const b = it && it.build;
        const build = b && typeof b === "object" && (b.min !== "" && b.max !== "" && b.min != null && b.max != null)
          ? { min: int(b.min), max: int(b.max) }
          : null;
        const imgRaw = it && it.img != null ? str(it.img) : "";
        return {
          id: str(it && it.id),
          name: str(it && it.name),
          description: str(it && it.description),
          price: int(it && it.price),
          img: imgRaw || null,
          featured: bool(it && it.featured, false),
          available: bool(it && it.available, true),
          build,
          variants: (Array.isArray(it && it.variants) ? it.variants : []).map(opt),
          extras: (Array.isArray(it && it.extras) ? it.extras : []).map(opt),
        };
      }),
    })),
  };
}

/**
 * Valida el catálogo (ya normalizado) con mensajes en español listos para el
 * panel. Devuelve { ok:true, catalog, counts } | { ok:false, error, message, where? }.
 */
export function validateCatalog(catalog) {
  const fail = (error, message, where) => ({ ok: false, error, message, ...(where ? { where } : {}) });
  const L = EDITOR_LIMITS;
  if (!catalog || !Array.isArray(catalog.categories)) return fail("invalid_catalog", "El catálogo no tiene el formato esperado.");
  const cats = catalog.categories;
  if (!cats.length) return fail("empty_catalog", "La carta necesita al menos una categoría.");
  if (cats.length > L.maxCategories) return fail("too_many_categories", `Máximo ${L.maxCategories} categorías.`);

  const seenCat = new Set();
  const seenItem = new Set();
  let itemCount = 0, optCount = 0;

  for (const c of cats) {
    if (!KEY_RE.test(c.key || "")) {
      return fail("invalid_category_key", `La clave de categoría «${c.key || "(vacía)"}» no es válida (minúsculas, números y guiones, hasta 24).`);
    }
    if (seenCat.has(c.key)) return fail("duplicate_category_key", `La categoría «${c.key}» está repetida.`);
    seenCat.add(c.key);
    if (!c.name || c.name.length > L.maxCategoryName) {
      return fail("invalid_category_name", `La categoría «${c.key}» necesita un nombre de hasta ${L.maxCategoryName} caracteres.`, { category: c.key });
    }
    if (!Array.isArray(c.items) || c.items.length === 0) {
      return fail("empty_category", `La categoría «${c.name}» no tiene platos: agrega uno o elimina la categoría.`, { category: c.key });
    }

    for (const it of c.items) {
      itemCount++;
      const where = { category: c.key, item: it.id };
      if (!ID_RE.test(it.id || "")) {
        return fail("invalid_item_id", `El identificador «${it.id || "(vacío)"}» del plato no es válido (minúsculas, números y guiones, hasta 40).`, where);
      }
      if (seenItem.has(it.id)) return fail("duplicate_item_id", `El identificador de plato «${it.id}» está repetido.`, where);
      seenItem.add(it.id);
      if (!it.name || it.name.length > L.maxName) {
        return fail("invalid_item_name", `El plato «${it.id}» necesita un nombre de hasta ${L.maxName} caracteres.`, where);
      }
      if (it.description.length > L.maxDescription) {
        return fail("description_too_long", `La descripción de «${it.name}» supera los ${L.maxDescription} caracteres.`, where);
      }
      if (!Number.isInteger(it.price) || it.price < 0 || it.price > L.maxPrice) {
        return fail("invalid_price", `El precio de «${it.name}» debe ser un entero entre 0 y ${L.maxPrice}.`, where);
      }
      if (it.img && !isImgRef(it.img)) {
        return fail("invalid_img", `La foto de «${it.name}» no es válida (súbela de nuevo).`, where);
      }

      // Opciones: variantes y extras comparten PK (item_id, id) → ids únicos por plato
      const seenOpt = new Set();
      for (const [kind, list] of [["variant", it.variants], ["extra", it.extras]]) {
        for (const o of list) {
          optCount++;
          if (optCount > L.maxItems * L.maxOptions) return fail("too_many_options", "La carta tiene demasiadas opciones.");
          if (!ID_RE.test(o.id || "")) {
            return fail("invalid_option_id", `Una opción de «${it.name}» tiene un identificador inválido (${o.id || "vacío"}).`, where);
          }
          if (seenOpt.has(o.id)) {
            return fail("duplicate_option_id", `La opción «${o.id}» de «${it.name}» está repetida (variantes y extras no pueden compartir identificador).`, where);
          }
          seenOpt.add(o.id);
          if (!o.name || o.name.length > L.maxOptionName) {
            return fail("invalid_option_name", `Una opción de «${it.name}» necesita un nombre de hasta ${L.maxOptionName} caracteres.`, where);
          }
          if (!Number.isInteger(o.price) || o.price < 0 || o.price > L.maxPrice) {
            return fail("invalid_option_price", `El precio de «${o.name}» en «${it.name}» debe ser un entero entre 0 y ${L.maxPrice}.`, where);
          }
          if (it.variants.length + it.extras.length > L.maxOptions) {
            return fail("too_many_options", `«${it.name}» supera las ${L.maxOptions} opciones.`, where);
          }
        }
      }

      // Regla «a tu gusto»: min/max sobre los extras
      if (it.build) {
        const { min, max } = it.build;
        if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min || max > L.maxBuild) {
          return fail("invalid_build", `La regla de armado de «${it.name}» debe tener mínimo ≥ 1 y máximo ≥ mínimo (hasta ${L.maxBuild}).`, where);
        }
        if (it.extras.length < max) {
          return fail("build_not_enough_extras", `«${it.name}» pide elegir hasta ${max} ingredientes, pero solo tiene ${it.extras.length} extras.`, where);
        }
      }
    }
  }
  if (itemCount > L.maxItems) return fail("too_many_items", `Máximo ${L.maxItems} platos en la carta.`);
  return { ok: true, catalog, counts: { categories: cats.length, items: itemCount, options: optCount } };
}

/** Atajo: normaliza + valida lo que llega del panel. */
export function prepareCatalog(raw) {
  const normalized = normalizeCatalog(raw);
  if (!normalized) return { ok: false, error: "invalid_catalog", message: "El catálogo no tiene el formato esperado." };
  return validateCatalog(normalized);
}
