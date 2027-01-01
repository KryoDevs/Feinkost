# Feinkost Foodtruck

Aplicación web del food truck **Feinkost** (Paillaco, Los Ríos, Chile): carta
pública con carrito, **pedidos registrados en una API REST propia** con precios
y validación en el servidor, seguimiento de estado, panel del local y pedido por
WhatsApp. Frontend sin frameworks ni build step (HTML, CSS y módulos ES); backend
en **Vercel Functions (Node.js) + Postgres gestionado en Supabase**.

## Estructura

```
index.html                 portada (sin CSS ni script inline; JSON-LD schema.org horneado)
terminos.html              términos y condiciones (Ley 19.496)
privacidad.html            política de privacidad (Leyes 19.628 y 21.719)
styles.css                 todos los estilos (paleta por defecto Sakura: papel rosado, tinta ciruela, acento y oro; «sello» y 4 paletas más como alternas; incluye el modo noche)
fonts/                     tipografías locales OFL (Calistoga, Hanken Grotesk variable, Space Mono) + OFL.txt
app.js                     configuración (SITE, CATS) y lógica: menú, carrito, drawer, WhatsApp
photos/                    fotos reales de los platos (WebP optimizado)
logo.png                   logo / favicon (PNG 512×512)
og-image.png               imagen social 1200×630
icon-192.png, icon-512.png, apple-touch-icon.png
manifest.webmanifest       PWA: nombre, iconos, shortcuts, colores
sw.js                      service worker (precache + offline básico), versión v15
theme-init.js              aplica el tema claro/noche guardado antes del primer pintado (en el <head>)
theme.js                   lógica del tema (botón sol/luna, theme-color, favicon) para la portada y el panel
robots.txt, sitemap.xml    SEO técnico
vercel.json                deploy estático + funciones /api + caché + CSP y cabeceras
api-client.js              cliente de la API para el navegador (createOrder, getOrder, getMenu, sendFeedback, waitForOrderChange)
order-state.js             persistencia y helpers del último pedido (localStorage 24 h, ?order=<uuid>)
admin.html, admin.js       panel del local: login (Supabase Auth), pestañas Pedidos / Carta / Opiniones, métricas y editor de la carta
menu-editor.js             lógica pura del editor de la carta (ids, validación en cliente, leer y comprimir fotos)
api/                       Vercel Functions (firma Web: export fetch(request) → Response)
  menu.js                  GET  /api/menu            catálogo público (BD; fallback snapshot)
  orders.js                POST /api/orders          crear pedido validado (precio en servidor)
  order.js                 GET  /api/order?id=       estado de un pedido (UUID = capability)
  order-status.js          POST /api/order-status    cambiar estado con X-Admin-Token
  feedback.js              POST /api/feedback        buzón de opiniones (sugerencias, felicitaciones, reclamos)
  health.js                GET  /api/health          health check para monitoreo
  photo.js                 POST /api/photo           sube la foto de un plato a Supabase Storage (bucket `menu`, admin)
                           GET  /api/photo?name=     foto del menú en modo memoria (en producción la sirve Storage)
                           (una sola función para GET y POST: el plan Hobby de Vercel
                            admite 12 funciones por despliegue y ya usamos las 12)
  admin/orders.js          GET  /api/admin/orders    pedidos recientes (admin)
  admin/status.js          POST /api/admin/status    cambiar estado (admin)
  admin/metrics.js         GET  /api/admin/metrics   métricas JSON, ?daily=14 (serie por día) o ?format=prom
  admin/menu.js            GET/POST /api/admin/menu  catálogo, disponibilidad, leer/guardar la carta y publicarla
  admin/feedback.js        GET/POST /api/admin/feedback  buzón de opiniones (admin)
server/                    lógica compartida del backend (sin dependencias)
  validate.js              DTO, validación y recálculo de precios con el catálogo real (+ validateFeedback)
  supabase.js              cliente REST de Supabase (PostgREST) con service_role
  admin.js                 auth de admin (X-Admin-Token o Supabase Auth) timing-safe
  http.js                  helpers de respuesta JSON/HTTP
  ratelimit.js             rate limit por IP hasheada (compartido por pedidos y feedback)
  memory.js                backend en memoria SOLO para dev/tests (FEINKOST_MEMORY=1)
  menu-sync.js             publicar la carta (CATS o la del editor) y estado de sincronía
  menu-editor.js           normalizar/validar el catálogo editable y convertirlo a filas de la BD
tests/
  app.test.mjs             tests del frontend (DOM puro, node:test)
  server.test.mjs          tests de validación, precios y auth del backend
  api.test.mjs             tests de integración de las funciones /api (sin red)
scripts/
  serve.mjs                servidor local: estáticos + /api (mismas cabeceras que producción)
  smoke-api.mjs            smoke HTTP de la API (local o producción)
  check-assets.mjs         verifica assets, manifest, sitemap, sw, legales, CSP
  sync-menu.mjs            publica CATS en la BD (--check, --force, --sql)
.env.example               variables de entorno del backend (copiar a .env.local)
LICENSE.md                 licencia de uso (un negocio; no incluye marca/fotos)
GUIA_ADAPTACION.md         cómo reutilizar la plantilla en otro negocio
```

## Comenzar

