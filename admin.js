/* Panel del local (/admin.html).
 *
 * - Login con Supabase Auth (email + contraseña) usando solo la clave pública
 *   (publishable/anon); la autorización real la hace el backend verificando
 *   que el usuario esté en admin_users.
 * - Lista pedidos con GET /api/admin/orders (Bearer del access_token).
 * - Cambia estado con POST /api/admin/status.
 * - Métricas con GET /api/admin/metrics (?daily=14 para la serie por día).
 * - Buzón de opiniones con GET/POST /api/admin/feedback.
 * - Menú: disponibilidad en caliente con GET/POST /api/admin/menu.
 * - Editor de la carta: GET /api/admin/menu?edit=1, POST {action:"save"} y
 *   subida de fotos (POST /api/photo → Supabase Storage).
 * - Pestañas (Pedidos / Carta / Opiniones) en la misma página.
 * - Se actualiza solo cada 25 s, avisa de pedidos nuevos (sonido, título y
 *   notificación si la pestaña está en segundo plano) e imprime la comanda.
 * - Cierra la sesión tras 20 min de inactividad.
 * - Tema claro/noche con el mismo botón y la misma lógica que la portada.
 */
import { setupTheme } from "./theme.js";
import {
  slugify, uniqueId, itemIds, optionIds, findItem, newItem,
  moveInArray, moveItemToCategory, removeItem, removeCategory,
  validateCatalogClient, readImageFile, photoSrc, itemSummary,
} from "./menu-editor.js";
const SB_URL = "https://lnumczkramhhfsyfphgr.supabase.co";
const SB_ANON = "sb_publishable_TXytLE8QvJk2opAyk-w8OQ__kqgeBos";
const SESSION_KEY = "feinkost.admin.session";

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = n => "$" + Number(n).toLocaleString("es-CL");
const fmtDate = iso => new Date(iso).toLocaleString("es-CL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

const STATUS = {
  pending: { label: "Recibido", next: ["confirmed", "cancelled"] },
  confirmed: { label: "Confirmado", next: ["preparing", "cancelled"] },
  preparing: { label: "En preparación", next: ["ready", "cancelled"] },
  ready: { label: "Listo para retirar", next: ["delivered", "cancelled"] },
  delivered: { label: "Entregado", next: [] },
  cancelled: { label: "Cancelado", next: [] },
};
const ACTION_LABEL = {
  confirmed: "Confirmar", preparing: "En preparación", ready: "Listo",
  delivered: "Entregado", cancelled: "Cancelar",
};

let token = null;
let refreshToken = null;
let expiresAt = 0;
let refreshing = null; // promesa única: evita rotar el refresh_token dos veces a la vez
let filter = "";

/* ---------- Automatización, avisos y sesión inactiva ---------- */
const AUTO_MS = 25000;           // auto-actualización del panel
const IDLE_MS = 20 * 60 * 1000;  // cierre por inactividad
const IDLE_WARN_MS = 60 * 1000;  // aviso antes de cerrar
const NOTIFY_KEY = "feinkost.admin.notifyAsk";
const TITLE_BASE = "Panel del local | Feinkost";

let autoTimer = null;      // intervalo de auto-actualización
let seenPending = null;    // Set de ids de pedidos recibidos ya conocidos (null = primera carga)
let freshIds = new Set();  // ids llegados en la última carga (se resaltan)
let loading = false;       // hay una carga en curso
let reloadQueued = false;  // llegó otra carga mientras había una en curso
let titleTimer = null;     // parpadeo del título con pedidos nuevos
let titleVisHandler = null; // listener de visibilidad que limpia el título
let idleTimer = null;      // temporizador de inactividad
let idleWarnTimer = null;

/* ---------- Sesión ----------
 * Se guarda en sessionStorage (no en localStorage): caduca al cerrar la
 * pestaña y no queda en el perfil del navegador. */
const storage = () => {
  try { return window.sessionStorage; } catch { return null; }
};
function loadSession() {
  try {
    const st = storage();
    const raw = st && st.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s || (!s.access_token && !s.refresh_token)) return null;
    return s;
  } catch { return null; }
}
function saveSession(s) {
  try { storage()?.setItem(SESSION_KEY, JSON.stringify(s)); } catch {}
}
function clearSession() {
  try { storage()?.removeItem(SESSION_KEY); } catch {}
}

/* Vuelca una sesión de Supabase al estado del módulo. */
function applySession(s) {
  token = s.access_token || null;
  refreshToken = s.refresh_token || null;
  expiresAt = Number(s.expires_at) || 0;
  if (s.access_token) saveSession(s);
}

/* Renueva el access_token con el refresh_token guardado (Supabase rota el
 * refresh_token en cada uso: la sesión nueva se guarda tal cual llega).
 * Una sola renovación a la vez: loadAll lanza dos peticiones en paralelo y
 * con rotación activa la segunda reutilizaría un refresh_token ya gastado. */
