/* Feinkost Foodtruck — lógica de menú, carrito y pedido por WhatsApp.
 *
 * Diseño:
 * - Las funciones puras (esc, fmt, computeTotals, applyDelta, buildOrderMessage)
 *   no tocan el DOM y son las que se testean en tests/app.test.mjs.
 * - El init() solo corre en el navegador; al importar este módulo desde Node
 *   (tests) no se toca `document`.
 */

import { createOrder, getOrder, getMenu, newClientToken, cartToItems, sendFeedback } from "./api-client.js";
import { readLastOrder, writeLastOrder, clearLastOrder, orderIdFromSearch, isTerminalStatus, orderTtlLabel } from "./order-state.js";
import { setupTheme } from "./theme.js";
export { THEME_KEY, THEME_META, PALETTE_KEY, DEFAULT_PALETTE, PALETTES, PALETTE_META, normalizeTheme, normalizePalette, resolvedTheme, nextTheme, applyTheme, applyPalette, setupTheme } from "./theme.js";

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
  timeZone: "America/Santiago", // zona horaria para el estado "Abierto ahora"
  payment: "Efectivo o transferencia (se coordina por WhatsApp)",
  pickupNote: "Retiro en el local",
  instagram: "https://www.instagram.com/feinkost_foodtruck",
  instagramHandle: "@feinkost_foodtruck",
  siteUrl: "https://feinkost.vercel.app",
  greeting: "Hola Feinkost", // saludo inicial del mensaje de WhatsApp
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
export const telUrl = (site = SITE) => `tel:+${site.wa}`;
export const waUrlWithText = (text, site = SITE) =>
  `${waUrl(site)}?text=${encodeURIComponent(text)}`;
export const mapsUrl = (site = SITE) =>
  `https://www.google.com/maps/search/?api=1&query=${site.lat},${site.lng}`;
export const wazeUrl = (site = SITE) =>
  `https://waze.com/ul?ll=${site.lat},${site.lng}&navigate=yes`;
/** Páginas legales (estáticas, enlazadas desde el footer y el carrito). */
export const privacyUrl = (site = SITE) => `${site.siteUrl}/privacidad.html`;
export const termsUrl = (site = SITE) => `${site.siteUrl}/terminos.html`;
const pad2 = n => String(n).padStart(2, "0");
export const localeLine = (site = SITE) => `${site.locality}, ${site.region} · Chile`;
export const hoursInline = (site = SITE) =>
  site.hours.map(h => `${h.label} ${h.open}–${h.close}`).join(" · ");

/* ===== Estado abierto/cerrado (puro, con zona horaria del negocio) ===== */
const DAY_KEYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_TO_KEY = {
  Monday: "Mon", Tuesday: "Tue", Wednesday: "Wed", Thursday: "Thu",
  Friday: "Fri", Saturday: "Sat", Sunday: "Sun",
};