Requisito: **Node.js ≥ 20** (solo para los scripts; la página en sí no lo necesita).

```bash
npm run serve       # → http://localhost:3000 (estáticos + /api; sin Supabase usa backend en memoria)
npm test            # tests unitarios + integración de la API (200, sin red)
npm run check       # verifica assets, manifest, sitemap, sw, legales, CSP y cabeceras
npm run smoke:api   # smoke HTTP contra el servidor local (o: node scripts/smoke-api.mjs <url>)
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
| `build` | `{min,max}` armado «a tu gusto»: hay que elegir entre `min` y `max` **ingredientes** de `extras` (obligatorio, se valida en cliente y servidor) |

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

### Armados «a tu gusto» (Arma el tuyo)

La categoría **Arma el tuyo** (`k:"tal"`) trae tres armados: **Arma tu roll**
(`myroll`), **Arma tu handroll** (`myhandroll`) y **Arma tu sushi** (`mysushi`).
Cada uno es un ítem normal que además lleva `build:{min,max}`: los `extras` son
los **ingredientes a elegir** y hay que marcar entre `min` y `max`.

```js
{id:"myroll", img:"california.webp", n:"Arma tu roll", p:3900,
 d:"10 cortes a tu gusto: elige la preparación y de 2 a 4 ingredientes.",
 build:{min:2, max:4},
 variants:[{id:"clasico",n:"Clásico (arroz y nori)",p:0},{id:"frito",n:"Frito en panko",p:1000}],
 extras:[{id:"salmon",n:"Salmón",p:2000},{id:"queso",n:"Queso Philadelphia",p:500}, /* … */]}
```

Reglas que aplican cliente y servidor (`server/validate.js`):

- La **variante** sigue siendo obligatoria (preparación en el roll, tamaño en el
  handroll, proteína en el sushi).
- Los **ingredientes** son la selección múltiple: `build.min` ≤ marcados ≤
  `build.max`. Duplicados en la clave cuentan una vez; un ingrediente que no
  está en el catálogo del ítem se rechaza (`invalid_extra`).
- El **precio** es `p + variante + ingredientes`; la tarjeta muestra «Desde»
  el mínimo posible (`minPrice`).
- En el configurador el contador va en vivo (`2 de 4 · mínimo 2`), el botón de
  agregar queda deshabilitado hasta cumplir el rango y, al llegar al máximo,
  los ingredientes sin marcar se bloquean.
- La línea del carrito se lee `Arma tu roll · Frito en panko · Salmón, Palta`
  (sin el prefijo `+`, que sí usan los extras de los demás ítems).
- En la BD la regla vive en `menu_items.build_min` / `build_max`
  (migración `20261231230000_menu_build_rule.sql`); `buildCatalog` la devuelve
  como `build:{min,max}` en `/api/menu` y `validateOrder` la exige con
  `build_min` / `build_max` (HTTP 422).

Errores de pedido: `build_min` («Elige al menos 2 ingredientes…»),
`build_max` («Elige como máximo 4 ingredientes…»).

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

### Publicar la carta (cómo llega a la web)

El sitio no lee `CATS` directamente: **la carta vive en la base de datos** y el
navegador la pide a `GET /api/menu`. Por eso, después de editar `CATS` hay que
**publicarla**. Ahora es una sola operación (ya no se pega SQL a mano):

| Cómo | Qué hace |
|---|---|
| Panel `/admin.html` → **Carta y disponibilidad** | Muestra si la carta publicada coincide con el sitio (`en sincronía` / `faltan N…`) y el botón **Publicar carta** la sube. |
| `POST /api/admin/menu` con `{ "action": "sync" }` | Misma publicación desde automatización/CLI (cabecera `X-Admin-Token` o sesión Supabase). |
| `GET /api/admin/menu?check=1` | Informe de deriva: `inSync` y listas `missing` / `extra` / `changed` por categorías, platos y opciones. |
| `node scripts/sync-menu.mjs` | Publica desde la terminal con las credenciales de `.env.local` (`--check` solo revisa, `--force` reemplaza aunque coincida, `--sql` imprime el SQL de respaldo). |
| `node scripts/sync-menu.mjs --sql` | Plan B sin red: SQL para pegar en Supabase → SQL Editor. |

Detalles que importan:

- La publicación usa la RPC transaccional **`sync_menu_catalog`** (todo o nada).
  Si la RPC no está aplicada, cae a un reemplazo por PostgREST.
- **No pisa los agotados del panel**: si marcaste un plato como agotado, publicar
  la carta no lo vuelve a habilitar (`keepAvailability`).
- **Anti-borrado**: la RPC se niega a reemplazar la carta si el catálogo nuevo
  tiene menos de la mitad de platos que el actual (`would_shrink`); solo pasa
  con `force: true`.
- `GET /api/menu` responde con **`ETag`** y `304 Not Modified` (además de `HEAD`):
  el navegador guarda la última carta en `localStorage` (`feinkost.menu.v1`) y
  la revalida con `If-None-Match`; si no cambió no se repinta.
- El **smoke de producción** (`scripts/smoke-api.mjs` con token) comprueba que
  la carta de la BD coincide con la del código y falla si hay deriva.

### Editar la carta desde el panel (editor integrado)

La pestaña **Carta** de `/admin.html` trae un editor completo que trabaja sobre
la carta publicada en la base de datos (no sobre `CATS`):

- **Categorías**: crear, renombrar y eliminar (la clave no se cambia: es la FK
  de los platos y de los pedidos).
- **Platos**: nombre, descripción e **ingredientes**, precio, **foto**,
  destacado (★), disponible, **variantes** (opción obligatoria), **extras**
  (opción opcional, los ingredientes del «arma el tuyo») y la regla de
  **armado** (mín./máx. de ingredientes). Se pueden reordenar y mover entre
  categorías.
- **Fotos**: el navegador recorta/comprime a WebP (máx. 1280 px) y la sube a
  `POST /api/photo`; el servidor valida el tipo por *magic bytes* (PNG,
  JPEG o WebP, hasta 900 KB) y la guarda en **Supabase Storage** (bucket público
  `menu`, nombre `menu-<hash>.<ext>`). `img` admite un archivo del repo
  (`california.webp`), la URL pública de Storage o un data URL (modo memoria).
- **Guardar carta** (`POST /api/admin/menu {action:"save", catalog}`) valida en
  cliente y servidor (claves e ids únicos, precios, armado, opciones repetidas)
  y publica todo con la RPC transaccional. Si el recorte deja menos de la mitad
  de platos que la carta publicada, el servidor responde `409 would_shrink` y el
  panel pide confirmación antes de reintentar con `force: true`.
- **Disponibilidad en caliente** (marcar agotado) sigue siendo inmediata y se
  refleja también en la copia del editor, para que un guardado posterior no
  reactive lo agotado.
- **Sin cambios hasta guardar**: el editor trabaja sobre una copia local; un
  borrador sin guardar avisa al cerrar la pestaña y al pulsar «Publicar carta».
- El módulo `menu-editor.js` (raíz) concentra la lógica pura del editor
  (slugs, ids únicos, movimientos, validación en cliente y compresión de
  imágenes) y la comparten los tests sin necesitar DOM.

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

El **JSON-LD** (`<script id="ld">`) viene **horneado** en `index.html` (los
buscadores no ejecutan JS) con el mismo `FoodEstablishment` que produce
`buildJsonLd()` desde `SITE`; `renderSiteInfo()` lo reescribe al cargar con el
catálogo vigente de la BD y actualiza las `og:image`/`twitter:image` a URL
absoluta (`https://feinkost.vercel.app/og-image.png`). Si cambias `SITE`,
vuelve a hornear el bloque: `npm run check` falla si el JSON-LD estático quedó
desincronizado de `buildJsonLd()`. Así, cambiar el teléfono, la dirección o
los horarios en `SITE` actualiza a la vez los textos, los enlaces y los datos
estructurados.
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

