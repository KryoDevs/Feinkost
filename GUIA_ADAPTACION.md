# Guía de adaptación — de Feinkost a otro negocio

Esta plantilla es una **carta digital con carrito que envía el pedido por WhatsApp**. Está pensada para clonarse y adaptarse a otro negocio en ~1 hora. Esta guía es la lista de cambios, en orden.

> Licencia: ver [`LICENSE.md`](LICENSE.md). Cubre **un negocio**; no incluye la marca ni las fotos de Feinkost.

## 1. Archivos que forman el sitio

| Archivo | Para qué sirve |
|---|---|
| `index.html` | Portada: hero, menú (se pinta solo), ubicación, contacto, carrito. |
| `app.js` | **Todo lo configurable** (`SITE` y `CATS`) + lógica del carrito. |
| `styles.css` | Estilos (colores en `:root`). |
| `terminos.html`, `privacidad.html` | Páginas legales chilenas. |
| `manifest.webmanifest`, `sw.js` | PWA (instalable + offline básico). |
| `photos/`, `logo.png`, iconos, `og-image.png` | Imágenes. |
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

### 2.2 Menú — `app.js` → `CATS`

- Un objeto por categoría `{k, n, items:[...]}`.
- Cada ítem: `id` único, `n` (nombre), `p` (precio CLP, IVA incluido), `d` (descripción), `img` (archivo en `photos/`), `featured: true` si va a «Destacados», `available: false` si está agotado, `variants` (opción obligatoria) y `extras` (opcionales acumulables).
- Añadir una foto → copiarla a `photos/` y agregarla a `PRECACHE` en `sw.js` (los tests fallan si falta).
- El test exige **≥ 17 platos con foto**; si tu carta es más chica, ajusta ese umbral en `tests/app.test.mjs`.

### 2.3 Marca e imágenes

- `logo.png` (512×512), `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` (180×180).
- `og-image.png` 1200×630 (fondo oscuro, logo a la izquierda, texto a la derecha — ver el script con Pillow que se usó para la de Feinkost si lo tienes, o cualquier herramienta de diseño).
- Colores y tipografías: `:root` en `styles.css` (`--paper`, `--ink`, `--red`, `--gold`, `--f-*`…). Mantén el contraste AA de los tokens sobre el papel (hay un test que lo verifica).
- Fuentes: van en `fonts/` (woff2, licencia OFL) y se declaran con `@font-face`; si cambias de familias, actualiza los `@font-face`, `--f-display/--f-body/--f-hand/--f-mono`, el `<link rel="preload">` de `index.html` y `PRECACHE` en `sw.js`.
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
- Sube `VERSION` en `sw.js` cada vez que cambies `PRECACHE` (hoy `v5`).
- `manifest.webmanifest`: `name`, `short_name`, `description`, colores, `id`, `shortcuts`.
- Borra las variables/archivos que no uses (no hay `.env`).

### 2.7 Verificación antes de entregar

```bash
npm install        # no hay dependencias; solo crea node_modules si añades alguna
npm test           # tests unitarios (node --test)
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