function refreshSession() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    if (!refreshToken) throw new Error("Tu sesión expiró. Vuelve a entrar.");
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10000);
    let res;
    try {
      res = await fetch(`${SB_URL}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST",
        headers: { apikey: SB_ANON, "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
        signal: ctrl.signal,
      });
    } catch {
      throw new Error("No se pudo conectar. Revisa tu conexión e inténtalo de nuevo.");
    } finally { clearTimeout(t); }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.access_token) {
      logout();
      throw new Error("Tu sesión expiró. Vuelve a entrar.");
    }
    applySession({
      access_token: data.access_token,
      refresh_token: data.refresh_token || refreshToken,
      expires_at: Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
    });
    return token;
  })().finally(() => { refreshing = null; });
  return refreshing;
}

/* Asegura un access_token vigente antes de llamar a la API. */
async function freshToken() {
  const vence = expiresAt && Date.now() > expiresAt * 1000 - 60000;
  if (token && !vence) return token;
  if (refreshToken) return refreshSession();
  return token;
}

async function login(email, password) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10000);
  let res;
  try {
    res = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: SB_ANON, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
      signal: ctrl.signal,
    });
  } catch {
    throw new Error("No se pudo conectar. Revisa tu conexión e inténtalo de nuevo.");
  } finally { clearTimeout(t); }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.access_token) {
    throw new Error("Correo o contraseña incorrectos.");
  }
  return { access_token: data.access_token, refresh_token: data.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (data.expires_in || 3600) };
}

async function api(path, opts = {}, reintento = false) {
  let tk;
  try { tk = await freshToken(); }
  catch (e) { logout(); throw e; }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10000);
  let res;
  try {
    res = await fetch(path, {
      ...opts,
      headers: { ...(opts.headers || {}), Authorization: `Bearer ${tk}`, Accept: "application/json" },
      signal: ctrl.signal,
    });
  } catch {
    throw new Error("El servidor no respondió. Inténtalo de nuevo.");
  } finally { clearTimeout(t); }
  const data = await res.json().catch(() => null);
  if (res.status === 401) {
    // Token vencido o revocado: renovar con el refresh_token y reintentar una vez
    if (!reintento && refreshToken) {
      try { await refreshSession(); }
      catch (e) { logout(); throw e; }
      return api(path, opts, true);
    }
    logout();
    throw new Error("Tu sesión expiró. Vuelve a entrar.");
  }
  if (!res.ok || (data && data.ok === false)) {
    const err = new Error(data?.message || `Error ${res.status}`);
    err.code = data?.error || null;
    err.status = res.status;
    throw err;
  }
  return data;
}

/* ---------- Pintado ---------- */
function renderMetrics(m) {
  const box = $("#metricCards");
  if (!box || !m) return;
  const fb = m.feedback || { total: 0, pending: 0 };
  const cards = [
    ["Pedidos hoy", String(m.orders.today)],
    ["Ventas hoy", fmt(m.orders.todayRevenueCLP)],
    ["Pedidos totales", String(m.orders.total)],
    ["Ventas totales", fmt(m.orders.revenueCLP)],
    ["Opiniones pendientes", String(fb.pending)],
    ["Opiniones totales", String(fb.total)],
  ];
  box.innerHTML = cards.map(([k, v]) =>
    `<div class="admin-card"><small>${esc(k)}</small><b>${esc(v)}</b></div>`).join("");
}

function renderOrders(orders) {
  const box = $("#orders");
  if (!box) return;
  if (!orders.length) {
    box.innerHTML = `<p class="empty">No hay pedidos${filter ? " con ese estado" : " todavía"}.</p>`;
    return;
  }
  box.innerHTML = orders.map(o => {
    const st = STATUS[o.status] || { label: o.status, next: [] };
    const lines = o.items.map(l => `<li>${l.qty}× ${esc(l.label)} <span>${fmt(l.subtotal)}</span></li>`).join("");
    const actions = st.next.map(s =>
      `<button type="button" class="tab admin-act${s === "cancelled" ? " admin-act-cancel" : ""}" data-id="${esc(o.id)}" data-status="${s}">${ACTION_LABEL[s]}</button>`).join("");
    const isNew = freshIds.has(o.id);
    return `<article class="admin-order${isNew ? " admin-new" : ""}" data-order="${esc(o.id)}">
      <div class="admin-order-head">
        <b class="os-code">#${esc(o.shortCode)}</b>
        <span class="os-badge" data-os="${esc(o.status)}">${esc(st.label)}</span>
        <span class="admin-order-meta">${esc(fmtDate(o.createdAt))}</span>
      </div>
      <ul class="admin-lines">${lines}</ul>
      <div class="admin-order-foot">
        <span class="admin-order-total">Total <b>${fmt(o.total)}</b></span>
        <span class="admin-order-name">${o.name ? "A nombre de " + esc(o.name) : "Sin nombre"}</span>
        ${o.pickupTime ? `<span class="admin-order-pickup">Retiro ${esc(o.pickupTime)}</span>` : ""}
        ${o.notes ? `<span class="admin-order-notes">Notas: ${esc(o.notes)}</span>` : ""}
      </div>
      <div class="admin-acts">
        ${actions}
        <button type="button" class="tab admin-act admin-act-print" data-print="${esc(o.id)}" aria-label="Imprimir comanda del pedido #${esc(o.shortCode)}">Imprimir comanda</button>
      </div>
    </article>`;
  }).join("");
}

const FB_KIND_LABEL = {
  suggestion: "Sugerencia", praise: "Felicitación", complaint: "Reclamo", other: "Otro",
};

function renderFeedback(items) {
  const box = $("#feedbackList");
  if (!box) return;
  if (!items.length) {
    box.innerHTML = `<p class="empty">Todavía no hay mensajes en el buzón.</p>`;
    return;
  }
  box.innerHTML = items.map(f => {
    const kind = FB_KIND_LABEL[f.kind] || f.kind;
    const action = f.handled
      ? `<span class="admin-done">Atendido</span> <button type="button" class="tab admin-act" data-fb="${esc(f.id)}" data-handled="0">Reabrir</button>`
      : `<button type="button" class="tab admin-act" data-fb="${esc(f.id)}" data-handled="1">Marcar como atendido</button>`;
    return `<article class="admin-fb" data-feedback="${esc(f.id)}">
      <div class="admin-fb-head">
        <span class="admin-fb-kind">${esc(kind)}</span>
        <span class="os-badge" data-os="${f.handled ? "delivered" : "pending"}">${f.handled ? "Atendido" : "Nuevo"}</span>
        <span class="admin-order-meta">${esc(fmtDate(f.createdAt))}</span>
      </div>
      <p class="admin-fb-msg">${esc(f.message)}</p>
      <p class="admin-fb-foot">${f.contact ? `Contacto: ${esc(f.contact)}` : "Sin contacto (no pidió respuesta)"}</p>
      <div class="admin-acts">${action}</div>
    </article>`;
  }).join("");
}

/* ---------- Métricas por día (serie, top de platos, ticket promedio) ---------- */
function renderDaily(d) {
  const bars = $("#dailyBars");
  const meta = $("#dailyMeta");
  const top = $("#topItems");
  if (!bars || !meta || !top) return;
  const daily = Array.isArray(d?.daily) ? d.daily : [];
  if (!daily.length) {
    bars.innerHTML = `<p class="empty">Sin datos todavía.</p>`;
    meta.textContent = "";
    top.innerHTML = `<li class="empty">Sin pedidos en la ventana.</li>`;
    return;
  }
  const max = Math.max(1, ...daily.map(x => x.revenueCLP));
  bars.innerHTML = daily.map(x => {
    // Altura relativa al día de más ventas, redondeada a múltiplos de 5 (clases CSS)
    const pct = x.revenueCLP > 0 ? Math.min(100, Math.max(5, Math.round((x.revenueCLP / max) * 100 / 5) * 5)) : 5;
    const label = x.date.slice(8, 10) + "/" + x.date.slice(5, 7);
    return `<span class="admin-day" title="${esc(x.date)}: ${x.orders} pedidos, ${fmt(x.revenueCLP)}">
      <i class="admin-day-bar" data-w="${pct}"></i><small>${esc(label)}</small></span>`;
  }).join("");
  const totalRevenue = daily.reduce((a, x) => a + x.revenueCLP, 0);
  const totalOrders = daily.reduce((a, x) => a + x.orders, 0);
  meta.textContent = `${d.days || daily.length} días · ${totalOrders} pedidos · ${fmt(totalRevenue)} · ticket promedio ${fmt(d.avgTicketCLP || 0)}`;
  if (d.topItems?.length) {
    top.innerHTML = d.topItems.map(i =>
      `<li>${esc(i.name)} <span>${i.qty}× · ${fmt(i.revenueCLP)}</span></li>`).join("");
  } else {
    top.innerHTML = `<li class="empty">Sin pedidos en la ventana.</li>`;
  }
}

/* ---------- Menú: disponibilidad en caliente ---------- */
function renderMenuAdmin(items) {
  const box = $("#menuList");
  if (!box) return;
  if (!items.length) {
    box.innerHTML = `<p class="empty">No hay platos en la carta.</p>`;
    return;
  }
  box.innerHTML = items.map(it => {
    const av = it.available !== false;
    return `<div class="menu-admin-row" data-available="${av ? "1" : "0"}">
      <div>
        <b>${esc(it.name)}</b>
        <small>${esc(it.categoryName || "")} · ${fmt(it.price)}</small>
      </div>
      <button type="button" class="tab admin-act${av ? "" : " admin-act-cancel"}" data-menu="${esc(it.id)}" data-available="${av ? "0" : "1"}">${av ? "Marcar agotado" : "Volver a disponible"}</button>
    </div>`;
  }).join("");
}

async function loadMenuAdmin() {
  try {
    $("#menuErr").hidden = true;
    const res = await api("/api/admin/menu");
    renderMenuAdmin(res.items || []);
    loadMenuStatus();
  } catch (e) {
    const err = $("#menuErr");
    err.textContent = e.message;
    err.hidden = false;
  }
}

/* ---------- Carta publicada: estado (deriva) y publicación ---------- */
/** Pinta el estado de la carta: en sincronía con el sitio o con diferencias. */
function renderMenuSync(st) {
  const box = $("#menuSync");
  const title = $("#menuSyncTitle");
  const meta = $("#menuSyncMeta");
  const publish = $("#menuPublish");
  if (!box || !title || !meta) return;
  const inSync = st && st.inSync !== false;
  box.dataset.state = inSync ? "ok" : "drift";
  title.textContent = inSync
    ? "La carta publicada coincide con el sitio"
    : "La carta publicada está desactualizada";
  const c = (st && st.counts) || {};
  const d = (st && st.drift) || {};
  const sum = (name) => {
    const x = d[name] || {};
    const miss = (x.missing || []).length, extra = (x.extra || []).length, chg = (x.changed || []).length;
    if (!miss && !extra && !chg) return "";
    const bits = [];
    if (miss) bits.push(`faltan ${miss}`);
    if (extra) bits.push(`sobran ${extra}`);
    if (chg) bits.push(`${chg} cambiados`);
    return `${name}: ${bits.join(", ")}`;
  };
  const details = [sum("categories"), sum("items"), sum("options")].filter(Boolean);
  const base = `${c.categories || 0} categorías · ${c.items || 0} platos · ${c.options || 0} opciones`;
  meta.textContent = inSync
    ? `${base} · todo al día`
    : `${base}${details.length ? " · " + details.join("; ") : ""} · pulsa «Publicar carta»`;
  if (publish) publish.disabled = inSync;
}

async function loadMenuStatus() {
  try {
    const st = await api("/api/admin/menu?check=1");
    renderMenuSync(st);
  } catch (e) {
    const meta = $("#menuSyncMeta");
    const box = $("#menuSync");
    if (box) box.dataset.state = "error";
    if (meta) meta.textContent = e.message || "No pudimos revisar la carta publicada.";
  }
}

/** Publica la carta del sitio (CATS) en la base de datos. */
async function publishMenuNow() {
  const btn = $("#menuPublish");
  const err = $("#menuErr");
  if (catalogDirty && typeof confirm === "function" &&
      !confirm("Hay cambios sin guardar en el editor. «Publicar carta» descarta esos cambios y vuelve a la carta del sitio. ¿Seguir?")) return;
  if (btn) { btn.disabled = true; btn.setAttribute("aria-busy", "true"); btn.textContent = "Publicando…"; }
  if (err) err.hidden = true;
  try {
    const res = await api("/api/admin/menu", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "sync" }),
    });
    const c = res.counts || {};
    renderMenuSync({ inSync: true, counts: c, drift: {} });
    const meta = $("#menuSyncMeta");
    if (meta) meta.textContent = `Publicada: ${c.categories || 0} categorías · ${c.items || 0} platos · ${c.options || 0} opciones${res.changed ? "" : " (ya estaba al día)"}`;
    editorLoaded = false;
    await loadMenuAdmin();
    if (activeSec === "carta") loadEditor({ force: true });
  } catch (e) {
    if (err) { err.textContent = e.message || "No pudimos publicar la carta."; err.hidden = false; }
    await loadMenuStatus();
  } finally {
    if (btn) { btn.removeAttribute("aria-busy"); btn.textContent = "Publicar carta"; }
  }
}

async function setMenuAvailable(id, available) {
  try {
    $("#menuErr").hidden = true;
    await api("/api/admin/menu", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, available }),
    });
    // La carta cargada en el editor también queda al día (si no, un «Guardar
    // carta» posterior reactivaría el plato que se acaba de agotar)
    if (catalog) {
      let touched = false;
      const next = catalog.map(c => {
        if (!(c.items || []).some(i => i.id === id && (i.available !== false) !== (available !== false))) return c;
        touched = true;
        return { ...c, items: c.items.map(i => (i.id === id ? { ...i, available: available !== false } : i)) };
      });
      if (touched) { catalog = next; renderEditor(); }
    }
    await loadMenuAdmin();
  } catch (e) {
    const err = $("#menuErr");
    err.textContent = e.message;
    err.hidden = false;
  }
}

/* ---------- Avisos de pedidos nuevos ---------- */
/** Campanita breve con WebAudio (sin archivos). Silencio si el sistema pide reducción de movimiento. */
function chime() {
  try {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    if (ctx.state === "suspended" && typeof ctx.resume === "function") ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const t0 = now + i * 0.16;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.14, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.28);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.3);
    });
    // Cerrar el contexto al terminar (evita acumular contextos de audio)
    setTimeout(() => { try { ctx.close(); } catch {} }, 900);
  } catch { /* sin audio: el aviso visual sigue */ }
}

/** Pide permiso de notificaciones (solo en el primer login, sin insistir). */
function askNotifyOnce() {
  try {
    if (!("Notification" in window)) return;
    if (Notification.permission !== "default") return;
    if (localStorage.getItem(NOTIFY_KEY)) return;
    localStorage.setItem(NOTIFY_KEY, "1");
    const p = Notification.requestPermission();
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch {}
}

function notifyNewOrders(newOnes) {
  const n = newOnes.length;
  if (!n) return;
  chime();
  // Título de la pestaña: "2 pedidos nuevos · Panel del local"
  clearInterval(titleTimer);
  if (titleVisHandler) { document.removeEventListener("visibilitychange", titleVisHandler); titleVisHandler = null; }
  const label = `${n} pedido${n > 1 ? "s" : ""} nuevo${n > 1 ? "s" : ""}`;
  let on = true;
  titleTimer = setInterval(() => {
    document.title = on ? `${label} · ${TITLE_BASE}` : TITLE_BASE;
    on = !on;
  }, 1200);
  document.title = `${label} · ${TITLE_BASE}`;
  // Notificación del sistema si la pestaña no está visible
  try {
    if ("Notification" in window && Notification.permission === "granted" && document.hidden) {
      const last = newOnes[0];
      new Notification(`${label} · Feinkost`, {
        body: `#${last.shortCode || ""} · ${fmt(last.total)}${last.pickupTime ? " · retiro " + last.pickupTime : ""}`,
        tag: "feinkost-orders",
      });
    }
  } catch {}
  // Se limpia el resaltado en cuanto el usuario mira la pestaña
  titleVisHandler = () => {
    if (document.hidden) return;
    clearInterval(titleTimer);
    titleTimer = null;
    document.title = TITLE_BASE;
    freshIds = new Set();
    document.removeEventListener("visibilitychange", titleVisHandler);
    titleVisHandler = null;
  };
  document.addEventListener("visibilitychange", titleVisHandler);
}