## Backend: pedidos, base de datos y seguridad

La carta se puede editar todavía en `CATS` (app.js), pero **la fuente de verdad
en producción es Postgres** (Supabase, proyecto `lnumczkramhhfsyfphgr`,
sa-east-1): tablas `menu_categories`, `menu_items`, `menu_options` y
`menu_options.kind` (`variant`/`extra`). `GET /api/menu` entrega el catálogo
desde la BD y el frontend lo usa al cargar (`setActiveCats`); si la API falla,
sigue con el snapshot local de `app.js` (la carta nunca se cae). Para cambiar
precios o disponibilidad en caliente: editar las tablas `menu_*` en Supabase
(no requiere redeploy).

### Flujo de un pedido

1. El cliente arma el carrito (claves de línea `id|variante|extras`, p. ej.
   `"sb1|camaron|palta"`). El navegador **no manda precios**.
2. `POST /api/orders` con `{items:[{key,qty}], name?, notes?, pickupTime?, clientToken}`.
3. El servidor valida contra el catálogo real (`server/validate.js`), **recalcula
   unitPrice/subtotal/total**, aplica rate limit por IP (20 pedidos / 10 min,
   hash con `RATE_LIMIT_SALT`), comprueba idempotencia por `clientToken` e
   inserta el pedido en una **transacción** (función SQL `create_order`) con
   UUID aleatorio (capability) y `short_code` (6 caracteres para mostrar).
4. El frontend muestra el bloque de seguimiento (`#orderStatus`) y un **chip
   flotante** (`#orderChip`) con el código y el estado, y añade
   `Código de pedido: #XXXXXX` al mensaje de WhatsApp. `GET /api/order?id=`
   devuelve solo estado/total/líneas (sin nombre, notas ni token).
   El pedido se **guarda en el dispositivo** (`order-state.js`,
   `localStorage`, 24 h) y se sigue en vivo cada 20 s mientras la pestaña esté
   visible; el enlace `/?order=<uuid>` recupera el seguimiento en otro
   dispositivo. Al cambiar el carrito o vaciarlo se olvida.
5. El local gestiona los pedidos en **`/admin.html`** (login con Supabase Auth
   de un usuario en `admin_users`, o `X-Admin-Token` para automatizaciones):
   lista, filtro por estado, botones Confirmar / En preparación / Listo /
   Entregado / Cancelar y tarjetas de métricas.

### Endpoints

