/* Feinkost Foodtruck — lógica de menú, carrito y pedido por WhatsApp.
 *
 * Diseño:
 * - Las funciones puras (esc, fmt, computeTotals, applyDelta, buildOrderMessage)
 *   no tocan el DOM y son las que se testean en tests/app.test.mjs.
 * - El init() solo corre en el navegador; al importar este módulo desde Node
 *   (tests) no se toca `document`.
 */

/* ===== Configuración centralizada (única fuente de verdad) =====
 * Todos los datos del negocio viven aquí: WhatsApp, ubicación, horarios,
 * redes y textos. index.html no repite ninguno: usa marcadores
 * [data-site], [data-wa-link], [data-map-link] y [data-ig-link] que
 * renderSiteInfo() rellena al cargar, y el JSON-LD se genera con
 * buildJsonLd(). Para cambiar un dato, edita solo este objeto. */
export const SITE = {
  name: "Feinkost Foodtruck",
  wa: "56949063435", // número de WhatsApp, sin + ni espacios
  waDisplay: "+56 9 4906 3435",
  lat: -40.0700153,
  lng: -72.8667365,
  street: "Av. Vicuña Mackenna",
  number: "829",
  locality: "Paillaco",
  region: "Los Ríos",
  countryName: "Chile",
  countryCode: "CL",
  instagram: "https://www.instagram.com/feinkost_foodtruck",
  instagramHandle: "@feinkost_foodtruck",
  siteUrl: "https://feinkost.vercel.app",
  cuisine: "Comida asiática",
  priceRange: "$$",
  description: "Comida asiática en Paillaco: handrolls, onigiris, sushi burger, ramen, kimbap y pollo picante. Pedidos por WhatsApp.",
  hours: [
    { label: "Lunes a viernes", short: "Lun–vie",
      days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
      open: "10:00", close: "22:30" },
    { label: "Sábado y domingo", short: "Sáb–dom",
      days: ["Saturday", "Sunday"],
      open: "16:30", close: "22:30" },
  ],
};

/* ===== Derivados de SITE (funciones puras, testeables) ===== */
export const address = (site = SITE) => `${site.street} ${site.number}`;
export const localityLine = (site = SITE) => `${site.locality}, ${site.region}`;
export const fullLocality = (site = SITE) =>
  `${site.locality}, ${site.region}, ${site.countryName}`;
export const waUrl = (site = SITE) => `https://wa.me/${site.wa}`;
export const waUrlWithText = (text, site = SITE) =>
  `${waUrl(site)}?text=${encodeURIComponent(text)}`;
export const mapsUrl = (site = SITE) =>
  `https://www.google.com/maps/search/?api=1&query=${site.lat},${site.lng}`;
export const wazeUrl = (site = SITE) =>
  `https://waze.com/ul?ll=${site.lat},${site.lng}&navigate=yes`;

/** Un {label, range} por bloque de horario: "Lunes a viernes" / "10:00 – 22:30". */
export const hoursItems = (site = SITE) =>
  site.hours.map(h => ({ label: h.label, range: `${h.open} – ${h.close}` }));

/** Resumen compacto para la barra de datos: "Lun–vie 10:00–22:30 · Sáb–dom 16:30–22:30". */
export const hoursSummary = (site = SITE) =>
  site.hours.map(h => `${h.short} ${h.open}–${h.close}`).join(" · ");

/** Textos que se inyectan en index.html mediante [data-site="clave"]. */
export const siteStrings = (site = SITE) => ({
  name: site.name,
  waDisplay: site.waDisplay,
  address: address(site),
  street: site.street,
  localityLine: localityLine(site),
  localityFull: fullLocality(site),
  instagramHandle: site.instagramHandle,
  hoursSummary: hoursSummary(site),
  footerLine: `${site.name} · ${fullLocality(site)}`,
});

/** JSON-LD schema.org (FoodEstablishment) generado desde SITE. */
export function buildJsonLd(site = SITE){
  return {
    "@context": "https://schema.org",
    "@type": "FoodEstablishment",
    name: site.name,
    description: site.description,
    telephone: `+${site.wa}`,
    url: site.siteUrl,
    image: `${site.siteUrl}/og-image.png`,
    logo: `${site.siteUrl}/logo.png`,
    servesCuisine: site.cuisine,
    priceRange: site.priceRange,
    hasMenu: `${site.siteUrl}/#menu`,
    acceptsReservations: false,
    currenciesAccepted: "CLP",
    paymentAccepted: "Efectivo, transferencia",
    sameAs: [site.instagram, waUrl(site)],
    potentialAction: {
      "@type": "OrderAction",
      target: { "@type": "EntryPoint", urlTemplate: waUrl(site) },
    },
    address: {
      "@type": "PostalAddress",
      streetAddress: address(site),
      addressLocality: site.locality,
      addressRegion: site.region,
      addressCountry: site.countryCode,
    },
    geo: { "@type": "GeoCoordinates", latitude: site.lat, longitude: site.lng },
    openingHoursSpecification: site.hours.map(h => ({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: h.days,
      opens: h.open,
      closes: h.close,
    })),
  };
}

