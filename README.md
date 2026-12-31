# Feinkost Foodtruck

Página web del food truck **Feinkost** (Paillaco, Los Ríos, Chile): menú con
carrito cliente-side y pedido por WhatsApp. Sin dependencias, sin frameworks,
sin build step — HTML, CSS y un módulo ES de lógica.

## Estructura

```
index.html                 markup (sin CSS ni script inline)
styles.css                 todos los estilos
app.js                     configuración (SITE), lógica: menú, carrito, drawer, WhatsApp
photos/                    imágenes de los platos (placeholders SVG por ahora)
logo.svg                   logo / favicon
tests/app.test.mjs         tests unitarios (node:test, sin dependencias)
scripts/
  serve.mjs                servidor statico local
  check-assets.mjs         verifica que todos los assets referenciados existan
  generate-placeholders.mjs genera placeholders SVG de fotos y logo
```

## Comenzar

Requisito: **Node.js ≥ 20** (solo para los scripts; la página en sí no lo necesita).

```bash
npm run serve    # → http://localhost:3000
npm test         # tests unitarios del carrito y formatting
npm run check    # verifica que no haya assets referenciados y faltantes
```

## Cómo actualizar el menú

Editar el arreglo **`CATS`** en `app.js`: cada categoría tiene `k` (clave), `n`
(nombre) e `items` con `id`, `n` (nombre), `p` (precio CLP), `d` (descripción)
y opcionalmente `img` (nombre de archivo en `photos/`). Los precios se
formatean como `$4.500` automáticamente.

### Datos del negocio: `SITE`

Todos los datos del negocio viven en el objeto **`SITE`** al principio de
`app.js`: nombre, número de WhatsApp (y su formato visible), dirección,
localidad/región, coordenadas, Instagram, URL del sitio y horarios. **No se
duplican en `index.html`**: el markup usa marcadores que `renderSiteInfo()`
rellena al cargar:

| Marcador en `index.html` | Qué recibe |
|--------------------------|------------|
| `data-site="address"` | `Av. Vicuña Mackenna 829` |
| `data-site="waDisplay"` | `+56 9 4906 3435` |
| `data-site="hoursSummary"` | `Lun–vie 10:00–22:30 · Sáb–dom 16:30–22:30` |
| `data-site="localityLine"` / `localityFull` | `Paillaco, Los Ríos` / `, Chile` |
| `data-site="street"`, `name`, `instagramHandle`, `footerLine` | textos equivalentes |
| `data-hours` (en `<ul class="hours">`) | un `<li>` por bloque de `SITE.hours` |
| `data-wa-link`, `data-map-link`, `data-ig-link` | `href` de WhatsApp, Google Maps e Instagram |

El **JSON-LD** (`<script id="ld">`) también se genera desde `SITE` con
`buildJsonLd()`, así que cambiar el teléfono, la dirección o los horarios en
`SITE` actualiza a la vez los textos, los enlaces y los datos estructurados.
Los textos que quedan en `index.html` son solo respaldo para cuando no hay
JavaScript. `npm test` verifica que no haya datos duplicados.

## Cómo cambiar las fotos

Los `photos/*.svg` son **placeholders generados** (`npm` no, solo
`node scripts/generate-placeholders.mjs`). Para subir fotos reales:

1. Reemplazar los archivos en `photos/` por las fotos reales (manteniendo el
   mismo nombre, p. ej. `california.jpg` → `california.svg` o cualquier
   formato que sirva en `<img>`).
2. Si cambias nombres, actualizar `img` en `CATS`.
3. `npm run check` verifica que todo lo referenciado exista.

## Carrito

El carrito se guarda en **`localStorage`** (clave `feinkost.cart.v1`), así que
un refresh no lo borra. Para limpiarlo desde la terminal:

```js
localStorage.removeItem("feinkost.cart.v1")
```

## Accesibilidad

- Drawer del carrito con **focus trap** y foco restaurado al cerrar.
- Tabs del menú navegables con teclas de flecha (WAI-ARIA).
- `Escape` cierra el drawer solo cuando está abierto.
- Imágenes decorativas con `alt` vacío, contenido con `alt` descriptivo.

## CI

`.github/workflows/ci.yml` corre los tests y el check de assets en cada push
y PR.