| Método | Ruta | Auth | Uso |
|---|---|---|---|
| GET | `/api/menu` | pública | catálogo (BD, fallback snapshot) |
| GET | `/api/health` | pública | health check (`200 ok` / `503 degraded`) |
| POST | `/api/orders` | pública + rate limit | crear pedido validado; `201` / `200` idempotente / `422` inválido / `429` |
| GET | `/api/order?id=<uuid>` | capability (UUID) | estado del pedido |
| POST | `/api/order-status` | `X-Admin-Token` | cambiar estado (automatización simple) |
| POST | `/api/feedback` | pública + rate limit | buzón de opiniones; `201` / `200` idempotente / `422` / `429` |
| GET | `/api/admin/orders` | admin | pedidos recientes (`?status=&limit=`) |
| POST | `/api/admin/status` | admin | cambiar estado |
| GET | `/api/admin/metrics` | admin | métricas (`?daily=14` serie por día; `?format=prom` para Prometheus) |
| GET | `/api/admin/menu` | admin | platos con su disponibilidad (`{items:[{id,name,categoryKey,categoryName,price,available}]}`) |
| GET | `/api/admin/menu?check=1` | admin | carta publicada vs. `CATS`: `inSync`, `counts`, `dbCounts`, `drift` |
| POST | `/api/admin/menu` | admin | `{action:"sync", force?}` publica la carta; `{action:"save", catalog, force?}` guarda la carta del editor; `{id, available}` marca agotado/disponible |
| GET | `/api/admin/menu?edit=1` | admin | carta publicada como catálogo editable (categorías, platos, variantes, extras y armado) |
| POST | `/api/photo` | admin | `{dataUrl}` → sube la foto del plato a Supabase Storage (`{img, name, bytes}`) |
| GET | `/api/photo?name=` | pública | foto del menú servida en modo memoria (404 en producción: la sirve Storage) |
| GET | `/api/admin/feedback` | admin | últimos mensajes del buzón (`?limit=`) |
| POST | `/api/admin/feedback` | admin | marcar/desmarcar un mensaje como atendido (`{id, handled}`) |

Errores siempre en JSON `{error, message}` con códigos estables
(`no_items`, `invalid_item`, `invalid_qty`, `variant_required`,
`invalid_variant`, `invalid_extra`, `unavailable`, `name_too_long`,
`notes_too_long`, `invalid_token`, `rate_limited`, `unauthorized`, …). El
buzón añade `empty_message`, `invalid_kind`, `message_too_long`,
`contact_too_long`, `invalid_contact`.

### Buzón de opiniones (feedback)

La portada incluye la sección **«Danos tu opinión»** (`#feedback`): tipo de
mensaje (sugerencia, felicitación, reclamo u otro), texto de hasta 600
caracteres con contador, y contacto opcional (WhatsApp o correo, máx. 80). El
envío es `POST /api/feedback` con `{kind, message, contact?, clientToken?}`:

- Se valida en cliente (`validateFeedback` de `app.js`) y en servidor
  (`validateFeedback` de `server/validate.js`), con las mismas reglas.
- Rate limit compartido con los pedidos: **12 mensajes / 10 min por IP** (el
  bucket es el mismo que el de `/api/orders`, cada endpoint con su tope).
- Idempotente por `clientToken`; se guarda vía RPC `submit_feedback` en la
  tabla `feedback` (RLS activo, sin acceso para `anon`/`authenticated`) y suma
  al contador `feedback_received`.
- El panel `/admin.html` muestra el **buzón** (más reciente primero) con
  botón «Marcar como atendido» / «Reabrir», y dos tarjetas nuevas de métricas
  («Opiniones pendientes» y «Opiniones totales»). En métricas: `feedback.total`,
  `feedback.pending`, `feedback.byKind`; en Prometheus:
  `feinkost_feedback_total` y `feinkost_feedback_pending`.
- Si la API no está disponible, el formulario avisa y ofrece el chat de
  WhatsApp como alternativa.

### Seguridad

- **RLS activo** en todas las tablas y `revoke` para `anon`/`authenticated`:
  el navegador nunca lee ni escribe la BD directamente; solo la API con la
  `service_role` key (variable de entorno de Vercel, nunca en el cliente).
- **RPC cerradas**: las 12 funciones `SECURITY DEFINER` de `public` tienen
  `EXECUTE` revocado para `PUBLIC`, `anon` y `authenticated` (solo
  `service_role`), `search_path` fijo y los privilegios por defecto ajustados
  para que las funciones futuras no nazcan abiertas
  (migración `security_hardening_rpc`).
- **Registro público desactivado** en Supabase Auth (`disable_signup: true`,
  solo cuentas creadas desde el panel) y la sesión del panel vive en
  `sessionStorage` (caduca al cerrar la pestaña), no en `localStorage`.
  `site_url` y la lista de redirecciones permitidas apuntan a
  `https://feinkost.vercel.app` (más `http://localhost:3000/**` para pruebas
  locales), de modo que los enlaces de recuperación de contraseña vuelven al
  dominio correcto. Quedan dos ajustes que solo se tocan en el dashboard de
  Supabase (la API de gestión no los expone): *Authentication → Providers →
  Email → Minimum password length* a **12** y *Password strength / Check
  against HaveIBeenPwned* activado.