/* ===== Datos del menú (única fuente de verdad) =====
 * Campos por ítem:
 *   id, n (nombre), p (precio base CLP), d (descripción), img (archivo en photos/)
 *   featured: true      → aparece en la pestaña "Destacados"
 *   available: false    → se muestra "Agotado" y no se puede pedir
 *   variants: [{id,n,p}] → opción obligatoria; p = delta sobre el precio base
 *   extras:   [{id,n,p}] → opciones opcionales acumulables
 */
export const CATS = [
  {k:"rolls", n:"Rolls especiales", items:[
    {id:"r1",img:"california.webp",n:"California Rolls",p:4500,d:"Palta, pepino, sésamo y kanikama. 10 cortes."},
    {id:"r2",img:"futomaki.webp",n:"Futomaki Rolls",p:6000,d:"Queso Philadelphia, pepino, camarón, atún, kanikama y palta. 10 cortes."},
    {id:"r3",img:"kaito.webp",n:"Kaito Rolls",p:5500,d:"Queso Philadelphia, atún, palta y pepino. 10 cortes."},
    {id:"r4",img:"avocado.webp",n:"Avocado Rolls",p:5500,d:"Lechuga, palta, pepino y pollo apanado. 10 cortes."},
    {id:"r5",img:"kuliichi.webp",n:"Kuliichi Rolls (roll frito)",p:5500,d:"Queso Philadelphia, camarón, pepino, palta y salsa tampico. 10 cortes."},
    {id:"r6",img:"sakura.webp",n:"Sakura Rolls",p:7400,d:"Salmón, queso Philadelphia, palta y pepino. 10 cortes.",featured:true},
    {id:"r7",img:"golden.webp",n:"Futomaki Golden (roll frito)",p:6400,d:"Queso Philadelphia, pepino, camarón, atún, palta y kanikama. 10 cortes."}]},
  {k:"hr", n:"Handrolls y onigiris", items:[
    {id:"hr1",img:"handroll-queso.webp",n:"Handroll normal",p:3700,d:"Relleno con palta y queso, envuelto en panko dorado."},
    {id:"hr2",img:"handrolls.webp",n:"Handroll XL",p:6900,d:"Tamaño XL, relleno con palta y queso, envuelto en panko dorado.",featured:true},
    {id:"hr3",img:"handroll-kilo.webp",n:"Handroll de kilo",p:9900,d:"Nuestro handroll más grande, para compartir."},
    {id:"hr4",img:"onigiri.webp",n:"Onigiri",p:1000,d:"Arroz con relleno de pollo y queso Philadelphia, con alga nori."},
    {id:"hr5",img:"kimbap.webp",n:"Kimbap",p:3500,d:"Rollo coreano con arroz y verduras frescas."}]},
  {k:"sb", n:"Sushi Burger", items:[
    {id:"sb1",img:"sushiburger.webp",n:"Sushi Burger",p:6900,featured:true,
     d:"Base de queso Philadelphia, palta, cebollín y pimiento rojo. Incluye porción pequeña de papas fritas.",
     variants:[
       {id:"pollo-mechado",n:"Pollo mechado",p:0},
       {id:"pollo-apanado",n:"Pollo apanado",p:0},
       {id:"camaron",n:"Camarón",p:1000},
       {id:"salmon",n:"Salmón ahumado o fresco",p:2000}],
     extras:[
       {id:"cebollin",n:"Cebollín",p:500},
       {id:"pimiento",n:"Pimiento rojo",p:500},
       {id:"pepino",n:"Pepino",p:500},
       {id:"palta",n:"Palta",p:700}]}]},
  {k:"ram", n:"Ramen y pollo", items:[
    {id:"rm1",img:"ramen.webp",n:"Ramen pollo",p:6900,d:"Caldo intenso, pollo crujiente, huevo, hongos y nori."},
    {id:"rm2",img:"pollopicante.webp",n:"Pollo picante",p:3800,d:"Pollo bañado en salsa picante coreana, con sésamo y cebollín."}]},
  {k:"pap", n:"Papitas fritas", items:[
    {id:"pp1",n:"Papitas fritas",p:3000,d:"Porción de papitas fritas, clásica o grande.",
     variants:[{id:"clasica",n:"Porción clásica",p:0},{id:"grande",n:"Porción grande",p:2000}],
     extras:[{id:"salsa-blanca",n:"Salsa blanca con o sin merkén",p:1500}]},
    {id:"pp2",n:"Salchipapa",p:4000,d:"Papas fritas con salchicha."},
    {id:"pp3",n:"Pop corn de pollo con papas",p:5000,d:"Pop corn de pollo acompañado de papas fritas."},
    {id:"pp4",n:"2 a 3 alitas + papitas",p:5000,d:"Alitas con papas fritas."},
    {id:"pp5",n:"6 alitas + papitas",p:10000,d:"Seis alitas con papas fritas."}]},
  {k:"dob", n:"Dobladitas", items:[
    {id:"db1",img:"dobladita-queso-pollo.webp",n:"Dobladita queso pollo",p:2500,d:"Queso derretido con pollo desmenuzado."},
    {id:"db2",img:"dobladita-jamon-queso.webp",n:"Dobladita jamón queso",p:2000,d:"Jamón y queso fundido."},
    {id:"db3",img:"dobladita-churrasco.webp",n:"Dobladita churrasco queso",p:3000,d:"Churrasco y queso fundido."}]}
];
export const ALL = CATS.flatMap(c => c.items.map(i => ({...i, cat:c.n, catKey:c.k})));

