/* Feinkost Foodtruck — lógica de menú, carrito y pedido por WhatsApp.
 *
 * Diseño:
 * - Las funciones puras (esc, fmt, computeTotals, applyDelta, buildOrderMessage)
 *   no tocan el DOM y son las que se testean en tests/app.test.mjs.
 * - El init() solo corre en el navegador; al importar este módulo desde Node
 *   (tests) no se toca `document`.
 */

/* ===== Configuración centralizada ===== */
export const SITE = {
  wa: "56949063435", // número de WhatsApp, sin + ni espacios (un único lugar)
  lat: -40.0700153,
  lng: -72.8667365,
};
export const waUrl = () => `https://wa.me/${SITE.wa}`;
export const mapsUrl = () =>
  `https://www.google.com/maps/search/?api=1&query=${SITE.lat},${SITE.lng}`;

/* ===== Datos del menú (única fuente de verdad) ===== */
export const CATS = [
  {k:"rolls", n:"Rolls especiales", items:[
    {id:"r1",img:"california.svg",n:"California Rolls",p:4500,d:"Palta, pepino, sésamo y kanikama. 10 cortes."},
    {id:"r2",img:"futomaki.svg",n:"Futomaki Rolls",p:6000,d:"Queso Philadelphia, pepino, camarón, atún, kanikama y palta. 10 cortes."},
    {id:"r3",img:"kaito.svg",n:"Kaito Rolls",p:5500,d:"Queso Philadelphia, atún, palta y pepino. 10 cortes."},
    {id:"r4",img:"avocado.svg",n:"Avocado Rolls",p:5500,d:"Lechuga, palta, pepino y pollo apanado. 10 cortes."},
    {id:"r5",img:"kuliichi.svg",n:"Kuliichi Rolls (roll frito)",p:5500,d:"Queso Philadelphia, camarón, pepino, palta y salsa tampico. 10 cortes."},
    {id:"r6",img:"sakura.svg",n:"Sakura Rolls",p:7400,d:"Salmón, queso Philadelphia, palta y pepino. 10 cortes."},
    {id:"r7",img:"golden.svg",n:"Futomaki Golden (roll frito)",p:6400,d:"Queso Philadelphia, pepino, camarón, atún, palta y kanikama. 10 cortes."}]},
  {k:"hr", n:"Handrolls y onigiris", items:[
    {id:"hr1",img:"handroll-queso.svg",n:"Handroll normal",p:3700,d:"Relleno con palta y queso, envuelto en panko dorado."},
    {id:"hr2",img:"handrolls.svg",n:"Handroll XL",p:6900,d:"Tamaño XL, relleno con palta y queso, envuelto en panko dorado."},
    {id:"hr3",n:"Handroll de kilo",p:9900,d:"Nuestro handroll más grande, para compartir."},
    {id:"hr4",img:"onigiri.svg",n:"Onigiri",p:1000,d:"Arroz con relleno de pollo y queso Philadelphia, con alga nori."},
    {id:"hr5",img:"kimbap.svg",n:"Kimbap",p:3500,d:"Rollo coreano con arroz y verduras frescas."}]},
  {k:"sb", n:"Sushi Burger", items:[
    {id:"sb1",img:"sushiburger.svg",n:"Sushi Burger pollo mechado o apanado",p:6900,d:"Base de queso Philadelphia, palta, cebollín y pimiento rojo. Incluye porción pequeña de papas fritas."},
    {id:"sb2",n:"Sushi Burger camarón",p:7900,d:"Base de queso Philadelphia, palta, cebollín y pimiento rojo. Incluye porción pequeña de papas fritas."},
    {id:"sb3",n:"Sushi Burger salmón ahumado o fresco",p:8900,d:"Base de queso Philadelphia, palta, cebollín y pimiento rojo. Incluye porción pequeña de papas fritas."}]},
  {k:"ram", n:"Ramen y pollo", items:[
    {id:"rm1",img:"ramen.svg",n:"Ramen pollo",p:6900,d:"Caldo intenso, pollo crujiente, huevo, hongos y nori."},
    {id:"rm2",img:"pollopicante.svg",n:"Pollo picante",p:3800,d:"Pollo bañado en salsa picante coreana, con sésamo y cebollín."}]},
  {k:"pap", n:"Papitas fritas", items:[
    {id:"pp1",n:"Papitas fritas",p:3000,d:"Porción de papitas fritas. Consulta por el tamaño."},
    {id:"pp2",n:"Salchipapa",p:4000,d:"Papas fritas con salchicha."},
    {id:"pp3",n:"Pop corn de pollo con papas",p:5000,d:"Pop corn de pollo acompañado de papas fritas."},
    {id:"pp4",n:"2 a 3 alitas + papitas",p:5000,d:"Alitas con papas fritas."},
    {id:"pp5",n:"6 alitas + papitas",p:10000,d:"Seis alitas con papas fritas."}]},
  {k:"dob", n:"Dobladitas", items:[
    {id:"db1",n:"Dobladita queso pollo",p:2500,d:"Queso derretido con pollo desmenuzado."},
    {id:"db2",n:"Dobladita jamón queso",p:2000,d:"Jamón y queso fundido."},
    {id:"db3",n:"Dobladita churrasco queso",p:3000,d:"Churrasco y queso fundido."}]}
];
export const ALL = CATS.flatMap(c => c.items.map(i => ({...i, cat:c.n})));

