/**
 * Tests unitarios del núcleo lógico de app.js (sin DOM, sin dependencias).
 * Uso: npm test  (o: node --test)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CATS, ALL, esc, fmt, findItem, computeTotals, applyDelta, buildOrderMessage,
} from "../app.js";

test("CATS define categorías válidas con ítems con nombre y precio", () => {
  assert.ok(CATS.length >= 5);
  for (const c of CATS) {
    assert.ok(c.k && c.n, "cada categoría tiene k y n");
    assert.ok(Array.isArray(c.items) && c.items.length > 0, `${c.k} tiene ítems`);
    for (const it of c.items) {
      assert.ok(it.id && it.n, "ítem con id y nombre");
      assert.ok(typeof it.p === "number" && it.p > 0, "precio numérico positivo");
    }
  }
});

test("los ids de menú son únicos y resuelven con findItem", () => {
  const ids = new Set();
  for (const it of ALL) {
    assert.ok(!ids.has(it.id), `id duplicado: ${it.id}`);
    ids.add(it.id);
  }
  for (const id of ids) assert.ok(findItem(id), `findItem resuelve ${id}`);
  assert.equal(findItem("no-existe"), null, "findItem devuelve null para id inválido");
});

test("esc escapa caracteres HTML", () => {
  assert.equal(esc(`<img src=x onerror="alert(1)">`),
    "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  assert.equal(esc("a & b"), "a &amp; b");
  assert.equal(esc("texto normal"), "texto normal");
});

test("fmt formatea en CLP con separador de miles", () => {
  assert.equal(fmt(4500), "$4.500");
  assert.equal(fmt(100000), "$100.000");
  assert.equal(fmt(1000), "$1.000");
});

test("computeTotals suma cantidad y precio", () => {
  const cart = { r1: 2, sb1: 1 }; // 4500*2 + 6900
  const { n, t } = computeTotals(cart);
  assert.equal(n, 3);
  assert.equal(t, 15900);
});

test("computeTotals ignora ids que ya no existen en el menú", () => {
  const { n, t } = computeTotals({ r1: 1, ya_fuera_del_menu: 5 });
  assert.equal(n, 1);
  assert.equal(t, 4500);
});

test("applyDelta suma, resta y elimina al llegar a cero", () => {
  assert.deepEqual(applyDelta({}, "r1", 1), { r1: 1 });
  assert.deepEqual(applyDelta({ r1: 1 }, "r1", 1), { r1: 2 });
  assert.deepEqual(applyDelta({ r1: 2 }, "r1", -1), { r1: 1 });
  assert.deepEqual(applyDelta({ r1: 1 }, "r1", -1), {});
  assert.deepEqual(applyDelta({ r1: 1 }, "r1", -5), {}, "no va a números negativos");
});

test("applyDelta no muta el carrito original", () => {
  const original = { r1: 2 };
  applyDelta(original, "r1", 1);
  assert.deepEqual(original, { r1: 2 });
});

test("buildOrderMessage incluye líneas, total, nombre y notas", () => {
  const cart = { r1: 2, "sb1|pollo-mechado|-": 1 };
  const msg = buildOrderMessage(cart, "Juan", "Sin cebolla");
  assert.match(msg, /Hola Feinkost! Quiero hacer este pedido/);
  assert.match(msg, /- 2× California Rolls \(\$9\.000\)/);
  assert.match(msg, /- 1× Sushi Burger · Pollo mechado \(\$6\.900\)/);
  assert.match(msg, /Total: \$15\.900/);
  assert.match(msg, /Nombre: Juan/);
  assert.match(msg, /Notas: Sin cebolla/);
});

test("buildOrderMessage omite nombre/notas vacíos y salta ítems inválidos", () => {
  const msg = buildOrderMessage({ r1: 1, fantasma: 3 }, "", "");
  assert.doesNotMatch(msg, /Nombre:/);
  assert.doesNotMatch(msg, /Notas:/);
  assert.doesNotMatch(msg, /fantasma/);
  assert.match(msg, /Total: \$4\.500/);
});

/* ===== Fase 1: SITE como única fuente de verdad ===== */
import {
  SITE, address, localityLine, fullLocality, waUrl, waUrlWithText, mapsUrl,
  hoursItems, hoursSummary, siteStrings, buildJsonLd,
} from "../app.js";

test("SITE concentra los datos del negocio", () => {
  assert.equal(SITE.wa, "56949063435");
  assert.equal(SITE.waDisplay, "+56 9 4906 3435");
  assert.ok(SITE.street && SITE.number && SITE.locality && SITE.region);
  assert.ok(Array.isArray(SITE.hours) && SITE.hours.length === 2);
  assert.ok(SITE.instagram.startsWith("https://"));
});