- **Cuerpos acotados**: la API lee como máximo 16 KB (4 KB en el panel) y el
  limitador de tasa corre antes de parsear JSON (`413 payload_too_large`).
- **`.vercelignore`**: `tests/`, `scripts/`, `.github/`, `supabase/` (las
  migraciones viven en la BD), `*.md` y `.env*` no se suben al despliegue, así
  que no quedan públicos en el dominio. `package.json` sí se sube a propósito:
  Vercel lo lee para saber que el proyecto es ESM (`"type": "module"`); sin él
  compila las funciones a CommonJS. `scripts/serve.mjs` imita el mismo bloqueo
  en local (404) y tampoco sirve `package.json` ni `vercel.json`, como en
  producción.
- **Enlaces de salto en todas las páginas** (`index`, legales y panel) hacia un
  `<main tabindex="-1">`, para que el foco se mueva de verdad al saltar.
- **`robots.txt`** excluye `/admin.html` además de su `noindex`.
- **Métricas agregadas en SQL** (`get_metrics`): `/api/admin/metrics` no
  trae las filas de `orders`/`feedback` en cada consulta.
- **Precios y total siempre en el servidor**: cualquier `price`/`total` que
  mande el cliente se ignora (hay tests).
- **Idempotencia** por `clientToken` (`web_…`): un reintento devuelve el mismo
  pedido, no duplica.
- **Rate limit** por IP hasheada en ventana fija; respuesta `429` con
  `Retry-After`. La IP sale de `x-vercel-forwarded-for` → `x-real-ip` → ÚLTIMO
  salto de `X-Forwarded-For`. Las ventanas viejas de `rate_limits` se podan
  solas dentro de `bump_rate_limit` (sin pg_cron).
- **Auth de admin** con comparación en tiempo constante (`timingSafeEqual`) y
  sesión Supabase Auth verificada contra `admin_users` (tabla con RLS).
- **Excepciones controladas**: ningún handler devuelve stack traces; los
  fallos de BD se registran en el log de Vercel y responden `500` genérico.
- **CSP** actualizada: `connect-src 'self' https://lnumczkramhhfsyfphgr.supabase.co`
  (solo para el login del panel); el service worker **no cachea `/api/*`**.

### Variables de entorno (Vercel → Settings → Environment Variables)

| Variable | Uso |
|---|---|
| `SUPABASE_URL` | `https://lnumczkramhhfsyfphgr.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | clave service_role (sensible) |
| `ORDER_WEBHOOK_TOKEN` | token de admin para `X-Admin-Token` y automatizaciones (40+ caracteres aleatorios) |
| `RATE_LIMIT_SALT` | sal para hashear IPs del rate limit (aleatoria, no reutilizar la de desarrollo) |

Las tres son **Secret** (solo escritura) y van únicamente en **Production**:
Preview y Development no necesitan credenciales reales. En Development, el
backend en memoria las sustituye (`FEINKOST_MEMORY=1`).

> Importante: al editar una variable Secret en Vercel hay que **volver a
> escribir el valor** (no se puede leer el anterior). Cambiar solo el tipo o
> los entornos sin `value` puede dejarla vacía, y las funciones ya desplegadas
> no ven el cambio hasta el siguiente despliegue. Verifica con
> `GET /api/health` después.

En local: copiar `.env.example` a `.env.local` (ignorado por git). Sin esas
variables, `npm run serve` activa el **backend en memoria** (`FEINKOST_MEMORY=1`)
para probar el flujo completo sin red.

### Panel del local

**Cómo entrar:** en el pie de cualquier página pública está el enlace discreto
**«Acceso del equipo»** (→ `admin.html`), o directo a `/admin` (redirección 308
a `/admin.html` en Vercel y en `npm run serve`) o `/admin.html`. El panel no se
enlaza desde el menú principal ni entra al sitemap, y sigue con `noindex` +
`Disallow: /admin.html` en `robots.txt`.

`/admin.html` entra con email/contraseña de Supabase Auth (clave pública
`sb_publishable_…` embebida en `admin.js`; no es secreta). Solo los usuarios
presentes en `admin_users` pasan el filtro del backend: crear el usuario en
Supabase Auth y luego `insert into admin_users(user_id, email) select id, email
from auth.users where email = '…';`.

Operación en el mostrador:

- **Auto-actualización** cada 25 s (pausada con la pestaña oculta o mientras
  hay una carga en curso) y al volver a la pestaña; el estado se ve en la
  etiqueta «Auto-actualización» de la barra de pedidos.
- **Aviso de pedido nuevo**: campanita (WebAudio, sin archivos, respeta
  `prefers-reduced-motion`), título de la pestaña parpadeando («2 pedidos
  nuevos · …») y notificación del sistema si la pestaña está en segundo plano
  (se pide permiso una sola vez tras el primer login). El pedido nuevo queda
  resaltado y el aviso se limpia al mirar la pestaña.
- **Imprimir comanda**: botón por pedido (`body.printing` → solo ese pedido) y
  `Ctrl/Cmd+P` imprime los pedidos visibles. También sirve para la impresora
  térmica de 80 mm (una columna).
- **Menú: disponibilidad** en caliente: «Marcar agotado» / «Volver a
  disponible» por plato (`POST /api/admin/menu`), y **Publicar carta** sube la
  carta del sitio (`CATS`) a la BD (ver «Publicar la carta»). La carta lo muestra como
  «Agotado» y `/api/orders` lo rechaza con `422 unavailable`.
- **Últimos 14 días**: barras de ventas por día, top de platos más pedidos y
  ticket promedio (`GET /api/admin/metrics?daily=14`).
- **Cierre por inactividad**: a los 20 min sin interacción (aviso a los 19) la
  sesión se cierra y el panel vuelve al login.

Automatización con curl:

```bash
curl -X POST https://feinkost.vercel.app/api/admin/status \
  -H "X-Admin-Token: $ORDER_WEBHOOK_TOKEN" -H "Content-Type: application/json" \
  -d '{"id":"<uuid>","status":"ready"}'
