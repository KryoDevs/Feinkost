/* Tema (claro/noche): se carga síncrono en el <head> de todas las páginas para
 * aplicar el tema guardado ANTES del primer pintado (sin parpadeo).
 * - Si la persona lo eligió (localStorage "feinkost.theme" = "light"|"dark"),
 *   se aplica con <html data-theme="…">.
 * - Si no eligió, no se escribe nada y manda prefers-color-scheme (solo CSS).
 * El botón de la cabecera y el resto de la lógica viven en app.js / admin.js.
 * Archivo externo para no necesitar 'unsafe-inline' en la CSP. */
try {
  var saved = localStorage.getItem("feinkost.theme");
  if (saved === "light" || saved === "dark") {
    document.documentElement.setAttribute("data-theme", saved);
  }
  /* Paleta alterna (indigo, matcha, sakura, cobre, oceano); "sello" es la base */
  var pal = localStorage.getItem("feinkost.palette");
  if (pal === "indigo" || pal === "matcha" || pal === "sakura" || pal === "cobre" || pal === "oceano") {
    document.documentElement.setAttribute("data-palette", pal);
  }
} catch (e) { /* almacenamiento bloqueado: se queda el tema del sistema */ }
