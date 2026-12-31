# Guía de adaptación — de Feinkost a otro negocio

Esta plantilla es una **carta digital con carrito que envía el pedido por WhatsApp**. Está pensada para clonarse y adaptarse a otro negocio en ~1 hora. Esta guía es la lista de cambios, en orden.

> Licencia: ver [`LICENSE.md`](LICENSE.md). Cubre **un negocio**; no incluye la marca ni las fotos de Feinkost.

## 1. Archivos que forman el sitio

| Archivo | Para qué sirve |
|---|---|
| `index.html` | Portada: hero, menú (se pinta solo), ubicación, contacto, carrito. |
| `app.js` | **Todo lo configurable** (`SITE` y `CATS`) + lógica del carrito. |
| `styles.css` | Estilos (colores en `:root` y en el bloque `[data-theme="dark"]`). |
| `theme-init.js`, `theme.js` | Tema claro/noche: preferencia guardada, botón de la cabecera, `theme-color` y favicon. |
| `terminos.html`, `privacidad.html` | Páginas legales chilenas. |
| `manifest.webmanifest`, `sw.js` | PWA (instalable + offline básico). |
| `photos/`, `logo.png`, iconos, `og-image.png` | Imágenes (iconos e `og-image.png` con la identidad «sello»). |
| `robots.txt`, `sitemap.xml`, `vercel.json` | SEO, caché y seguridad. |
| `scripts/`, `tests/`, `.github/workflows/ci.yml` | Servidor local, verificación de assets, tests y CI. |

## 2. Checklist de adaptación

### 2.1 Datos del negocio — `app.js` → `SITE`

Cambia, como mínimo:

- `name`, `wa` (solo dígitos, con código de país: `569...`), `waDisplay`
- `lat`, `lng`, `street`, `number`, `locality`, `region`, `countryName`, `countryCode`, `timeZone`
- `instagram`, `instagramHandle`, `siteUrl`
- `cuisine`, `priceRange`, `description`
- `payment`, `pickupNote`
- `hours` (bloques con `label`, `short`, `days`, `open`, `close`)

El resto del sitio (footer, tarjetas, horarios, JSON-LD, estado abierto/cerrado, enlaces de WhatsApp/Maps/Waze) se actualiza **solo** desde `SITE`.

El **JSON-LD** de `index.html` viene horneado (los buscadores no ejecutan JS): tras editar `SITE`, vuelve a generarlo con `buildJsonLd()`; `npm run check` falla si quedó desincronizado.

### 2.2 Menú — `app.js` → `CATS`

- Un objeto por categoría `{k, n, items:[...]}`.
- Cada ítem: `id` único, `n` (nombre), `p` (precio CLP, IVA incluido), `d` (descripción), `img` (archivo en `photos/`), `featured: true` si va a «Destacados», `available: false` si está agotado, `variants` (opción obligatoria) y `extras` (opcionales acumulables).
- El bloque destacado «La estrella» (`index.html`, `.feature`) no repite datos: nombre, descripción, precio, variantes, extras y foto se pintan desde `CATS` con `[data-site="star*"]` y `[data-site-src="starImg"]` (`starStrings()` en `app.js`). El primer `featured` con variantes o extras es el que se muestra.
- Añadir una foto → copiarla a `photos/` y agregarla a `PRECACHE` en `sw.js` (los tests fallan si falta).
- El test exige **≥ 17 platos con foto**; si tu carta es más chica, ajusta ese umbral en `tests/app.test.mjs`.

### 2.3 Marca e imágenes

