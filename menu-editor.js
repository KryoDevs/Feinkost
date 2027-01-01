/* Editor de carta del panel (/admin.html): lógica pura y testeable.
 *
 * El servidor (server/menu-editor.js) es la autoridad final; esto replica las
 * transformaciones y las comprobaciones básicas para dar avisos al instante y
 * no mandar cartas inválidas. Sin DOM: se puede importar desde Node.
 */

/** Límites del editor (mismos que el servidor). */
export const LIMITS = {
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

export const KEY_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
export const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** "Arma tu roll" → "arma-tu-roll" (id legible; el servidor valida la forma). */
export function slugify(text, max = 24) {
  return String(text ?? "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
}

/** Primer id libre parecido a `base` (base, base-2, base-3…) dentro de `taken`. */
export function uniqueId(base, taken) {
  const used = new Set(taken || []);
  const root = String(base || "").replace(/-+$/g, "") || "nuevo";
  if (!used.has(root)) return root;
  for (let i = 2; i < 1000; i++) {
    const id = `${root}-${i}`;
    if (!used.has(id)) return id;
  }
  return `${root}-${Date.now().toString(36)}`;
}

/** Ids de plato ya usados en el catálogo. */
export const itemIds = catalog =>
  (catalog || []).flatMap(c => (c.items || []).map(i => i.id));

/** Id de opción (variante/extra) ya usado en un plato. */
export const optionIds = item =>
  [...((item && item.variants) || []), ...((item && item.extras) || [])].map(o => o.id);

export const findCategory = (catalog, key) => (catalog || []).find(c => c.key === key) || null;
export function findItem(catalog, id) {
  for (const c of catalog || []) for (const it of c.items || []) if (it.id === id) return { cat: c, item: it };
  return null;
}

/** Plato nuevo con valores por defecto; el id se genera desde el nombre si falta. */
export function newItem({ categoryKey = "", name = "Nuevo plato", id = null } = {}, taken = []) {
  return {
    id: id && ID_RE.test(id) ? id : uniqueId(id || slugify(name, 40) || "plato", taken),
    name,
    description: "",
    price: 0,
    img: null,
    featured: false,
    available: true,
    build: null,
    variants: [],
    extras: [],
    categoryKey,
  };
}

/** Variante o extra nuevos (con id libre dentro del plato). */
export function newOption(kind, name, taken, price = 0) {
  const root = slugify(name, 40) || (kind === "variant" ? "variante" : "extra");
  return { id: uniqueId(root, taken), name, price, kind };
}

/** Mueve un elemento dentro de un array (delta -1/+1). Devuelve copia. */
export function moveInArray(arr, index, delta) {
  const list = [...(arr || [])];
  const to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return list;
  [list[index], list[to]] = [list[to], list[index]];
  return list;
}

/** Mueve un plato entre categorías (quita de una, agrega al final de la otra). */
export function moveItemToCategory(catalog, itemId, toKey) {
  let moved = null;
  const next = (catalog || []).map(c => {
    const items = (c.items || []).filter(it => {
      if (it.id !== itemId) return true;
      moved = it;
      return false;
    });
    return { ...c, items };
  });
  if (!moved) return catalog;
  return next.map(c => (c.key === toKey ? { ...c, items: [...c.items, moved] } : c));
}

/** Elimina un plato del catálogo. */
export const removeItem = (catalog, itemId) =>
  (catalog || []).map(c => ({ ...c, items: (c.items || []).filter(it => it.id !== itemId) }));

/** Elimina una categoría completa. */
export const removeCategory = (catalog, key) =>
  (catalog || []).filter(c => c.key !== key);

/**
 * Validación previa en el cliente. Devuelve { ok:true } | { ok:false, message }.
 * El servidor repite la validación (allí es la que manda).
 */
export function validateCatalogClient(catalog) {
  const fail = message => ({ ok: false, message });
  if (!Array.isArray(catalog) || !catalog.length) return fail("La carta necesita al menos una categoría.");
  if (catalog.length > LIMITS.maxCategories) return fail(`Máximo ${LIMITS.maxCategories} categorías.`);
  const catKeys = new Set();
  const ids = new Set();
  let total = 0;
  for (const c of catalog) {
    if (!KEY_RE.test(c.key || "")) return fail(`La clave de categoría «${c.key || "(vacía)"}» no es válida.`);
    if (catKeys.has(c.key)) return fail(`La categoría «${c.key}» está repetida.`);
    catKeys.add(c.key);
    if (!c.name || c.name.length > LIMITS.maxCategoryName) return fail(`La categoría «${c.key}» necesita un nombre (hasta ${LIMITS.maxCategoryName} caracteres).`);
    if (!c.items || !c.items.length) return fail(`La categoría «${c.name}» no tiene platos.`);
    for (const it of c.items) {
      total++;
      if (!ID_RE.test(it.id || "")) return fail(`El id del plato «${it.name || it.id || "?"}» no es válido.`);
      if (ids.has(it.id)) return fail(`El id de plato «${it.id}» está repetido.`);
      ids.add(it.id);
      if (!it.name || it.name.length > LIMITS.maxName) return fail(`«${it.name || it.id}» necesita un nombre (hasta ${LIMITS.maxName} caracteres).`);
      if (String(it.description || "").length > LIMITS.maxDescription) return fail(`La descripción de «${it.name}» supera los ${LIMITS.maxDescription} caracteres.`);
      if (!Number.isFinite(it.price) || it.price < 0 || it.price > LIMITS.maxPrice) return fail(`El precio de «${it.name}» debe ser un número entre 0 y ${LIMITS.maxPrice}.`);
      const optIds = new Set();
      const allOpts = [...(it.variants || []), ...(it.extras || [])];
      if (allOpts.length > LIMITS.maxOptions) return fail(`«${it.name}» supera las ${LIMITS.maxOptions} opciones.`);
      for (const o of allOpts) {
        if (!ID_RE.test(o.id || "")) return fail(`Una opción de «${it.name}» tiene un id inválido.`);
        if (optIds.has(o.id)) return fail(`La opción «${o.id}» de «${it.name}» está repetida.`);
        optIds.add(o.id);
        if (!o.name || o.name.length > LIMITS.maxOptionName) return fail(`Una opción de «${it.name}» necesita nombre (hasta ${LIMITS.maxOptionName}).`);
        if (!Number.isFinite(o.price) || o.price < 0 || o.price > LIMITS.maxPrice) return fail(`El precio de «${o.name}» debe ser un número entre 0 y ${LIMITS.maxPrice}.`);
      }
      if (it.build) {
        const { min, max } = it.build;
        if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min || max > LIMITS.maxBuild) {
          return fail(`La regla de armado de «${it.name}» necesita mínimo ≥ 1 y máximo ≥ mínimo.`);
        }
        if ((it.extras || []).length < max) {
          return fail(`«${it.name}» pide hasta ${max} ingredientes y solo tiene ${(it.extras || []).length} extras.`);
        }
      }
    }
  }
  if (total > LIMITS.maxItems) return fail(`Máximo ${LIMITS.maxItems} platos.`);
  return { ok: true };
}

/** Resumen corto del plato para la tarjeta del editor. */
export const itemSummary = it => {
  const bits = [];
  if (it.variants && it.variants.length) bits.push(`${it.variants.length} variante${it.variants.length > 1 ? "s" : ""}`);
  if (it.extras && it.extras.length) bits.push(`${it.extras.length} extra${it.extras.length > 1 ? "s" : ""}`);
  if (it.build) bits.push(`elige ${it.build.min}–${it.build.max}`);
  return bits.join(" · ");
};

/** "1280×960, 214 KB" a partir de una imagen o data URL (para la vista previa). */
export function readImageFile(file, { maxSide = 1280, quality = 0.82 } = {}) {
  return new Promise((resolve, reject) => {
    if (typeof document === "undefined" || typeof FileReader === "undefined") {
      reject(new Error("Este navegador no permite procesar imágenes."));
      return;
    }
    if (!file || !/^image\/(webp|png|jpeg)$/i.test(file.type || "")) {
      reject(new Error("Elige una imagen WebP, PNG o JPEG."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("No se pudo leer el archivo."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("El archivo no es una imagen válida."));
      img.onload = () => {
        try {
          const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          // WebP si el navegador lo soporta; si no, JPEG
          let url = canvas.toDataURL("image/webp", quality);
          if (!url.startsWith("data:image/webp")) url = canvas.toDataURL("image/jpeg", quality);
          resolve({ dataUrl: url, width: w, height: h });
        } catch {
          reject(new Error("No se pudo procesar la imagen."));
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/** URL con la que se ve una foto en el panel (misma regla que app.js). */
export function photoSrc(img) {
  const v = typeof img === "string" ? img.trim() : "";
  if (!v) return "";
  if (/^(https?:|data:image\/|\/)/i.test(v)) return v;
  return `photos/${v}`;
}