test("derivados de SITE: dirección, localidad y URLs", () => {
  assert.equal(address(), "Av. Vicuña Mackenna 829");
  assert.equal(localityLine(), "Paillaco, Los Ríos");
  assert.equal(fullLocality(), "Paillaco, Los Ríos, Chile");
  assert.equal(waUrl(), "https://wa.me/56949063435");
  assert.equal(waUrlWithText("hola"), "https://wa.me/56949063435?text=hola");
  assert.match(mapsUrl(), /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=-40\.0700153,-72\.8667365$/);
});

test("horarios derivados de SITE", () => {
  assert.deepEqual(hoursItems(), [
    { label: "Lunes a viernes", range: "10:00 – 22:30" },
    { label: "Sábado y domingo", range: "16:30 – 22:30" },
  ]);
  assert.equal(hoursSummary(), "Lun–vie 10:00–22:30 · Sáb–dom 16:30–22:30");
});

test("siteStrings expone todas las claves usadas por [data-site] en index.html", () => {
  const s = siteStrings();
  for (const k of ["name","waDisplay","address","street","localityLine","localityFull",
                   "instagramHandle","hoursSummary","footerLine"]) {
    assert.equal(typeof s[k], "string");
    assert.ok(s[k].length > 0, `${k} no vacío`);
  }
  assert.equal(s.footerLine, "Feinkost Foodtruck · Paillaco, Los Ríos, Chile");
});

test("buildJsonLd genera FoodEstablishment coherente con SITE", () => {
  const ld = buildJsonLd();
  assert.equal(ld["@type"], "FoodEstablishment");
  assert.equal(ld.name, SITE.name);
  assert.equal(ld.telephone, "+56949063435");
  assert.equal(ld.address.streetAddress, "Av. Vicuña Mackenna 829");
  assert.equal(ld.address.addressLocality, "Paillaco");
  assert.equal(ld.geo.latitude, SITE.lat);
  assert.equal(ld.geo.longitude, SITE.lng);
  assert.equal(ld.openingHoursSpecification.length, 2);
  assert.ok(ld.hasMenu && ld.servesCuisine && ld.priceRange);
  assert.ok(ld.sameAs.includes(SITE.instagram));
  // Debe ser serializable a JSON (es lo que escribe renderSiteInfo)
  assert.doesNotThrow(() => JSON.stringify(ld));
});

test("index.html no duplica datos del negocio (usa marcadores data-site)", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  // El número de WhatsApp solo puede aparecer como texto de respaldo en los
  // <b data-site="waDisplay">, nunca en un href hardcodeado.
  assert.doesNotMatch(html, /href="https:\/\/wa\.me\/\d+"/);
  assert.match(html, /data-site="waDisplay"/);
  assert.match(html, /data-site="address"/);
  assert.match(html, /data-hours/);
  assert.match(html, /data-map-link/);
  assert.match(html, /data-ig-link/);
  // JSON-LD se genera desde app.js: el bloque del HTML empieza vacío
  assert.match(html, /<script type="application\/ld\+json" id="ld">\{\}<\/script>/);
  // CSS separado e imágenes con dimensiones
  assert.match(html, /<link rel="stylesheet" href="styles\.css">/);
  assert.doesNotMatch(html, /<style>/);
  assert.doesNotMatch(html, /style="/);
});