/* ===== Funciones puras (testeables, sin DOM) ===== */
export const esc = s => String(s).replace(/[&<>"']/g, c => ({
  "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
}[c]));

export const fmt = n => "$" + Number(n).toLocaleString("es-CL");

export const findItem = id => ALL.find(x => x.id === id) || null;

/** Quita tildes y pasa a minúsculas para buscar. */
export const normalize = s => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export const categoryOf = key => CATS.find(c => c.k === key) || null;
export const isFeatured = item => item.featured === true;
export const isAvailable = item => item.available !== false;

/** Busca una variante por id; null si el ítem no tiene variantes o el id no existe. */
export function findVariant(item, variantId){
  if (!item || !item.variants || !item.variants.length) return null;
  return item.variants.find(v => v.id === variantId) || null;
}
export function findExtra(item, extraId){
  if (!item || !item.extras) return null;
  return item.extras.find(e => e.id === extraId) || null;
}

/**
 * Clave de línea del carrito.
 *   "r1"                          → ítem simple
 *   "sb1|pollo-mechado|palta,pepino" → con variante y extras (ordenados)
 */
export function cartKey(id, variantId, extraIds){
  const v = variantId || "-";
  const e = (extraIds && extraIds.length) ? [...extraIds].sort().join(",") : "-";
  if (v === "-" && e === "-") return id;
  return `${id}|${v}|${e}`;
}

/** Inversa de cartKey → {id, variant, extras[]}. */
export function parseCartKey(key){
  const [id, v, e] = String(key).split("|");
  return {
    id,
    variant: (v && v !== "-") ? v : null,
    extras: (e && e !== "-") ? e.split(",").filter(Boolean) : [],
  };
}

/** Precio unitario de una línea (base + variante + extras). */
export function unitPrice(item, variantId, extraIds){
  if (!item) return 0;
  let price = item.p;
  const v = findVariant(item, variantId);
  if (v) price += v.p || 0;
  for (const ex of (extraIds || [])){
    const e = findExtra(item, ex);
    if (e) price += e.p || 0;
  }
  return price;
}

/** Etiqueta legible de una línea: "Sushi Burger · Pollo mechado · + Palta". */
export function lineLabel(key){
  const {id, variant, extras} = parseCartKey(key);
  const item = findItem(id);
  if (!item) return null;
  const parts = [item.n];
  const v = findVariant(item, variant);
  if (v) parts.push(v.n);
  if (extras.length){
    const names = extras.map(ex => (findExtra(item, ex) || {n: ex}).n);
    parts.push("+ " + names.join(", "));
  }
  return parts.join(" · ");
}

/** Resuelve una clave de carrito en un objeto listo para pintar / calcular. */
export function resolveLine(key){
  const {id, variant, extras} = parseCartKey(key);
  const item = findItem(id);
  if (!item) return null;
  const v = findVariant(item, variant);
  return {
    key, id, item, variant, extras,
    variantName: v ? v.n : null,
    extraNames: extras.map(ex => (findExtra(item, ex) || {n: ex}).n),
    label: lineLabel(key),
    unit: unitPrice(item, variant, extras),
    available: isAvailable(item),
  };
}

/**
 * ¿Se puede pedir esta combinación?
 * - ítem inexistente → no
 * - ítem agotado → no
 * - ítem con variantes y sin variante válida → no
 * - extra desconocido → se ignora (no invalida)
 */
export function canOrder(key){
  const {id, variant} = parseCartKey(key);
  const item = findItem(id);
  if (!item || !isAvailable(item)) return false;
  if (item.variants && item.variants.length && !findVariant(item, variant)) return false;
  return true;
}

export function computeTotals(cart){
  let n = 0, t = 0;
  for (const key in cart){
    const line = resolveLine(key);
    if (!line) continue; // ids eliminados del menú no rompen el total
    n += cart[key];
    t += line.unit * cart[key];
  }
  return {n, t};
}

/** Devuelve un nuevo carrito con `d` unidades aplicadas; lo borra al llegar a 0. */
export function applyDelta(cart, key, d){
  const next = {...cart};
  const q = (next[key] || 0) + d;
  if (q <= 0) delete next[key];
  else next[key] = q;
  return next;
}