/** Punto de entrada de una lista de pedidos: detecta los nuevos y repinta.
 *  `track` = la lista trae TODOS los pedidos recibidos (sin filtro o filtro
 *  "pending"): solo entonces se puede detectar un pedido nuevo con fiabilidad. */
function applyOrders(list, { track = false } = {}) {
  if (track) {
    const pending = list.filter(o => o.status === "pending");
    const ids = new Set(pending.map(o => o.id));
    if (seenPending === null) {
      seenPending = ids; // primera carga: no hay "nuevos"
      freshIds = new Set();
    } else {
      const fresh = [...ids].filter(id => !seenPending.has(id));
      if (fresh.length) {
        freshIds = new Set(fresh);
        notifyNewOrders(fresh.map(id => pending.find(o => o.id === id)).filter(Boolean));
      }
      seenPending = ids;
    }
  }
  renderOrders(list);
}

/* ---------- Auto-actualización y sesión inactiva ---------- */
function setLiveState(on) {
  const el = $("#liveState");
  if (!el) return;
  el.dataset.state = on ? "on" : "off";
  el.textContent = on ? `Auto-actualización: cada ${Math.round(AUTO_MS / 1000)} s` : "Auto-actualización: apagada";
}

function startAuto() {
  stopAuto();
  autoTimer = setInterval(() => {
    if (document.hidden) return; // sin pestaña visible no se consulta
    if (loading) return;         // ya hay una carga en curso
    loadAll({ silent: true });
  }, AUTO_MS);
  setLiveState(true);
}
function stopAuto() {
  if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
  setLiveState(false);
  clearInterval(titleTimer);
  titleTimer = null;
  document.title = TITLE_BASE;
}

