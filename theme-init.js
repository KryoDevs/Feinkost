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
} catch (e) { /* almacenamiento bloqueado: se queda el tema del sistema */ }