/** "HH:MM" → minutos desde medianoche (0..1439). */
export const parseHM = hm => {
  const [h, m] = String(hm).split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** "HH:MM" → "10:00 a. m." / "10:00 p. m." (formato chileno). */
export const fmtTime = hm => {
  const [h, m] = String(hm).split(":").map(Number);
  const suffix = h < 12 ? "a. m." : "p. m.";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${pad2(m)} ${suffix}`;
};

/**
 * Hora y día actuales en la zona del negocio.
 * `now` es cualquier Date (o timestamp) — se convierte a la zona de `site`.
 */
export function nowParts(now = new Date(), site = SITE){
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: site.timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const parts = Object.fromEntries(dtf.formatToParts(now).map(p => [p.type, p.value]));
  return { dayKey: parts.weekday, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/**
 * Estado del local en un instante dado.
 * Devuelve { open, closesToday, nextDayLabel, nextOpen } con datos listos para pintar.
 */
export function openStatus(now = new Date(), site = SITE){
  const { dayKey, minutes } = nowParts(now, site);
  const isOpen = (blk, mins) => mins >= parseHM(blk.open) && mins < parseHM(blk.close);
  const blocksFor = key => site.hours.filter(h => h.days.some(d => WEEKDAY_TO_KEY[d] === key));

  // ¿Abierto ahora? (un mismo día puede tener varios bloques)
  for (const blk of blocksFor(dayKey)){
    if (isOpen(blk, minutes)){
      return { open: true, closesToday: blk.close, nextDayLabel: null, nextOpen: null };
    }
  }
  // ¿Abre más tarde hoy?
  const today = blocksFor(dayKey)
    .filter(blk => minutes < parseHM(blk.open))
    .sort((a, b) => parseHM(a.open) - parseHM(b.open));
  if (today.length){
    return { open: false, closesToday: null, nextDayLabel: null, nextOpen: today[0].open };
  }
  // Próximo bloque a partir de mañana (máximo 7 días)
  const order = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const start = order.indexOf(dayKey);
  for (let d = 1; d <= 7; d++){
    const key = order[(start + d) % 7];
    const blks = blocksFor(key).sort((a, b) => parseHM(a.open) - parseHM(b.open));
    if (blks.length) return {
      open: false, closesToday: null, nextOpen: blks[0].open,
      nextInDays: d, nextDayName: DAY_NAMES_ES[key],
    };
  }
  return { open: false, closesToday: null, nextDayLabel: null, nextOpen: null, nextInDays: null, nextDayName: null };
}

/** Nombres de días en español para el próximo día de apertura. */
const DAY_NAMES_ES = {
  Sun: "domingo", Mon: "lunes", Tue: "martes", Wed: "miércoles",
  Thu: "jueves", Fri: "viernes", Sat: "sábado",
};

/** Texto corto del estado: "Abierto ahora" / "Cerrado". */
export const statusLabel = st => st.open ? "Abierto ahora" : "Cerrado";
/** Detalle del estado: "Cierra a las 10:30 p. m." / "Abre mañana a las 10:00 a. m." / "Abre el lunes a las 10:00 a. m." */
export function statusDetail(st){
  if (st.open) return `Cierra a las ${fmtTime(st.closesToday)}`;
  if (!st.nextOpen) return "";
  const at = `a las ${fmtTime(st.nextOpen)}`;
  if (st.nextInDays == null) return `Abre hoy ${at}`;
  if (st.nextInDays === 1) return `Abre mañana ${at}`;
  return `Abre el ${st.nextDayName} ${at}`;
}

/** Un {label, range} por bloque de horario: "Lunes a viernes" / "10:00 – 22:30". */
export const hoursItems = (site = SITE) =>
  site.hours.map(h => ({ label: h.label, range: `${h.open} – ${h.close}` }));

/** Resumen compacto para la barra de datos: "Lun–vie 10:00–22:30 · Sáb–dom 16:30–22:30". */
export const hoursSummary = (site = SITE) =>
  site.hours.map(h => `${h.short} ${h.open}–${h.close}`).join(" · ");

/**
 * URL de la foto de un plato. `img` puede ser un archivo del repo
 * ("california.webp" → photos/), una URL pública de Supabase Storage
 * (https://…/storage/v1/object/public/menu/…) o un data: URL (modo memoria).
 * Devuelve "" si no hay foto.
 */
export function photoUrl(img){
  const v = typeof img === "string" ? img.trim() : "";
  if (!v) return "";
  if (/^(https?:|data:image\/|\/)/i.test(v)) return v;
  return `photos/${v}`;
}

/** Ítem estrella del catálogo vigente (el primer `featured` que tenga variantes o extras). */
export const starItem = (cats = activeCats()) => {
  const all = cats.flatMap(c => c.items || []);
  return all.find(i => isFeatured(i) && ((i.variants && i.variants.length) || (i.extras && i.extras.length)))
    || all.find(isFeatured) || null;
};

/** Textos del destacado derivados de CATS: el HTML no repite nombre, precio ni extras. */
export function starStrings(cats = activeCats()){
  const it = starItem(cats);
  if (!it) return { starName: "", starDesc: "", starPrice: "", starVariants: "", starExtras: "", starImg: "" };
  const variants = (it.variants || []).map(v => v.n).join(" · ");
  const extras = (it.extras || []).map(e => `${e.n} ${fmt(e.p)}`).join(" · ");
  return {
    starName: it.n,
    starDesc: it.d || "",
    starPrice: fmt(it.p),
    starVariants: variants ? `Variantes: ${variants}` : "",
    starExtras: extras ? `Extras: ${extras}` : "",
    starImg: photoUrl(it.img),
  };
}

/** Textos que se inyectan en index.html mediante [data-site="clave"]. */
export const siteStrings = (site = SITE, cats = activeCats()) => ({
  name: site.name,
  waDisplay: site.waDisplay,
  address: address(site),
  street: site.street,
  localityLine: localityLine(site),
  localityFull: fullLocality(site),
  instagramHandle: site.instagramHandle,
  hoursSummary: hoursSummary(site),
  hoursInline: hoursInline(site),
  localeLine: localeLine(site),
  payment: site.payment,
  pickupNote: site.pickupNote,
  cuisine: site.cuisine,
  mapHint: `${address(site)} · esquina con Gabriela Mistral`,
  footerLine: `${site.name} · ${fullLocality(site)}`,
  ...starStrings(cats),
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
    hasOfferCatalog: buildOfferCatalog(CATS, site),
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

/**
 * Catálogo de ofertas schema.org desde CATS (para Google: menú completo).
 * Incluye variantes y extras como ofertas anidadas con su precio adicional.
 */
export function buildOfferCatalog(cats = CATS, site = SITE){
  // Variantes: cada una es un MenuItem con su precio final (base + recargo)
  const variantItems = (it, opts) => (opts || []).map(o => ({
    "@type": "MenuItem",
    name: o.n,
    offers: { "@type": "Offer", price: it.p + (o.p || 0), priceCurrency: "CLP" },
  }));
  return {
    "@type": "OfferCatalog",
    name: `Menú de ${site.name}`,
    itemListElement: cats.map(c => ({
      "@type": "MenuSection",
      name: c.n,
      hasMenuItem: c.items.map(it => {
        const item = {
          "@type": "MenuItem",
          name: it.n,
          description: it.d || "",
          offers: {
            "@type": "Offer",
            price: it.p,
            priceCurrency: "CLP",
            availability: isAvailable(it)
              ? "https://schema.org/InStock"
              : "https://schema.org/OutOfStock",
          },
        };
        if (it.variants && it.variants.length) item.hasMenuItem = variantItems(it, it.variants);
        if (it.extras && it.extras.length){
          item.addOn = it.extras.map(e => ({
            "@type": "MenuItem",
            name: e.n,
            offers: { "@type": "Offer", price: e.p, priceCurrency: "CLP" },
          }));
        }
        return item;
      }),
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
/* ===== «Arma el tuyo»: ingredientes compartidos por los tres armados =====
 * Cada armado (roll, handroll, sushi) es un ítem con:
 *   build: {min, max}  → hay que elegir entre min y max ingredientes (extras)
 *   variants           → preparación / tamaño / proteína (una obligatoria)
 *   extras             → catálogo de ingredientes a elegir
 * El precio es base + variante + ingredientes; se valida en cliente y servidor. */
const ARMA = [
  {id:"salmon", n:"Salmón", p:2000},
  {id:"camaron", n:"Camarón", p:1000},
  {id:"atun", n:"Atún", p:1000},
  {id:"pollo-apanado", n:"Pollo apanado", p:800},
  {id:"kanikama", n:"Kanikama", p:500},
  {id:"queso", n:"Queso Philadelphia", p:500},
  {id:"palta", n:"Palta", p:700},
  {id:"cebollin", n:"Cebollín", p:500},
  {id:"pimiento", n:"Pimiento rojo", p:500},
  {id:"pepino", n:"Pepino", p:300},
  {id:"lechuga", n:"Lechuga", p:300},
];
const arma = filter => ARMA.filter(e => !filter || !filter.includes(e.id)).map(e => ({...e}));

export const CATS = [
  {k:"tal", n:"Arma el tuyo", items:[
    {id:"myroll", img:"california.webp", n:"Arma tu roll", p:3900,
     d:"10 cortes a tu gusto: elige la preparación y de 2 a 4 ingredientes.",
     build:{min:2, max:4},
     variants:[{id:"clasico", n:"Clásico (arroz y nori)", p:0},{id:"frito", n:"Frito en panko", p:1000}],
     extras:arma()},
    {id:"myhandroll", img:"handroll-queso.webp", n:"Arma tu handroll", p:2900,
     d:"Handroll con lo que tú elijas: normal o XL, con 2 o 3 ingredientes.",
     build:{min:2, max:3},
     variants:[{id:"normal", n:"Normal", p:0},{id:"xl", n:"XL", p:3000}],
     extras:arma()},
    {id:"mysushi", img:"sushiburger.webp", n:"Arma tu sushi", p:5900,
     d:"Sushi burger a tu gusto: elige la proteína y de 2 a 4 ingredientes. Incluye papas fritas.",
     build:{min:2, max:4},
     variants:[
       {id:"pollo-mechado", n:"Pollo mechado", p:0},
       {id:"pollo-apanado", n:"Pollo apanado", p:0},
       {id:"camaron", n:"Camarón", p:1000},
       {id:"salmon", n:"Salmón ahumado o fresco", p:2000}],
     extras:arma(["camaron","salmon","pollo-apanado"])}]},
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

/* Catálogo remoto (BD vía /api/menu). Si es null, todo funciona con CATS. */
let remoteCats = null;
let remoteAll = null;
/** Catálogo vigente en el navegador (BD si llegó de la API). */
export const activeCats = () => remoteCats || CATS;
/** ALL vigente (ítems con su categoría). */
export const activeAll = () => remoteAll || ALL;
/** Cambia el catálogo activo (lo llama init() cuando /api/menu responde). */
export function setActiveCats(cats){
  if (Array.isArray(cats) && cats.length){
    remoteCats = cats;
    remoteAll = cats.flatMap(c => c.items.map(i => ({...i, cat:c.n, catKey:c.k})));
  } else {
    remoteCats = null;
    remoteAll = null;
  }
}

/* ===== Funciones puras (testeables, sin DOM) ===== */
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({
  "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
}[c]));

export const fmt = n => "$" + Number(n).toLocaleString("es-CL");

export const findItem = id => activeAll().find(x => x.id === id) || null;

/** Quita tildes y pasa a minúsculas para buscar. */
export const normalize = s => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export const categoryOf = key => activeCats().find(c => c.k === key) || null;
export const isFeatured = item => item.featured === true;
export const isAvailable = item => item.available !== false;
/** ¿Es un armado «a tu gusto» (con rango de ingredientes obligatorio)? */
export const isBuild = item => !!(item && item.build);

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
/** Precio mínimo de un armado: base + variante más barata + los `min` ingredientes más baratos. */
export function minPrice(item){
  if (!isBuild(item)) return item.p;
  const varMin = (item.variants && item.variants.length)
    ? Math.min(...item.variants.map(v => v.p || 0))
    : 0;
  const ing = (item.extras || []).map(e => e.p || 0).sort((a,b) => a - b)
    .slice(0, item.build.min).reduce((a, b) => a + b, 0);
  return item.p + varMin + ing;
}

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
    // En los armados «a tu gusto» los extras son los ingredientes elegidos
    parts.push((isBuild(item) ? "" : "+ ") + names.join(", "));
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
    isBuild: isBuild(item),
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
 * - variante indicada que el ítem no tiene → no
 * - extra desconocido → se ignora (no invalida)
 */
export function canOrder(key){
  const {id, variant, extras} = parseCartKey(key);
  const item = findItem(id);
  if (!item || !isAvailable(item)) return false;
  const hasVariants = !!(item.variants && item.variants.length);
  if (hasVariants && !findVariant(item, variant)) return false;
  if (!hasVariants && variant) return false;
  if (isBuild(item)){
    // Ingredientes: solo cuentan los que existen, sin duplicados
    const valid = new Set(extras.filter(ex => findExtra(item, ex)));
    if (valid.size < item.build.min || valid.size > item.build.max) return false;
  }
  return true;
}

/* ===== Armados «a tu gusto»: textos y validación (puro, testeable) ===== */
/** Cuántos ingredientes válidos tiene una línea de armado. */
export function buildCount(item, extraIds){
  if (!isBuild(item)) return 0;
  return new Set((extraIds || []).filter(ex => findExtra(item, ex))).size;
}

/** ¿La selección de ingredientes cumple el rango del armado? */
export const buildOk = (item, extraIds) => {
  if (!isBuild(item)) return true;
  const n = buildCount(item, extraIds);
  return n >= item.build.min && n <= item.build.max;
};

/** Mensaje de ayuda con lo que falta / lo que sobra. */
export function buildHint(item, extraIds){
  if (!isBuild(item)) return "";
  const {min, max} = item.build;
  const n = buildCount(item, extraIds);
  if (n < min) return `Elige ${min - n} ingrediente${min - n === 1 ? "" : "s"} más (mínimo ${min}).`;
  if (n > max) return `Máximo ${max} ingredientes.`;
  return `${n} de ${max} ingredientes · mínimo ${min}`;
}

/** Mensaje corto para el contador en vivo del configurador. */
export function buildCountLabel(build, n){
  if (n < build.min) return `Elige ${build.min - n} más · mínimo ${build.min}, máximo ${build.max}`;
  if (n >= build.max) return `${n} de ${build.max} · máximo alcanzado`;
  return `${n} de ${build.max} · mínimo ${build.min}`;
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

/** Máximo de unidades por línea (evita cantidades absurdas por clics repetidos). */
export const MAX_QTY = 99;

/** Devuelve un nuevo carrito con `d` unidades aplicadas; lo borra al llegar a 0. */
export function applyDelta(cart, key, d){
  const next = {...cart};
  const q = (next[key] || 0) + d;
  if (q <= 0) delete next[key];
  else next[key] = Math.min(q, MAX_QTY);
  return next;
}

/** ¿Es una hora de retiro válida en formato HH:MM (24 h)? */
export const PICKUP_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Normaliza la hora de retiro elegida por el cliente.
 * Acepta "HH:MM" o "asap"; cualquier otra cosa (vacío, texto libre) → null.
 */
export function normalizePickupTime(v){
  if (v == null) return null;
  const t = String(v).trim();
  if (!t || t === "asap") return null;
  return PICKUP_TIME_RE.test(t) ? t : null;
}

/** "20:30" → "20:30 h" / null si no hay hora válida (para mostrar en la UI). */
export const pickupTimeLabel = v => (normalizePickupTime(v) ? `${normalizePickupTime(v)} h` : null);

export function buildOrderMessage(cart, name, notes, site = SITE, pickupTime = null){
  let msg = `${site && site.greeting ? site.greeting : "Hola"}! Quiero hacer este pedido:\n`;
  for (const key in cart){
    const line = resolveLine(key);
    if (!line) continue;
    msg += `- ${cart[key]}× ${line.label} (${fmt(line.unit * cart[key])})\n`;
  }
  msg += `\nTotal: ${fmt(computeTotals(cart).t)}`;
  if (site && site.pickupNote) msg += `\nEntrega: ${site.pickupNote}`;
  if (site && site.payment) msg += `\nPago: ${site.payment}`;
  const pt = normalizePickupTime(pickupTime);
  if (pt) msg += `\nHora de retiro: ${pt}`;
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

/* ===== Caché local de la carta publicada =====
 * La carta vive en la BD y se sirve por /api/menu con ETag. Guardar la última
 * copia en localStorage permite pintar el menú al instante (y sin red) y
 * revalidarla después con If-None-Match: si no cambió, 304 y ni se repinta. */
/** Valida una copia cacheada: {menu:[...categorías con ítems], etag} o null. */
export function parseMenuCache(raw){
  try {
    const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!obj || !Array.isArray(obj.menu) || !obj.menu.length) return null;
    const ok = obj.menu.every(c => c && typeof c.k === "string" && Array.isArray(c.items) && c.items.length);
    if (!ok) return null;
    return { menu: obj.menu, etag: typeof obj.etag === "string" ? obj.etag : "" };
  } catch {
    return null;
  }
}

/** Huella corta y estable de un catálogo (FNV-1a 32 bits en hex) para ETag. */
export function catalogEtag(cats){
  const s = JSON.stringify(cats);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++){
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `"m${h.toString(16)}"`;
}

/** ¿La carta nueva difiere de la que ya se está mostrando? (por su ETag) */
export function menuChanged(prevEtag, nextEtag){
  if (!nextEtag) return true;
  return prevEtag !== nextEtag;
}

/* ===== Lógica del DOM (solo en navegador) ===== */
const STORE_KEY = "feinkost.cart.v2";
const STORE_V1 = "feinkost.cart.v1";
const STORE_PREFS = "feinkost.prefs.v1";
const STORE_MENU = "feinkost.menu.v1"; // copia local de la última carta publicada
let cart = loadCart();
let active = "todas";
let query = "";
const collapsed = new Set(); // categorías cerradas por el usuario
let lastFocus = null; // para restaurar el foco al cerrar el drawer

const $ = s => document.querySelector(s);

/** Escribe solo si el texto cambia (evita re-anuncios y repintados inútiles). */
const setText = (el, txt) => { if (el.textContent !== txt) el.textContent = txt; };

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
      if (Number.isFinite(qty) && qty > 0 && canOrder(key)) clean[key] = Math.min(Math.floor(qty), MAX_QTY);
    }
    if (Object.keys(clean).length){
      // Si había datos inválidos (claves viejas, decimales, negativos), se
      // reescribe el almacenamiento ya limpio.
      try {
        if (JSON.stringify(clean) !== JSON.stringify(rawV2)) localStorage.setItem(STORE_KEY, JSON.stringify(clean));
      } catch {}
      return clean;
    }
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
  const tabs = [["todas","Todo"], ["destacados","★ Destacados"], ...activeCats().map(c => [c.k, c.n])];
  $("#tabs").innerHTML = tabs.map(([k,l]) =>
    `<button type="button" role="tab" class="tab" aria-selected="${k===active}" aria-controls="menuList" data-tab="${esc(k)}">${esc(l)}</button>`
  ).join("");
}

/* ===== Tarjetas del menú ===== */
function cardHTML(m, catKey){
  const photo = photoUrl(m.img);
  const pic = photo
    ? `<img class="card-img" src="${esc(photo)}" alt="${esc(m.n)}" loading="lazy" width="800" height="600">`
    : "";
  const out = !isAvailable(m);
  const badges = [
    isFeatured(m) ? `<span class="badge badge-star">★ Destacado</span>` : "",
    out ? `<span class="badge badge-out">Agotado</span>` : "",
  ].join("");
  return `<article class="card${m.img ? " has-img" : ""}${out ? " is-out" : ""}" data-card="${esc(m.id)}" data-cat="${esc(catKey)}">
    ${pic}
    <div class="card-body">
      <div class="card-top"><h4>${esc(m.n)}</h4><span class="price">${isBuild(m) ? `<small>Desde</small> ${fmt(minPrice(m))}` : fmt(m.p)}</span></div>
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
    return `<div class="add-wrap">
      <button type="button" class="add add-config" data-config="${esc(m.id)}" aria-haspopup="dialog">${n ? `Editar (${n})` : "+ Agregar"}</button>
      <small class="add-hint">${isBuild(m) ? "Arma el tuyo" : "Elegir opciones"}</small>
    </div>`;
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

function renderMenu(announce = false){
  const isFeaturedTab = active === "destacados";
  const groups = filterMenu(activeCats(), {cat: active, query, featuredOnly: isFeaturedTab});
  const total = countResults(groups);
  const list = $("#menuList");

  // Región viva dedicada: solo anuncia cuando el cambio lo pidió el usuario
  // (buscar, cambiar de pestaña, limpiar), no al colapsar o repintar.
  if (announce){
    const st = $("#menuStatus");
    if (st){
      const catName = active === "todas" ? "el menú" : (isFeaturedTab ? "destacados" : (categoryOf(active) || {n: "el menú"}).n);
      setText(st, query
        ? `${total} ${total === 1 ? "resultado" : "resultados"} para ${query}`
        : `${total} ${total === 1 ? "plato" : "platos"} en ${catName}`);
    }
  }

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
    return `<section class="menu-block${isClosed ? " collapsed" : ""}" data-block="${esc(g.k)}">
      <h3>
        <button type="button" class="cat-toggle" data-toggle="${esc(g.k)}" aria-expanded="${!isClosed}" aria-controls="grid-${esc(g.k)}">
          <span class="chev" aria-hidden="true">▾</span>
          <span>${esc(g.n)}</span>
          <span class="count">${count} ${count === 1 ? "opción" : "opciones"}</span>
        </button>
      </h3>
      <div class="cards" id="grid-${esc(g.k)}">${g.items.map(m => cardHTML(m, g.k)).join("")}</div>
    </section>`;
  }).join("");

  if (query && total) {
    list.insertAdjacentHTML("afterbegin",
      `<p class="search-meta">${total} ${total === 1 ? "resultado" : "resultados"} para “${esc(query)}”</p>`);
  }
}

