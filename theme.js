/* Tema claro / noche del sitio «sello».
 *
 * - Sin preferencia guardada manda el sistema (prefers-color-scheme, solo CSS).
 * - El botón [data-theme-toggle] escribe <html data-theme="dark|light"> y guarda
 *   la elección en localStorage ("feinkost.theme"). theme-init.js la aplica antes
 *   del primer pintado (sin parpadeo); este módulo mantiene el botón, la meta
 *   theme-color y el favicon coherentes con el tema activo.
 * Lo usan app.js (portada) y admin.js (panel). Sin dependencias.
 */
export const THEME_KEY = "feinkost.theme";
export const THEME_META = { light: "#1d1712", dark: "#16110d" };
export const normalizeTheme = v => (v === "light" || v === "dark" ? v : null);
/** Tema que se pinta: atributo guardado > preferencia del sistema > claro. */
export const resolvedTheme = (attr, prefersDark) => normalizeTheme(attr) || (prefersDark ? "dark" : "light");
/** Tema al que pasa el botón: siempre el contrario del que se ve. */
export const nextTheme = current => (current === "dark" ? "light" : "dark");

const prefersDark = () => typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;

/** Pinta el estado del tema: botones, meta theme-color y favicon. */
function syncThemeUI(){
  const theme = resolvedTheme(document.documentElement.getAttribute("data-theme"), prefersDark());
  const label = theme === "dark" ? "Cambiar a tema claro" : "Cambiar a tema oscuro";
  document.querySelectorAll("[data-theme-toggle]").forEach(btn => {
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
  });
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => {
    m.setAttribute("content", THEME_META[theme]);
    m.removeAttribute("media");
  });
  const fav = document.getElementById("favicon");
  if (fav) fav.setAttribute("href", theme === "dark" ? "icon-192.png" : "logo.png");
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

/** Engancha los botones [data-theme-toggle] y escucha cambios del sistema. */
export function setupTheme(){
  syncThemeUI();
  document.querySelectorAll("[data-theme-toggle]").forEach(btn => {
    btn.addEventListener("click", () => {
      const current = resolvedTheme(document.documentElement.getAttribute("data-theme"), prefersDark());
      applyTheme(nextTheme(current));
    });
  });
  if (typeof matchMedia === "function"){
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => { if (!document.documentElement.hasAttribute("data-theme")) syncThemeUI(); };
    if (mq.addEventListener) mq.addEventListener("change", onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }
}