```

### Operación y observabilidad

- `GET /api/health` (para UptimeRobot o checks de Vercel): estado de la API, de
  la BD (latencia), del snapshot del menú, del buzón y de la RPC de métricas
  (`checks.metrics`); `503` si algo crítico falla.
- `GET /api/admin/metrics` JSON (pedidos hoy/totales, ventas CLP, por estado,
  contadores) o `?format=prom` para Prometheus; con `?daily=14` (1–90) devuelve
  la serie por día en hora de Chile (`daily[]`), el top de platos
  (`topItems[]`) y el ticket promedio (`avgTicketCLP`), todo agregado en SQL
  (`get_metrics_daily`).
- Logs de las funciones en Vercel (Runtime Logs) con `VERCEL_GIT_COMMIT_SHA`
  como versión en `/api/health`.

### Migraciones aplicadas (Supabase)

`feinkost_core_schema` (tablas, RLS, funciones `create_order`,
`update_order_status`, `bump_rate_limit`, `bump_metric`, `prune_rate_limits`),
`feinkost_admin_users` (`admin_users` + `is_admin`),
`feinkost_order_pickup_time` (`pickup_time` en `orders`),
`feinkost_feedback` (tabla `feedback` + RPC `submit_feedback`),
`feinkost_feedback_handled` (RPC `mark_feedback_handled`),
`security_hardening_rpc` (revoke de `EXECUTE` a `PUBLIC`/`anon`/`authenticated`
en las RPC, `alter default privileges` y RPC `get_metrics` para los agregados
del panel), `rate_limits_autoprune` (`search_path` fijo en las 10 RPC de entonces, índice
por `window_start` y poda de ventanas viejas dentro de `bump_rate_limit`) e
`idempotencia_atomica_y_search_path` (índice único parcial en
`orders.client_token`, `create_order`/`submit_feedback` con
`INSERT ... ON CONFLICT`, validación de estado en `update_order_status` y
`search_path = public, pg_temp` en todas las funciones),
`menu_availability_y_metricas_diarias` (RPC `set_menu_availability` y
`get_metrics_daily`), `fix_items_doble_codificacion` (los pedidos se
guardaban con `items` como string JSON: se repara lo existente y `create_order`
desenvuelve un string JSON si llegara así), `menu_build_rule`
(`menu_items.build_min` / `build_max` para los armados «a tu gusto») y
`sync_menu_catalog` (RPC transaccional para publicar la carta desde el panel).
El SQL de todas ellas está versionado en `supabase/migrations/` (misma
versión `YYYYMMDDHHMMSS` que la tabla de migraciones de Supabase).
Los privilegios por defecto de tablas y secuencias también quedaron revocados
para `anon`/`authenticated` (los objetos nuevos del rol `postgres`). El menú está
sembrado (7 categorías, 26 platos, 49 opciones). Para publicar cambios de
`CATS` usa el botón **Publicar carta** del panel (o `npm run sync:menu`);
`npm run sync:menu -- --sql` sigue imprimiendo el SQL de respaldo.

## Legal y datos del negocio

- **`terminos.html`**: identificación del proveedor, cómo funciona el pedido por
  WhatsApp, precios en CLP **con IVA incluido**, boleta, pago (efectivo o
  transferencia), retiro, retracto en comida preparada, alérgenos, garantía y
  reclamos (Ley 19.496).
- **`privacidad.html`**: qué datos se tratan (pedido por WhatsApp, carrito en
  `localStorage`, registros técnicos del hosting), finalidades, terceros
  (WhatsApp/Meta, Vercel, Google Maps, Waze, Instagram), conservación,
  derechos (Leyes 19.628 y 21.719) y que **no hay cookies de analítica**.
- Ambas páginas están enlazadas en el **footer** y en el **carrito**, antes del
  botón de enviar; tienen `canonical`, `robots` y están en `sitemap.xml` y en
  el `PRECACHE` del service worker.
- **Titular**: el sitio se publica a nombre de «Feinkost Foodtruck» sin RUT ni
  razón social. Si más adelante formalizas el negocio, agrega nombre/razón
  social, RUT y giro en ambas páginas (y en `SITE` si lo usas en el footer).
- Los textos son una base razonable según las leyes chilenas a la fecha
  (diciembre 2026), **no asesoría legal**: revísalos si cambias de modelo
  (delivery propio, pagos en línea, alcohol, cuentas de usuario).
- **Licencia**: ver `LICENSE.md` (uso en un negocio; no incluye marca ni fotos).
  Para reutilizar la plantilla en otro negocio, sigue `GUIA_ADAPTACION.md`.

## Seguridad y cabeceras

`vercel.json` aplica a todas las rutas: `Content-Security-Policy` **estricta**
(`script-src 'self'; style-src 'self'` — sin `unsafe-inline`; todos los scripts
y estilos son archivos externos, incluido `legal.js` para las páginas legales),
`img-src` incluye el dominio de producción, `form-action` permite `wa.me`,
`object-src 'none'`, `frame-ancestors 'self'`; además `X-Content-Type-Options`,
`Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy` y
`Strict-Transport-Security`. `scripts/serve.mjs` envía las mismas cabeceras en
local. Si agregas scripts, fuentes o imágenes externas, **actualiza la CSP** o
el navegador los bloqueará (hay tests que verifican la CSP).

## Tema claro y modo noche

La paleta por defecto es **Sakura** (rosa sakura y ciruela sobre papel rosado,
con oro) y tiene dos temas con los mismos componentes:

- **Claro** (por defecto): papel rosado `#fbf1ef`, tinta ciruela `#2b1a22`,
  acento rojo ciruela `#a41e45`, oro `#dfa541`.