export function buildOrderMessage(cart, name, notes){
  let msg = "Hola Feinkost! Quiero hacer este pedido:\n";
  for (const key in cart){
    const line = resolveLine(key);
    if (!line) continue;
    msg += `- ${cart[key]}× ${line.label} (${fmt(line.unit * cart[key])})\n`;
  }
  msg += `\nTotal: ${fmt(computeTotals(cart).t)}`;
  if (name) msg += `\nNombre: ${name}`;
  if (notes) msg += `\nNotas: ${notes}`;
  return msg;
}

/* ===== Búsqueda y filtrado del menú (puro) ===== */
/**
 * Filtra el menú por categoría y texto libre.
 * Busca en nombre, descripción, categoría y nombres de variantes/extras.
 * Devuelve [{k,n,items:[...]}] omitiendo categorías vacías.
 */
export function filterMenu(cats, {cat = "todas", query = "", featuredOnly = false} = {}){
  const q = normalize(query.trim());
  const match = item => {
    if (featuredOnly && !isFeatured(item)) return false;
    if (!q) return true;
    const hay = [
      item.n, item.d, item.cat,
      ...(item.variants || []).map(v => v.n),
      ...(item.extras || []).map(e => e.n),
    ].join(" ").toLowerCase();
    return normalize(hay).includes(q);
  };
  const out = [];
  for (const c of cats){
    if (cat !== "todas" && cat !== "destacados" && c.k !== cat) continue;
    const items = c.items.filter(match);
    if (items.length) out.push({k: c.k, n: c.n, items});
  }
  return out;
}

/** Cuenta total de resultados de filterMenu. */
export const countResults = groups => groups.reduce((a, g) => a + g.items.length, 0);

/** ¿Hay algún ítem agotado en el menú? (para avisos) */
export const hasSoldOut = (cats = CATS) =>
  cats.some(c => c.items.some(i => !isAvailable(i)));

/* ===== Lógica del DOM (solo en navegador) ===== */
const STORE_KEY = "feinkost.cart.v2";
const STORE_V1 = "feinkost.cart.v1";
let cart = loadCart();
let active = "todas";
let query = "";
const collapsed = new Set(); // categorías cerradas por el usuario
let lastFocus = null; // para restaurar el foco al cerrar el drawer

const $ = s => document.querySelector(s);

/** Migra v1 (id → cantidad) a v2 (clave de línea → cantidad). */
export function migrateCart(rawV1 = {}){
  const out = {};
  for (const id in rawV1){
    const item = findItem(id);
    const qty = Number(rawV1[id]);
    if (!item || !Number.isFinite(qty) || qty <= 0) continue;
    // Si tiene variantes, la primera es la opción por defecto razonable
    const variant = item.variants && item.variants.length ? item.variants[0].id : null;
    const key = cartKey(id, variant, []);
    if (canOrder(key)) out[key] = Math.min(Math.floor(qty), 99);
  }
  return out;
}

function loadCart(){
  try {
    const rawV2 = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    const clean = {};
    for (const key in rawV2){
      const qty = Number(rawV2[key]);
      if (Number.isFinite(qty) && qty > 0 && canOrder(key)) clean[key] = Math.min(Math.floor(qty), 99);
    }
    if (Object.keys(clean).length) return clean;
    // Sin datos v2: intentar migrar v1
    const rawV1 = JSON.parse(localStorage.getItem(STORE_V1) || "{}");
    const migrated = migrateCart(rawV1);
    if (Object.keys(migrated).length){
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(migrated));
        localStorage.removeItem(STORE_V1);
      } catch {}
    }
    return migrated;
  } catch {
    return {};
  }
}

function saveCart(){
  try { localStorage.setItem(STORE_KEY, JSON.stringify(cart)); } catch {}
}

/* ===== Pestañas + búsqueda ===== */
function renderTabs(){
  const tabs = [["todas","Todo"], ["destacados","★ Destacados"], ...CATS.map(c => [c.k, c.n])];
  $("#tabs").innerHTML = tabs.map(([k,l]) =>
    `<button type="button" role="tab" class="tab" aria-selected="${k===active}" aria-controls="menuList" data-tab="${k}">${esc(l)}</button>`
  ).join("");
}

/* ===== Tarjetas del menú ===== */
function cardHTML(m, catKey){
  const pic = m.img
    ? `<img class="card-img" src="photos/${m.img}" alt="${esc(m.n)}" loading="lazy" width="800" height="600">`
    : "";
  const out = !isAvailable(m);
  const badges = [
    isFeatured(m) ? `<span class="badge badge-star">★ Destacado</span>` : "",
    out ? `<span class="badge badge-out">Agotado</span>` : "",
  ].join("");
  return `<article class="card${m.img ? " has-img" : ""}${out ? " is-out" : ""}" data-card="${m.id}" data-cat="${catKey}">
    ${pic}
    <div class="card-body">
      <div class="card-top"><h4>${esc(m.n)}</h4><span class="price">${fmt(m.p)}</span></div>
      <p>${esc(m.d)}</p>
      ${badges ? `<div class="badges">${badges}</div>` : ""}
      <div class="card-foot">${controlHTML(m)}</div>
    </div>
  </article>`;
}