test("cada ítem con foto apunta a un WebP real en photos/ (sin placeholders SVG)", async () => {
  const { existsSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const dir = fileURLToPath(new URL("../photos/", import.meta.url));
  const conFoto = ALL.filter(it => it.img);
  assert.ok(conFoto.length >= 17, `esperaba ≥17 platos con foto, hay ${conFoto.length}`);
  for (const it of conFoto) {
    assert.match(it.img, /\.webp$/, `${it.id} debe usar .webp`);
    assert.ok(existsSync(dir + it.img), `falta photos/${it.img}`);
  }
  // Todos los archivos de photos/ son webp y no queda ningún .svg
  const { readdirSync } = await import("node:fs");
  const files = readdirSync(dir);
  assert.ok(files.every(f => f.endsWith(".webp")), "photos/ solo contiene .webp");
  assert.ok(existsSync(fileURLToPath(new URL("../logo.png", import.meta.url))), "logo.png existe");
  assert.ok(!existsSync(fileURLToPath(new URL("../logo.svg", import.meta.url))), "logo.svg eliminado");
});

/* ===== Fase 2: variantes, extras, claves de línea, filtros ===== */
import {
  findVariant, findExtra, cartKey, parseCartKey, unitPrice, lineLabel, resolveLine,
  canOrder, normalize, filterMenu, countResults, isAvailable, isFeatured, hasSoldOut,
  migrateCart, categoryOf,
} from "../app.js";

test("cartKey / parseCartKey: simple, variante, extras ordenados", () => {
  assert.equal(cartKey("r1", null, []), "r1");
  assert.equal(cartKey("sb1", "pollo-apanado", []), "sb1|pollo-apanado|-");
  assert.equal(cartKey("sb1", "camaron", ["palta", "cebollin"]), "sb1|camaron|cebollin,palta");
  assert.deepEqual(parseCartKey("r1"), { id: "r1", variant: null, extras: [] });
  assert.deepEqual(parseCartKey("sb1|camaron|cebollin,palta"),
    { id: "sb1", variant: "camaron", extras: ["cebollin", "palta"] });
});

test("unitPrice suma variante y extras", () => {
  const sb = findItem("sb1"); // base 6900
  assert.equal(unitPrice(sb, "pollo-mechado", []), 6900);
  assert.equal(unitPrice(sb, "camaron", []), 7900);
  assert.equal(unitPrice(sb, "salmon", []), 8900);
  assert.equal(unitPrice(sb, "camaron", ["palta"]), 8600);
  assert.equal(unitPrice(sb, "camaron", ["palta", "cebollin", "pepino"]), 9600);
  // extras desconocidos se ignoran
  assert.equal(unitPrice(sb, "camaron", ["no-existe"]), 7900);
});

test("lineLabel arma la etiqueta legible", () => {
  assert.equal(lineLabel("r1"), "California Rolls");
  assert.equal(lineLabel("sb1|pollo-apanado|-"), "Sushi Burger · Pollo apanado");
  assert.equal(lineLabel("sb1|camaron|cebollin,palta"), "Sushi Burger · Camarón · + Cebollín, Palta");
  assert.equal(lineLabel("no-existe"), null);
});

test("canOrder valida variante obligatoria, agotados e inexistentes", () => {
  assert.equal(canOrder("r1"), true);
  assert.equal(canOrder("sb1|pollo-mechado|-"), true);
  assert.equal(canOrder("sb1"), false, "sushi burger exige variante");
  assert.equal(canOrder("sb1|variante-falsa|-"), false);
  assert.equal(canOrder("fantasma"), false);
  const fakeCat = [{k:"x", n:"X", items:[{id:"ag", n:"Agotado", p:1000, available:false}]}];
  assert.equal(isAvailable(fakeCat[0].items[0]), false);
  assert.equal(canOrder("ag"), false, "agotado sin dependencia de fakeCat no es pedible");
});

test("computeTotals con variantes y extras", () => {
  const cart = { "sb1|salmon|palta": 2, "pp1|grande|-": 1, r1: 1 };
  // (8900+700)*2 + (3000+2000) + 4500 = 19200 + 5000 + 4500
  const { n, t } = computeTotals(cart);
  assert.equal(n, 4);
  assert.equal(t, 28700);
});

test("buildOrderMessage detalla variante y extras por línea", () => {
  const msg = buildOrderMessage({ "sb1|camaron|cebollin,palta": 1 }, "", "");
  assert.match(msg, /- 1× Sushi Burger · Camarón · \+ Cebollín, Palta \(\$9\.100\)/);
  assert.match(msg, /Total: \$9\.100/);
});

test("migrateCart convierte v1 y asigna la primera variante a ítems con opciones", () => {
  const out = migrateCart({ r1: 2, sb1: 1, no_existe: 5, hr4: -1 });
  assert.equal(out.r1, 2);
  assert.equal(out["sb1|pollo-mechado|-"], 1, "toma la primera variante por defecto");
  assert.equal(Object.keys(out).length, 2);
});

test("normalize quita tildes y filterMenu busca por nombre, descripción y variantes", () => {
  assert.equal(normalize("Salmón Ahumado"), "salmon ahumado");
  const porNombre = filterMenu(CATS, { query: "sakura" });
  assert.equal(countResults(porNombre), 1);
  assert.equal(porNombre[0].items[0].id, "r6");
  const porIngrediente = filterMenu(CATS, { query: "camaron" });
  assert.ok(countResults(porIngrediente) >= 2, "camarón aparece en varios platos");
  const porExtra = filterMenu(CATS, { query: "palta" });
  assert.ok(countResults(porExtra) >= 2);
  const porVariante = filterMenu(CATS, { query: "apanado" });
  assert.ok(porVariante.some(g => g.items.some(i => i.id === "sb1")));
  const vacio = filterMenu(CATS, { query: "zzzz" });
  assert.equal(countResults(vacio), 0);
});

test("filterMenu respeta categoría y destacados", () => {
  const soloRolls = filterMenu(CATS, { cat: "rolls" });
  assert.equal(soloRolls.length, 1);
  assert.equal(soloRolls[0].k, "rolls");
  const destacados = filterMenu(CATS, { cat: "destacados", featuredOnly: true });
  const ids = destacados.flatMap(g => g.items.map(i => i.id));
  assert.ok(ids.includes("sb1"));
  assert.ok(ids.includes("hr2"));
  assert.ok(ids.includes("r6"));
  assert.ok(ids.every(id => isFeatured(findItem(id))));
  assert.equal(hasSoldOut(), false, "ningún ítem viene agotado por defecto");
});

test("categoryOf y resolveLine devuelven null para claves inválidas", () => {
  assert.equal(categoryOf("rolls").n, "Rolls especiales");
  assert.equal(categoryOf("nope"), null);
  assert.equal(resolveLine("nope"), null);
  const r = resolveLine("sb1|camaron|palta");
  assert.equal(r.unit, 8600);
  assert.equal(r.variantName, "Camarón");
  assert.deepEqual(r.extraNames, ["Palta"]);
  assert.equal(r.available, true);
});

test("findVariant / findExtra toleran ítems sin opciones", () => {
  const r1 = findItem("r1");
  assert.equal(findVariant(r1, "x"), null);
  assert.equal(findExtra(r1, "x"), null);
  assert.equal(findVariant(findItem("sb1"), "camaron").p, 1000);
  assert.equal(findExtra(findItem("pp1"), "salsa-blanca").p, 1500);
});

/* ===== Fase 3: Waze, menú móvil y accesibilidad ===== */
import { wazeUrl } from "../app.js";

test("wazeUrl usa las coordenadas de SITE", () => {
  const u = wazeUrl();
  assert.equal(u, `https://waze.com/ul?ll=${SITE.lat},${SITE.lng}&navigate=yes`);
  assert.equal(wazeUrl({ ...SITE, lat: 1.5, lng: -2.5 }), "https://waze.com/ul?ll=1.5,-2.5&navigate=yes");
});

test("index.html: cabecera con menú móvil accesible y enlaces a Maps y Waze", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  // Hamburguesa con ARIA correcta y enlaces agrupados
  assert.match(html, /id="navToggle"[^>]*aria-expanded="false"/);
  assert.match(html, /aria-controls="navLinks"/);
  assert.match(html, /id="navLinks"/);
  assert.match(html, /data-map-link/);
  assert.match(html, /data-waze-link/);
  // Contador del carrito anunciado
  assert.match(html, /id="count"[^>]*aria-live="polite"/);
});