function resetIdle() {
  if (!token) return;
  clearTimeout(idleTimer);
  clearTimeout(idleWarnTimer);
  idleWarnTimer = setTimeout(() => {
    if (token) { toast("Tu sesión se cerrará en 1 minuto por inactividad."); }
  }, IDLE_MS - IDLE_WARN_MS);
  idleTimer = setTimeout(() => {
    if (!token) return;
    toast("Sesión cerrada por inactividad.");
    logout();
  }, IDLE_MS);
}
function stopIdle() {
  clearTimeout(idleTimer);
  clearTimeout(idleWarnTimer);
  idleTimer = null;
  idleWarnTimer = null;
}

/** Aviso breve no bloqueante (toast propio del panel). */
let toastT = null;
function toast(msg) {
  let wrap = $("#adminToastWrap");
  if (!wrap) {
    wrap = document.createElement("div");
    wrap.id = "adminToastWrap";
    wrap.className = "toast-wrap";
    wrap.setAttribute("role", "status");
    wrap.setAttribute("aria-live", "polite");
    wrap.setAttribute("aria-atomic", "true");
    const p = document.createElement("p");
    p.className = "toast";
    wrap.appendChild(p);
    document.body.appendChild(wrap);
  }
  const el = wrap.firstElementChild;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.remove("show"), 3200);
}

/** Imprime la comanda de un pedido (o de todos los visibles si no se pasa id). */
function printComanda(id) {
  document.body.classList.add("printing");
  document.querySelectorAll(".admin-order").forEach(el => {
    el.classList.toggle("printing", !id || el.dataset.order === id);
  });
  const cleanup = () => {
    document.body.classList.remove("printing");
    document.querySelectorAll(".admin-order.printing").forEach(el => el.classList.remove("printing"));
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);
  window.print();
  setTimeout(cleanup, 1000); // Safari antiguo no siempre dispara afterprint
}

async function loadFeedback() {

  try {
    $("#inboxErr").hidden = true;
    const res = await api("/api/admin/feedback?limit=50");
    renderFeedback(res.feedback || []);
  } catch (e) {
    const err = $("#inboxErr");
    err.textContent = e.message;
    err.hidden = false;
  }
}

async function setFeedbackHandled(id, handled) {
  try {
    $("#inboxErr").hidden = true;
    const btn = document.querySelector(`button[data-fb="${id}"]`);
    if (btn) btn.setAttribute("aria-busy", "true");
    await api("/api/admin/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, handled }),
    });
    await loadAll();
  } catch (e) {
    const err = $("#inboxErr");
    err.textContent = e.message;
    err.hidden = false;
  }
}

/* ---------- Datos ---------- */
/** Carga todo el panel. `silent` = auto-actualización: no muestra el error
 *  en pantalla (se reintenta en el siguiente ciclo) y no rearma los avisos. */
async function loadAll({ silent = false } = {}) {
  if (loading) { reloadQueued = true; return; }
  loading = true;
  try {
    if (!silent) $("#panelErr").hidden = true;
    const [metrics, orders, daily] = await Promise.all([
      api("/api/admin/metrics"),
      api(`/api/admin/orders?limit=50${filter ? `&status=${filter}` : ""}`),
      api("/api/admin/metrics?daily=14").catch(() => null),
    ]);
    renderMetrics(metrics);
    // Con filtro "entregados"/"cancelados" la lista no trae los recibidos:
    // no se puede concluir que un pedido sea nuevo.
    applyOrders(orders.orders || [], { track: filter === "" || filter === "pending" });
    if (daily?.daily) renderDaily(daily.daily);
    await loadFeedback();
    await loadMenuAdmin();
  } catch (e) {
    if (!silent) {
      const err = $("#panelErr");
      err.textContent = e.message;
      err.hidden = false;
    }
  } finally {
    loading = false;
    if (reloadQueued) { reloadQueued = false; loadAll(); }
  }
}

async function setStatus(id, status, btn = null) {
  try {
    $("#panelErr").hidden = true;
    if (btn) btn.setAttribute("aria-busy", "true");
    await api("/api/admin/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status }),
    });
    await loadAll();
  } catch (e) {
    const err = $("#panelErr");
    err.textContent = e.message;
    err.hidden = false;
  } finally {
    if (btn) btn.removeAttribute("aria-busy");
  }
}

function showLoggedIn() {
  $("#loginBox").hidden = true;
  $("#panel").hidden = false;
  $("#logout").hidden = false;
  setSection("pedidos");
}
function showLogin() {
  $("#loginBox").hidden = false;
  $("#panel").hidden = true;
  $("#logout").hidden = true;
}
function logout() {
  token = null;
  refreshToken = null;
  expiresAt = 0;
  clearSession();
  // El editor no debe conservar la carta de la sesión anterior
  catalog = null;
  catalogDirty = false;
  editorLoaded = false;
  editorLoading = false;
  stopAuto();
  stopIdle();
  if (titleVisHandler) { document.removeEventListener("visibilitychange", titleVisHandler); titleVisHandler = null; }
  seenPending = null;
  freshIds = new Set();
  showLogin();
}
/** Tras entrar (o al restaurar la sesión): arranca la automatización y la cuenta de inactividad. */
function startPanelAutomation() {
  startAuto();
  resetIdle();
}