/** Contenido de la barra de la tarjeta: agregar / stepper / selector de variantes. */
function controlHTML(m){
  if (!isAvailable(m)) return `<span class="sold-out">No disponible hoy</span>`;

  // Ítems con variantes o extras: el botón abre el configurador de la tarjeta
  if ((m.variants && m.variants.length) || (m.extras && m.extras.length)){
    const n = countForItem(m.id);
    return `<button type="button" class="add add-config" data-config="${m.id}" aria-haspopup="dialog">${n ? `Editar (${n})` : "+ Agregar"}</button>`;
  }

  const key = cartKey(m.id, null, []);
  const q = cart[key] || 0;
  if (q) return stepperHTML(key, q, m.n);
  return `<button type="button" class="add" data-act="+" data-key="${esc(key)}">+ Agregar</button>`;
}

function stepperHTML(key, q, label){
  return `<div class="stepper" role="group" aria-label="Cantidad de ${esc(label)}">
    <button type="button" data-act="-" data-key="${esc(key)}" aria-label="Quitar uno">−</button>
    <span aria-live="polite">${q}</span>
    <button type="button" data-act="+" data-key="${esc(key)}" aria-label="Agregar uno">+</button>
  </div>`;
}

/** Unidades totales de un ítem (sumando todas sus variantes/extras). */
function countForItem(id){
  let n = 0;
  for (const key in cart){
    const p = parseCartKey(key);
    if (p.id === id) n += cart[key];
  }
  return n;
}

function renderMenu(){
  const isFeaturedTab = active === "destacados";
  const groups = filterMenu(CATS, {cat: active, query, featuredOnly: isFeaturedTab});
  const total = countResults(groups);
  const list = $("#menuList");

  if (!groups.length){
    list.innerHTML = `<div class="menu-empty">
      <p><b>Sin resultados${query ? ` para “${esc(query)}”` : ""}.</b></p>
      <p>Prueba con otro nombre o <button type="button" class="linkbtn" data-clear>ver todo el menú</button>.</p>
    </div>`;
    return;
  }

  list.innerHTML = groups.map(g => {
    const isClosed = collapsed.has(g.k) && !query && !isFeaturedTab;
    const count = g.items.length;
    return `<section class="menu-block${isClosed ? " collapsed" : ""}" data-block="${g.k}">
      <h3>
        <button type="button" class="cat-toggle" data-toggle="${g.k}" aria-expanded="${!isClosed}" aria-controls="grid-${g.k}">
          <span class="chev" aria-hidden="true">▾</span>
          <span>${esc(g.n)}</span>
          <span class="count">${count} ${count === 1 ? "opción" : "opciones"}</span>
        </button>
      </h3>
      <div class="cards" id="grid-${g.k}">${g.items.map(m => cardHTML(m, g.k)).join("")}</div>
    </section>`;
  }).join("");

  if (query && total) {
    list.insertAdjacentHTML("afterbegin",
      `<p class="search-meta">${total} ${total === 1 ? "resultado" : "resultados"} para “${esc(query)}”</p>`);
  }
}

/** Actualiza solo el control de una tarjeta tras cambiar el carrito. */
function updateCard(id){
  const card = document.querySelector(`.card[data-card="${id}"]`);
  if (!card) return;
  const foot = card.querySelector(".card-foot");
  const m = findItem(id);
  if (foot && m) foot.innerHTML = controlHTML(m);
}

/* ===== Configurador de variantes/extras (modal) ===== */
let configState = null; // {id, variant, extras:Set}

function openConfig(id){
  const m = findItem(id);
  if (!m || !isAvailable(m)) return;
  lastFocus = document.activeElement;
  configState = {
    id,
    variant: m.variants && m.variants.length ? m.variants[0].id : null,
    extras: new Set(),
  };
  renderConfig();
  const cfg = $("#config");
  cfg.classList.add("open");
  $("#scrim").classList.add("show");
  document.body.style.overflow = "hidden";
  cfg.setAttribute("aria-hidden", "false");
  cfg.addEventListener("keydown", onConfigKeydown);
  const first = cfg.querySelector("input, button");
  if (first) first.focus();
}

function closeConfig(){
  const cfg = $("#config");
  if (!cfg.classList.contains("open")) return;
  cfg.classList.remove("open");
  cfg.setAttribute("aria-hidden", "true");
  $("#scrim").classList.remove("show");
  if (!$("#drawer").classList.contains("open")) document.body.style.overflow = "";
  cfg.removeEventListener("keydown", onConfigKeydown);
  configState = null;
  if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
  lastFocus = null;
}