test("styles.css: contraste AA de tokens de texto y targets táctiles de 44px", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  // Tokens de texto mejorados
  assert.match(css, /--faint:#9a8d81/);
  assert.match(css, /--red-text:#ef5a60/);
  // Hamburguesa visible en móvil y panel desplegable
  assert.match(css, /@media \(max-width:720px\)\{[\s\S]*\.nav-toggle\{display:inline-flex\}/);
  assert.match(css, /\.nav\.open \.nav-links\{display:flex\}/);
  // Targets táctiles
  assert.match(css, /\.stepper button\{width:44px;height:44px\}/);
  assert.match(css, /\.close\{width:44px;height:44px\}/);
  // Movimiento reducido desactiva la animación decorativa
  assert.match(css, /prefers-reduced-motion:reduce\)\{[\s\S]*hero-logo img\{animation:none!important\}/);

  // Cálculo de contraste WCAG de los tokens sobre --panel (#16120f)
  const lum = hex => {
    const c = hex.replace("#","");
    const [r,g,b] = [0,2,4].map(i => parseInt(c.slice(i,i+2),16)/255)
      .map(v => v <= 0.03928 ? v/12.92 : ((v+0.055)/1.055)**2.4);
    return 0.2126*r + 0.7152*g + 0.0722*b;
  };
  const ratio = (a,b) => { const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p); return (x+0.05)/(y+0.05); };
  for (const [name, hex] of [["ink","#fbf4ec"],["muted","#c3b7ac"],["faint","#9a8d81"],["red-text","#ef5a60"],["gold","#ffc12e"]]) {
    assert.ok(ratio(hex, "#16120f") >= 4.5, `${name} debe tener ≥ 4.5:1 sobre panel (tiene ${ratio(hex,"#16120f").toFixed(2)})`);
  }
});

/* ===== Fase 4: SEO, metadatos y PWA ===== */
test("index.html: metadatos sociales completos y og-image 1200x630", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /property="og:image" content="og-image\.png"/);
  assert.match(html, /property="og:image:width" content="1200"/);
  assert.match(html, /property="og:image:height" content="630"/);
  assert.match(html, /property="og:url" content="https:\/\/feinkost\.vercel\.app\/"/);
  assert.match(html, /property="og:locale" content="es_CL"/);
  assert.match(html, /property="og:site_name"/);
  assert.match(html, /name="twitter:image" content="og-image\.png"/);
  assert.match(html, /name="twitter:image:alt"/);
  // PWA
  assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/);
  assert.match(html, /<link rel="apple-touch-icon" href="apple-touch-icon\.png">/);
});