/* ===== Pestañas del panel (Pedidos / Carta / Opiniones) ===== */
let activeSec = "pedidos";
function setSection(sec) {
  activeSec = ["pedidos", "carta", "inbox"].includes(sec) ? sec : "pedidos";
  document.querySelectorAll("#adminTabs [data-sec]").forEach(b => {
    const on = b.dataset.sec === activeSec;
    b.setAttribute("aria-pressed", String(on));
    b.classList.toggle("active", on);
  });

  // Cada bloque con data-sec se muestra solo en su pestaña. Lo que no tiene
  // data-sec (p. ej. el error general) sigue visible. Los botones de las
  // pestañas también llevan data-sec (para saber su destino): esos no se ocultan.
  document.querySelectorAll("#panel [data-sec]").forEach(el => {
    if (el.closest("#adminTabs")) return;
    const mine = el.dataset.sec.split(/\s+/).includes(activeSec);
    if (el.id === "panelErr" && !mine && el.hidden) return;
    el.hidden = !mine;
  });
  if (activeSec === "carta") loadEditorOnce();
}

/* ===== Editor de la carta =====
 * Trabaja sobre `catalog` (copia local del catálogo editable). Nada se manda
 * al servidor hasta pulsar «Guardar carta»; los cambios de disponibilidad del
 * listado de arriba siguen siendo inmediatos (POST {id, available}). */
let catalog = null;        // [{key,name,items:[{...,variants,extras,build}]}]
let catalogDirty = false;  // hay cambios sin guardar en el editor
let editorLoaded = false;  // ya se pidió la carta editable al servidor
let editorLoading = false;
let editingItemId = null;  // id del plato abierto en el diálogo (null = nuevo)
let editingCatKey = null;  // clave de la categoría abierta en el diálogo (null = nueva)
let photoBusy = false;

function edErr(msg) {
  const el = $("#edErr");
  if (!el) return;
  if (!msg) { el.hidden = true; el.textContent = ""; return; }
  el.textContent = msg;
  el.hidden = false;
}

function setCatalog(next, { dirty = true } = {}) {
  catalog = next;
  catalogDirty = dirty;
  renderEditor();
}

/** Carga la carta publicada como catálogo editable (una vez, o al recargar). */
async function loadEditor({ force = false } = {}) {
  if (editorLoading) return;
  if (editorLoaded && !force) return;
  editorLoading = true;
  edErr("");
  try {
    const res = await api("/api/admin/menu?edit=1");
    catalog = Array.isArray(res.catalog) ? res.catalog : [];
    catalogDirty = false;
    editorLoaded = true;
    renderEditor();
  } catch (e) {
    edErr(e.message || "No pudimos cargar la carta para editar.");
  } finally {
    editorLoading = false;
  }
}
function loadEditorOnce() {
  if (!editorLoaded && !editorLoading) loadEditor();
}

/** Pinta la lista de categorías/platos del editor. */
function renderEditor() {
  const box = $("#editor");
  const state = $("#edState");
  if (!box) return;
  if (!catalog) {
    box.innerHTML = `<p class="empty">Cargando la carta…</p>`;
    return;
  }
  if (!catalog.length) {
    box.innerHTML = `<p class="empty">La carta está vacía. Crea una categoría para empezar.</p>`;
  } else {
    box.innerHTML = catalog.map(c => {
      const items = (c.items || []).map(it => {
        const src = photoSrc(it.img);
        const pic = src
          ? `<img class="ed-thumb" src="${esc(src)}" alt="" width="64" height="64" loading="lazy">`
          : `<span class="ed-thumb ed-thumb-none" aria-hidden="true">sin foto</span>`;
        const flags = [
          it.featured ? "★" : "",
          it.available === false ? "Agotado" : "",
        ].filter(Boolean).join(" · ");
        return `<article class="ed-item" data-item="${esc(it.id)}" data-available="${it.available === false ? "0" : "1"}">
          ${pic}
          <div class="ed-item-main">
            <b>${esc(it.name)}</b>
            <small>${esc(fmt(it.price))}${flags ? " · " + esc(flags) : ""}${itemSummary(it) ? " · " + esc(itemSummary(it)) : ""}</small>
            <small class="ed-item-desc">${esc(it.description || "")}</small>
          </div>
          <div class="ed-item-acts">
            <button type="button" class="btn-ghost-sm" data-edit-item="${esc(it.id)}">Editar</button>
            <button type="button" class="btn-ghost-sm" data-move-item="${esc(it.id)}" data-dir="-1" aria-label="Subir ${esc(it.name)}">↑</button>
            <button type="button" class="btn-ghost-sm" data-move-item="${esc(it.id)}" data-dir="1" aria-label="Bajar ${esc(it.name)}">↓</button>
          </div>
        </article>`;
      }).join("");
      return `<section class="ed-cat" data-cat="${esc(c.key)}">
        <header class="ed-cat-head">
          <div>
            <h4>${esc(c.name)}</h4>
            <small>${esc(c.key)} · ${(c.items || []).length} plato${(c.items || []).length === 1 ? "" : "s"}</small>
          </div>
          <div class="ed-cat-acts">
            <button type="button" class="btn-ghost-sm" data-add-item="${esc(c.key)}">+ Plato</button>
            <button type="button" class="btn-ghost-sm" data-edit-cat="${esc(c.key)}">Renombrar</button>
          </div>
        </header>
        <div class="ed-items">
          ${items || `<p class="empty">Sin platos: agrega el primero.</p>`}
        </div>
      </section>`;
    }).join("");
  }
  if (state) {
    const n = catalog.reduce((a, c) => a + (c.items || []).length, 0);
    state.textContent = catalogDirty
      ? `Cambios sin guardar: ${catalog.length} categorías · ${n} platos. Pulsa «Guardar carta» para publicarlos.`
      : `${catalog.length} categorías · ${n} platos en la carta publicada. Edita y pulsa «Guardar carta».`;
  }
  const saveBtn = $("#edSaveCarta");
  if (saveBtn) saveBtn.disabled = !catalogDirty;
}