function onConfigKeydown(e){
  if (e.key === "Escape"){ e.preventDefault(); closeConfig(); return; }
  if (e.key !== "Tab") return;
  const f = [...$("#config").querySelectorAll("button, input, [href], [tabindex]:not([tabindex='-1'])")]
    .filter(el => !el.disabled && el.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
}

function renderConfig(){
  if (!configState) return;
  const m = findItem(configState.id);
  const body = $("#configBody");
  if (!m){ closeConfig(); return; }

  const variantBlock = (m.variants && m.variants.length) ? `
    <fieldset class="opt-group">
      <legend>Elige una opción</legend>
      ${m.variants.map((v,i) => `
        <label class="opt">
          <input type="radio" name="variant" value="${esc(v.id)}" ${configState.variant === v.id ? "checked" : ""}>
          <span class="opt-n">${esc(v.n)}</span>
          <span class="opt-p">${v.p ? "+" + fmt(v.p) : ""}</span>
        </label>`).join("")}
    </fieldset>` : "";

  const extrasBlock = (m.extras && m.extras.length) ? `
    <fieldset class="opt-group">
      <legend>Extras (opcional)</legend>
      ${m.extras.map(e => `
        <label class="opt">
          <input type="checkbox" name="extra" value="${esc(e.id)}" ${configState.extras.has(e.id) ? "checked" : ""}>
          <span class="opt-n">${esc(e.n)}</span>
          <span class="opt-p">+${fmt(e.p)}</span>
        </label>`).join("")}
    </fieldset>` : "";

  const extraPrices = [...configState.extras]
    .map(id => findExtra(m, id))
    .filter(Boolean)
    .reduce((a, e) => a + (e.p || 0), 0);
  const unit = unitPrice(m, configState.variant, [...configState.extras]);

  body.innerHTML = `
    <div class="cfg-head">
      ${m.img ? `<img class="cfg-img" src="photos/${m.img}" alt="" width="96" height="96">` : ""}
      <div>
        <h3 id="cfgTitle">${esc(m.n)}</h3>
        <p class="cfg-desc">${esc(m.d)}</p>
      </div>
    </div>
    ${variantBlock}
    ${extrasBlock}
    <div class="cfg-foot">
      <div class="cfg-total"><small>Precio unitario</small><b id="cfgPrice">${fmt(unit)}</b></div>
      <div class="cfg-actions">
        <button type="button" class="btn-ghost-sm" id="cfgCancel">Cancelar</button>
        <button type="button" class="add cfg-add" id="cfgAdd">Agregar al pedido</button>
      </div>
    </div>`;

  $("#cfgAdd").onclick = () => {
    const key = cartKey(configState.id, configState.variant, [...configState.extras]);
    if (!canOrder(key)){ toast("Elige una opción válida"); return; }
    cart = applyDelta(cart, key, 1);
    saveCart();
    toast(`${lineLabel(key)} agregado`);
    closeConfig();
    updateCard(m.id);
    renderCart();
  };
  $("#cfgCancel").onclick = closeConfig;

  body.querySelectorAll('input[name="variant"]').forEach(r =>
    r.addEventListener("change", () => { configState.variant = r.value; refreshConfigPrice(); }));
  body.querySelectorAll('input[name="extra"]').forEach(c =>
    c.addEventListener("change", () => {
      if (c.checked) configState.extras.add(c.value); else configState.extras.delete(c.value);
      refreshConfigPrice();
    }));
}

function refreshConfigPrice(){
  if (!configState) return;
  const m = findItem(configState.id);
  const el = $("#cfgPrice");
  if (m && el) el.textContent = fmt(unitPrice(m, configState.variant, [...configState.extras]));
}

/* ===== Carrito (drawer) ===== */
function renderCart(){
  const {n, t} = computeTotals(cart);
  $("#count").textContent = n;
  $("#openCart").setAttribute("aria-label", `Ver tu pedido, ${n} ${n === 1 ? "producto" : "productos"}`);
  $("#total").textContent = fmt(t);
  $("#barTotal").textContent = `${n} ${n === 1 ? "producto" : "productos"} · ${fmt(t)}`;
  $("#sticky").classList.toggle("show", n > 0);
  $("#send").disabled = n === 0;

  const keys = Object.keys(cart);
  $("#lines").innerHTML = keys.length ? keys.map(key => {
    const line = resolveLine(key);
    if (!line) return "";
    return `<div class="line">
      <div class="line-info">
        <b>${esc(line.item.n)}</b>
        ${line.variantName || line.extraNames.length
          ? `<small class="line-opts">${[line.variantName, line.extraNames.length ? "+ " + line.extraNames.join(", ") : ""].filter(Boolean).map(esc).join(" · ")}</small>`
          : ""}
        <small>${cart[key]} × ${fmt(line.unit)}</small>
      </div>
      ${stepperHTML(key, cart[key], line.item.n)}
    </div>`;
  }).filter(Boolean).join("") : `<p class="empty">Tu pedido está vacío.<br>Agrega algo del menú para empezar.</p>`;
}

let toastTimer;
function toast(msg){
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 1900);
}