/* ===== Funciones puras (testeables, sin DOM) ===== */
export const esc = s => String(s).replace(/[&<>"']/g, c => ({
  "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
}[c]));

export const fmt = n => "$" + Number(n).toLocaleString("es-CL");

export const findItem = id => ALL.find(x => x.id === id) || null;

export function computeTotals(cart){
  let n = 0, t = 0;
  for (const id in cart){
    const m = findItem(id);
    if (!m) continue; // ids eliminados del menú no rompen el total
    n += cart[id];
    t += m.p * cart[id];
  }
  return {n, t};
}

/** Devuelve un nuevo carrito con `d` unidades aplicadas; lo borra al llegar a 0. */
export function applyDelta(cart, id, d){
  const next = {...cart};
  const q = (next[id] || 0) + d;
  if (q <= 0) delete next[id];
  else next[id] = q;
  return next;
}

export function buildOrderMessage(cart, name, notes){
  let msg = "Hola Feinkost! Quiero hacer este pedido:\n";
  for (const id in cart){
    const m = findItem(id);
    if (!m) continue;
    msg += `- ${cart[id]}× ${m.n} (${fmt(m.p * cart[id])})\n`;
  }
  msg += `\nTotal: ${fmt(computeTotals(cart).t)}`;
  if (name) msg += `\nNombre: ${name}`;
  if (notes) msg += `\nNotas: ${notes}`;
  return msg;
}

/* ===== Lógica del DOM (solo en navegador) ===== */
const STORE_KEY = "feinkost.cart.v1";
let cart = loadCart();
let active = "todas";
let lastFocus = null; // para restaurar el foco al cerrar el drawer

const $ = s => document.querySelector(s);

function loadCart(){
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    const clean = {};
    for (const id in raw){
      const m = findItem(id);
      if (m && raw[id] > 0) clean[id] = raw[id];
    }
    return clean;
  } catch {
    return {};
  }
}

function saveCart(){
  try { localStorage.setItem(STORE_KEY, JSON.stringify(cart)); } catch {}
}

function renderTabs(){
  const tabs = [["todas","Todo"], ...CATS.map(c => [c.k, c.n])];
  $("#tabs").innerHTML = tabs.map(([k,l]) =>
    `<button type="button" role="tab" class="tab" aria-selected="${k===active}" aria-controls="menuList" data-tab="${k}">${esc(l)}</button>`
  ).join("");
}

function controlHTML(m){
  const q = cart[m.id] || 0;
  if (q) {
    return `<div class="stepper" role="group" aria-label="Cantidad de ${esc(m.n)}">
      <button type="button" data-act="-" data-id="${m.id}" aria-label="Quitar uno">−</button>
      <span aria-live="polite">${q}</span>
      <button type="button" data-act="+" data-id="${m.id}" aria-label="Agregar uno">+</button>
    </div>`;
  }
  return `<button type="button" class="add" data-act="+" data-id="${m.id}">+ Agregar</button>`;
}

function renderMenu(){
  const groups = active === "todas" ? CATS : CATS.filter(c => c.k === active);
  $("#menuList").innerHTML = groups.map(g => `
    <div class="menu-block">
      <h3>${esc(g.n)} <span>${g.items.length} ${g.items.length === 1 ? "opción" : "opciones"}</span></h3>
      <div class="cards">${g.items.map(m => {
        const pic = m.img ? `<img class="card-img" src="photos/${m.img}" alt="${esc(m.n)}" loading="lazy">` : "";
        return `<article class="card${m.img ? " has-img" : ""}" data-card="${m.id}">${pic}<div class="card-body">
          <div class="card-top"><h4>${esc(m.n)}</h4><span class="price">${fmt(m.p)}</span></div>
          <p>${esc(m.d)}</p>
          <div class="card-foot">${controlHTML(m)}</div>
        </div></article>`;
      }).join("")}</div>
    </div>`).join("");
}