/** Actualiza solo el control de una tarjeta tras cambiar el carrito. */
function updateCard(id){
  // Comparar por dataset evita inyectar el id en un selector CSS
  const card = [...document.querySelectorAll(".card")].find(c => c.dataset.card === id);
  if (!card) return;
  const foot = card.querySelector(".card-foot");
  const m = findItem(id);
  if (foot && m) foot.innerHTML = controlHTML(m);
}

/* ===== Configurador de variantes/extras (modal) ===== */
let configState = null; // {id, variant, extras:Set, editKey?}
let configFallback = null; // foco alternativo si el botón original desapareció
const FOCUSABLE = "button, input, textarea, select, a[href], [tabindex]:not([tabindex='-1'])";

export function openConfig(id, variant = null, extras = null, opts = {}){
  const m = findItem(id);
  if (!m || !isAvailable(m)) return;
  lastFocus = document.activeElement;
  configFallback = opts.fallback || null;
  const validVariant = findVariant(m, variant)
    ? variant
    : (m.variants && m.variants.length ? m.variants[0].id : null);
  configState = {
    id,
    variant: validVariant,
    extras: new Set((extras || []).filter(e => findExtra(m, e))),
    editKey: opts.editKey || null,
  };
  renderConfig();
  const cfg = $("#config");
  cfg.classList.add("open");
  $("#scrim").classList.add("show");
  document.body.style.overflow = "hidden";
  cfg.setAttribute("aria-hidden", "false");
  cfg.addEventListener("keydown", onConfigKeydown);
  const first = cfg.querySelector(FOCUSABLE);
  if (first) first.focus();
}

