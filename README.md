# Feinkost Foodtruck

Página web del food truck **Feinkost** (Paillaco, Los Ríos, Chile): menú con
carrito cliente-side y pedido por WhatsApp. Sin dependencias, sin frameworks,
sin build step — HTML, CSS y un módulo ES de lógica.

## Estructura

```
index.html                 markup (sin CSS ni script inline)
styles.css                 todos los estilos
app.js                     configuración (SITE), lógica: menú, carrito, drawer, WhatsApp
photos/                    fotos reales de los platos (WebP optimizado)
logo.png                   logo / favicon / og:image (PNG 512×512)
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

Editar el arreglo **`CATS`** en `app.js`. Cada categoría tiene `k` (clave) y
`n` (nombre); cada ítem admite:

| Campo | Uso |
|---|---|
| `id` | Identificador único (estable, no cambiarlo si ya está en pedidos) |
| `n`, `d` | Nombre y descripción |
| `p` | Precio base en CLP (se formatea como `$4.500`) |
| `img` | Archivo en `photos/` (WebP) |
| `featured: true` | Aparece en la pestaña **★ Destacados** |
| `available: false` | Se muestra **Agotado** y no se puede pedir |
| `variants` | `[{id,n,p}]` opción **obligatoria**; `p` es un **delta** sobre el precio base |
| `extras` | `[{id,n,p}]` opciones **opcionales** acumulables |

Ejemplo con variantes y extras (así está el Sushi Burger):

```js
{id:"sb1", img:"sushiburger.webp", n:"Sushi Burger", p:6900, featured:true,
 d:"Base de queso Philadelphia, palta, cebollín y pimiento rojo.",
 variants:[{id:"pollo-mechado",n:"Pollo mechado",p:0},
           {id:"pollo-apanado",n:"Pollo apanado",p:0},
           {id:"camaron",n:"Camarón",p:1000},
           {id:"salmon",n:"Salmón ahumado o fresco",p:2000}],
 extras:[{id:"cebollin",n:"Cebollín",p:500},{id:"pimiento",n:"Pimiento rojo",p:500},
         {id:"pepino",n:"Pepino",p:500},{id:"palta",n:"Palta",p:700}]}
```

### Cómo funciona el menú en la página

- **Buscador**: filtra en vivo por nombre, descripción, categoría, ingredientes,
  variantes y extras (insensible a tildes y mayúsculas).
- **Pestañas**: Todo · ★ Destacados · cada categoría; navegables con flechas,
  Home y End.
- **Categorías colapsables**: cada bloque se puede cerrar/abrir con su encabezado.
- **Configurador**: si un ítem tiene `variants` o `extras`, "+ Agregar" abre un
  modal para elegir opciones; el precio unitario se actualiza en vivo y se
  agrega al carrito una línea por combinación (`sb1|camaron|palta`).
- **Agotados**: `available:false` muestra el sello *Agotado*, atenúa la tarjeta
  y bloquea el pedido.
- **Carrito**: líneas con variante/extras visibles, total por línea, botón
  **Vaciar pedido** y envío deshabilitado si está vacío. Se guarda en
  `localStorage` bajo `feinkost.cart.v2` y **migra automáticamente** desde
  `feinkost.cart.v1`.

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
`buildJsonLd()`, y `renderSiteInfo()` actualiza las `og:image`/`twitter:image`
a URL absoluta (`https://feinkost.vercel.app/logo.png`). Así, cambiar el
teléfono, la dirección o los horarios en `SITE` actualiza a la vez los textos,
los enlaces y los datos estructurados.
Los textos que quedan en `index.html` son solo respaldo para cuando no hay
JavaScript. `npm test` verifica que no haya datos duplicados.

## Cómo cambiar las fotos

Las fotos de `photos/` son **reales** (WebP, ~800 px de ancho, < 65 KB cada
una) y `logo.png` es el logo definitivo (512×512). Para cambiarlas:

1. Reemplazar el archivo en `photos/` manteniendo el mismo nombre
   (`california.webp`, `sushiburger.webp`, etc.), o cambiar el nombre y
   actualizar `img` en `CATS` (`app.js`).
2. El logo es `logo.png`; si lo reemplazas, intenta mantener 512×512 PNG
   para favicon, header, hero y `og:image`.
3. `npm run check` falla si falta un asset o si queda algún placeholder
   `photos/*.svg`.

## Carrito

El carrito se guarda en **`localStorage`** (clave `feinkost.cart.v2`), así que
un refresh no lo borra. Para limpiarlo desde la terminal:

```js
localStorage.removeItem("feinkost.cart.v2")
```

## SEO, PWA y rendimiento

- **Metadatos sociales**: Open Graph y Twitter Card en `index.html`, con
  `og-image.png` (1200×630) como imagen. Si cambias logo o textos, regenera la
  imagen (o edítala) manteniendo ese tamaño.
- **JSON-LD** (`buildJsonLd` en `app.js`): además de nombre, dirección y
  horarios, incluye logo, `currenciesAccepted: CLP`, medios de pago,
  `sameAs` (Instagram y WhatsApp) y una `OrderAction` que apunta al chat de
  WhatsApp. Se regenera solo desde `SITE`.
- **PWA instalable**: `manifest.webmanifest` (nombre, colores, `standalone`,
  iconos 192/512 y maskable) + `apple-touch-icon.png`. El botón «Instalar
  aplicación» aparece cuando el navegador dispara `beforeinstallprompt`.
- **Service worker** (`sw.js`): precachea estilos, JS, logo, iconos y todas las
  fotos del menú. HTML/JS/CSS van **red primero** (cambios inmediatos con red);
  imágenes **caché primero**. Solo intercepta el mismo origen.
  - Al subir un cambio importante que invalide la caché, sube `VERSION` en
    `sw.js` (p. ej. a `v2`).
  - Solo se registra en `https` o `localhost` (requisito de los SW).
  - Añadir una foto nueva al menú implica agregarla también a `PRECACHE`
    (el test y `npm run check` fallan si falta).
- **SEO técnico**: `robots.txt` (allow total + sitemap) y `sitemap.xml` con la
  portada y las secciones principales.
- **Caché HTTP en Vercel** (`vercel.json`): HTML, `sw.js` y manifest se
  revalidan siempre; `app.js`/`styles.css` 5 minutos; fotos e iconos 1 día con
  `stale-while-revalidate` de 7 días. Al desplegar, el service worker antiguo
  se actualiza en la siguiente visita (`skipWaiting` + `clients.claim`).

## Accesibilidad y móvil

- **Menú hamburguesa** en ≤ 720 px: botón con `aria-expanded`/`aria-controls`,
  panel desplegable y cierre por Escape, clic fuera o al navegar.
- Drawer del carrito y modal configurador con **focus trap**, `inert` y
  `aria-hidden` cuando están cerrados, y foco restaurado al cerrar.
- Tabs del menú navegables con flechas, Home y End (WAI-ARIA).
- `Escape` cierra primero el menú móvil, luego el configurador y luego el drawer.
- **Contraste AA**: los tokens de texto (`--ink`, `--muted`, `--faint`,
  `--red-text`, `--gold`) superan 4.5:1 sobre `--panel` (verificado por test).
- **Targets táctiles** ≥ 44 px en botones, steppers, tabs, cierre y opciones.
- `prefers-reduced-motion` desactiva también el flotado del logo.
- **Waze** además de Google Maps, desde las mismas coordenadas de `SITE`.
- Imágenes decorativas con `alt` vacío, contenido con `alt` descriptivo.

## CI

`.github/workflows/ci.yml` corre los tests y el check de assets en cada push
y PR.