/** Actualiza solo el control de cantidad de una tarjeta (sin re-render del menú). */
function updateCard(id){
  const foot = document.querySelector(`.card[data-card="${id}"] .card-foot`);
  const m = findItem(id);
  if (foot && m) foot.innerHTML = controlHTML(m);
}

function renderCart(){
  const {n, t} = computeTotals(cart);
  $("#count").textContent = n;
  $("#total").textContent = fmt(t);
  $("#barTotal").textContent = `${n} ${n === 1 ? "producto" : "productos"} · ${fmt(t)}`;
  $("#sticky").classList.toggle("show", n > 0);
  const ids = Object.keys(cart);
  $("#lines").innerHTML = ids.length ? ids.map(id => {
    const m = findItem(id);
    if (!m) return "";
    return `<div class="line"><div><b>${esc(m.n)}</b><small>${cart[id]} × ${fmt(m.p)}</small></div>
      <div class="stepper"><button type="button" data-act="-" data-id="${id}" aria-label="Quitar uno">−</button><span>${cart[id]}</span><button type="button" data-act="+" data-id="${id}" aria-label="Agregar uno">+</button></div></div>`;
  }).filter(Boolean).join("") : `<p class="empty">Tu pedido está vacío.<br>Agrega algo del menú para empezar.</p>`;
}

let toastTimer;
function toast(msg){
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 1600);
}

function change(id, d){
  const m = findItem(id);
  if (!m) return;
  cart = applyDelta(cart, id, d);
  saveCart();
  if (d > 0 && cart[id] === 1) toast(`${m.n} agregado`);
  updateCard(id);   // update localizado, sin re-render del menú completo
  renderCart();
}

/* ===== Drawer del carrito: focus trap + restauración de foco ===== */
function openCart(){
  lastFocus = document.activeElement;
  $("#drawer").classList.add("open");
  $("#scrim").classList.add("show");
  document.body.style.overflow = "hidden";
  $("#drawer").addEventListener("keydown", onDrawerKeydown);
  $("#closeCart").focus();
}

function onDrawerKeydown(e){
  if (e.key !== "Tab") return;
  const f = $("#drawer").querySelectorAll(
    "button, input, textarea, a[href], [tabindex]:not([tabindex='-1'])"
  );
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
  $("#scrim").classList.remove("show");
  document.body.style.overflow = "";
  $("#drawer").removeEventListener("keydown", onDrawerKeydown);
  if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
  lastFocus = null;
}

/* ===== Envío por WhatsApp: anchor real en vez de window.open ===== */
function sendOrder(){
  const {n} = computeTotals(cart);
  if (!n){ toast("Agrega productos a tu pedido primero"); return; }
  const msg = buildOrderMessage(cart, $("#nm").value.trim(), $("#nt").value.trim());
  const a = document.createElement("a");
  a.href = `${waUrl()}?text=${encodeURIComponent(msg)}`;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
  $("#nm").value = "";
  $("#nt").value = "";
  toast("Pedido enviado por WhatsApp");
}

/* ===== Init ===== */
function init(){
  // Centralizar enlaces: un único lugar (SITE) define número y mapa
  document.querySelectorAll("[data-wa-link]").forEach(a => a.setAttribute("href", waUrl()));
  document.querySelectorAll("[data-map-link]").forEach(a => a.setAttribute("href", mapsUrl()));

  renderTabs();
  renderMenu();
  renderCart();

  document.addEventListener("click", e => {
    const t = e.target.closest("[data-tab]");
    if (t){ active = t.dataset.tab; renderTabs(); renderMenu(); return; }
    const b = e.target.closest("button[data-act]");
    if (b){ change(b.dataset.id, b.dataset.act === "+" ? 1 : -1); return; }
    const a = e.target.closest("button[data-add]");
    if (a) change(a.dataset.add, 1);
  });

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
  });

  $("#openCart").onclick = openCart;
  $("#openCart2").onclick = openCart;
  $("#closeCart").onclick = closeCart;
  $("#scrim").onclick = closeCart;
  $("#send").onclick = sendOrder;

  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && $("#drawer").classList.contains("open")) closeCart();
  });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
}