export function closeConfig(){
  const cfg = $("#config");
  if (!cfg.classList.contains("open")) return;
  cfg.classList.remove("open");
  cfg.setAttribute("aria-hidden", "true");
  $("#scrim").classList.remove("show");
  if (!$("#drawer").classList.contains("open")) document.body.style.overflow = "";
  cfg.removeEventListener("keydown", onConfigKeydown);
  configState = null;
  // Si el navegador no enfocó el botón al hacer clic (Safari), `lastFocus`
  // sería <body>: en ese caso volvemos al disparador que pasó el click.
  const back = (lastFocus && lastFocus.isConnected && lastFocus !== document.body)
    ? lastFocus
    : configFallback;
  lastFocus = null;
  configFallback = null;
  if (back && typeof back.focus === "function") back.focus();
}

function onConfigKeydown(e){
  if (e.key === "Escape"){ e.preventDefault(); closeConfig(); return; }
  if (e.key !== "Tab") return;
  const f = [...$("#config").querySelectorAll(FOCUSABLE)]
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

  const build = isBuild(m) ? m.build : null;
  const extrasBlock = (m.extras && m.extras.length) ? `
    <fieldset class="opt-group"${build ? ` aria-describedby="cfgHint"` : ""}>
      <legend>${build
        ? `Ingredientes: elige de ${build.min} a ${build.max}`
        : "Extras (opcional)"}</legend>
      ${build ? `<p class="cfg-count" id="cfgCount" aria-live="polite">${esc(buildCountLabel(build, configState.extras.size))}</p>` : ""}
      <div class="opt-grid">
      ${m.extras.map(e => `
        <label class="opt">
          <input type="checkbox" name="extra" value="${esc(e.id)}" ${configState.extras.has(e.id) ? "checked" : ""}>
          <span class="opt-n">${esc(e.n)}</span>
          <span class="opt-p">+${fmt(e.p)}</span>
        </label>`).join("")}
      </div>
      ${build ? `<p class="cfg-hint" id="cfgHint" aria-live="polite"></p>` : ""}
    </fieldset>` : "";

  const extraPrices = [...configState.extras]
    .map(id => findExtra(m, id))
    .filter(Boolean)
    .reduce((a, e) => a + (e.p || 0), 0);
  const unit = unitPrice(m, configState.variant, [...configState.extras]);

  const editing = configState.editKey;
  body.innerHTML = `
    <div class="cfg-head">
      ${photoUrl(m.img) ? `<img class="cfg-img" src="${esc(photoUrl(m.img))}" alt="" width="96" height="96">` : ""}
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
        <button type="button" class="add cfg-add" id="cfgAdd">${editing ? "Guardar cambios" : "Agregar al pedido"}</button>
      </div>
    </div>`;

  $("#cfgAdd").onclick = () => {
    const key = cartKey(configState.id, configState.variant, [...configState.extras]);
    if (!canOrder(key)){
      const mi = findItem(configState.id);
      toast(isBuild(mi) && !buildOk(mi, [...configState.extras])
        ? buildHint(mi, [...configState.extras])
        : "Elige una opción válida");
      return;
    }
    const m2 = findItem(configState.id);
    if (configState.editKey){
      // Editar una línea del carrito: conserva la cantidad y elimina la línea vieja
      const qty = cart[configState.editKey] || 0;
      const next = { ...cart };
      delete next[configState.editKey];
      if (qty > 0) next[key] = (next[key] || 0) + qty;
      cart = next;
      onCartMutated();
      saveCart();
      toast(`${lineLabel(key)} actualizado`);
    } else {
      cart = applyDelta(cart, key, 1);
      onCartMutated();
      saveCart();
      toast(`${lineLabel(key)} agregado`);
    }
    closeConfig();
    updateCard(m2.id);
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
  syncConfigBuild();
}

function refreshConfigPrice(){
  if (!configState) return;
  const m = findItem(configState.id);
  const picked = [...configState.extras];
  const el = $("#cfgPrice");
  if (m && el) el.textContent = fmt(unitPrice(m, configState.variant, picked));
  if (!m || !isBuild(m)) return;

  // Contador en vivo, ayuda y estado del botón de agregar
  const n = buildCount(m, picked);
  const ok = buildOk(m, picked);
  const count = $("#cfgCount");
  const hint = $("#cfgHint");
  const add = $("#cfgAdd");
  if (count){
    count.textContent = buildCountLabel(m.build, n);
    count.classList.toggle("is-ok", ok);
    count.classList.toggle("is-bad", !ok);
  }
  if (hint){
    hint.textContent = ok ? "" : buildHint(m, picked);
    hint.classList.toggle("is-bad", !ok);
  }
  if (add){
    add.disabled = !ok;
    add.setAttribute("aria-disabled", ok ? "false" : "true");
  }
  // Al llegar al máximo, los ingredientes sin marcar quedan bloqueados
  const full = n >= m.build.max;
  document.querySelectorAll('#configBody input[name="extra"]').forEach(cb => {
    if (!cb.checked) cb.disabled = full;
  });
}

/** Estado inicial del bloque de ingredientes tras pintar el configurador. */
function syncConfigBuild(){
  if (!configState) return;
  const m = findItem(configState.id);
  if (m && isBuild(m)) refreshConfigPrice();
}

/* ===== API de pedidos (con fallback a WhatsApp directo) ===== */
let lastOrder = null; // {id, shortCode, total, createdAt, status, pickupTime}
let pendingToken = null; // clientToken estable mientras el carrito no cambie (idempotencia)
let apiAvailable = null; // null = sin probar; true/false tras el primer intento
let liveTimer = null; // sondeo del estado del pedido abierto (cada 20 s)

/** El carrito cambió: el pedido ya registrado deja de corresponder a lo que
 *  se ve, así que se oculta el seguimiento (se volverá a registrar al enviar). */
function onCartMutated(){
  pendingToken = null; // carrito nuevo → nuevo token de idempotencia
  if (!lastOrder) return;
  lastOrder = null;
  clearLastOrder(localStorage);
  syncOrderStatus();
}

/** Pinta el bloque de estado del pedido dentro del drawer. */
function renderOrderStatus(){
  const box = $("#orderStatus");
  if (!box) return;
  if (!lastOrder){
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  const pt = pickupTimeLabel(lastOrder.pickupTime);
  box.hidden = false;
  box.innerHTML = `
    <div class="os-head"><b class="os-code">#${esc(lastOrder.shortCode || "")}</b>
      <span class="os-badge" data-os="${esc(lastOrder.status || "pending")}">${esc(ORDER_STATUS_LABEL[lastOrder.status] || "Recibido")}</span></div>
    <p class="os-msg" data-os-msg>${esc(ORDER_STATUS_MSG[lastOrder.status] || ORDER_STATUS_MSG.pending)}</p>
    <p class="os-meta">Total <b>${fmt(lastOrder.total)}</b> · ${pt ? `Retiro <b>${esc(pt)}</b>` : "Retiro en el local"}</p>
    <p class="os-note">Guardamos tu pedido en este dispositivo durante ${esc(orderTtlLabel())} para que puedas ver su estado aunque cierres la página.</p>`;
}

/** Chip flotante con el estado del pedido (fuera del drawer, para no abrirlo). */
function renderOrderChip(){
  const chip = $("#orderChip");
  if (!chip) return;
  if (!lastOrder || !lastOrder.shortCode){
    chip.hidden = true;
    return;
  }
  chip.hidden = false;
  setText($("#chipCode"), `#${lastOrder.shortCode}`);
  const state = $("#chipState");
  if (state){
    const st = lastOrder.status || "pending";
    if (state.dataset.os !== st) state.dataset.os = st;
    setText(state, ORDER_STATUS_LABEL[st] || st);
  }
  const detail = $("#chipDetail");
  if (detail){
    const pt = pickupTimeLabel(lastOrder.pickupTime);
    const txt = pt ? `Retiro ${pt}` : "";
    detail.hidden = !txt;
    setText(detail, txt);
  }
  const btn = $("#orderChipBtn");
  if (btn) btn.setAttribute("aria-label", `Ver estado del pedido #${lastOrder.shortCode}: ${ORDER_STATUS_LABEL[lastOrder.status] || ""}`);
}

/** Pinta el estado actual de un pedido (usado por la consulta de seguimiento). */
function paintOrderState(data){
  const box = $("#orderStatus");
  if (!box || !data) return;
  const badge = box.querySelector(".os-badge");
  if (badge){
    badge.dataset.os = data.status;
    badge.textContent = ORDER_STATUS_LABEL[data.status] || data.status;
  }
  const msg = box.querySelector("[data-os-msg]");
  if (msg) msg.textContent = ORDER_STATUS_MSG[data.status] || "";
  // La hora de retiro puede llegar en la consulta de seguimiento (p. ej. tras recargar)
  if (data.pickupTime && lastOrder && !lastOrder.pickupTime) lastOrder.pickupTime = data.pickupTime;
  const meta = box.querySelector(".os-meta");
  if (meta && lastOrder){
    const pt = pickupTimeLabel(lastOrder.pickupTime);
    meta.innerHTML = `Total <b>${fmt(lastOrder.total)}</b> · ${pt ? `Retiro <b>${esc(pt)}</b>` : "Retiro en el local"}`;
  }
}

const ORDER_STATUS_LABEL = {
  pending: "Recibido", confirmed: "Confirmado", preparing: "En preparación",
  ready: "Listo para retirar", delivered: "Entregado", cancelled: "Cancelado",
};
const ORDER_STATUS_MSG = {
  pending: "Guardamos tu pedido. Confirmaremos por WhatsApp.",
  confirmed: "Pedido confirmado por el local. Lo estamos preparando en breve.",
  preparing: "Tu pedido está en preparación.",
  ready: "¡Tu pedido está listo para retirar!",
  delivered: "Pedido entregado. ¡Que lo disfrutes!",
  cancelled: "El local canceló este pedido. Escríbenos por WhatsApp si tienes dudas.",
};

/** Consulta el estado en el servidor. Se repite cada 20 s (drawer abierto o
 *  chip visible) y al volver a la pestaña mientras el pedido siga abierto. */
async function refreshOrderStatus(){
  if (!lastOrder || !lastOrder.id) return;
  const res = await getOrder(lastOrder.id);
  if (res.ok){
    apiAvailable = true;
    // Completa el pedido local con lo que devuelve el servidor (p. ej. al
    // volver por enlace ?order=<uuid> sin nada guardado en este dispositivo)
    let dirty = false;
    if (res.status && res.status !== lastOrder.status){ lastOrder.status = res.status; dirty = true; }
    if (!lastOrder.shortCode && res.shortCode){ lastOrder.shortCode = res.shortCode; dirty = true; }
    if (Number.isFinite(Number(res.total)) && Number(res.total) !== lastOrder.total){ lastOrder.total = Number(res.total); dirty = true; }
    if (!lastOrder.pickupTime && res.pickupTime){ lastOrder.pickupTime = normalizePickupTime(res.pickupTime) || res.pickupTime; dirty = true; }
    if (!lastOrder.createdAt && res.createdAt){ lastOrder.createdAt = res.createdAt; dirty = true; }
    if (dirty){
      saveLastOrder();
      syncOrderStatus();
    }
    paintOrderState(res);
    renderOrderChip();
    // Pedido cerrado (entregado o cancelado): ya no hace falta seguir consultando
    if (isTerminalStatus(res.status)) stopLiveTracking();
  } else if (res.notFound){
    // El pedido ya no existe en el servidor: no insistir con el chip
    forgetLastOrder();
  }
}

/** Guarda el pedido actual en localStorage (sobrevive recargas y cierres). */
function saveLastOrder(){
  if (!lastOrder || !lastOrder.id) return;
  writeLastOrder(localStorage, {
    id: lastOrder.id,
    shortCode: lastOrder.shortCode || "",
    total: lastOrder.total || 0,
    createdAt: lastOrder.createdAt || null,
    status: lastOrder.status || "pending",
    pickupTime: lastOrder.pickupTime || null,
    clientToken: lastOrder.clientToken || null,
  });
}

/** Se olvida del pedido actual (en pantalla y en el almacenamiento). */
function forgetLastOrder(){
  lastOrder = null;
  clearLastOrder(localStorage);
  syncOrderStatus();
  stopLiveTracking();
}

/** Refresca todo lo que pinta el estado del pedido (drawer + chip). */
function syncOrderStatus(){
  renderOrderStatus();
  renderOrderChip();
}

/** Seguimiento en vivo: sondeo cada 20 s mientras haya un pedido abierto. */
function startLiveTracking(){
  if (liveTimer) return;
  liveTimer = setInterval(() => {
    if (document.hidden) return; // sin pestaña visible no se gasta red
    if (!lastOrder || isTerminalStatus(lastOrder.status)) { stopLiveTracking(); return; }
    refreshOrderStatus();
  }, 20000);
}
function stopLiveTracking(){
  if (liveTimer){ clearInterval(liveTimer); liveTimer = null; }
}

/** Recupera el pedido de la sesión anterior o el de la URL (?order=<uuid>).
 *  El id del pedido es una capability: el enlace permite volver al seguimiento. */
function restoreOrder(){
  const fromUrl = orderIdFromSearch(location.search);
  const saved = readLastOrder(localStorage);
  if (fromUrl){
    // Enlace directo: se recupera por id aunque no haya nada guardado
    lastOrder = saved && saved.id === fromUrl
      ? { ...saved }
      : { id: fromUrl, shortCode: "", total: 0, createdAt: null, status: "pending", pickupTime: null, clientToken: null };
  } else if (saved){
    lastOrder = { ...saved };
  } else {
    return;
  }
  syncOrderStatus();
  //Consulta inmediata (permite pintar el chip al instante) y seguimiento en vivo
  refreshOrderStatus().then(() => { if (lastOrder && !isTerminalStatus(lastOrder.status)) startLiveTracking(); });
}

/** Antes de enviar por WhatsApp: registra el pedido en el servidor (API).
 *  Devuelve el pedido creado o null si la API no está disponible. */
async function registerOrder(name, notes, pickupTime = null){
  if (apiAvailable === false) return null;
  const items = cartToItems(cart);
  if (!items.length) return null;
  if (!pendingToken) pendingToken = newClientToken();
  const clientToken = lastOrder?.clientToken || pendingToken;
  const pt = normalizePickupTime(pickupTime);
  const res = await createOrder({
    items,
    name: name || undefined,
    notes: notes || undefined,
    pickupTime: pt || undefined,
    clientToken,
  });
  if (res.ok){
    apiAvailable = true;
    lastOrder = {
      id: res.id, shortCode: res.shortCode, total: res.total,
      createdAt: res.createdAt, clientToken,
      status: res.status || "pending",
      pickupTime: normalizePickupTime(res.pickupTime) || pt,
    };
    saveLastOrder();
    if (!isTerminalStatus(lastOrder.status)) startLiveTracking();
    return lastOrder;
  }
  if (res.unavailable){
    apiAvailable = false; // sin API: seguimos solo con WhatsApp
    return null;
  }
  // Error de validación o servidor: informamos y no abrimos WhatsApp
  throw Object.assign(new Error(res.message || "order_failed"), { code: res.error, status: res.status });
}

/* ===== Carrito (drawer) ===== */
function renderCart(){
  const {n, t} = computeTotals(cart);
  $("#count").textContent = n;
  $("#openCart").setAttribute("aria-label", `Mi pedido: ${n} ${n === 1 ? "producto" : "productos"}`);
  $("#total").textContent = fmt(t);
  $("#barTotal").textContent = `${n} ${n === 1 ? "producto" : "productos"} · ${fmt(t)}`;
  $("#sticky").classList.toggle("show", n > 0);
  $("#send").disabled = n === 0;
  const clearBtn = $("#clearCart");
  if (clearBtn) clearBtn.disabled = n === 0;

  const keys = Object.keys(cart);
  $("#lines").innerHTML = keys.length ? keys.map(key => {
    const line = resolveLine(key);
    if (!line) return "";
    const hasOpts = (line.item.variants && line.item.variants.length) || (line.item.extras && line.item.extras.length);
    return `<div class="line">
      <div class="line-info">
        <b>${esc(line.item.n)}</b>
        ${line.variantName || line.extraNames.length
          ? `<small class="line-opts">${[line.variantName, line.extraNames.length ? (line.isBuild ? "" : "+ ") + line.extraNames.join(", ") : ""].filter(Boolean).map(esc).join(" · ")}</small>`
          : ""}
        <small>${cart[key]} × ${fmt(line.unit)}</small>
        ${hasOpts ? `<button type="button" class="linkbtn line-edit" data-edit="${esc(key)}">Editar opciones</button>` : ""}
      </div>
      ${stepperHTML(key, cart[key], line.item.n)}
    </div>`;
  }).filter(Boolean).join("") : `<p class="empty">Tu pedido está vacío.<br>Agrega algo del menú para empezar.</p>`;
}

let toastTimer;
let toastAction = null;

/** Muestra un aviso; si se pasa `action` = {label, fn}, el aviso ofrece un botón (p. ej. Deshacer). */
function armToastTimer(ms){
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, ms);
}

function toast(msg, action = null){
  const t = $("#toast");
  t.textContent = msg;
  const ms = action ? 5200 : 1900;
  if (action){
    const b = document.createElement("button");
    b.type = "button";
    b.className = "toast-act";
    b.textContent = action.label;
    b.onclick = () => { hideToast(); action.fn(); };
    t.appendChild(b);
    // No cerrar mientras el usuario lee o se mueve con teclado hacia la acción
    t.onmouseenter = () => clearTimeout(toastTimer);
    t.onmouseleave = () => armToastTimer(ms);
    t.onfocusin = () => clearTimeout(toastTimer);
    t.onfocusout = () => armToastTimer(ms);
  }
  t.classList.add("show");
  armToastTimer(ms);
}

function hideToast(){
  const t = $("#toast");
  t.onmouseenter = t.onmouseleave = t.onfocusin = t.onfocusout = null;
  t.classList.remove("show");
  t.textContent = "";
}
function change(key, d){
  const line = resolveLine(key);
  if (!line || !line.available) return;
  cart = applyDelta(cart, key, d);
  onCartMutated();
  saveCart();
  if (d > 0 && cart[key] === 1) toast(`${line.label} agregado`);
  updateCard(line.id);   // update localizado, sin re-render del menú completo
  renderCart();
}

function clearCart(){
  if (!Object.keys(cart).length) return;
  const prev = { ...cart };
  cart = {};
  lastOrder = null;
  clearLastOrder(localStorage);
  syncOrderStatus();
  saveCart();
  renderMenu();
  renderCart();
  toast("Pedido vaciado", {
    label: "Deshacer",
    fn: () => {
      cart = prev;
      saveCart();
      renderMenu();
      renderCart();
      toast("Pedido restaurado");
    },
  });
}

/* ===== Drawer del carrito: focus trap + restauración de foco ===== */
function openCart(){
  lastFocus = document.activeElement;
  syncPickupUI();
  $("#drawer").classList.add("open");
  $("#drawer").setAttribute("aria-hidden", "false");
  $("#drawer").removeAttribute("inert");
  $("#scrim").classList.add("show");
  document.body.style.overflow = "hidden";
  $("#drawer").addEventListener("keydown", onDrawerKeydown);
  // Al abrir el drawer, el estado se refresca en el acto; el sondeo en vivo
  // (startLiveTracking) se encarga de mantenerlo al día cada 20 s.
  if (lastOrder) refreshOrderStatus();
  const title = $("#dtitle");
  if (title){
    title.setAttribute("tabindex", "-1");
    title.focus();
  } else {
    $("#closeCart").focus();
  }
}

function onDrawerKeydown(e){
  if (e.key !== "Tab") return;
  const f = [...$("#drawer").querySelectorAll(FOCUSABLE)]
    .filter(el => !el.disabled && el.offsetParent !== null);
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

/* ===== Preferencias recordadas (nombre y hora de retiro) ===== */
function loadPrefs(){
  try { return JSON.parse(localStorage.getItem(STORE_PREFS) || "{}") || {}; } catch { return {}; }
}
function savePrefs(p){
  try { localStorage.setItem(STORE_PREFS, JSON.stringify({ ...loadPrefs(), ...p })); } catch {}
}
/** ¿El usuario pidió elegir una hora específica (radio "time")? */
function pickupTimeRowOpen(){
  const row = $("#pickupTimeRow");
  return !!row && !row.hidden;
}
/** Muestra u oculta la fila de hora según el radio elegido. */
function syncPickupUI(){
  const row = $("#pickupTimeRow");
  if (!row) return;
  const picked = document.querySelector('input[name="pickupWhen"]:checked');
  const wantsTime = !!picked && picked.value === "time";
  row.hidden = !wantsTime;
  const input = $("#pickupTime");
  if (wantsTime && input && !input.value){
    const p = loadPrefs();
    if (normalizePickupTime(p.pickupTime)) input.value = normalizePickupTime(p.pickupTime);
  }
}
/** Rellena el drawer con lo último que eligió el usuario. */
function restorePrefs(){
  const p = loadPrefs();
  const nm = $("#nm");
  if (nm && !nm.value && typeof p.name === "string") nm.value = p.name;
  const when = p.when === "time" ? "time" : "asap";
  const radio = document.querySelector(`input[name="pickupWhen"][value="${when}"]`);
  if (radio) radio.checked = true;
  const input = $("#pickupTime");
  if (input && normalizePickupTime(p.pickupTime)) input.value = normalizePickupTime(p.pickupTime);
  syncPickupUI();
}

/** Hora de retiro elegida en el drawer: "HH:MM" o null = lo antes posible. */
function selectedPickupTime(){
  const row = $("#pickupTimeRow");
  const input = $("#pickupTime");
  const wantsTime = row && !row.hidden;
  if (!wantsTime || !input || !input.value) return null;
  return normalizePickupTime(input.value);
}

/* ===== Envío del pedido: registra en la API y abre WhatsApp ===== */
async function sendOrder(){
  const {n} = computeTotals(cart);
  if (!n){ toast("Agrega productos a tu pedido primero"); return; }
  const name = $("#nm").value.trim();
  const notes = $("#nt").value.trim();
  const pickupTime = selectedPickupTime();
  if (pickupTimeRowOpen() && !pickupTime){
    toast("Elige la hora a la que retiras tu pedido");
    const input = $("#pickupTime");
    if (input) input.focus();
    return;
  }
  const msg = buildOrderMessage(cart, name, notes, SITE, pickupTime);
  if (msg.length > MSG_MAX){ toast("Tu pedido es muy largo para WhatsApp; quita algunos ítems"); return; }
  savePrefs({ name, pickupTime: pickupTime || "", when: pickupTime ? "time" : "asap" });

  const btn = $("#send");
  btn.setAttribute("aria-busy", "true");
  btn.disabled = true;
  let order = null;
  try {
    order = await registerOrder(name, notes, pickupTime);
  } catch (e) {
    btn.removeAttribute("aria-busy");
    btn.disabled = false;
    toast(e.message || "No pudimos registrar tu pedido");
    return;
  }
  btn.removeAttribute("aria-busy");
  btn.disabled = false;

  // Si la API registró el pedido, el mensaje de WhatsApp lleva el código
  let finalMsg = msg;
  if (order){
    finalMsg = `${msg}\nCódigo de pedido: #${order.shortCode}`;
    renderOrderStatus();
  }
  const a = document.createElement("a");
  a.href = waUrlWithText(finalMsg);
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Mejor esfuerzo: deja el pedido en el portapapeles por si WhatsApp no
  // alcanza a rellenar el mensaje y hay que pegarlo a mano.
  if (navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(finalMsg).catch(() => {});
  }
  toast(order ? `Pedido #${order.shortCode} registrado` : "Se abrió WhatsApp con tu pedido");
  if (order) setTimeout(refreshOrderStatus, 3000);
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
  // La foto del destacado también sale de CATS (nunca escrita a mano en el HTML)
  document.querySelectorAll("[data-site-src]").forEach(el => {
    const v = values[el.dataset.siteSrc];
    if (v) el.setAttribute("src", v);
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
  document.querySelectorAll("[data-tel-link]").forEach(a => a.setAttribute("href", telUrl()));

  // og:image / twitter:image absolutas (redes sociales exigen URL completa)
  document.querySelectorAll('[data-og-image]').forEach(el =>
    el.setAttribute("content", `${SITE.siteUrl}/og-image.png`));

  // JSON-LD generado desde SITE (el bloque estático del HTML se descarta)
  const ld = document.getElementById("ld");
  if (ld) ld.textContent = JSON.stringify(buildJsonLd(), null, 2);

  // Año del footer siempre al día
  document.querySelectorAll("[data-year]").forEach(el => {
    el.textContent = String(new Date().getFullYear());
  });

  renderOpenStatus();
}

/* ===== Estado abierto/cerrado en vivo ===== */
function renderOpenStatus(){
  const st = openStatus();
  const label = statusLabel(st);
  const detail = statusDetail(st);
  document.querySelectorAll("[data-status]").forEach(el => {
    setText(el, label);
    const open = String(st.open);
    if (el.dataset.open !== open) el.dataset.open = open;
  });
  document.querySelectorAll("[data-status-detail]").forEach(el => setText(el, detail));
}

/* ===== Navegación: resalta la sección visible (aria-current) ===== */
function setupScrollSpy(){
  const links = [...document.querySelectorAll('.nav-links a[href^="#"]')];
  if (!links.length || typeof IntersectionObserver === "undefined") return;
  const targets = links
    .map(a => ({ a, el: document.querySelector(a.getAttribute("href")) }))
    .filter(x => x.el);
  if (!targets.length) return;
  const seen = new Map();
  const io = new IntersectionObserver(entries => {
    entries.forEach(en => seen.set(en.target, en.isIntersecting));
    const visible = targets.filter(t => seen.get(t.el));
    links.forEach(a => a.removeAttribute("aria-current"));
    if (!visible.length) return;
    // La primera sección visible en orden de documento gana
    const first = targets.find(t => visible.includes(t)) || visible[0];
    first.a.setAttribute("aria-current", "true");
  }, { rootMargin: "-45% 0px -50% 0px" });
  targets.forEach(t => io.observe(t.el));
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

/* ===== Feedback (buzón de sugerencias, felicitaciones y reclamos) ===== */
export const FEEDBACK_KINDS = [
  { id: "suggestion", label: "Sugerencia" },
  { id: "praise", label: "Felicitación" },
  { id: "complaint", label: "Reclamo" },
  { id: "other", label: "Otro" },
];
export const FB_LIMITS = { maxMessage: 600, maxContact: 80, tokenRe: /^[A-Za-z0-9_-]{8,64}$/ };

/** Valida y normaliza el formulario (mismas reglas que el servidor). */
export function validateFeedback({ kind = "suggestion", message = "", contact = "", clientToken = null } = {}){
  const k = FEEDBACK_KINDS.some(x => x.id === kind) ? kind : null;
  if (!k) return { ok: false, error: "invalid_kind", message: "Elige el tipo de mensaje." };
  if (message != null && typeof message !== "string") return { ok: false, error: "invalid_body", message: "El mensaje no tiene un formato válido." };
  if (contact != null && typeof contact !== "string") return { ok: false, error: "invalid_contact", message: "El contacto no tiene un formato válido." };
  const msg = String(message ?? "").trim();
  const c = String(contact ?? "").trim();
  if (!msg) return { ok: false, error: "empty_message", message: "Escribe tu mensaje antes de enviar." };
  if (msg.length > FB_LIMITS.maxMessage) {
    return { ok: false, error: "message_too_long", message: `El mensaje no puede superar ${FB_LIMITS.maxMessage} caracteres.` };
  }
  if (c.length > FB_LIMITS.maxContact) {
    return { ok: false, error: "contact_too_long", message: `El contacto no puede superar ${FB_LIMITS.maxContact} caracteres.` };
  }
  if (clientToken != null && (typeof clientToken !== "string" || !FB_LIMITS.tokenRe.test(clientToken))) {
    return { ok: false, error: "invalid_token", message: "Token inválido." };
  }
  return { ok: true, value: { kind: k, message: msg, contact: c || null, clientToken: clientToken || null } };
}

let fbToken = null; // token de idempotencia mientras no se envíe con éxito

function setFeedbackStatus(text, state = ""){
  const el = $("#fbStatus");
  if (!el) return;
  setText(el, text || "");
  if (state) el.dataset.state = state; else delete el.dataset.state;
}

async function submitFeedback(){
  const form = $("#feedbackForm");
  if (!form) return;
  const picked = form.querySelector('input[name="fbKind"]:checked');
  const msgEl = $("#fbMsg");
  const check = validateFeedback({
    kind: picked ? picked.value : "",
    message: msgEl ? msgEl.value : "",
    contact: $("#fbContact")?.value || "",
  });
  if (!check.ok){
    setFeedbackStatus(check.message, "error");
    if (msgEl) msgEl.focus();
    return;
  }
  if (!fbToken) fbToken = newClientToken();
  const btn = $("#fbSend");
  if (btn){ btn.setAttribute("aria-busy", "true"); btn.disabled = true; }
  setFeedbackStatus("Enviando…");
  const res = await sendFeedback({ kind: check.value.kind, message: check.value.message, contact: check.value.contact ?? undefined, clientToken: fbToken });
  if (btn){ btn.removeAttribute("aria-busy"); btn.disabled = false; }
  if (res.ok){
    if (msgEl) msgEl.value = "";
    const contactEl = $("#fbContact");
    if (contactEl) contactEl.value = "";
    const count = $("#fbCount");
    if (count) count.textContent = `0/${FB_LIMITS.maxMessage}`;
    fbToken = null;
    setFeedbackStatus("¡Gracias! Recibimos tu mensaje y lo vamos a leer.", "ok");
    toast("Opinión enviada");
  } else {
    setFeedbackStatus(res.message || "No pudimos enviar tu opinión. Intenta de nuevo.", "error");
  }
}

function setupFeedback(){
  const form = $("#feedbackForm");
  if (!form) return;
  const msgEl = $("#fbMsg");
  const contactEl = $("#fbContact");
  const count = $("#fbCount");
  const updateCount = () => {
    if (count && msgEl) count.textContent = `${msgEl.value.length}/${FB_LIMITS.maxMessage}`;
  };
  if (msgEl){
    updateCount();
    msgEl.addEventListener("input", () => { updateCount(); setFeedbackStatus(""); });
  }
  if (contactEl) contactEl.addEventListener("input", () => setFeedbackStatus(""));
  form.addEventListener("submit", e => { e.preventDefault(); submitFeedback(); });
}

/* ===== Movimiento y detalle visual =====
 * Sin librerías: barra de progreso de lectura, cabecera con sombra al bajar,
 * aparición de secciones al entrar en pantalla (IntersectionObserver) y un
 * contador que sube en el precio del destacado. Todo es opcional: si algo no
 * existe o no hay soporte, la página se comporta igual. */
function setupMotion(){
  const reduce = () => (window.matchMedia ? window.matchMedia("(prefers-reduced-motion:reduce)").matches : false);

  // Barra de progreso de lectura (3px arriba, se llena con el scroll)
  const bar = $("#scrollProgress");
  const top = document.querySelector(".top");
  if (bar || top){
    let ticking = false;
    const paint = () => {
      ticking = false;
      const max = document.documentElement.scrollHeight - innerHeight;
      const y = Math.min(Math.max(scrollY, 0), Math.max(max, 1));
      if (bar) bar.style.transform = `scaleX(${max > 0 ? y / max : 0})`;
      if (top) top.classList.toggle("scrolled", scrollY > 6);
    };
    addEventListener("scroll", () => {
      if (!ticking){ ticking = true; requestAnimationFrame(paint); }
    }, { passive: true });
    paint();
  }

  // Aparición de secciones al entrar en pantalla. Solo se marca (.reveal) lo
  // que está por debajo del pliegue y con movimiento permitido: lo que ya se ve
  // o quien pidió menos movimiento no ve ningún salto.
  const marks = document.querySelectorAll("#menu, #ubicacion, #contacto, #feedback, .feature");
  if (marks.length && "IntersectionObserver" in window && !reduce()){
    const io = new IntersectionObserver(entries => {
      for (const e of entries){
        if (e.isIntersecting){ e.target.classList.add("is-in"); io.unobserve(e.target); }
      }
    }, { threshold: 0.1, rootMargin: "0px 0px -8% 0px" });
    const fold = innerHeight * 0.88;
    marks.forEach(el => {
      if (el.getBoundingClientRect().top < fold) return; // ya visible: sin animación
      el.classList.add("reveal");
      io.observe(el);
    });
  }

  // El precio del destacado cuenta de 0 al valor real (una sola vez)
  const priceEl = document.querySelector(".price-big");
  const target = priceEl ? Number((priceEl.textContent || "").replace(/[^\d]/g, "")) : 0;
  if (priceEl && target > 0 && !reduce() && "IntersectionObserver" in window){
    const shown = new Intl.NumberFormat("es-CL").format;
    let done = false;
    const io = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting) || done) return;
      done = true;
      io.disconnect();
      const t0 = performance.now();
      const step = now => {
        const k = Math.min((now - t0) / 700, 1);
        const eased = 1 - Math.pow(1 - k, 3);
        priceEl.textContent = "$" + shown(Math.round(target * eased));
        if (k < 1) requestAnimationFrame(step);
        else priceEl.textContent = "$" + shown(target);
      };
      requestAnimationFrame(step);
    }, { threshold: 0.5 });
    io.observe(priceEl);
  }
}

/* ===== Init ===== */
function init(){
  setupTheme();
  setupFeedback();
  renderSiteInfo();
  setupScrollSpy();
  setupMotion();
  setInterval(renderOpenStatus, 60000);

  // 1) Carta cacheada en el dispositivo: se pinta al instante (y sin red)
  let menuEtag = "";
  try {
    const cached = parseMenuCache(localStorage.getItem(STORE_MENU));
    if (cached){
      setActiveCats(cached.menu);
      menuEtag = cached.etag || "";
      renderTabs();
      renderMenu();
    }
  } catch { /* sin caché: se usa CATS local */ }

  // 2) Revalidar contra la API (BD) con If-None-Match: 304 = no cambió nada
  const refreshMenu = () => getMenu({ etag: menuEtag }).then(res => {
    if (!res) return;
    if (res.notModified){ apiAvailable = true; return; }
    if (Array.isArray(res.menu) && res.menu.length){
      const changed = menuChanged(menuEtag, res.etag);
      setActiveCats(res.menu);
      apiAvailable = true;
      menuEtag = res.etag || "";
      try { localStorage.setItem(STORE_MENU, JSON.stringify({ menu: res.menu, etag: menuEtag })); } catch {}
      if (changed){
        renderTabs();
        renderMenu();
        renderCart();
      }
    }
  });
  refreshMenu();
  // Al volver a la pestaña se revalida la carta (igual que el estado abierto)
  window.addEventListener("focus", refreshMenu);
  window.addEventListener("focus", renderOpenStatus);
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
      renderMenu(true);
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
      const again = [...document.querySelectorAll("[data-toggle]")].find(el => el.dataset.toggle === k);
      if (again) again.focus();
      return;
    }
    // Limpiar búsqueda desde el estado vacío
    if (e.target.closest("[data-clear]")){
      query = "";
      active = "todas";
      const box = $("#search");
      if (box) box.value = "";
      renderTabs();
      renderMenu(true);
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
      if (m && ((m.variants && m.variants.length) || (m.extras && m.extras.length))) openConfig(id, null, null, { fallback: add });
      else change(cartKey(id, null, []), 1);
      return;
    }
    // Abrir configurador desde la tarjeta
    const cfg = e.target.closest("button[data-config]");
    if (cfg){ openConfig(cfg.dataset.config, null, null, { fallback: cfg }); return; }
    // Editar opciones de una línea del carrito (reabre el configurador)
    const edit = e.target.closest("button[data-edit]");
    if (edit){
      const line = resolveLine(edit.dataset.edit);
      if (line) openConfig(line.id, line.variant, line.extras, {
        editKey: edit.dataset.edit,
        fallback: $("#drawer").classList.contains("open") ? $("#clearCart") : $("#openCart"),
      });
      return;
    }
    // Vaciar pedido
    if (e.target.closest("#clearCart")){ clearCart(); return; }
  });

  // Búsqueda en vivo (debounce simple)
  const search = $("#search");
  if (search){
    let tmr;
    search.addEventListener("input", () => {
      clearTimeout(tmr);
      tmr = setTimeout(() => { query = search.value; renderMenu(true); }, 120);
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
    renderMenu(true);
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
  // El chip de estado abre el drawer (donde está el bloque completo)
  $("#orderChipBtn")?.addEventListener("click", openCart);
  $("#closeCart").onclick = closeCart;
  $("#send").onclick = sendOrder;
  // Hora de retiro: radios "lo antes posible / hora específica"
  document.querySelectorAll('input[name="pickupWhen"]').forEach(r => {
    r.addEventListener("change", () => {
      syncPickupUI();
      if (r.checked && r.value === "time"){
        const input = $("#pickupTime");
        if (input && !input.value) input.focus();
      }
    });
  });
  // Validación en vivo de la hora: marca el campo si el formato es raro
  const pickupInput = $("#pickupTime");
  if (pickupInput){
    pickupInput.addEventListener("change", () => {
      pickupInput.setCustomValidity("");
      if (pickupInput.value && !normalizePickupTime(pickupInput.value)){
        pickupInput.setCustomValidity("Usa el formato HH:MM");
        pickupInput.reportValidity();
      }
    });
  }
  restorePrefs();
  restoreOrder();
  // Al volver a la pestaña, actualizar el estado del pedido abierto
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    if (lastOrder && !isTerminalStatus(lastOrder.status)) refreshOrderStatus();
  });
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
