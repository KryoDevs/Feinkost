/* Páginas legales (privacidad.html / terminos.html): mantiene el año del footer al día.
 * Archivo externo para no necesitar 'unsafe-inline' en la CSP. */
document.querySelectorAll("[data-year]").forEach(function (el) {
  el.textContent = String(new Date().getFullYear());
});