- `logo.png` (512×512), `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` (180×180). Los tres iconos se generan con el logo circular recortado sobre el dorado de la identidad (`#f6b11c`) y un aro de tinta (`#1d1712`); si cambias de paleta, regenéralos.
- `og-image.png` 1200×630 con la identidad «sello»: fondo papel de arroz (`#fdf3e3`) con trama de puntos, logo circular arriba a la izquierda con «Feinkost» en Calistoga, titular «Handrolls, onigiris» en tinta + «y sushi burger» en rojo torii, sello circular giratorio con el logo a la derecha y banda inferior en tinta con dirección, horario y WhatsApp. Se generó con resvg a partir de un SVG; si cambias de marca, rehazla con los mismos elementos y colores del sitio.
- Colores y tipografías: `:root` en `styles.css` (`--ink`, `--paper`, `--paper-2`, `--red`, `--red-2`, `--gold`, `--green`, `--f-*`, `--r-*`…) y los **tokens semánticos** que usan los componentes (`--block`/`--on-block` para los bloques invertidos, `--on-accent` para el texto sobre rojo/verde, `--on-gold` para el texto sobre dorado, `--stroke` para bordes, `--field` para campos, `--red-edge` para texto/iconos rojos, `--focus` para el foco). Mantén el contraste AA de los tokens en **ambos temas** (hay un test que lo verifica). Ojo: el dorado **no** se usa como texto sobre rojo (3.37:1); sobre rojo va papel. Si cambias la paleta, actualiza también el bloque `:root[data-theme="dark"]` y su copia dentro de `@media (prefers-color-scheme:dark)` (y sus aserciones en `tests/app.test.mjs`), y regenera `favicon`/iconos si hace falta.
- Motivos de la identidad «sello» (casi todos en `styles.css`): papel de arroz con trama de puntos, sello circular giratorio `.seal` con texto en `textPath` (`FEINKOST · FOODTRUCK · PAILLACO · LOS RÍOS`) y disco dorado con el logo, etiquetas píldora `.tag` doradas, títulos en Calistoga (redonda, sin cursivas), texto en Hanken Grotesk, cifras y etiquetas en Space Mono, tarjetas `.card` redondeadas (18px) con borde de tinta y foto que ocupa todo el ancho, destacado `.feature` rojo con franja dorada y foto cuadrada, banda de datos `.band` en tinta, ubicación `.loc` en tinta con esquinas superiores redondeadas y botones píldora. Las esquinas redondeadas son la norma (solo el enlace de salto `.skip` conserva una esquina recta); el logo siempre va en círculo.
- Fuentes: van en `fonts/` (woff2, licencia OFL) y se declaran con `@font-face`; si cambias de familias, actualiza los `@font-face`, `--f-display/--f-body/--f-mono`, el `<link rel="preload">` de `index.html` y `PRECACHE` en `sw.js`. Hoy: Calistoga (títulos), Hanken Grotesk variable (texto) y Space Mono (cifras).
- Tema noche: `theme-init.js` y `theme.js` son genéricos (no llevan colores salvo `THEME_META` con los `theme-color`). Si cambias la tinta, actualiza `THEME_META` en `theme.js`, los `<meta name="theme-color">` de las cuatro páginas y `theme_color`/`background_color` del manifest.
- Feedback: el formulario «Danos tu opinión» (`#feedback` en `index.html`), la validación (`validateFeedback` en `app.js` y `server/validate.js`), la API (`api/feedback.js`, `api/admin/feedback.js`) y el buzón del panel son genéricos; solo cambian los textos. La tabla `feedback` y las RPC `submit_feedback`/`mark_feedback_handled` viven en Supabase (ver README → migraciones).
- `photos/*.webp` (4:3, 800×600 aprox.). Reemplaza **todas** las de Feinkost.

### 2.4 Dominio y metadatos

Buscar y reemplazar `feinkost.vercel.app` por tu dominio en:

- `index.html` (canonical, `og:url`), `terminos.html`, `privacidad.html` (canonical)
- `robots.txt`, `sitemap.xml`
- `app.js` (`SITE.siteUrl`)
- `vercel.json` (CSP: `img-src ... https://TU-DOMINIO`)
- `tests/app.test.mjs` (varias aserciones usan el dominio) y `scripts/check-assets.mjs`

### 2.5 Páginas legales