/** Guarda la carta completa (valida en cliente y en servidor). */
async function saveCatalog() {
  const errBox = $("#edErr");
  const state = $("#edState");
  const btn = $("#edSaveCarta");
  const check = validateCatalogClient(catalog);
  if (!check.ok) {
    edErr(check.message);
    return;
  }
  edErr("");
  if (btn) { btn.disabled = true; btn.setAttribute("aria-busy", "true"); btn.textContent = "Guardando…"; }
  if (state) state.textContent = "Guardando la carta…";
  const send = force => api("/api/admin/menu", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "save", catalog, ...(force ? { force: true } : {}) }),
  });
  try {
    let res;
    try {
      res = await send(false);
    } catch (e) {
      // La RPC se niega si la carta nueva tiene menos de la mitad de platos
      // que la publicada (protección anti-borrado). Es intencional solo si el
      // local lo confirma; entonces se reintenta forzando.
      if (e.code !== "would_shrink") throw e;
      const ok = typeof confirm === "function" &&
        confirm(`${e.message || "La carta nueva tiene muchos menos platos que la publicada."}\n\n¿Guardar la carta igual? Se quitarán los platos que ya no estén.`);
      if (!ok) { throw new Error("No se guardó: la carta publicada quedó como estaba."); }
      res = await send(true);
    }
    catalogDirty = false;
    const c = res.counts || {};
    if (state) state.textContent = `Carta guardada: ${c.categories || 0} categorías · ${c.items || 0} platos · ${c.options || 0} opciones${res.changed === false ? " (sin cambios)" : ""}.`;
    toast("Carta publicada en la web.");
    await loadMenuAdmin();
    renderEditor();
  } catch (e) {
    edErr(e.message || "No pudimos guardar la carta.");
    renderEditor();
  } finally {
    if (btn) { btn.removeAttribute("aria-busy"); btn.textContent = "Guardar carta"; }
  }
}

/* ---------- Diálogo del plato ---------- */

function optRowHTML(kind, id, name, price) {
  return `<div class="ed-opt-row" data-kind="${kind}">
    <label class="sr" for="ed-${kind}-id-${esc(id || "nuevo")}">Identificador</label>
    <input class="ed-opt-id" id="ed-${kind}-id-${esc(id || "nuevo")}" type="text" maxlength="40" placeholder="id" value="${esc(id)}" spellcheck="false" autocomplete="off">
    <label class="sr" for="ed-${kind}-n-${esc(id || "nuevo")}">Nombre</label>
    <input class="ed-opt-name" id="ed-${kind}-n-${esc(id || "nuevo")}" type="text" maxlength="60" placeholder="Nombre" value="${esc(name)}">
    <label class="sr" for="ed-${kind}-p-${esc(id || "nuevo")}">Precio</label>
    <input class="ed-opt-price" id="ed-${kind}-p-${esc(id || "nuevo")}" type="number" min="0" step="1" placeholder="0" value="${Number(price) || 0}">
    <button type="button" class="btn-ghost-sm ed-opt-del" data-del-opt aria-label="Quitar opción">Quitar</button>
  </div>`;
}

/** Lee las filas de opciones del diálogo → [{id,name,price}]. */
function readOptRows(kind) {
  const box = $(kind === "variant" ? "#edVariants" : "#edExtras");
  if (!box) return [];
  return [...box.querySelectorAll(".ed-opt-row")].map(r => ({
    id: r.querySelector(".ed-opt-id").value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, ""),
    name: r.querySelector(".ed-opt-name").value.trim(),
    price: Math.max(0, Math.trunc(Number(r.querySelector(".ed-opt-price").value) || 0)),
  })).filter(o => o.id || o.name);
}

function addOptRow(kind) {
  const box = $(kind === "variant" ? "#edVariants" : "#edExtras");
  if (!box) return;
  if (box.querySelector(".ed-hint")) box.innerHTML = "";
  box.insertAdjacentHTML("beforeend", optRowHTML(kind, "", "", 0));
  box.lastElementChild.querySelector(".ed-opt-name")?.focus();
}

/** Abre el diálogo para editar un plato (o crear uno nuevo en `catKey`). */
function openItemDialog(itemId, catKey) {
  const dialog = $("#edDialog");
  if (!dialog) return;
  const cat = itemId ? findItem(catalog, itemId) : null;
  const item = cat ? cat.item : newItem({ categoryKey: catKey || (catalog[0] && catalog[0].key), name: "Nuevo plato" }, itemIds(catalog));
  editingItemId = itemId || null;

  // Selector de categoría
  const sel = $("#edCat");
  sel.innerHTML = (catalog || []).map(c =>
    `<option value="${esc(c.key)}"${c.key === (cat ? cat.cat.key : catKey) ? " selected" : ""}>${esc(c.name)}</option>`).join("");

  $("#edTitle").textContent = cat ? "Editar plato" : "Nuevo plato";
  $("#edId").value = item.id;
  $("#edId").readOnly = !!cat; // el id de un plato existente no se cambia (rompería pedidos)
  $("#edName").value = item.name;
  $("#edDesc").value = item.description || "";
  $("#edPrice").value = Number(item.price) || 0;
  $("#edFeatured").checked = item.featured === true;
  $("#edAvailable").checked = item.available !== false;
  $("#edPhoto").value = item.img || "";
  $("#edBuildOn").checked = !!item.build;
  $("#edBuildRow").hidden = !item.build;
  $("#edBuildMin").value = item.build ? item.build.min : 2;
  $("#edBuildMax").value = item.build ? item.build.max : 4;
  updatePhotoPreview();
  setPhotoState("Se recorta y comprime sola (WebP, hasta 1280 px).");

  // Variantes y extras
  const vBox = $("#edVariants");
  const eBox = $("#edExtras");
  vBox.innerHTML = (item.variants || []).map(o => optRowHTML("variant", o.id, o.name, o.price)).join("")
    || `<p class="ed-hint">Sin variantes.</p>`;
  eBox.innerHTML = (item.extras || []).map(o => optRowHTML("extra", o.id, o.name, o.price)).join("")
    || `<p class="ed-hint">Sin extras.</p>`;
  $("#edDelete").hidden = !cat;
  $("#edFormErr").hidden = true;
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
  setTimeout(() => $("#edName").focus(), 30);
}

function closeItemDialog() {
  const dialog = $("#edDialog");
  if (!dialog) return;
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
  editingItemId = null;
}

/** Lee el diálogo y devuelve el plato resultante (o lanza un Error con texto). */
function readItemDialog() {
  const id = $("#edId").value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  const name = $("#edName").value.trim();
  const price = Math.trunc(Number($("#edPrice").value));
  if (!id) throw new Error("El plato necesita un identificador.");
  if (!name) throw new Error("El plato necesita un nombre.");
  if (!Number.isFinite(price) || price < 0) throw new Error("El precio debe ser un número entero ≥ 0.");

  const variants = readOptRows("variant");
  const extras = readOptRows("extra");
  for (const o of [...variants, ...extras]) {
    if (!o.id) throw new Error(`La opción «${o.name || "(sin nombre)"}» necesita un identificador.`);
    if (!o.name) throw new Error(`La opción «${o.id}» necesita un nombre.`);
  }
  const seen = new Set();
  for (const o of [...variants, ...extras]) {
    if (seen.has(o.id)) throw new Error(`La opción «${o.id}» está repetida (variantes y extras no pueden compartir id).`);
    seen.add(o.id);
  }
  let build = null;
  if ($("#edBuildOn").checked) {
    const min = Math.trunc(Number($("#edBuildMin").value));
    const max = Math.trunc(Number($("#edBuildMax").value));
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min) {
      throw new Error("El armado necesita mínimo ≥ 1 y máximo ≥ mínimo.");
    }
    if (extras.length < max) throw new Error(`El armado pide hasta ${max} ingredientes y hay ${extras.length} extras.`);
    build = { min, max };
  }
  const img = $("#edPhoto").value.trim() || null;
  return {
    id, name,
    description: $("#edDesc").value.trim(),
    price,
    img,
    featured: $("#edFeatured").checked,
    available: $("#edAvailable").checked,
    build, variants, extras,
  };
}