test("manifest.webmanifest es instalable y sus iconos existen", async () => {
  const { readFile, stat } = await import("node:fs/promises");
  const mf = JSON.parse(await readFile(new URL("../manifest.webmanifest", import.meta.url), "utf8"));
  assert.equal(mf.name, "Feinkost Foodtruck");
  assert.equal(mf.short_name, "Feinkost");
  assert.equal(mf.start_url, "/");
  assert.equal(mf.scope, "/");
  assert.equal(mf.display, "standalone");
  assert.equal(mf.theme_color, "#0b0a09");
  const sizes = mf.icons.map(i => i.sizes);
  assert.ok(sizes.includes("192x192") && sizes.includes("512x512"));
  for (const ic of mf.icons) {
    const st = await stat(new URL(`../${ic.src}`, import.meta.url));
    assert.ok(st.size > 1000, `${ic.src} no está vacío`);
  }
});

test("robots.txt y sitemap.xml apuntan al dominio de producción", async () => {
  const { readFile } = await import("node:fs/promises");
  const robots = await readFile(new URL("../robots.txt", import.meta.url), "utf8");
  assert.match(robots, /User-agent: \*/);
  assert.match(robots, /Allow: \//);
  assert.match(robots, /Sitemap: https:\/\/feinkost\.vercel\.app\/sitemap\.xml/);
  const sm = await readFile(new URL("../sitemap.xml", import.meta.url), "utf8");
  assert.match(sm, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(sm, /<loc>https:\/\/feinkost\.vercel\.app\/<\/loc>/);
  for (const loc of [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1])) {
    assert.ok(loc.startsWith("https://feinkost.vercel.app/"), loc);
  }
});

test("sw.js precachea todo el menú y no intercepta otros orígenes", async () => {
  const { readFile } = await import("node:fs/promises");
  const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  assert.match(sw, /const VERSION = "v1"/);
  assert.match(sw, /skipWaiting/);
  assert.match(sw, /clients\.claim/);
  assert.match(sw, /url\.origin !== self\.location\.origin/);
  for (const it of ALL.filter(i => i.img)) {
    assert.ok(sw.includes(`/photos/${it.img}`), `falta precachear /photos/${it.img}`);
  }
});

test("buildJsonLd incluye logo, moneda, OrderAction y URL de WhatsApp", () => {
  const ld = buildJsonLd();
  assert.equal(ld.image, `${SITE.siteUrl}/og-image.png`);
  assert.equal(ld.logo, `${SITE.siteUrl}/logo.png`);
  assert.equal(ld.currenciesAccepted, "CLP");
  assert.ok(ld.potentialAction["@type"] === "OrderAction");
  assert.ok(ld.sameAs.includes(waUrl()));
});

test("vercel.json define cabeceras de caché para HTML, JS/CSS, fotos e iconos", async () => {
  const { readFile } = await import("node:fs/promises");
  const v = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.equal(v.outputDirectory, ".");
  const bySource = Object.fromEntries(v.headers.map(h => [h.source, h.headers]));
  assert.match(bySource["/index.html"][0].value, /max-age=0/);
  assert.match(bySource["/app.js"][0].value, /max-age=300/);
  assert.match(bySource["/styles.css"][0].value, /max-age=300/);
  assert.match(bySource["/photos/(.*)"][0].value, /max-age=86400/);
  assert.match(bySource["/sw.js"].find(h => h.key === "Cache-Control").value, /max-age=0/);
});