function change(key, d){
  const line = resolveLine(key);
  if (!line || !line.available) return;
  cart = applyDelta(cart, key, d);
  saveCart();
  if (d > 0 && cart[key] === 1) toast(`${line.label} agregado`);
  updateCard(line.id);   // update localizado, sin re-render del menú completo
  renderCart();
}

function clearCart(){
  if (!Object.keys(cart).length) return;
  if (!confirm("¿Vaciar todo tu pedido?")) return;
  cart = {};
  saveCart();
  renderMenu();
  renderCart();
  toast("Pedido vaciado");
}

/* ===== Drawer del carrito: focus trap + restauración de foco ===== */
function openCart(){
  lastFocus = document.activeElement;
  $("#drawer").classList.add("open");
  $("#drawer").setAttribute("aria-hidden", "false");
  $("#drawer").removeAttribute("inert");
  $("#scrim").classList.add("show");
  document.body.style.overflow = "hidden";
  $("#drawer").addEventListener("keydown", onDrawerKeydown);
  $("#closeCart").focus();
}

function onDrawerKeydown(e){
  if (e.key !== "Tab") return;
  const f = [...$("#drawer").querySelectorAll(
    "button, input, textarea, a[href], [tabindex]:not([tabindex='-1'])"
  )].filter(el => !el.disabled && el.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first){
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last){
    e.preventDefault();
    first.focus();
  }
}

function closeCart(){
  $("#drawer").classList.remove("open");
  $("#drawer").setAttribute("aria-hidden", "true");
  $("#drawer").setAttribute("inert", "");
  $("#scrim").classList.remove("show");
  if (!$("#config").classList.contains("open")) document.body.style.overflow = "";
  $("#drawer").removeEventListener("keydown", onDrawerKeydown);
  if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
  lastFocus = null;
}

/* ===== Envío por WhatsApp: anchor real en vez de window.open ===== */
function sendOrder(){
  const {n} = computeTotals(cart);
  if (!n){ toast("Agrega productos a tu pedido primero"); return; }
  const msg = buildOrderMessage(cart, $("#nm").value.trim(), $("#nt").value.trim());
  if (msg.length > MSG_MAX){ toast("Tu pedido es muy largo para WhatsApp; quita algunos ítems"); return; }
  const a = document.createElement("a");
  a.href = waUrlWithText(msg);
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
  $("#nm").value = "";
  $("#nt").value = "";
  toast("Pedido enviado por WhatsApp");
}

/* ===== Datos del negocio: rellena el HTML desde SITE ===== */
/** Largo máximo del mensaje de pedido (WhatsApp acepta ~2000 caracteres). */
const MSG_MAX = 1800;

function renderSiteInfo(){
  const values = siteStrings();
  document.querySelectorAll("[data-site]").forEach(el => {
    const v = values[el.dataset.site];
    if (v != null) el.textContent = v;
  });

  // Horarios: un <li> por bloque definido en SITE.hours
  document.querySelectorAll("[data-hours]").forEach(ul => {
    ul.innerHTML = hoursItems().map(h =>
      `<li><span>${esc(h.label)}</span><span>${esc(h.range)}</span></li>`
    ).join("");
  });

  // Enlaces: un único lugar (SITE) define número, mapa e Instagram
  document.querySelectorAll("[data-wa-link]").forEach(a => a.setAttribute("href", waUrl()));
  document.querySelectorAll("[data-map-link]").forEach(a => a.setAttribute("href", mapsUrl()));
  document.querySelectorAll("[data-waze-link]").forEach(a => a.setAttribute("href", wazeUrl()));
  document.querySelectorAll("[data-ig-link]").forEach(a => a.setAttribute("href", SITE.instagram));

  // og:image / twitter:image absolutas (redes sociales exigen URL completa)
  document.querySelectorAll('[data-og-image]').forEach(el =>
    el.setAttribute("content", `${SITE.siteUrl}/og-image.png`));

  // JSON-LD generado desde SITE (el bloque estático del HTML se descarta)
  const ld = document.getElementById("ld");
  if (ld) ld.textContent = JSON.stringify(buildJsonLd(), null, 2);
}

/* ===== Menú móvil (hamburguesa) ===== */
function setNavOpen(open){
  const nav = $("#nav");
  const btn = $("#navToggle");
  if (!nav || !btn) return;
  nav.classList.toggle("open", open);
  btn.setAttribute("aria-expanded", String(open));
  btn.setAttribute("aria-label", open ? "Cerrar menú" : "Abrir menú");
}

function closeNav(){
  if ($("#nav")?.classList.contains("open")) setNavOpen(false);
}

/* ===== PWA: banner de instalación ===== */
let installEvent = null;

function setupInstallPrompt(){
  window.addEventListener("beforeinstallprompt", e => {
    e.preventDefault();
    installEvent = e;
    const bar = $("#installBar");
    if (bar) bar.hidden = false;
  });
  const bar = $("#installBar");
  const btn = $("#installBtn");
  const close = $("#installClose");
  if (btn) btn.onclick = async () => {
    if (!installEvent) return;
    installEvent.prompt();
    await installEvent.userChoice.catch(() => {});
    installEvent = null;
    if (bar) bar.hidden = true;
  };
  if (close) close.onclick = () => { if (bar) bar.hidden = true; };
  window.addEventListener("appinstalled", () => { if (bar) bar.hidden = true; });
}