/** Guarda el plato del diálogo en la copia local del catálogo. */
function saveItemFromDialog(e) {
  e.preventDefault();
  const errBox = $("#edFormErr");
  let item;
  try {
    item = readItemDialog();
  } catch (ex) {
    errBox.textContent = ex.message;
    errBox.hidden = false;
    return;
  }
  const targetKey = $("#edCat").value;
  const existing = editingItemId ? findItem(catalog, editingItemId) : null;
  if (!existing && catalog.some(c => c.items.some(i => i.id === item.id))) {
    errBox.textContent = `Ya existe un plato con el id «${item.id}».`;
    errBox.hidden = false;
    return;
  }
  if (existing && existing.item.id !== item.id) {
    errBox.textContent = "El identificador de un plato existente no se puede cambiar.";
    errBox.hidden = false;
    return;
  }
  let next;
  if (existing) {
    const fromKey = existing.cat.key;
    if (fromKey === targetKey) {
      // Misma categoría: se reemplaza en su sitio (no salta al final)
      next = catalog.map(c => (c.key === fromKey ? { ...c, items: c.items.map(i => (i.id === item.id ? item : i)) } : c));
    } else {
      // Cambio de categoría: sale de la anterior y entra al final de la elegida
      const without = removeItem(catalog, editingItemId);
      next = without.map(c => (c.key === targetKey ? { ...c, items: [...c.items, item] } : c));
    }
  } else {
    next = (catalog || []).map(c => (c.key === targetKey ? { ...c, items: [...c.items, item] } : c));
  }
  closeItemDialog();
  setCatalog(next);
}

/** Diálogo de categoría (crear / renombrar / eliminar). */
function openCatDialog(key) {
  const dialog = $("#edCatDialog");
  if (!dialog) return;
  const cat = key ? findCategoryByKey(key) : null;
  editingCatKey = cat ? cat.key : null;
  $("#edCatTitle").textContent = cat ? "Editar categoría" : "Nueva categoría";
  $("#edCatName").value = cat ? cat.name : "";
  $("#edCatKey").value = cat ? cat.key : "";
  $("#edCatKey").readOnly = !!cat;
  $("#edCatDelete").hidden = !cat;
  $("#edCatErr").hidden = true;
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
  setTimeout(() => $("#edCatName").focus(), 30);
}
function closeCatDialog() {
  const dialog = $("#edCatDialog");
  if (!dialog) return;
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
  editingCatKey = null;
}
function findCategoryByKey(key) {
  return (catalog || []).find(c => c.key === key) || null;
}

function saveCatFromDialog(e) {
  e.preventDefault();
  const err = $("#edCatErr");
  const name = $("#edCatName").value.trim();
  let key = $("#edCatKey").value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
  if (!name) { err.textContent = "La categoría necesita un nombre."; err.hidden = false; return; }
  if (!editingCatKey) {
    if (!key) key = slugify(name, 24) || "categoria";
    if (catalog.some(c => c.key === key)) {
      err.textContent = `Ya existe una categoría con la clave «${key}».`;
      err.hidden = false;
      return;
    }
    closeCatDialog();
    setCatalog([...(catalog || []), { key, name, items: [] }]);
    return;
  }
  // Renombrar (la clave no cambia: es la FK de los platos)
  if (name.length > 50) { err.textContent = "El nombre es demasiado largo."; err.hidden = false; return; }
  const next = catalog.map(c => (c.key === editingCatKey ? { ...c, name } : c));
  closeCatDialog();
  setCatalog(next);
}

/** Elimina la categoría abierta (con confirmación si tiene platos). */
function deleteCatFromDialog() {
  const cat = findCategoryByKey(editingCatKey);
  if (!cat) return;
  const n = (cat.items || []).length;
  const msg = n
    ? `¿Eliminar «${cat.name}» y sus ${n} plato${n === 1 ? "" : "s"}? Se quitará de la carta al guardar.`
    : `¿Eliminar la categoría «${cat.name}»?`;
  if (typeof confirm === "function" && !confirm(msg)) return;
  const key = cat.key;
  closeCatDialog();
  setCatalog(removeCategory(catalog, key));
}

/* ---------- Foto del plato ---------- */

function setPhotoState(text) {
  const el = $("#edPhotoState");
  if (el) el.textContent = text;
}

function updatePhotoPreview() {
  const img = $("#edPhotoImg");
  const clear = $("#edPhotoClear");
  const src = photoSrc($("#edPhoto").value.trim());
  if (img) { img.hidden = !src; if (src) img.src = src; }
  if (clear) clear.hidden = !src;
}

async function onPhotoPicked(file) {
  if (!file || photoBusy) return;
  const errBox = $("#edFormErr");
  errBox.hidden = true;
  photoBusy = true;
  setPhotoState("Procesando la foto…");
  try {
    const { dataUrl, width, height } = await readImageFile(file);
    setPhotoState("Subiendo la foto…");
    const res = await api("/api/photo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dataUrl }),
    });
    if (!res || !res.img) throw new Error("El servidor no devolvió la foto.");
    $("#edPhoto").value = res.img;
    updatePhotoPreview();
    const kb = Math.max(1, Math.round((res.bytes || 0) / 1024));
    setPhotoState(`Lista: ${width}×${height} px, ${kb} KB.`);
  } catch (ex) {
    errBox.textContent = ex.message || "No se pudo subir la foto.";
    errBox.hidden = false;
    setPhotoState("No se pudo subir la foto. Prueba con otra imagen.");
  } finally {
    photoBusy = false;
    const input = $("#edPhotoFile");
    if (input) input.value = "";
  }
}