Edita `terminos.html` y `privacidad.html`: nombre del negocio, dirección, WhatsApp, Instagram, y revisa lo que aplica (retiro/delivery, pagos, horarios). **No son asesoría legal**: si vendes alcohol, haces delivery con reparto propio o tratas datos adicionales (cuentas, reservas), agrega las secciones que correspondan.

### 2.6 Configuración de producción

- `vercel.json`: buildCommand `echo`, outputDirectory `"."`, cabeceras. La CSP ya permite `wa.me`; si agregas scripts externos (analítica, mapas embebidos, fuentes), **actualiza la CSP** o no cargarán.
- `.vercelignore`: deja fuera del despliegue `tests/`, `scripts/`, `.github/`, `*.md` y `.env*`. **No excluyas `package.json`**: Vercel lo necesita para leer `"type": "module"`. Si agregas un directorio nuevo con archivos que el sitio sí necesita, comprueba que no quede excluido.
- Supabase: desactiva el registro público (Authentication → Providers → Email → Disable sign up) y deja `EXECUTE` de las RPC solo para `service_role` (ver `security_hardening_rpc` en el README). En el mismo panel: *URL Configuration* → `site_url` = tu dominio y la lista de redirecciones con `https://tu-dominio/**`; *Providers → Email* → contraseña mínima 12 y *Check against HaveIBeenPwned* activado.
- GitHub Actions: añade el secret `ORDER_WEBHOOK_TOKEN` (Settings → Secrets and variables → Actions) para que el smoke manual de `smoke-prod.yml` ejecute el flujo completo; el cron diario de solo lectura no lo necesita.
- Sube `VERSION` en `sw.js` cada vez que cambies `PRECACHE` (hoy `v12`).
- El panel (`/admin.html`) avisa de pedidos nuevos con sonido, título parpadeante y notificación del sistema: si el negocio no lo quiere, quita `notifyNewOrders`/`chime` en `admin.js`. El aviso sonoro respeta `prefers-reduced-motion` y el permiso de notificaciones se pide una sola vez.
- `manifest.webmanifest`: `name`, `short_name`, `description`, colores, `id`, `shortcuts`.
- Borra las variables/archivos que no uses (no hay `.env`).

### 2.7 Verificación antes de entregar

```bash
npm install        # no hay dependencias; solo crea node_modules si añades alguna
npm test           # tests unitarios e integración (node --test)
npm run check      # assets, manifest, sitemap, sw, legales, vercel.json
npm run serve      # http://localhost:3000
```

Y en un móvil real: instalar la PWA, agregar al carrito, enviar el pedido, modo avión (debe cargar la página y el menú), y revisar que las páginas legales enlacen bien.

## 3. Qué NO trae la plantilla (para cotizar aparte)

- Pasarela de pago en línea / boleta electrónica automática (hoy el pago se coordina por WhatsApp y la boleta se emite en el local).
- Panel de administración del menú (los cambios se hacen en `CATS` y se despliega).
- Delivery con reparto propio, cupones, stock, cuentas de usuario, reseñas.
- Analítica (no se carga ningún script de terceros; si el cliente la quiere, añadir y ajustar CSP).
- Dominio propio: se compra aparte (`SITE.siteUrl` y los reemplazos de dominio de arriba).

## 4. Checklist legal rápida (Chile)

- [ ] Identificación del proveedor en Términos y Privacidad (nombre/razón social, RUT y giro si corresponde; el titular es responsable).
- [ ] Precios en CLP con IVA incluido y cómo se paga / boleta.
- [ ] Retiro/delivery y plazos claros.
- [ ] Retracto (excluido en comida preparada) y garantía (Ley 19.496).
- [ ] Alérgenos y trazas.
- [ ] Datos personales: qué se trata, finalidad, terceros (WhatsApp/Vercel/Maps/Waze/Instagram), derechos (Ley 19.628 y 21.719).
- [ ] Enlaces legales visibles en el footer **y** antes de enviar el pedido.
- [ ] `npm run check` y `npm test` en verde; CI de GitHub en verde.