/* ===== Init ===== */
function init(){
  renderSiteInfo();
  renderTabs();
  renderMenu();
  renderCart();
  // El drawer arranca cerrado e inerte (no enfocable con Tab)
  $("#drawer").setAttribute("inert", "");
  $("#drawer").setAttribute("aria-hidden", "true");
  $("#config").setAttribute("aria-hidden", "true");

  document.addEventListener("click", e => {
    // Pestañas de categoría
    const t = e.target.closest("[data-tab]");
    if (t){
      active = t.dataset.tab;
      renderTabs();
      renderMenu();
      const first = document.querySelector("#tabs [role=tab][aria-selected=true]");
      if (first) first.focus();
      return;
    }
    // Colapsar / expandir categoría
    const tg = e.target.closest("[data-toggle]");
    if (tg){
      const k = tg.dataset.toggle;
      if (collapsed.has(k)) collapsed.delete(k); else collapsed.add(k);
      renderMenu();
      const again = document.querySelector(`[data-toggle="${k}"]`);
      if (again) again.focus();
      return;
    }
    // Limpiar búsqueda desde el estado vacío
    if (e.target.closest("[data-clear]")){
      query = "";
      const box = $("#search");
      if (box) box.value = "";
      renderMenu();
      if (box) box.focus();
      return;
    }
    // Stepper / agregar simple
    const b = e.target.closest("button[data-act]");
    if (b){
      change(b.dataset.key, b.dataset.act === "+" ? 1 : -1);
      return;
    }
    // Botón "Agregar" de la sección estrella (sushi burger con configurador)
    const add = e.target.closest("button[data-add]");
    if (add){
      const id = add.dataset.add;
      const m = findItem(id);
      if (m && ((m.variants && m.variants.length) || (m.extras && m.extras.length))) openConfig(id);
      else change(cartKey(id, null, []), 1);
      return;
    }
    // Abrir configurador desde la tarjeta
    const cfg = e.target.closest("button[data-config]");
    if (cfg){ openConfig(cfg.dataset.config); return; }
    // Vaciar pedido
    if (e.target.closest("#clearCart")){ clearCart(); return; }
  });

  // Búsqueda en vivo (debounce simple)
  const search = $("#search");
  if (search){
    let tmr;
    search.addEventListener("input", () => {
      clearTimeout(tmr);
      tmr = setTimeout(() => { query = search.value; renderMenu(); }, 120);
    });
  }

  // Navegación de tabs con teclado (WAI-ARIA)
  $("#tabs").addEventListener("keydown", e => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const tabs = [...$("#tabs").querySelectorAll("[role=tab]")];
    const i = tabs.indexOf(document.activeElement);
    if (i === -1) return;
    let next = i;
    if (e.key === "ArrowRight") next = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else next = tabs.length - 1;
    e.preventDefault();
    tabs[next].focus();
    active = tabs[next].dataset.tab;
    renderTabs();
    renderMenu();
    document.querySelector("#tabs [role=tab][aria-selected=true]")?.focus();
  });

  const cfgClose = $("#cfgClose");
  if (cfgClose) cfgClose.onclick = closeConfig;

  // Menú móvil
  const navToggle = $("#navToggle");
  if (navToggle){
    navToggle.onclick = () => setNavOpen(!$("#nav").classList.contains("open"));
  }
  // Cerrar al navegar desde el menú móvil
  $("#navLinks")?.addEventListener("click", e => {
    if (e.target.closest("a")) closeNav();
  });
  // Cerrar al tocar fuera de la cabecera
  document.addEventListener("click", e => {
    if (!$("#nav")?.classList.contains("open")) return;
    if (!e.target.closest(".top")) closeNav();
  });

  $("#openCart").onclick = openCart;
  $("#openCart2").onclick = openCart;
  $("#closeCart").onclick = closeCart;
  $("#send").onclick = sendOrder;
  // Scrim cierra el modal de configuración o el drawer (lo que esté abierto)
  $("#scrim").onclick = () => {
    if ($("#config").classList.contains("open")) closeConfig();
    else closeCart();
  };

  // Cerrar configurador al pulsar fuera de la tarjeta del modal
  $("#config").addEventListener("click", e => {
    if (e.target === $("#config")) closeConfig();
  });

  // PWA: service worker (solo en https o localhost)
  const local = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  if ("serviceWorker" in navigator && (location.protocol === "https:" || local)){
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  setupInstallPrompt();

  document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    if ($("#nav")?.classList.contains("open")){ closeNav(); navToggle?.focus(); return; }
    if ($("#config").classList.contains("open")){ closeConfig(); return; }
    if ($("#drawer").classList.contains("open")) closeCart();
  });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
}
