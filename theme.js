/* Tema claro / noche y paleta de color del sitio.
 *
 * - La paleta por defecto es Sakura (rosa sakura y ciruela): son los tokens de
 *   :root en styles.css y no necesita atributo. Sin preferencia guardada manda
 *   el sistema (prefers-color-scheme, solo CSS).
 * - El botón [data-theme-toggle] escribe <html data-theme="dark|light"> y guarda
 *   la elección en localStorage ("feinkost.theme"). theme-init.js la aplica antes
 *   del primer pintado (sin parpadeo); este módulo mantiene el botón, la meta
 *   theme-color y el favicon coherentes con el tema activo.
 * - Paletas alternas: <html data-palette="sello|indigo|matcha|cobre|oceano">
 *   (sin atributo = Sakura, la de por defecto). Se eligen con el <select
 *   id="paletteSel"> del panel del local y se guardan en "feinkost.palette".
 * Lo usan app.js (portada) y admin.js (panel). Sin dependencias.
 */
export const THEME_KEY = "feinkost.theme";
export const THEME_META = { light: "#2b1a22", dark: "#191015" };
export const PALETTE_KEY = "feinkost.palette";
/** Paleta por defecto (los tokens de :root, sin atributo data-palette). */
export const DEFAULT_PALETTE = "sakura";
/** Paletas disponibles: id (el atributo data-palette) y nombre visible. */
export const PALETTES = [
  { id: "sakura", name: "Sakura (actual)" },
  { id: "sello", name: "Sello" },
  { id: "indigo", name: "Índigo" },
  { id: "matcha", name: "Matcha" },
  { id: "cobre", name: "Carbón y cobre" },
  { id: "oceano", name: "Océano" },
];
/** Color de la barra del navegador por paleta (claro / noche). */
export const PALETTE_META = {
  sakura: { light: "#2b1a22", dark: "#191015" },
  sello: { light: "#1d1712", dark: "#16110d" },
  indigo: { light: "#16202e", dark: "#0f1620" },
  matcha: { light: "#1a2417", dark: "#0e140c" },
  cobre: { light: "#191614", dark: "#131110" },
  oceano: { light: "#10201f", dark: "#0c1516" },
};
export const normalizeTheme = v => (v === "light" || v === "dark" ? v : null);
/** Paleta válida; Sakura (la de por defecto) también es válida como elección. */
export const normalizePalette = v => (PALETTES.some(p => p.id === v) ? v : null);
/** Tema que se pinta: atributo guardado > preferencia del sistema > claro. */
export const resolvedTheme = (attr, prefersDark) => normalizeTheme(attr) || (prefersDark ? "dark" : "light");
/** Tema al que pasa el botón: siempre el contrario del que se ve. */
export const nextTheme = current => (current === "dark" ? "light" : "dark");

const prefersDark = () => typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;

/** Pinta el estado del tema: botones, meta theme-color, favicon y selector de paleta. */
function syncThemeUI(){
  const root = document.documentElement;
  const theme = resolvedTheme(root.getAttribute("data-theme"), prefersDark());
  const palette = normalizePalette(root.getAttribute("data-palette")) || DEFAULT_PALETTE;
  const label = theme === "dark" ? "Cambiar a tema claro" : "Cambiar a tema oscuro";
  document.querySelectorAll("[data-theme-toggle]").forEach(btn => {
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
  });
  const meta = (PALETTE_META[palette] || THEME_META)[theme] || THEME_META[theme];
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => {
    m.setAttribute("content", meta);
    m.removeAttribute("media");
  });
  const fav = document.getElementById("favicon");
  if (fav) fav.setAttribute("href", theme === "dark" ? "icon-192.png" : "logo.png");
  const sel = document.getElementById("paletteSel");
  if (sel && sel.value !== palette) sel.value = palette;
}

/** Aplica un tema ("light"|"dark"|null = seguir al sistema) y lo guarda. */
export function applyTheme(theme, { persist = true } = {}){
  const t = normalizeTheme(theme);
  const root = document.documentElement;
  if (t) root.setAttribute("data-theme", t); else root.removeAttribute("data-theme");
  if (persist){
    try { if (t) localStorage.setItem(THEME_KEY, t); else localStorage.removeItem(THEME_KEY); } catch {}
  }
  syncThemeUI();
  return resolvedTheme(t, prefersDark());
}

/** Aplica una paleta (Sakura, la de por defecto, quita el atributo y usa :root). */
export function applyPalette(palette, { persist = true } = {}){
  const p = normalizePalette(palette) || DEFAULT_PALETTE;
  const root = document.documentElement;
  if (p === DEFAULT_PALETTE) root.removeAttribute("data-palette");
  else root.setAttribute("data-palette", p);
  if (persist){
    try {
      if (p === DEFAULT_PALETTE) localStorage.removeItem(PALETTE_KEY);
      else localStorage.setItem(PALETTE_KEY, p);
    } catch {}
  }
  syncThemeUI();
  return p;
}

/** Engancha los botones [data-theme-toggle], el selector de paleta y el sistema. */
export function setupTheme(){
  syncThemeUI();
  document.querySelectorAll("[data-theme-toggle]").forEach(btn => {
    btn.addEventListener("click", () => {
      const current = resolvedTheme(document.documentElement.getAttribute("data-theme"), prefersDark());
      applyTheme(nextTheme(current));
    });
  });
  const sel = document.getElementById("paletteSel");
  if (sel){
    if (!sel.options.length){
      PALETTES.forEach(p => {
        const o = document.createElement("option");
        o.value = p.id;
        o.textContent = p.name;
        sel.appendChild(o);
      });
    }
    const active = normalizePalette(document.documentElement.getAttribute("data-palette")) || DEFAULT_PALETTE;
    sel.value = active;
    sel.addEventListener("change", () => applyPalette(sel.value));
  }
  if (typeof matchMedia === "function"){
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => { if (!document.documentElement.hasAttribute("data-theme")) syncThemeUI(); };
    if (mq.addEventListener) mq.addEventListener("change", onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }
}