- **Noche**: ciruela profundo `#191015` de fondo, rosa claro `#f6e8ee` de texto,
  tarjetas `#241a20`, campos `#22171c`, bloques invertidos `#110a0d` y el acento
  de texto/iconos subido a rosa `#f28daf` (el rojo ciruela no llega a 4.5:1
  sobre el fondo). Se mantienen las prohibiciones: sobre acento va papel claro;
  sobre oro va tinta.

La identidad original **«sello»** (papel de arroz `#fdf3e3`, tinta `#1d1712`,
rojo torii `#c10d10`, dorado `#f6b11c`; noche `#16110d` / `#f4e7d3` /
`#f05a4a`) sigue disponible como paleta alterna con
`<html data-palette="sello">`.

Cómo funciona:

- `theme-init.js` (en el `<head>`, antes del CSS, en todas las páginas) aplica
  `data-theme` guardado en `localStorage` (`feinkost.theme`) **antes del primer
  pintado**, sin parpadeo y sin estilos inline (CSP intacta).
- Sin preferencia guardada manda el sistema (`prefers-color-scheme`), resuelto
  solo con CSS.
- El botón sol/luna de la cabecera (`[data-theme-toggle]`, 44 px) alterna y
  guarda; `theme.js` mantiene `aria-label`, `meta theme-color`
  (`#2b1a22` claro / `#191015` noche con Sakura) y favicon (en noche, icono dorado).
- Todo el tema vive en tokens semánticos de `styles.css` (`--block`,
  `--on-block`, `--stroke`, `--field`, `--on-accent`, `--on-gold`,
  `--red-edge`, `--focus`…): las reglas de componentes no llevan colores
  fijos y los tests verifican el contraste AA de los pares de ambos temas.
- Las páginas legales y el panel del local comparten el mismo botón y los
  mismos tokens.

### Paletas alternas

La paleta por defecto es **Sakura** (los tokens de `:root`, sin atributo). Sobre
ella hay **5 paletas alternas** que redefinen los mismos tokens sin tocar la
maqueta: **Sello** (la identidad original), **Índigo** (azul añil), **Matcha**
(verde), **Carbón y cobre** (gris + cobre) y **Océano** (petróleo). Cada una trae
su versión de día y de noche con contraste WCAG AA verificado por los tests.

- Se activan con `<html data-palette="sello|indigo|matcha|cobre|oceano">`
  (sin atributo = Sakura, la de por defecto).
- En el panel del local (cabecera) hay un `<select id="paletteSel">` que la
  aplica y la guarda en `localStorage` (`feinkost.palette`); `theme-init.js` la
  aplica antes del primer pintado y `theme.js` (`applyPalette`,
  `normalizePalette`, `PALETTE_META`) mantiene el selector y el `theme-color`
  coherentes.
- Los bloques CSS viven en `styles.css` (`/* ===== Paletas alternas ===== */`),
  justo antes del modo noche base.

## Conversión y experiencia de pedido

- **Estado «Abierto ahora / Cerrado»** calculado en la zona `America/Santiago`
  desde `SITE.hours`, con detalle («Cierra a las 10:30 p. m.», «Abre mañana a
  las 10:00 a. m.»), en la barra de datos y en la sección de ubicación; se
  refresca cada minuto.
- **Mensaje de pedido completo**: incluye `Entrega: Retiro en el local` y
  `Pago: Efectivo o transferencia` desde `SITE`, además de total, nombre y notas.
- **Editar opciones** de una línea del carrito sin borrarla (reabre el
  configurador en modo edición y conserva la cantidad).
- **Deshacer** al vaciar el pedido (toast con acción, sin `confirm()`).
- **JSON-LD con menú completo** (`hasOfferCatalog`): categorías, platos con
  precio CLP, variantes y extras, y disponibilidad.
- El nombre y las notas **no se borran** al enviar (por si el usuario cancela en
  WhatsApp).

## SEO, PWA y rendimiento

