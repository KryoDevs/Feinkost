# Feinkost Foodtruck

Página web del food truck **Feinkost** (Paillaco, Los Ríos, Chile): menú con
carrito cliente-side y pedido por WhatsApp. Sin dependencias, sin frameworks,
sin build step — HTML, CSS y un módulo ES de lógica.

## Estructura

```
index.html                 markup + CSS (sin script inline)
app.js                     lógica: menú, carrito, drawer, WhatsApp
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

Para cambiar el número de WhatsApp o la ubicación, editar el objeto **`SITE`**
al principio de `app.js`: el teléfono, las coordenadas del mapa y todos los
enlaces (`[data-wa-link]`, `[data-map-link]`) se generan de ahí.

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