/* ---------- Listeners del editor ---------- */
function setupEditorEvents() {
  $("#adminTabs")?.addEventListener("click", e => {
    const b = e.target.closest("button[data-sec]");
    if (b) setSection(b.dataset.sec);
  });
  $("#edReload")?.addEventListener("click", () => {
    if (catalogDirty && typeof confirm === "function" && !confirm("Hay cambios sin guardar en el editor. ¿Descartarlos y recargar la carta publicada?")) return;
    loadEditor({ force: true });
  });
  $("#edAddCat")?.addEventListener("click", () => openCatDialog(null));
  $("#edSaveCarta")?.addEventListener("click", () => saveCatalog());

  $("#editor")?.addEventListener("click", e => {
    const edit = e.target.closest("button[data-edit-item]");
    if (edit) { openItemDialog(edit.dataset.editItem); return; }
    const add = e.target.closest("button[data-add-item]");
    if (add) { openItemDialog(null, add.dataset.addItem); return; }
    const catEdit = e.target.closest("button[data-edit-cat]");
    if (catEdit) { openCatDialog(catEdit.dataset.editCat); return; }
    const move = e.target.closest("button[data-move-item]");
    if (move) {
      const found = findItem(catalog, move.dataset.moveItem);
      if (!found) return;
      const items = found.cat.items;
      const idx = items.findIndex(i => i.id === move.dataset.moveItem);
      const nextItems = moveInArray(items, idx, Number(move.dataset.dir) || 0);
      setCatalog(catalog.map(c => (c.key === found.cat.key ? { ...c, items: nextItems } : c)));
    }
  });

  // Diálogo del plato
  $("#edCancel")?.addEventListener("click", closeItemDialog);
  $("#edDelete")?.addEventListener("click", () => {
    if (!editingItemId) return;
    if (typeof confirm === "function" && !confirm("¿Quitar este plato de la carta? Se aplicará al guardar.")) return;
    const id = editingItemId;
    closeItemDialog();
    setCatalog(removeItem(catalog, id));
  });
  $("#edForm")?.addEventListener("submit", saveItemFromDialog);
  $("#edBuildOn")?.addEventListener("change", () => {
    $("#edBuildRow").hidden = !$("#edBuildOn").checked;
  });
  $("#edAddVariant")?.addEventListener("click", () => addOptRow("variant"));
  $("#edAddExtra")?.addEventListener("click", () => addOptRow("extra"));
  for (const kind of ["variant", "extra"]) {
    const box = $(kind === "variant" ? "#edVariants" : "#edExtras");
    box?.addEventListener("click", e => {
      const del = e.target.closest("button[data-del-opt]");
      if (!del) return;
      const row = del.closest(".ed-opt-row");
      row?.remove();
      if (!box.querySelector(".ed-opt-row")) {
        box.innerHTML = `<p class="ed-hint">Sin ${kind === "variant" ? "variantes" : "extras"}.</p>`;
      }
    });
  }
  // Foto: elegir / quitar
  $("#edPhotoFile")?.addEventListener("change", e => onPhotoPicked(e.target.files && e.target.files[0]));
  $("#edPhotoClear")?.addEventListener("click", () => {
    $("#edPhoto").value = "";
    updatePhotoPreview();
    setPhotoState("Foto quitada.");
  });

  // Diálogo de categoría
  $("#edCatCancel")?.addEventListener("click", closeCatDialog);
  $("#edCatForm")?.addEventListener("submit", saveCatFromDialog);
  $("#edCatDelete")?.addEventListener("click", deleteCatFromDialog);
  // Cerrar diálogos con clic en el fondo o con Escape (el estado se limpia
  // también en el evento close, por si el navegador los cierra solo)
  for (const id of ["#edDialog", "#edCatDialog"]) {
    const d = $(id);
    if (!d) continue;
    d.addEventListener("click", e => { if (e.target === d) (id === "#edDialog" ? closeItemDialog : closeCatDialog)(); });
    d.addEventListener("close", () => {
      if (id === "#edDialog") editingItemId = null;
      else editingCatKey = null;
    });
  }
  // Aviso al cerrar con cambios sin guardar
  window.addEventListener("beforeunload", e => {
    if (!catalogDirty) return;
    e.preventDefault();
    e.returnValue = "";
  });
}

/* ---------- Eventos ---------- */
function init() {
  setupTheme();
  document.querySelectorAll("[data-year]").forEach(el => { el.textContent = String(new Date().getFullYear()); });
  setupEditorEvents();
  setSection("pedidos");

  $("#loginForm").addEventListener("submit", async e => {
    e.preventDefault();
    const err = $("#loginErr");
    err.hidden = true;
    const btn = $("#loginBtn");
    btn.disabled = true;
    btn.textContent = "Entrando…";
    try {
      const session = await login($("#email").value.trim(), $("#pass").value);
      token = session.access_token;
      refreshToken = session.refresh_token || null;
      expiresAt = session.expires_at || 0;
      // Verifica que la cuenta sea admin antes de guardar la sesión
      await api("/api/admin/metrics");
      applySession(session);
      showLoggedIn();
      askNotifyOnce();
      startPanelAutomation();
      await loadAll();
    } catch (ex) {
      token = null;
      refreshToken = null;
      expiresAt = 0;
      err.textContent = ex.message || "No se pudo entrar.";
      err.hidden = false;
      clearSession();
    } finally {
      btn.disabled = false;
      btn.textContent = "Entrar al panel";
    }
  });

  $("#logout").addEventListener("click", logout);

  $("#refresh").addEventListener("click", () => loadAll());
  $("#dailyRefresh")?.addEventListener("click", () => loadAll());
  $("#menuRefresh")?.addEventListener("click", () => loadMenuAdmin());
  $("#menuCheck")?.addEventListener("click", () => { loadMenuAdmin(); });
  $("#menuPublish")?.addEventListener("click", () => publishMenuNow());

  document.querySelectorAll("[data-filter]").forEach(b => b.addEventListener("click", () => {
    filter = b.dataset.filter;
    document.querySelectorAll("[data-filter]").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
    b.classList.add("active");
    document.querySelectorAll("[data-filter]").forEach(x => { if (x !== b) x.classList.remove("active"); });
    loadAll();
  }));

  $("#orders").addEventListener("click", e => {
    const printBtn = e.target.closest("button[data-print]");
    if (printBtn) { printComanda(printBtn.dataset.print); return; }
    const b = e.target.closest("button[data-status]");
    if (b) setStatus(b.dataset.id, b.dataset.status, b);
  });

  $("#menuList")?.addEventListener("click", e => {
    const b = e.target.closest("button[data-menu]");
    if (b) setMenuAvailable(b.dataset.menu, b.dataset.available === "1");
  });

  $("#inboxRefresh").addEventListener("click", () => loadAll());
  $("#feedbackList").addEventListener("click", e => {
    const b = e.target.closest("button[data-fb]");
    if (b) setFeedbackHandled(b.dataset.fb, b.dataset.handled === "1");
  });

  // Inactividad: cualquier actividad reinicia la cuenta (si hay sesión)
  ["pointerdown", "keydown", "focusin", "scroll"].forEach(ev =>
    document.addEventListener(ev, () => resetIdle(), { passive: true }));
  // Al volver a la pestaña: refrescar en el acto
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !token) return;
    if (!loading) loadAll({ silent: true });
  });
  // Atajo: Ctrl/Cmd+P imprime con el mismo modo comanda (los pedidos visibles)
  document.addEventListener("keydown", e => {
    if (!((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p")) return;
    if (!token || document.body.classList.contains("printing")) return;
    e.preventDefault();
    printComanda(null);
  });

  // Sesión guardada → entra directo (si el access_token venció, api() lo
  // renueva con el refresh_token antes de la primera llamada)
  const s = loadSession();
  if (s) {
    applySession(s);
    showLoggedIn();
    startPanelAutomation();
    loadAll();
  } else {
    showLogin();
  }
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
}