- **Metadatos sociales**: Open Graph y Twitter Card en `index.html`, con
  `og-image.png` (1200×630) como imagen. Si cambias logo o textos, regenera la
  imagen (o edítala) manteniendo ese tamaño.
- **JSON-LD** (`buildJsonLd` en `app.js`): además de nombre, dirección y
  horarios, incluye logo, `currenciesAccepted: CLP`, medios de pago,
  `sameAs` (Instagram y WhatsApp) y una `OrderAction` que apunta al chat de
  WhatsApp. Se regenera solo desde `SITE`.
- **PWA instalable**: `manifest.webmanifest` (nombre, colores, `standalone`,
  `id`, `lang`, iconos 192/512 y maskable, accesos directos «Ver el menú» y
  «Cómo llegar») + `apple-touch-icon.png`. El botón «Instalar aplicación»
  aparece cuando el navegador dispara `beforeinstallprompt`.
- **Service worker** (`sw.js`, versión `v15`): precachea estilos, JS, logo,
  iconos, páginas legales, las cinco fuentes locales y todas las fotos del menú. HTML/JS/CSS van **red primero** (cambios inmediatos con red);
  imágenes **caché primero**. Solo intercepta el mismo origen.
  - Al subir un cambio importante que invalide la caché, sube `VERSION` en
    `sw.js` (p. ej. a `v15`).
  - Solo se registra en `https` o `localhost` (requisito de los SW).
  - Añadir una foto nueva al menú implica agregarla también a `PRECACHE`
    (el test y `npm run check` fallan si falta).
- **SEO técnico**: `robots.txt` (allow total + sitemap), `sitemap.xml` (portada
  + páginas legales), `canonical`, `lang="es-CL"` y `og:locale` es_CL.
- **Caché HTTP en Vercel** (`vercel.json`): HTML, `admin.html`, `admin.js`,
  `sw.js` y manifest se revalidan siempre; `app.js`/`styles.css` 5 minutos;
  fotos e iconos 1 día con `stale-while-revalidate` de 7 días. Al desplegar,
  el service worker antiguo se actualiza en la siguiente visita
  (`skipWaiting` + `clients.claim`).
- **Región de las funciones**: `"regions": ["gru1"]` en `vercel.json` (São
  Paulo, la misma `sa-east-1` de Supabase). Antes corrían en `iad1` (Virginia)
  y cada consulta a la BD cruzaba el continente (~1,8 s por ida y vuelta).
  `vercel.json` manda sobre la región del dashboard; en Hobby solo se permite
  una región. Se comprueba con la cabecera `x-vercel-id` de `/api/health`.

## Accesibilidad y móvil

- **Menú hamburguesa** en ≤ 720 px: botón con `aria-expanded`/`aria-controls`,
  panel desplegable y cierre por Escape, clic fuera o al navegar.
- Drawer del carrito y modal configurador con **focus trap**, `inert` y
  `aria-hidden` cuando están cerrados, y foco restaurado al cerrar.
- Tabs del menú navegables con flechas, Home y End (WAI-ARIA).
- `Escape` cierra primero el menú móvil, luego el configurador y luego el drawer.
- **Formulario de feedback** sin recarga: `fieldset`/`legend` para el tipo,
  etiquetas visibles, contador de caracteres, región `role="status"` para el
  resultado y foco en el mensaje si falta texto.
- **Contraste AA**: los tokens de texto (`--ink`, `--ink-2`, `--muted`,
  `--faint`, `--red-2`, `--green-text`) superan 4.5:1 sobre el fondo en los
  **dos temas** (verificado por test), igual que el texto sobre rojo, sobre
  dorado y sobre los bloques invertidos.
- **Tema claro/noche**: botón de 44 px en la cabecera con `aria-label`
  descriptivo, foco visible (`--focus` dorado en noche) y respeto de
  `prefers-color-scheme` cuando no hay elección guardada.
- **Targets táctiles** ≥ 44 px en botones, steppers, tabs, cierre y opciones.
- `prefers-reduced-motion` desactiva también el flotado del logo.
- **Waze** además de Google Maps, desde las mismas coordenadas de `SITE`.
- Imágenes decorativas con `alt` vacío, contenido con `alt` descriptivo.

## CI

`.github/workflows/ci.yml` corre en cada push/PR: `node --check` de todo el
JavaScript (frontend y `api/`/`server/`), los tests (`npm test`, hoy 200:
frontend + tema + feedback + validación del backend + integración de las
funciones `/api` con backend en memoria, sin red), el check de assets/CSP
(`npm run check`) y el smoke HTTP de
la API contra `scripts/serve.mjs`. El despliegue lo hace la integración Git de
Vercel al fusionar a `main` (build estático + funciones `api/**`).

`.github/workflows/smoke-prod.yml` verifica la API desplegada:

- **Cron diario** (06:17 UTC): solo lectura (`--readonly`), no crea pedidos.
- **Manual** (`workflow_dispatch`, `full=true`): flujo completo que crea un
  pedido de prueba, lo pasa por estados, prueba el buzón y lo **cancela**.
  Necesita el secret `ORDER_WEBHOOK_TOKEN` (Settings → Secrets and variables →
  Actions). Si falta, el paso se omite con un aviso y el job **no** crea
  ningún pedido (sin token no podría cancelarlo).
