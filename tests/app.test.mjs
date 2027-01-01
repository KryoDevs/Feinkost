/**
 * Tests unitarios del núcleo lógico de app.js (sin DOM, sin dependencias).
 * Uso: npm test  (o: node --test)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CATS, ALL, esc, fmt, findItem, computeTotals, applyDelta, MAX_QTY, buildOrderMessage,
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
  // Un campo opcional ausente (null/undefined) no debe imprimir "null"/"undefined"
  assert.equal(esc(null), "");
  assert.equal(esc(undefined), "");
  assert.equal(esc(0), "0");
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
  // JSON-LD horneado en el HTML (los buscadores no ejecutan JS) y congruente
  // con buildJsonLd(): mismo FoodEstablishment, serializable y sin "</script"
  const m = html.match(/<script type="application\/ld\+json" id="ld">([\s\S]*?)<\/script>/);
  assert.ok(m, "index.html: falta el bloque JSON-LD con id=ld");
  const baked = JSON.parse(m[1]);
  assert.equal(baked["@type"], "FoodEstablishment");
  assert.equal(baked["@context"], "https://schema.org");
  assert.equal(baked.telephone, "+56949063435");
  assert.equal(baked.name, "Feinkost Foodtruck");
  assert.deepEqual(baked, buildJsonLd(), "el JSON-LD horneado debe equivaler a buildJsonLd()");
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
  assert.equal(canOrder("r1|pollo-mechado|-"), false, "variante indicada en ítem sin variantes");
  assert.equal(canOrder("r1|-|palta"), true, "extra desconocido se ignora");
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
  // Paleta por defecto Sakura: papel rosado, tinta ciruela, acento y oro
  assert.match(css, /--ink:#2b1a22/);
  assert.match(css, /--paper:#fbf1ef/);
  assert.match(css, /--red:#a41e45/);
  assert.match(css, /--gold:#dfa541/);
  assert.match(css, /--muted:#6a5560/);
  // Hamburguesa visible en móvil y panel desplegable
  assert.match(css, /@media \(max-width:720px\)\{[\s\S]*\.nav-toggle\{display:inline-flex\}/);
  assert.match(css, /\.nav\.open \.nav-links\{display:flex\}/);
  // Targets táctiles de 44px en los controles principales
  assert.match(css, /\.stepper button\{width:44px;height:44px/);
  assert.match(css, /\.close\{width:44px;height:44px/);
  assert.match(css, /\.add\{[^}]*min-height:44px/);
  // Movimiento reducido (también detiene el sello giratorio)
  assert.match(css, /prefers-reduced-motion:reduce\)\{[\s\S]*animation:none!important/);

  // Contraste WCAG de los tokens sobre el papel (#fbf1ef) y el dorado
  const lum = hex => {
    const c = hex.replace("#","");
    const [r,g,b] = [0,2,4].map(i => parseInt(c.slice(i,i+2),16)/255)
      .map(v => v <= 0.03928 ? v/12.92 : ((v+0.055)/1.055)**2.4);
    return 0.2126*r + 0.7152*g + 0.0722*b;
  };
  const ratio = (a,b) => { const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p); return (x+0.05)/(y+0.05); };
  for (const [name, hex] of [["ink","#2b1a22"],["ink-2","#48313c"],["muted","#6a5560"],["red-2","#7f1736"],["red","#a41e45"],["green","#2b6a49"]]) {
    assert.ok(ratio(hex, "#fbf1ef") >= 4.5, `${name} debe tener ≥ 4.5:1 sobre papel (tiene ${ratio(hex,"#fbf1ef").toFixed(2)})`);
  }
  // Texto claro sobre tinta y sobre acento; tinta sobre dorado; dorado sobre tinta
  assert.ok(ratio("#fbf1ef", "#2b1a22") >= 4.5, "papel sobre tinta ≥ 4.5:1");
  assert.ok(ratio("#fbf1ef", "#a41e45") >= 4.5, "papel sobre acento ≥ 4.5:1");
  assert.ok(ratio("#fefaf8", "#a41e45") >= 4.5, "tarjeta sobre acento ≥ 4.5:1");
  assert.ok(ratio("#2b1a22", "#dfa541") >= 4.5, "tinta sobre dorado ≥ 4.5:1");
  assert.ok(ratio("#dfa541", "#2b1a22") >= 4.5, "dorado sobre tinta ≥ 4.5:1");
  assert.ok(ratio("#7f1736", "#dfa541") >= 4.5, "acento oscuro legible sobre dorado");
  assert.ok(ratio("#fbf1ef", "#2b6a49") >= 4.5, "papel sobre verde ≥ 4.5:1");
  // Familias
  assert.match(css, /--f-display:"Calistoga"/);
  assert.match(css, /--f-body:"Hanken Grotesk"/);
  assert.match(css, /--f-mono:"Space Mono"/);
});

test("index.html: metadatos sociales completos y og-image 1200x630", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  // URLs absolutas también en el HTML estático (los rastreadores no ejecutan JS)
  assert.match(html, /property="og:image" content="https:\/\/feinkost\.vercel\.app\/og-image\.png"/);
  assert.match(html, /name="twitter:image" content="https:\/\/feinkost\.vercel\.app\/og-image\.png"/);
  assert.match(html, /property="og:image:width" content="1200"/);
  assert.match(html, /property="og:image:height" content="630"/);
  assert.match(html, /property="og:url" content="https:\/\/feinkost\.vercel\.app\/"/);
  assert.match(html, /property="og:locale" content="es_CL"/);
  assert.match(html, /property="og:site_name"/);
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
  assert.equal(mf.theme_color, "#2b1a22", "manifest: theme-color de la paleta por defecto (Sakura)");
  assert.equal(mf.background_color, "#fbf1ef", "manifest: fondo de la paleta por defecto (Sakura)");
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
  assert.match(sw, /const VERSION = "v15"/);
  assert.ok(sw.includes('"/terminos.html"') && sw.includes('"/privacidad.html"'), "sw precachea las páginas legales");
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
  // El panel (HTML y JS) nunca se cachea: un cambio de permisos o de código
  // debe llegar en la siguiente carga
  assert.match(bySource["/admin.html"].find(h => h.key === "Cache-Control").value, /max-age=0/);
  assert.match(bySource["/admin.js"].find(h => h.key === "Cache-Control").value, /max-age=0/);
  // El módulo del editor que carga el panel tampoco se cachea
  assert.match(bySource["/menu-editor.js"].find(h => h.key === "Cache-Control").value, /max-age=0/);
  // Las fotos subidas desde el editor viven en Supabase Storage: la CSP lo permite
  const csp = bySource["/(.*)"].find(h => h.key === "Content-Security-Policy").value;
  assert.match(csp, /img-src 'self' data: blob: https:\/\/feinkost\.vercel\.app https:\/\/lnumczkramhhfsyfphgr\.supabase\.co/);
});

/* ===== Fase 7: legal, conversión y pulido ===== */
import {
  privacyUrl, termsUrl, localeLine, hoursInline, parseHM, fmtTime,
  openStatus, statusLabel, statusDetail, buildOfferCatalog,
} from "../app.js";

test("páginas legales: existen, están enlazadas desde index y son coherentes", async () => {
  const { readFile, stat } = await import("node:fs/promises");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /href="terminos\.html"/);
  assert.match(html, /href="privacidad\.html"/);
  assert.match(html, /<html lang="es-CL"[^>]*>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/feinkost\.vercel\.app\/">/);
  assert.equal(privacyUrl(), `${SITE.siteUrl}/privacidad.html`);
  assert.equal(termsUrl(), `${SITE.siteUrl}/terminos.html`);

  for (const [file, needle] of [["terminos.html", "Términos y condiciones"], ["privacidad.html", "Política de privacidad"]]) {
    const doc = await readFile(new URL(`../${file}`, import.meta.url), "utf8");
    assert.ok((await stat(new URL(`../${file}`, import.meta.url))).size > 2000, `${file} tiene contenido`);
    assert.ok(doc.includes(needle), `${file} tiene su título`);
    assert.match(doc, /<link rel="canonical" href="https:\/\/feinkost\.vercel\.app\/(terminos|privacidad)\.html">/);
    assert.match(doc, /href="index\.html"/);
    assert.match(doc, /rel="stylesheet" href="styles\.css"/);
    assert.doesNotMatch(doc, /<style>|style="/);
    assert.ok(doc.includes("https://wa.me/56949063435"), "contacto real");
    // Sin placeholders tipo [RUT] o TODO pendientes
    assert.doesNotMatch(doc, /\[(?:RUT|RAZÓN SOCIAL|NOMBRE|GIRO)[^\]]*\]|\bTODO\b|\bXXX\b/, `${file} sin placeholders`);
  }
  const term = await readFile(new URL("../terminos.html", import.meta.url), "utf8");
  assert.match(term, /19\.496/, "cita ley del consumidor");
  assert.match(term, /IVA/, "declara IVA incluido");
  assert.match(term, /retracto/i, "trata el retracto");
  assert.doesNotMatch(term, /2 horas/, "sin plazos arbitrarios que limiten derechos");
  assert.match(term, /sin perjuicio de los derechos que la Ley N\.º 19\.496 te reconoce/, "garantía sin perjuicio de la ley");
  const priv = await readFile(new URL("../privacidad.html", import.meta.url), "utf8");
  assert.match(priv, /21\.719/, "cita ley de datos personales");
  assert.match(priv, /localStorage/, "explica el almacenamiento local");
});

test("index.html: estado horario, aviso de retiro/IVA y año dinámico", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /class="status-live" aria-live="polite"><em class="status" data-status>/);
  assert.match(html, /data-status-detail/);
  assert.match(html, /data-site="pickupNote"/);
  assert.match(html, /IVA incluido/);
  assert.match(html, /data-year/);
  // El drawer enlaza ambos legales
  assert.match(html, /class="drawer-legal"[\s\S]*terminos\.html[\s\S]*privacidad\.html/);
  // Toast con acción: una sola región viva (role=status en el contenedor)
  assert.match(html, /id="toastWrap" role="status" aria-live="polite" aria-atomic="true"/);
  assert.match(html, /<div class="toast" id="toast"><\/div>/);
});

test("helpers nuevos: localeLine, hoursInline, parseHM y fmtTime", () => {
  assert.equal(localeLine(), "Paillaco, Los Ríos · Chile");
  assert.equal(hoursInline(), "Lunes a viernes 10:00–22:30 · Sábado y domingo 16:30–22:30");
  assert.equal(parseHM("10:00"), 600);
  assert.equal(parseHM("22:30"), 1350);
  assert.equal(fmtTime("10:00"), "10:00 a. m.");
  assert.equal(fmtTime("16:30"), "4:30 p. m.");
  assert.equal(fmtTime("12:00"), "12:00 p. m.");
  assert.equal(fmtTime("00:05"), "12:05 a. m.");
});

test("openStatus: abierto, cierre, cierre nocturno y próxima apertura", () => {
  // miércoles 19:00 en Santiago (UTC-3 en diciembre): 22:00Z
  let st = openStatus(new Date("2026-12-30T22:00:00Z"));
  assert.equal(st.open, true);
  assert.equal(st.closesToday, "22:30");
  assert.equal(statusLabel(st), "Abierto ahora");
  assert.equal(statusDetail(st), "Cierra a las 10:30 p. m.");

  // miércoles 23:30 → mañana jueves abre a las 10:00
  st = openStatus(new Date("2026-12-31T02:30:00Z"));
  assert.equal(st.open, false);
  assert.equal(statusLabel(st), "Cerrado");
  assert.equal(statusDetail(st), "Abre mañana a las 10:00 a. m.");

  // jueves 09:00 → abre hoy
  st = openStatus(new Date("2026-12-31T12:00:00Z"));
  assert.equal(st.open, false);
  assert.equal(statusDetail(st), "Abre hoy a las 10:00 a. m.");

  // viernes 23:30 → mañana sábado abre a las 16:30
  st = openStatus(new Date("2027-01-02T02:30:00Z"));
  assert.equal(st.open, false);
  assert.equal(statusDetail(st), "Abre mañana a las 4:30 p. m.");

  // sábado 15:00 → abre hoy a las 16:30
  st = openStatus(new Date("2027-01-02T18:00:00Z"));
  assert.equal(st.open, false);
  assert.equal(statusDetail(st), "Abre hoy a las 4:30 p. m.");

  // sábado 20:00 → abierto hasta las 22:30
  st = openStatus(new Date("2027-01-02T23:00:00Z"));
  assert.equal(st.open, true);
  assert.equal(st.closesToday, "22:30");
});

test("openStatus respeta la zona horaria del negocio aunque el servidor esté en UTC", () => {
  // 2026-12-30T02:00Z = martes 29, 23:00 en Santiago → cerrado (no abierto por desfase)
  const st = openStatus(new Date("2026-12-30T02:00:00Z"));
  assert.equal(st.open, false);
  // 2026-12-30T03:00Z = miércoles 30, 00:00 en Santiago → cerrado
  assert.equal(openStatus(new Date("2026-12-30T03:00:00Z")).open, false);
});

test("buildOfferCatalog: secciones, ítems con precio CLP, variantes y extras", () => {
  const cat = buildOfferCatalog();
  assert.equal(cat["@type"], "OfferCatalog");
  assert.equal(cat.itemListElement.length, CATS.length);
  const sections = cat.itemListElement;
  const sb = sections.find(s => s.name === "Sushi Burger").hasMenuItem[0];
  assert.equal(sb["@type"], "MenuItem");
  assert.equal(sb.offers.price, 6900);
  assert.equal(sb.offers.priceCurrency, "CLP");
  assert.equal(sb.hasMenuItem.length, 4, "variantes del sushi burger");
  for (const v of sb.hasMenuItem) {
    assert.equal(v["@type"], "MenuItem", "cada variante es un MenuItem");
    assert.equal(v.offers["@type"], "Offer");
    assert.equal(v.offers.priceCurrency, "CLP");
    assert.ok(v.offers.price >= sb.offers.price, "precio de variante = base + recargo");
  }
  assert.equal(sb.hasMenuItem.find(v => v.name === "Pollo mechado").offers.price, 6900);
  assert.equal(sb.hasMenuItem.find(v => v.name === "Camarón").offers.price, 7900);
  assert.equal(sb.hasMenuItem.find(v => v.name === "Salmón ahumado o fresco").offers.price, 8900);
  assert.ok(sb.addOn.some(e => e.name === "Palta" && e.offers.price === 700));
  // El JSON-LD completo incluye el catálogo
  const ld = buildJsonLd();
  assert.equal(ld.hasOfferCatalog["@type"], "OfferCatalog");
  assert.doesNotThrow(() => JSON.stringify(ld));
});

test("buildOrderMessage incluye retiro y forma de pago de SITE", () => {
  const msg = buildOrderMessage({ r1: 1 }, "Ana", "Retiro 20:30");
  assert.match(msg, /Entrega: Retiro en el local/);
  assert.match(msg, /Pago: Efectivo o transferencia/);
  assert.match(msg, /Nombre: Ana/);
  assert.match(msg, /Notas: Retiro 20:30/);
  // SITE sin pickupNote/payment no rompe el mensaje
  const bare = buildOrderMessage({ r1: 1 }, "", "", { ...SITE, pickupNote: "", payment: "" });
  assert.doesNotMatch(bare, /Entrega:|Pago:/);
});

test("vercel.json y serve.mjs aplican CSP y cabeceras de seguridad", async () => {
  const { readFile } = await import("node:fs/promises");
  const v = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  const global = Object.fromEntries(v.headers.find(h => h.source === "/(.*)").headers.map(h => [h.key, h.value]));
  assert.match(global["Content-Security-Policy"], /default-src 'self'/);
  assert.match(global["Content-Security-Policy"], /object-src 'none'/);
  assert.equal(global["X-Content-Type-Options"], "nosniff");
  assert.ok(global["Strict-Transport-Security"].includes("max-age=31536000"));
  assert.ok(v.headers.some(h => h.source === "/terminos.html"));
  assert.ok(v.headers.some(h => h.source === "/privacidad.html"));
  const serve = await readFile(new URL("../scripts/serve.mjs", import.meta.url), "utf8");
  assert.match(serve, /Content-Security-Policy/);
  assert.match(serve, /X-Content-Type-Options/);
  // CSP estricta: sin unsafe-inline; las legales usan legal.js externo
  assert.match(global["Content-Security-Policy"], /script-src 'self';/);
  assert.doesNotMatch(global["Content-Security-Policy"], /unsafe-inline/);
  for (const f of ["terminos.html", "privacidad.html"]) {
    const doc = await readFile(new URL(`../${f}`, import.meta.url), "utf8");
    assert.match(doc, /<script src="legal\.js" defer><\/script>/);
    assert.doesNotMatch(doc, /<script>(?![\s\S]*src=)/, `${f} sin script inline`);
  }
  const legalJs = await readFile(new URL("../legal.js", import.meta.url), "utf8");
  assert.match(legalJs, /data-year/);
  const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  assert.ok(sw.includes('"/legal.js"'), "sw precachea legal.js");
});

test("manifest: id, lang, shortcuts y categorías", async () => {
  const { readFile } = await import("node:fs/promises");
  const mf = JSON.parse(await readFile(new URL("../manifest.webmanifest", import.meta.url), "utf8"));
  assert.equal(mf.id, "/");
  assert.equal(mf.lang, "es-CL");
  assert.ok(Array.isArray(mf.shortcuts) && mf.shortcuts.length === 2);
  assert.deepEqual(mf.shortcuts.map(s => s.name), ["Ver el menú", "Cómo llegar"]);
  assert.ok(mf.categories.includes("food"));
});

test("styles.css: nuevas piezas de la Fase 7", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /\.status\{/);
  assert.match(css, /\.status\[data-open="true"\]/);
  assert.match(css, /\.toast-act\{/);
  assert.match(css, /\.drawer-pickup\{/);
  assert.match(css, /\.drawer-legal\{/);
  assert.match(css, /\.foot-links a\{[^}]*min-height:44px/);
  assert.match(css, /\.legal h2\{/);
  assert.match(css, /\.legal main\{padding:clamp\(36px,6vw,72px\) clamp\(18px,4vw,40px\) 0\}/, "main de legales con padding lateral");
  assert.match(css, /\.legal main a\{/, "enlaces dorados solo dentro de main (no en logo/footer)");
  assert.doesNotMatch(css, /\.legal a\{/, "sin fuga de .legal a al header/footer");
  assert.match(css, /\.legal \.legal-toc\{display:flex/, "TOC en fila de pills");
  assert.match(css, /\.drawer h2:focus/, "foco programático sin anillo");
  assert.doesNotMatch(css, /\.toast\{position:fixed/, "el toast viejo quedó eliminado");
});

test("accesibilidad: región viva del menú dedicada y aria-label coherente con el texto visible", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  // La lista completa del menú ya no es aria-live (evita leer 23 tarjetas)
  assert.match(html, /<div id="menuList"><\/div>/);
  assert.match(html, /<p class="sr" id="menuStatus" role="status"><\/p>/);
  // El nombre accesible del botón del carrito contiene su texto visible (WCAG 2.5.3)
  assert.match(html, /id="openCart"[^>]*aria-label="Mi pedido: 0 productos"[^>]*>Mi pedido/);
  // Aviso con margen cuando está visible la barra de instalación
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /body:has\(\.install-bar:not\(\[hidden\]\)\) \.toast-wrap\{bottom:calc\(184px/);
});

test("applyDelta: tope MAX_QTY y sin negativos", () => {
  assert.equal(MAX_QTY, 99);
  assert.deepEqual(applyDelta({ hr4: 99 }, "hr4", 1), { hr4: 99 }, "no supera 99");
  assert.deepEqual(applyDelta({}, "hr4", 500), { hr4: 99 }, "suma grande se corta en 99");
  assert.deepEqual(applyDelta({ hr4: 2 }, "hr4", -9), {}, "resta grande borra la línea");
});

test("buildOrderMessage usa SITE.greeting y el saludo por defecto es Hola Feinkost", () => {
  assert.equal(SITE.greeting, "Hola Feinkost");
  assert.match(buildOrderMessage({ r1: 1 }), /^Hola Feinkost! Quiero hacer este pedido/);
  const custom = buildOrderMessage({ r1: 1 }, "", "", { ...SITE, greeting: "Buenas" });
  assert.match(custom, /^Buenas! Quiero hacer este pedido/);
  const noGreet = buildOrderMessage({ r1: 1 }, "", "", { ...SITE, greeting: "" });
  assert.match(noGreet, /^Hola! Quiero hacer este pedido/);
});

/* ===== Ronda mapa + flujo de pedido: hora de retiro ===== */
import { normalizePickupTime, pickupTimeLabel, PICKUP_TIME_RE } from "../app.js";

test("normalizePickupTime y pickupTimeLabel del cliente coinciden con el servidor", () => {
  assert.equal(PICKUP_TIME_RE.test("20:30"), true);
  assert.equal(PICKUP_TIME_RE.test("24:00"), false);
  assert.equal(normalizePickupTime("20:30"), "20:30");
  assert.equal(normalizePickupTime("asap"), null);
  assert.equal(normalizePickupTime(""), null);
  assert.equal(normalizePickupTime("cualquier cosa"), null);
  assert.equal(normalizePickupTime(null), null);
  assert.equal(pickupTimeLabel("20:30"), "20:30 h");
  assert.equal(pickupTimeLabel("asap"), null);
  assert.equal(pickupTimeLabel(""), null);
});

test("buildOrderMessage agrega la hora de retiro solo cuando existe (sin romper el formato)", () => {
  const withTime = buildOrderMessage({ r1: 1 }, "Ana", "", SITE, "20:30");
  assert.match(withTime, /\nHora de retiro: 20:30\n/);
  assert.match(withTime, /Total: \$4\.500/);
  assert.match(withTime, /Nombre: Ana/);
  // Sin hora (null, "", "asap" o basura) no aparece la línea
  for (const none of [null, undefined, "", "asap", "25:99"]) {
    const msg = buildOrderMessage({ r1: 1 }, "Ana", "", SITE, none);
    assert.doesNotMatch(msg, /Hora de retiro/, `no debe aparecer con ${JSON.stringify(none)}`);
  }
  // La firma antigua de 4 argumentos sigue funcionando igual
  const old = buildOrderMessage({ r1: 1 }, "Ana", "sin sal", SITE);
  assert.doesNotMatch(old, /Hora de retiro/);
  assert.match(old, /Notas: sin sal/);
});

test("index.html: mapa esquemático con calles reales, pin en la esquina y acciones fuera del SVG", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const art = html.slice(html.indexOf('<div class="map-art">'), html.indexOf('<section id="contacto"'));
  // SVG esquemático (sin iframes ni tiles externos — CSP img-src 'self' data:)
  assert.match(art, /<svg class="map-svg" viewBox="0 0 360 252" preserveAspectRatio="xMidYMid meet"/);
  assert.doesNotMatch(art, /<iframe|tile\.|openstreetmap\.org\/export|maps\.google/);
  // Nombres de calles para orientarse
  for (const name of ["Av. Vicuña Mackenna", "Gabriela Mistral", "Manuel Bulnes", "Manuel Rodríguez",
                      "Los Castaños", "San Ramón", "Los Carrera", "O'Higgins"]) {
    assert.ok(art.includes(name), `el mapa debe nombrar ${name}`);
  }
  // Referencias de orientación y pin
  assert.match(art, /Plaza<\/text>/);
  assert.match(art, /Ruta 5 Sur/);
  assert.match(art, /FEINKOST/);
  assert.match(art, /<circle cx="272\.3" cy="133\.8"/, "pin en la esquina Vicuña Mackenna × Gabriela Mistral");
  // Escala y atribución OSM (ODbL)
  assert.match(art, /100 m/);
  assert.match(art, /OpenStreetMap \(ODbL\)/);
  assert.match(art, /role="img" aria-label="Mapa esquemático/);
  // Los botones de ruta viven en su propia barra, no posicionados sobre el SVG
  assert.match(art, /<div class="map-canvas">[\s\S]*<\/svg>\s*<\/div>\s*<div class="map-actions">/);
  assert.match(art, /class="map-actions"[\s\S]*data-map-link[\s\S]*data-waze-link/);
  assert.equal(html.includes("go-row"), false, "la barra absoluta .go-row quedó reemplazada");
});

test("styles.css: mapa sin superposiciones — SVG fluido y acciones en barra propia", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /\.go-row\{/, ".go-row eliminado");
  assert.doesNotMatch(css, /\.map-art \.go\{position:absolute/, "los botones ya no se superponen al mapa");
  assert.match(css, /\.map-art\{display:flex;flex-direction:column/);
  assert.match(css, /\.map-svg\{display:block;width:100%;height:auto;aspect-ratio:360\/252\}/);
  assert.match(css, /\.map-svg text\{font-family:/);
  assert.match(css, /\.map-actions\{display:flex;gap:10px;flex-wrap:wrap/);
  assert.match(css, /\.map-actions \.go\{[^}]*min-height:48px/);
  assert.match(css, /\.map-actions \.go\.go-waze\{/);
  assert.match(css, /\.map-note\{/);
});

test("index.html + styles.css: drawer con hora de retiro y pasos numerados", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const drawer = html.slice(html.indexOf('<aside class="drawer"'), html.indexOf("</aside>"));
  assert.match(drawer, /name="pickupWhen" value="asap" checked/);
  assert.match(drawer, /name="pickupWhen" value="time"/);
  assert.match(drawer, /<input id="pickupTime" type="time" step="900">/);
  assert.match(drawer, /id="pickupTimeRow" hidden/);
  assert.match(drawer, /class="pickup-hours">Atendemos <span data-site="hoursInline">/);
  for (const n of ["1", "2", "3"]) assert.match(drawer, new RegExp(`class="step-title"><span class="step-n">${n}</span>`));
  assert.match(drawer, /class="send-note"/);
  // Accesibilidad: labels asociados a sus campos
  assert.match(drawer, /<label class="sr" for="nm">Nombre<\/label>/);
  assert.match(drawer, /<label for="pickupTime">Hora de retiro<\/label>/);
  assert.match(drawer, /<label for="nt">Notas para el pedido<\/label>/);
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /\.step-title\{/);
  assert.match(css, /\.pickup-when\{/);
  assert.match(css, /\.pickup-time-row\[hidden\]\{display:none\}/);
  assert.match(css, /\.pickup-hours\{/);
  assert.match(css, /\.send-note\{/);
  assert.match(css, /\.opt\{[^}]*min-height:48px/);
});

test("siteStrings incluye mapHint coherente con SITE (sin duplicar datos en el HTML)", () => {
  const s = siteStrings();
  assert.equal(s.mapHint, "Av. Vicuña Mackenna 829 · esquina con Gabriela Mistral");
  assert.ok(s.mapHint.includes(SITE.number));
});

/* ===== Ronda «sello»: otra identidad, sin nada del sistema ticket ===== */
test("tipografías locales OFL: archivos, @font-face, preload y precache", async () => {
  const { readFile, readdir, stat } = await import("node:fs/promises");
  const files = (await readdir(new URL("../fonts/", import.meta.url))).sort();
  const woff = files.filter(f => f.endsWith(".woff2"));
  assert.deepEqual(woff, [
    "calistoga-latin-400-normal.woff2",
    "hanken-grotesk-latin-wght-italic.woff2",
    "hanken-grotesk-latin-wght-normal.woff2",
    "space-mono-latin-400-normal.woff2",
    "space-mono-latin-700-normal.woff2",
  ]);
  assert.ok(files.includes("OFL.txt"), "licencia OFL junto a las fuentes");
  for (const f of woff) {
    const st = await stat(new URL(`../fonts/${f}`, import.meta.url));
    assert.ok(st.size > 5000, `${f} no vacío`);
  }
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  for (const fam of ["Calistoga", "Hanken Grotesk", "Space Mono"]) {
    assert.ok(css.includes(`font-family:"${fam}"`), `@font-face de ${fam}`);
  }
  assert.match(css, /@font-face\{font-family:"Hanken Grotesk";font-style:italic;font-weight:100 900/);
  for (const f of woff) {
    assert.ok(css.includes(`url("fonts/${f}")`), `styles.css referencia fonts/${f}`);
  }
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /<link rel="preload" href="fonts\/calistoga-latin-400-normal\.woff2" as="font" type="font\/woff2" crossorigin>/);
  assert.match(html, /<link rel="preload" href="fonts\/hanken-grotesk-latin-wght-normal\.woff2" as="font" type="font\/woff2" crossorigin>/);
  const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  for (const f of woff) assert.ok(sw.includes(`/fonts/${f}`), `sw precachea /fonts/${f}`);
  const v = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  const fontHeaders = v.headers.find(h => h.source === "/fonts/(.*)");
  assert.ok(fontHeaders, "vercel.json cachea /fonts/(.*)");
  assert.match(fontHeaders.headers[0].value, /max-age=604800/);
});

test("styles.css: sistema «sello» — papel de arroz, rojo torii, dorado, píldoras y sello giratorio", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  // Sello: aro con texto giratorio y disco dorado con el logo
  assert.match(css, /\.seal-ring\{position:absolute;inset:0;width:100%;height:100%;animation:spin 42s linear infinite\}/);
  assert.match(css, /@keyframes spin\{to\{transform:rotate\(360deg\)\}\}/);
  assert.match(css, /\.seal-disc\{position:absolute;inset:15%;display:grid;place-items:center;border-radius:50%;background:var\(--gold\)/);
  // Etiqueta dorada y titular display sin cursiva
  assert.match(css, /\.tag\{[^}]*border-radius:var\(--r-pill\);background:var\(--gold\);color:var\(--on-gold\)/);
  assert.match(css, /\.hero h1\{[^}]*font-family:var\(--f-display\);font-weight:400/);
  // En claro --red-edge es el rojo torii #c10d10; en noche sube de luz para leerse sobre tinta
  assert.match(css, /\.hero h1 em\{display:block;font-style:normal;color:var\(--red-edge\)\}/);
  // Perfil redondeado coherente: nada de esquinas rectas salvo el enlace de salto
  const allowed = ["var(--r-sm)","var(--r-md)","var(--r-lg)","var(--r-pill)","50%","var(--r-lg) var(--r-lg) 0 0","var(--r-md) var(--r-md) 0 0","0 0 var(--r-sm) 0"];
  for (const m of css.matchAll(/border-radius:\s*([^;}]+)/g)) {
    assert.ok(allowed.includes(m[1].trim()), `radio inesperado: ${m[1]}`);
  }
  // Nada de Inter, vidrio, morados
  assert.doesNotMatch(css, /"Inter"/);
  assert.doesNotMatch(css, /backdrop-filter/);
  assert.doesNotMatch(css, /#7c3aed|#4f46e5|#8b5cf6/);
  // Sin rastros de los sistemas anteriores (washi y ticket)
  for (const gone of ["seigaiha", "noren", "hanko", "enso", "feTurbulence", "#f7f0e2", "#15234a",
                      "#201d18", "#ffcc17", "#f3efe1", "--mustard", "--coal", "repeating-linear-gradient",
                      "repeating-conic-gradient", "Fraunces", "Bricolage", "IBM Plex Mono"]) {
    assert.equal(css.includes(gone), false, `styles.css no conserva «${gone}»`);
  }
  // Bloques: portada clara, banda de datos en tinta, destacado rojo, ubicación en tinta, tarjetas redondeadas
  assert.match(css, /\.hero\{position:relative;overflow:hidden\}/);
  // Los bloques invertidos usan los tokens semánticos (en claro equivalen a tinta/papel; en noche se dan vuelta)
  assert.match(css, /\.band\{background:var\(--block\);color:var\(--on-block\)\}/);
  assert.match(css, /\.feature\{[^}]*background:var\(--red\);color:var\(--on-accent\);border-radius:var\(--r-lg\)/);
  assert.match(css, /\.loc\{[^}]*background:var\(--block\);color:var\(--on-block\);border-radius:var\(--r-lg\) var\(--r-lg\) 0 0\}/);
  assert.match(css, /\.card\{[^}]*background:var\(--paper-2\);border:2px solid var\(--stroke\);border-radius:var\(--r-md\)/);
  assert.match(css, /\.tab\[aria-selected="true"\]\{background:var\(--block\);color:var\(--on-block\)\}/);
  // Enlace de salto y scrollspy
  assert.match(css, /\.skip\{position:absolute;left:-9999px/);
  assert.match(css, /\.skip:focus\{left:0\}/);
  assert.match(css, /\.nav-links a\[aria-current="true"\]\{background:var\(--block\);color:var\(--on-block\)\}/);
});

test("index.html: portada «sello» (enlace de salto, sello giratorio, banda de datos y sin precios a mano)", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  // Enlace de salto y cabecera con logo en aro dorado
  assert.match(html, /<a class="skip" href="#inicio">Saltar al menú<\/a>/);
  assert.match(html, /<span class="brand-logo"><img src="logo\.png" alt="" width="52" height="52"><\/span>/);
  // Portada: etiqueta dorada, titular en dos colores y sello giratorio con el logo
  assert.match(html, /<p class="hero-meta"><span class="tag">N\.º 829<\/span>/);
  assert.match(html, /<h1 id="hero-t">Handrolls, onigiris <em>y sushi burger<\/em><\/h1>/);
  assert.match(html, /<span class="seal">\s*<svg class="seal-ring" viewBox="0 0 300 300" focusable="false">/);
  assert.match(html, /<textPath href="#sealPath" startOffset="0">FEINKOST · FOODTRUCK · PAILLACO · LOS RÍOS · <\/textPath>/);
  assert.match(html, /<span class="seal-disc"><img src="logo\.png" alt="" width="200" height="200"><\/span>/);
  assert.match(html, /<span class="seal-note">Al momento<br>en Paillaco<\/span>/);
  // Banda de datos en tinta con los marcadores data-* de siempre
  assert.match(html, /<div class="band">\s*<div class="wrap band-in">/);
  assert.match(html, /class="fact"[^>]*>[\s\S]*data-site="address"/);
  assert.match(html, /data-site="hoursSummary"/);
  assert.match(html, /class="fact" data-wa-link/);
  // Títulos de sección y teléfono directo
  assert.match(html, /<h2 id="menu-t">La carta<\/h2>/);
  assert.match(html, /<h2 id="map-t">Dónde estamos<\/h2>/);
  assert.match(html, /<h2 id="ct-t">Escríbenos<\/h2>/);
  assert.match(html, /<a class="c c-tel" data-tel-link>/);
  // Destacado: nombre, precio, variantes y foto salen de CATS (data-site), nunca escritos a mano
  assert.match(html, /<h3 data-site="starName">Sushi Burger<\/h3>/);
  assert.match(html, /<div class="price-big" data-site="starPrice">\$6\.900<\/div>/);
  assert.match(html, /<img src="photos\/sushiburger\.webp" alt="Sushi Burger de Feinkost con papas fritas" loading="lazy" width="800" height="871" data-site-src="starImg">/);
  // El menú lo sigue pintando app.js; sin estilos inline; sin rastros del sistema anterior
  assert.match(html, /<div id="menuList"><\/div>/);
  assert.doesNotMatch(html, /style="|<style>/);
  assert.doesNotMatch(html, /class="stripe"|hero-strip|badge-disc|hero-badge|class="idx"|kicker|ticker/);
  // El mapa sigue con su pin en la esquina y acciones fuera del SVG
  assert.match(html, /<circle cx="272\.3" cy="133\.8"/);
  assert.match(html, /<div class="map-actions">/);
});

test("destacado derivado de CATS: starStrings y siteStrings no duplican datos", async () => {
  const { starStrings, starItem, siteStrings: ss } = await import("../app.js");
  const st = starStrings();
  const it = starItem();
  assert.equal(it.id, "sb1", "el destacado es el Sushi Burger");
  assert.equal(st.starName, "Sushi Burger");
  assert.equal(st.starPrice, "$6.900");
  assert.equal(st.starImg, "photos/sushiburger.webp");
  assert.match(st.starDesc, /queso Philadelphia/);
  assert.match(st.starVariants, /Pollo mechado/);
  assert.match(st.starVariants, /Salmón ahumado o fresco/);
  assert.match(st.starExtras, /Cebollín \$500/);
  assert.match(st.starExtras, /Palta \$700/);
  assert.equal(ss().starPrice, st.starPrice, "siteStrings incluye el destacado");
  for (const k of ["starName","starDesc","starPrice","starVariants","starExtras","starImg"]) {
    assert.ok(k in ss(), `siteStrings expone ${k}`);
  }
  // Si el catálogo cambia (BD), el destacado se recalcula solo
  const alt = [{ k: "x", n: "X", items: [{ id: "z1", n: "Z", p: 1234, d: "Zeta", featured: true, img: "ramen.webp" }] }];
  const altSt = starStrings(alt);
  assert.equal(altSt.starName, "Z");
  assert.equal(altSt.starPrice, "$1.234");
});

test("telUrl y enlaces de llamada derivan de SITE", async () => {
  const { telUrl, siteStrings: ss } = await import("../app.js");
  assert.equal(telUrl(), "tel:+56949063435");
  assert.ok(ss().waDisplay.includes("4906"));
});


/* ===== Ronda noche + feedback (31 dic 2026) ===== */

const LUM = hex => {
  const c = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const RATIO = (a, b) => { const [x, y] = [LUM(a), LUM(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

/** Lee los tokens `--x:#hex` de un bloque de styles.css (texto entre llaves). */
const tokensDe = (css, inicio) => {
  const i = css.indexOf(inicio);
  assert.ok(i >= 0, `no se encontró el bloque ${inicio}`);
  const bloque = css.slice(i, css.indexOf("{", i));
  const abre = css.indexOf("{", i);
  let level = 0, fin = abre;
  for (let j = abre; j < css.length; j++) {
    if (css[j] === "{") level++;
    else if (css[j] === "}") { level--; if (level === 0) { fin = j; break; } }
  }
  const out = {};
  for (const m of css.slice(abre, fin).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
};

test("modo noche: tokens oscuros (tinta de fondo, papel de arroz de texto) y contraste AA", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  // Dos formas de activarlo: atributo explícito y preferencia del sistema (sin elección guardada)
  assert.match(css, /:root\[data-theme="dark"\]\{/);
  assert.match(css, /@media \(prefers-color-scheme:dark\)\{\s*:root:not\(\[data-theme="light"\]\)\{/);
  const claro = tokensDe(css, ":root{");
  const noche = tokensDe(css, ':root[data-theme="dark"]{');
  // En claro los tokens semánticos son los de la paleta por defecto (Sakura)
  assert.equal(claro["--ink"], "#2b1a22");
  assert.equal(claro["--paper"], "#fbf1ef");
  assert.equal(claro["--block"], "#2b1a22");
  assert.equal(claro["--on-block"], "#fbf1ef");
  assert.equal(claro["--on-accent"], "#fef6f4");
  assert.equal(claro["--on-gold"], "#2b1a22");
  assert.equal(claro["--field"], "#fefcfb");
  assert.equal(claro["--stroke"], "#2b1a22");
  // En noche el fondo es ciruela profundo y el texto, rosa claro
  assert.equal(noche["--paper"], "#191015");
  assert.equal(noche["--paper-2"], "#241a20");
  assert.equal(noche["--ink"], "#f6e8ee");
  assert.equal(noche["--block"], "#110a0d");
  assert.equal(noche["--field"], "#22171c");
  // El bloque oscuro declara color-scheme:dark (controles nativos acordes)
  assert.match(css, /:root\[data-theme="dark"\]\{[^}]*color-scheme:dark;/);
  assert.match(css, /:root\{[\s\S]*?color-scheme:light;[\s\S]*?\}/, "el tema claro declara color-scheme:light");
  // Las secciones oscuras del tema claro (.band, .loc, .eyebrow…) usan el token, no --ink
  assert.match(css, /\.band\{background:var\(--block\);color:var\(--on-block\)\}/);
  assert.match(css, /\.loc\{[^}]*background:var\(--block\);color:var\(--on-block\)/);
  assert.match(css, /\.tab\[aria-selected="true"\]\{background:var\(--block\);color:var\(--on-block\)\}/);
  assert.match(css, /\.feature\{[^}]*background:var\(--red\);color:var\(--on-accent\)/);
  assert.match(css, /\.btn-gold\{[^}]*background:var\(--gold\);color:var\(--on-gold\)/);
  // Prohibiciones de la identidad: en ambos temas, acento → papel; dorado → tinta; nunca al revés
  assert.equal(noche["--on-accent"], "#fdf1f4");
  assert.equal(noche["--on-gold"], "#2b1a22");
  // El acento de texto/iconos sube a rosa en modo noche para leerse sobre el ciruela
  assert.equal(claro["--red-edge"], "#a41e45");
  assert.equal(noche["--red-edge"], "#f28daf");
  // Contraste WCAG AA de los pares que se ven en modo noche
  const pares = [
    ["ink", "paper", 7], ["ink-2", "paper", 7], ["ink", "paper-2", 7], ["muted", "paper", 4.5], ["muted", "paper-2", 4.5],
    ["faint", "paper", 4.5], ["red-2", "paper", 4.5], ["red-2", "paper-2", 4.5], ["green-text", "paper", 4.5],
    ["on-accent", "red", 4.5], ["on-accent", "green", 4.5], ["on-gold", "gold", 4.5],
    ["red-edge", "paper", 4.5], ["red-edge", "paper-2", 4.5],
    ["on-block", "block", 7], ["gold", "block", 4.5], ["on-block-soft", "block", 4.5],
    ["ink", "field", 7], ["muted", "field", 4.5], ["ink", "field-checked", 7],
    ["focus", "paper", 3], ["gold", "paper", 3], ["ink-2", "paper-2", 4.5],
  ];
  for (const [a, b, min] of pares) {
    const va = noche[`--${a}`], vb = noche[`--${b}`];
    assert.ok(va && vb, `faltan tokens --${a} o --${b} en modo noche`);
    if (/^#([0-9a-f]{6})$/i.test(va) && /^#([0-9a-f]{6})$/i.test(vb)) {
      const r = RATIO(va, vb);
      assert.ok(r >= min, `modo noche: --${a} sobre --${b} debe ser ≥ ${min}:1 (es ${r.toFixed(2)})`);
    }
  }
  // En modo noche no se cuela ningún rgba(29,23,18,…) del tema claro en las reglas base
  // Fuera del :root claro (donde se definen los tokens), las reglas no usan colores fijos:
  // todo pasa por tokens para que el modo noche funcione sin duplicar el CSS.
  const reglas = css.slice(css.indexOf("}", css.indexOf(":root{")), css.indexOf("/* ===== Paletas alternas"));
  assert.equal(reglas.includes("rgba(29,23,18"), false, "las reglas base usan tokens, no rgba fijos");
  assert.equal(reglas.includes("rgba(253,243,227"), false, "las reglas base usan tokens, no papel fijo");
  assert.equal(reglas.includes("background:#fff"), false);
  assert.equal(reglas.includes("#e9dcc7"), false);
  // El selector de tema es un botón de 44px con icono sol/luna
  assert.match(css, /\.theme-toggle\{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;flex:none;border-radius:50%/);
  assert.match(css, /:root\[data-theme="dark"\] \.theme-toggle \.ic-sun\{display:block\}/);
});

test("tema: theme-init.js aplica la preferencia antes del pintado y theme.js la alterna", async () => {
  const { readFile } = await import("node:fs/promises");
  const init = await readFile(new URL("../theme-init.js", import.meta.url), "utf8");
  assert.match(init, /localStorage\.getItem\("feinkost\.theme"\)/);
  assert.match(init, /document\.documentElement\.setAttribute\("data-theme", saved\)/);
  assert.doesNotMatch(init, /innerHTML|eval\(|document\.write/);
  const theme = await readFile(new URL("../theme.js", import.meta.url), "utf8");
  assert.match(theme, /export const THEME_KEY = "feinkost\.theme"/);
  assert.match(theme, /export const THEME_META = \{ light: "#2b1a22", dark: "#191015" \}/);
  assert.match(theme, /export function setupTheme\(\)/);
  assert.match(theme, /includes\('meta\[name="theme-color"\]'\)|meta\[name="theme-color"\]/);
  // Funciones puras: sistema → claro por defecto, elección guardada manda, botón alterna
  const { resolvedTheme, nextTheme, normalizeTheme } = await import("../app.js");
  assert.equal(normalizeTheme("dark"), "dark");
  assert.equal(normalizeTheme("otro"), null);
  assert.equal(resolvedTheme(null, true), "dark");
  assert.equal(resolvedTheme(null, false), "light");
  assert.equal(resolvedTheme("light", true), "light");
  assert.equal(resolvedTheme("dark", false), "dark");
  assert.equal(nextTheme("dark"), "light");
  assert.equal(nextTheme("light"), "dark");
  // Todas las páginas cargan theme-init.js en el <head> (antes del CSS), sin inline
  for (const f of ["index.html", "terminos.html", "privacidad.html", "admin.html"]) {
    const doc = await readFile(new URL(`../${f}`, import.meta.url), "utf8");
    assert.match(doc, /<script src="theme-init\.js"><\/script>\s*<link rel="stylesheet" href="styles\.css">/, `${f}: theme-init antes del CSS`);
    assert.match(doc, /<button class="theme-toggle" type="button" data-theme-toggle aria-label="Cambiar a tema oscuro"/, `${f}: botón de tema`);
    // El theme-color estático por esquema debe coincidir con THEME_META
    // (theme.js lo sobrescribe por JS; si el HTML dice otra cosa hay salto de color)
    assert.match(doc, /<meta name="theme-color" content="#2b1a22">\s*<meta name="theme-color" content="#2b1a22" media="\(prefers-color-scheme: light\)">\s*<meta name="theme-color" content="#191015" media="\(prefers-color-scheme: dark\)">/, `${f}: theme-color por esquema (Sakura)`);
    assert.doesNotMatch(doc, /style="|<style>/, `${f}: sin estilos inline`);
  }
  const adminJs = await readFile(new URL("../admin.js", import.meta.url), "utf8");
  assert.match(adminJs, /import \{ setupTheme \} from "\.\/theme\.js"/);
  const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  assert.ok(sw.includes('"/theme-init.js"') && sw.includes('"/theme.js"'), "sw precachea el tema");
  assert.match(sw, /const VERSION = "v15"/);
});

test("feedback: validación del cliente coherente con el servidor", async () => {
  const { validateFeedback, FEEDBACK_KINDS, FB_LIMITS } = await import("../app.js");
  const { validateFeedback: serverValidate, LIMITS } = await import("../server/validate.js");
  assert.deepEqual(FEEDBACK_KINDS.map(k => k.id), ["suggestion", "praise", "complaint", "other"]);
  assert.equal(FB_LIMITS.maxMessage, LIMITS.maxFeedback);
  assert.equal(FB_LIMITS.maxContact, LIMITS.maxContact);
  const ok = validateFeedback({ kind: "praise", message: "  Muy rico el sushi burger  ", contact: "  @cliente " });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value, { kind: "praise", message: "Muy rico el sushi burger", contact: "@cliente", clientToken: null });
  assert.equal(validateFeedback({ kind: "suggestion", message: "hola" }).value.contact, null);
  assert.equal(validateFeedback({ kind: "suggestion", message: "   " }).error, "empty_message");
  assert.equal(validateFeedback({ kind: "inventado", message: "hola" }).error, "invalid_kind");
  assert.equal(validateFeedback({ kind: "other", message: "x".repeat(601) }).error, "message_too_long");
  assert.equal(validateFeedback({ kind: "other", message: "hola", contact: "y".repeat(81) }).error, "contact_too_long");
  // Mismo veredicto en cliente y servidor para los casos límite
  const casos = [
    { kind: "suggestion", message: "ok" },
    { kind: "other", message: "" },
    { kind: "x", message: "hola" },
    { kind: "praise", message: "x".repeat(600) },
    { kind: "praise", message: "x".repeat(601) },
    { kind: "complaint", message: "hola", contact: "z".repeat(80) },
    { kind: "complaint", message: "hola", contact: "z".repeat(81) },
    { kind: "suggestion", message: "hola", clientToken: "web_1234567890abcdef" },
    { kind: "suggestion", message: "hola", clientToken: "mal token" },
  ];
  for (const c of casos) {
    assert.equal(validateFeedback(c).ok, serverValidate(c).ok, `cliente y servidor coinciden en ${JSON.stringify(c).slice(0, 60)}`);
  }
});

test("index.html: sección de feedback accesible, enlazada desde el menú y el pie", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /<section id="feedback" class="wrap" aria-labelledby="fb-t">/);
  assert.match(html, /<h2 id="fb-t">Danos tu opinión<\/h2>/);
  assert.match(html, /<form class="feedback-form" id="feedbackForm" novalidate>/);
  // Grupos de radio con fieldset/legend y etiquetas visibles
  assert.match(html, /<fieldset class="fb-kinds">\s*<legend>Tipo de mensaje<\/legend>/);
  for (const [val, label] of [["suggestion", "Sugerencia"], ["praise", "Felicitación"], ["complaint", "Reclamo"], ["other", "Otro"]]) {
    assert.match(html, new RegExp(`name="fbKind" value="${val}"[^>]*><span>${label}</span>`));
  }
  // Mensaje con contador, límite y pista; contacto opcional
  assert.match(html, /<label for="fbMsg">Mensaje<\/label>/);
  assert.match(html, /<span class="fb-count" id="fbCount" aria-hidden="true">0\/600<\/span>/);
  assert.match(html, /<textarea id="fbMsg" name="message" rows="5" maxlength="600" required[^>]*aria-describedby="fbHint"><\/textarea>/);
  assert.match(html, /<input id="fbContact" name="contact" maxlength="80"/);
  assert.match(html, /<button class="add fb-send" id="fbSend" type="submit">Enviar opinión<\/button>/);
  // Región viva para el resultado y alternativa por WhatsApp
  assert.match(html, /<p class="fb-status" id="fbStatus" role="status" aria-live="polite"><\/p>/);
  assert.match(html, /id="feedback"[\s\S]*data-wa-link[\s\S]*privacidad\.html/);
  // Enlazada desde la navegación y el pie
  assert.match(html, /<a href="#feedback">Opinión<\/a>/);
  assert.match(html, /<a href="#feedback">Danos tu opinión<\/a>/);
  // Los legales explican el buzón
  const priv = await readFile(new URL("../privacidad.html", import.meta.url), "utf8");
  assert.match(priv, /Buzón de opiniones/);
  assert.match(priv, /feinkost\.theme/);
  assert.match(priv, /Supabase/);
  const term = await readFile(new URL("../terminos.html", import.meta.url), "utf8");
  assert.match(term, /index\.html#feedback/);
  // El panel tiene la bandeja de opiniones
  const admin = await readFile(new URL("../admin.html", import.meta.url), "utf8");
  assert.match(admin, /<section id="inbox" aria-labelledby="inbox-t" data-sec="inbox">/);
  assert.match(admin, /<h2 id="inbox-t">Buzón de opiniones<\/h2>/);
  assert.match(admin, /<div id="feedbackList" aria-live="polite"><\/div>/);
  const adminJs = await readFile(new URL("../admin.js", import.meta.url), "utf8");
  assert.match(adminJs, /\/api\/admin\/feedback\?limit=50/);
  assert.match(adminJs, /Opiniones pendientes/);
});

test("feedback: estilos con targets de 44px y regiones de estado", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /\.fb-kind span\{display:inline-flex;align-items:center;min-height:44px/);
  assert.match(css, /\.fb-kind input:focus-visible \+ span\{outline:3px solid var\(--focus\)/);
  assert.match(css, /\.fb-send\{margin-top:16px;align-self:flex-start;min-height:48px/);
  assert.match(css, /\.fb-status\[data-state="ok"\]\{color:var\(--green-text\)\}/);
  assert.match(css, /\.fb-status\[data-state="error"\]\{color:var\(--red-2\)\}/);
  assert.match(css, /\.fb-kind input:checked \+ span\{background:var\(--block\);color:var\(--on-block\)\}/);
  assert.match(css, /@media \(max-width:900px\)\{\s*\.feedback\{grid-template-columns:1fr\}/);
});

/* ===== Ronda 2: enlaces de salto en todas las páginas y endurecimiento estático ===== */

test("accesibilidad: cada página tiene enlace de salto hacia un <main> enfocable", async () => {
  const { readFile } = await import("node:fs/promises");
  const casos = [
    ["index.html", /<a class="skip" href="#inicio">Saltar al menú<\/a>/, /<main id="inicio" tabindex="-1">/],
    ["terminos.html", /<a class="skip" href="#contenido">Saltar al contenido<\/a>/, /<main class="wrap" id="contenido" tabindex="-1">/],
    ["privacidad.html", /<a class="skip" href="#contenido">Saltar al contenido<\/a>/, /<main class="wrap" id="contenido" tabindex="-1">/],
    ["admin.html", /<a class="skip" href="#contenido">Saltar al contenido<\/a>/, /<main class="wrap" id="contenido" tabindex="-1">/],
  ];
  for (const [file, skip, main] of casos) {
    const doc = await readFile(new URL(`../${file}`, import.meta.url), "utf8");
    assert.match(doc, skip, `${file}: enlace de salto`);
    assert.match(doc, main, `${file}: main enfocable (tabindex=-1)`);
    // El enlace de salto es lo primero dentro de <body> (antes de la cabecera)
    const body = doc.slice(doc.indexOf("<body"));
    const iSkip = body.search(/<a class="skip"/);
    const iHeader = body.indexOf("<header");
    const iProgress = body.indexOf("scroll-progress");
    assert.ok(iSkip >= 0 && iSkip < iHeader && (iProgress < 0 || iSkip < iProgress), `${file}: el salto va antes de la cabecera`);
  }
});

test("robots.txt: admin fuera de los buscadores y sitemap en producción", async () => {
  const { readFile } = await import("node:fs/promises");
  const robots = await readFile(new URL("../robots.txt", import.meta.url), "utf8");
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Disallow: \/admin\.html$/m);
  assert.match(robots, /^Allow: \/$/m);
});

test(".vercelignore: no sube tests, scripts, workflows ni .env; sí package.json (ESM)", async () => {
  const { readFile } = await import("node:fs/promises");
  const vi = await readFile(new URL("../.vercelignore", import.meta.url), "utf8");
  const rules = vi.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("#"));
  for (const r of ["tests/", "scripts/", ".github/", "supabase/", "*.md", ".env", ".env.*"]) {
    assert.ok(rules.includes(r), `.vercelignore debe excluir ${r}`);
  }
  assert.equal(rules.includes("package.json"), false, "package.json debe subirse para conservar type=module en Vercel");
});

test("vercel.json: server/ y api/*.js no se sirven como estáticos (redirects 404, sin routes)", async () => {
  const { readFile } = await import("node:fs/promises");
  const v = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  // `routes` haría que Vercel ignore el bloque `headers` (se perdería la CSP).
  assert.equal("routes" in v, false, "vercel.json no debe usar routes");
  // `rewrites` corren después del filesystem: no pueden tapar un archivo real.
  const rules = v.redirects || [];
  for (const source of ["/server/:path*", "/api/:file(.*\\.js)"]) {
    const r = rules.find(x => x.source === source);
    assert.ok(r, `falta la regla 404 para ${source}`);
    assert.equal(r.statusCode, 404, `${source} debe responder 404`);
  }
  // Las funciones reales de la API no quedan bloqueadas
  for (const real of ["/api/health", "/api/menu", "/api/orders", "/api/admin/orders"]) {
    assert.equal(rules.some(r => new RegExp(`^${real.replace("/", "\\/")}$`).test(r.source)), false,
      `${real} no debe estar bloqueada`);
  }
});

test("vercel.json fija la región de las funciones junto a la BD (gru1 = sa-east-1), una sola", async () => {
  const { readFile } = await import("node:fs/promises");
  const v = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.deepEqual(v.regions, ["gru1"], "las funciones deben correr en São Paulo, junto a Supabase (sa-east-1)");
  // En Hobby solo se permite una región; una lista vacía o dos regiones fallan el deploy
  assert.equal(v.regions.length, 1);
});

test("admin.js renueva la sesión con el refresh_token (rotación) en vez de sacar al usuario", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../admin.js", import.meta.url), "utf8");
  // Usa el refresh_token que ya guardaba (antes se guardaba y nunca se usaba)
  assert.match(src, /grant_type=refresh_token/);
  assert.match(src, /refresh_token: refreshToken/);
  // Guarda la sesión rotada que devuelve Supabase (refresh_token nuevo + expiración)
  assert.match(src, /refresh_token: data\.refresh_token \|\| refreshToken/);
  assert.match(src, /expires_at: Math\.floor\(Date\.now\(\) \/ 1000\) \+ \(data\.expires_in \|\| 3600\)/);
  // Una sola renovación a la vez: loadAll lanza 2 peticiones en paralelo y la
  // rotación activa invalida un refresh_token reutilizado
  assert.match(src, /let refreshing = null/);
  assert.match(src, /if \(refreshing\) return refreshing/);
  // Ante un 401 renueva y reintenta una sola vez; si el refresh falla, logout
  assert.match(src, /if \(!reintento && refreshToken\)/);
  assert.match(src, /return api\(path, opts, true\)/);
  // logout limpia también el refresh_token
  assert.match(src, /function logout\(\) \{\s*token = null;\s*refreshToken = null;/);
  // loadSession acepta una sesión con access_token vencido si aún hay refresh_token
  assert.match(src, /if \(!s \|\| \(!s\.access_token && !s\.refresh_token\)\) return null/);
});

test("serve.mjs bloquea server/ y api/*.js como en producción (paridad)", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../scripts/serve.mjs", import.meta.url), "utf8");
  assert.match(src, /\^\(tests\|scripts\|\\\.github\|node_modules\|server\)/, "isPrivate incluye server/");
  assert.match(src, /\^api\\\/\.\*\\\.js\$/, "isPrivate bloquea api/*.js");
  assert.match(src, /base === "package\.json"[^\n]*return true/, "isPrivate bloquea package.json (en prod es 404)");
  assert.match(src, /base === "vercel\.json"[^\n]*return true/, "isPrivate bloquea vercel.json (en prod es 404)");
});

test("serve.mjs: URI malformada responde 400 y no tumba el proceso; rutas privadas 404", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../scripts/serve.mjs", import.meta.url), "utf8");
  assert.match(src, /catch \{\s*\/\/ URI malformada/, "decodeURIComponent va dentro de try/catch");
  assert.match(src, /const isPrivate = rel => \{/);
  assert.match(src, /if \(isPrivate\(path\)\)/);
  assert.doesNotMatch(src, /message: String\(e && e\.message \|\| e\)/, "no filtra el mensaje interno del error");
  assert.match(src, /console\.error\("\[api\] error en la función:", e\)/);
});

test("app.js escapa los atributos que salen del catálogo (BD) y no arma selectores con datos crudos", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../app.js", import.meta.url), "utf8");
  for (const attr of ["data-card", "data-cat", "data-config", "data-block", "data-toggle", "data-tab"]) {
    assert.doesNotMatch(src, new RegExp(`${attr}="\\$\\{(?!esc\\()`), `${attr} debe ir con esc()`);
  }
  // La foto puede ser un archivo del repo, una URL de Storage o un data: URL:
  // se resuelve con photoUrl() y el atributo se escapa igual
  assert.match(src, /const photo = photoUrl\(m\.img\);/);
  assert.match(src, /<img class="card-img" src="\$\{esc\(photo\)\}"/, "la ruta de la foto se escapa");
  assert.match(src, /export function photoUrl\(img\)\{/);
  assert.match(src, /c\.dataset\.card === id/, "updateCard compara por dataset, sin selector CSS");
  assert.match(src, /el\.dataset\.toggle === k/);
});

/* ===== Seguimiento del pedido: persistencia (order-state.js) ===== */

test("order-state: guarda, lee y caduca el último pedido (24 h)", async () => {
  const os = await import("../order-state.js");
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
  const now = 1_800_000_000_000;
  const order = { id: "3f2b8c1e-9a4d-4f6b-8c2e-1d5a7b9c0e3f", shortCode: "3F2B8C", total: 9000, status: "pending", clientToken: "web_abc" };
  assert.equal(os.writeLastOrder(storage, order, now), true);
  const read = os.readLastOrder(storage, now + 1000);
  assert.equal(read.id, order.id);
  assert.equal(read.shortCode, "3F2B8C");
  assert.equal(os.STORE_LAST_ORDER, "feinkost.order.v1");
  // Justo antes de 24 h sigue; pasada la ventana se descarta y se limpia
  assert.ok(os.readLastOrder(storage, now + os.ORDER_TTL_MS - 1));
  assert.equal(os.readLastOrder(storage, now + os.ORDER_TTL_MS + 1), null);
  assert.equal(storage.getItem(os.STORE_LAST_ORDER), null, "al expirar se borra del almacenamiento");
  assert.equal(os.orderTtlLabel(), "24 h");
});

test("order-state: tolera basura, ids inválidos y storage roto", async () => {
  const os = await import("../order-state.js");
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
  assert.equal(os.readLastOrder(storage), null, "sin nada guardado");
  assert.equal(os.writeLastOrder(storage, { id: "no-es-uuid" }), false, "no guarda ids inválidos");
  assert.equal(os.parseStoredOrder({ id: "3f2b8c1e-9a4d-4f6b-8c2e-1d5a7b9c0e3f" }), null, "sin savedAt no vale");
  assert.equal(os.parseStoredOrder("texto"), null);
  assert.equal(os.parseStoredOrder(null), null);
  mem.set(os.STORE_LAST_ORDER, "{ json roto");
  assert.equal(os.readLastOrder(storage), null);
  assert.equal(storage.getItem(os.STORE_LAST_ORDER), null, "el JSON roto se limpia");
  assert.equal(os.writeLastOrder(null, { id: "3f2b8c1e-9a4d-4f6b-8c2e-1d5a7b9c0e3f" }), false, "sin storage no falla");
  os.clearLastOrder(null); // no lanza
});

test("order-state: ?order=<uuid> en la URL (enlace recuperable) y estados terminales", async () => {
  const os = await import("../order-state.js");
  const uuid = "3f2b8c1e-9a4d-4f6b-8c2e-1d5a7b9c0e3f";
  assert.equal(os.orderIdFromSearch(`?order=${uuid}`), uuid);
  assert.equal(os.orderIdFromSearch(`?foo=1&order=${uuid}`), uuid);
  assert.equal(os.orderIdFromSearch("?order=123"), null);
  assert.equal(os.orderIdFromSearch("?order=<script>"), null);
  assert.equal(os.orderIdFromSearch(""), null);
  assert.equal(os.isTerminalStatus("delivered"), true);
  assert.equal(os.isTerminalStatus("cancelled"), true);
  assert.equal(os.isTerminalStatus("pending"), false);
  assert.equal(os.isTerminalStatus("ready"), false);
});

test("app.js: seguimiento persistente, chip de estado y sondeo en vivo", async () => {
  const { readFile } = await import("node:fs/promises");
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  // Usa el módulo puro de persistencia
  assert.match(app, /from "\.\/order-state\.js"/);
  assert.match(app, /writeLastOrder\(localStorage,/);
  assert.match(app, /readLastOrder\(localStorage\)/);
  assert.match(app, /clearLastOrder\(localStorage\)/);
  // Al registrar el pedido se guarda con su estado
  assert.match(app, /saveLastOrder\(\);\s*\n\s*if \(!isTerminalStatus\(lastOrder\.status\)\) startLiveTracking\(\);/);
  // Vaciar el carrito y cambiar el carrito olvidan el pedido persistido
  assert.match(app, /lastOrder = null;\s*\n\s*clearLastOrder\(localStorage\);/);
  // Sondeo en vivo con tope: no consulta sin pestaña visible ni tras estado terminal
  assert.match(app, /liveTimer = setInterval\(\(\) => \{/);
  assert.match(app, /if \(document\.hidden\) return;/);
  assert.match(app, /if \(isTerminalStatus\(res\.status\)\) stopLiveTracking\(\)/);
  // 404 → se olvida el pedido (no insiste con el chip)
  assert.match(app, /else if \(res\.notFound\)\{/);
  // Chip de estado en el HTML y su pintado
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /<div class="order-chip" id="orderChip" hidden>/);
  assert.match(html, /id="orderChipBtn"/);
  assert.match(html, /id="chipCode"/);
  assert.match(html, /id="chipState"/);
  assert.match(app, /function renderOrderChip\(\)/);
  assert.match(app, /chip\.hidden = !lastOrder \|\| !lastOrder\.shortCode \? true : false|if \(!lastOrder \|\| !lastOrder\.shortCode\)\{/);
  assert.match(app, /\$\("#orderChipBtn"\)\?\.addEventListener\("click", openCart\)/);
  // El drawer redirige el aria-live al chip: el bloque de estado ya no lo anuncia dos veces
  assert.match(html, /<div class="order-status" id="orderStatus" hidden aria-live="polite">/);
  // Al volver a la pestaña se refresca el estado
  assert.match(app, /addEventListener\("visibilitychange", \(\) => \{\s*\n\s*if \(document\.hidden\) return;/);
});

test("sw.js precachea order-state.js y styles.css: chip del pedido", async () => {
  const { readFile } = await import("node:fs/promises");
  const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  assert.ok(sw.includes('"/order-state.js"'), "sw precachea order-state.js");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /\.order-chip\{position:fixed;left:0;right:0;bottom:0;/);
  assert.match(css, /\.order-chip\[hidden\]\{display:none\}/);
  assert.match(css, /\.order-chip button\{[^}]*min-height:44px/);
  assert.match(css, /\.order-chip \.oc-state\[data-os="ready"\]\{background:var\(--green\)/);
  assert.match(css, /\.sticky-order\.show ~ \.order-chip\{bottom:76px\}/);
  assert.match(css, /\.os-note\{/);
});

/* ===== Panel del local: automatización, avisos, comanda, menú y métricas ===== */

test("admin.html: secciones nuevas (auto-actualización, últimos 14 días, menú, comanda) sin inline", async () => {
  const { readFile } = await import("node:fs/promises");
  const doc = await readFile(new URL("../admin.html", import.meta.url), "utf8");
  assert.match(doc, /<span class="admin-live" id="liveState" data-state="off" role="status" aria-live="polite">Auto-actualización: apagada<\/span>/);
  assert.match(doc, /<section id="daily" aria-labelledby="daily-t" data-sec="pedidos">/);
  assert.match(doc, /<div class="admin-daily-bars" id="dailyBars" role="img" aria-label="Ventas por día"><\/div>/);
  assert.match(doc, /<ol class="admin-top" id="topItems"><\/ol>/);
  assert.match(doc, /<section id="menuAdmin" aria-labelledby="menuAdmin-t" data-sec="carta">/);
  assert.match(doc, /<div id="menuList" class="menu-admin" aria-live="polite"><\/div>/);
  assert.match(doc, /<div id="editor" class="ed-list" aria-live="polite"><\/div>/);
  assert.match(doc, /id="menuErr" role="alert" hidden/);
  assert.doesNotMatch(doc, /style="|<style>/, "sigue sin estilos inline (CSP)");
});

test("admin.js: auto-refresco, aviso de pedido nuevo, inactividad y comanda", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../admin.js", import.meta.url), "utf8");
  // Auto-refresco cada 25 s, pausado si la pestaña no es visible o hay carga en curso
  assert.match(src, /const AUTO_MS = 25000;/);
  assert.match(src, /const IDLE_MS = 20 \* 60 \* 1000;/);
  assert.match(src, /autoTimer = setInterval\(\(\) => \{\s*\n\s*if \(document\.hidden\) return;/);
  assert.match(src, /if \(loading\) return;/);
  assert.match(src, /loadAll\(\{ silent: true \}\);/);
  // Aviso de pedidos nuevos: sonido (WebAudio), título parpadeante y notificación
  assert.match(src, /function chime\(\)/);
  assert.match(src, /const Ctx = window\.AudioContext \|\| window\.webkitAudioContext;/);
  assert.match(src, /const ctx = new Ctx\(\);/);
  assert.match(src, /prefers-reduced-motion: reduce/);
  assert.match(src, /document\.title = on \? `\$\{label\} · \$\{TITLE_BASE\}` : TITLE_BASE;/);
  assert.match(src, /new Notification\(/);
  assert.match(src, /function askNotifyOnce\(\)/);
  assert.match(src, /NOTIFY_KEY/);
  // La detección de "nuevo" compara pendientes contra los ya vistos, y solo
  // cuando la lista trae TODOS los recibidos (sin filtro o filtro "pending")
  assert.match(src, /const fresh = \[\.\.\.ids\]\.filter\(id => !seenPending\.has\(id\)\);/);
  assert.match(src, /applyOrders\(orders\.orders \|\| \[\], \{ track: filter === "" \|\| filter === "pending" \}\);/);
  assert.match(src, /admin-new/);
  // Si llega una carga con otra en curso, se encola una sola vez
  assert.match(src, /if \(loading\) \{ reloadQueued = true; return; \}/);
  assert.match(src, /if \(reloadQueued\) \{ reloadQueued = false; loadAll\(\); \}/);
  // Inactividad: cierre a los 20 min con aviso previo y reinicio con actividad
  assert.match(src, /idleTimer = setTimeout\(\(\) => \{/);
  assert.match(src, /logout\(\);\s*\n\s*\}, IDLE_MS\);/);
  assert.match(src, /\["pointerdown", "keydown", "focusin", "scroll"\]\.forEach/);
  // Impresión de comanda
  assert.match(src, /function printComanda\(id\)/);
  assert.match(src, /document\.body\.classList\.add\("printing"\)/);
  assert.match(src, /addEventListener\("afterprint", cleanup\)/);
  assert.match(src, /class="tab admin-act admin-act-print" data-print=/);
  // Menú y métricas
  assert.match(src, /api\("\/api\/admin\/menu"\)/);
  assert.match(src, /function setMenuAvailable\(id, available\)/);
  assert.match(src, /api\("\/api\/admin\/metrics\?daily=14"\)/);
  assert.match(src, /function renderDaily\(d\)/);
  assert.match(src, /admin-day-bar/);
});

test("styles.css: panel imprimible, disponibilidad y barras sin estilos inline", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /@media print\{/);
  assert.match(css, /body\.printing \.admin-order\{display:none !important\}/);
  assert.match(css, /body\.printing \.admin-order\.printing\{display:block !important/);
  assert.match(css, /\.admin-live\{/);
  assert.match(css, /\.admin-live\[data-state="off"\]::before\{background:var\(--faint\)/);
  assert.match(css, /\.admin-order\.admin-new\{border-left-color:var\(--red\)/);
  assert.match(css, /\.menu-admin-row\[data-available="0"\] button\{border-color:var\(--red-2\)/);
  assert.match(css, /\.admin-day-bar\[data-w="100"\]\{--h:100\}/);
  // El bloque de impresión es lo último (después del modo noche) y no usa #fff
  const printIdx = css.indexOf("@media print{");
  assert.ok(printIdx > css.indexOf(':root[data-theme="dark"]{'), "print después de los temas");
  assert.equal(css.slice(printIdx).includes("#fff"), false, "print usa tokens, no #fff");
});

/* ===== «Arma el tuyo»: roll / handroll / sushi con ingredientes a elección ===== */
import {
  isBuild, minPrice, buildCount, buildOk, buildHint, buildCountLabel,
} from "../app.js";

test("«Arma el tuyo»: 3 armados con regla de ingredientes y precios válidos", () => {
  const tal = CATS.find(c => c.k === "tal");
  assert.ok(tal, "existe la categoría tal");
  assert.equal(tal.n, "Arma el tuyo");
  assert.deepEqual(tal.items.map(i => i.id), ["myroll", "myhandroll", "mysushi"]);
  for (const it of tal.items){
    assert.equal(isBuild(it), true, `${it.id} es armable`);
    assert.ok(Number.isInteger(it.build.min) && it.build.min >= 1);
    assert.ok(Number.isInteger(it.build.max) && it.build.max >= it.build.min);
    assert.ok(it.variants.length >= 1, `${it.id} tiene variantes`);
    assert.ok(it.extras.length >= it.build.max, `${it.id} tiene ingredientes suficientes para el máximo`);
    assert.ok(it.extras.every(e => e.id && e.n && e.p >= 0));
    // ids únicos entre ingredientes y variantes del mismo ítem
    assert.equal(new Set(it.extras.map(e => e.id)).size, it.extras.length);
    assert.equal(new Set(it.variants.map(v => v.id)).size, it.variants.length);
  }
  // Un ítem cualquiera del resto del menú no es armable
  assert.equal(isBuild(findItem("r1")), false);
  assert.equal(isBuild(null), false);
});

test("minPrice: base + variante más barata + ingredientes más baratos que el mínimo exige", () => {
  const r = findItem("myroll");
  // 3900 base + 0 (clásico) + 300 + 300 (pepino, lechuga) = 4500
  assert.equal(minPrice(r), 4500);
  const h = findItem("myhandroll");
  // 2900 base + 0 (normal) + 300 + 300 = 3500
  assert.equal(minPrice(h), 3500);
  const s = findItem("mysushi");
  // 5900 base + 0 (pollo mechado) + 300 + 300 = 6500
  assert.equal(minPrice(s), 6500);
  // Los ítems normales devuelven su precio base
  assert.equal(minPrice(findItem("r1")), findItem("r1").p);
});

test("regla de ingredientes: canOrder exige entre min y max (ni menos ni más)", () => {
  const r = findItem("myroll"); // 2–4 ingredientes, variante obligatoria
  assert.equal(canOrder("myroll|clasico|-"), false, "sin ingredientes no se puede pedir");
  assert.equal(canOrder("myroll|clasico|palta"), false, "1 ingrediente < mínimo 2");
  assert.equal(canOrder("myroll|clasico|palta,queso"), true, "2 ingredientes = mínimo");
  assert.equal(canOrder("myroll|clasico|palta,queso,salmon,atun"), true, "4 ingredientes = máximo");
  assert.equal(canOrder("myroll|clasico|palta,queso,salmon,atun,kanikama"), false, "5 ingredientes > máximo 4");
  // Variante obligatoria y válida
  assert.equal(canOrder("myroll|-|palta,queso"), false, "sin variante no se puede pedir");
  assert.equal(canOrder("myroll|inventada|palta,queso"), false, "variante inventada");
  // Ingredientes desconocidos no cuentan ni rompen
  assert.equal(canOrder("myroll|clasico|inventado,queso"), false, "solo 1 ingrediente real");
  assert.equal(canOrder("myroll|clasico|inventado,palta,queso"), true, "2 ingredientes reales");
  // Duplicados en la clave cuentan una sola vez
  assert.equal(canOrder("myroll|clasico|palta,palta"), false, "duplicado no cuenta doble");
  // Handroll: 2–3
  assert.equal(canOrder("myhandroll|normal|palta"), false);
  assert.equal(canOrder("myhandroll|normal|palta,queso"), true);
  assert.equal(canOrder("myhandroll|normal|palta,queso,atun"), true);
  assert.equal(canOrder("myhandroll|normal|palta,queso,atun,kanikama"), false);
  // Sushi: 2–4 y solo ingredientes de su catálogo
  assert.equal(canOrder("mysushi|pollo-mechado|palta,queso"), true);
  assert.equal(canOrder("mysushi|pollo-mechado|salmon,palta"), false, "salmón no está entre los ingredientes del sushi");
  // Un ítem normal conserva su comportamiento
  assert.equal(canOrder("r1"), true);
  assert.equal(canOrder("r1|-|palta,queso"), true, "extras libres sin tope");
});

test("precio y etiqueta de un armado: base + variante + ingredientes (sin '+' en el texto)", () => {
  const k = cartKey("myroll", "frito", ["queso", "salmon"]);
  assert.equal(k, "myroll|frito|queso,salmon");
  const r = findItem("myroll");
  assert.equal(unitPrice(r, "frito", ["queso", "salmon"]), 3900 + 1000 + 500 + 2000);
  assert.equal(lineLabel(k), "Arma tu roll · Frito en panko · Queso Philadelphia, Salmón");
  const line = resolveLine(k);
  assert.equal(line.isBuild, true);
  assert.equal(line.unit, 7400);
  // Un ítem normal mantiene el prefijo "+"
  assert.match(lineLabel(cartKey("sb1", "camaron", ["palta"])), /\+ Palta/);
});

test("buildCount / buildOk / buildHint / buildCountLabel describen el rango", () => {
  const r = findItem("myroll");
  assert.equal(buildCount(r, ["palta", "queso", "inventado"]), 2);
  assert.equal(buildOk(r, ["palta"]), false);
  assert.equal(buildOk(r, ["palta", "queso"]), true);
  assert.equal(buildOk(r, ["palta", "queso", "salmon", "atun", "kanikama"]), false);
  assert.match(buildHint(r, ["palta"]), /Elige 1 ingrediente más \(mínimo 2\)/);
  assert.match(buildHint(r, ["palta", "queso"]), /2 de 4 ingredientes · mínimo 2/);
  assert.match(buildHint(r, ["palta", "queso", "salmon", "atun", "kanikama"]), /Máximo 4 ingredientes/);
  assert.equal(buildHint(findItem("r1"), []), "", "un ítem normal no tiene pista");
  assert.match(buildCountLabel(r.build, 0), /Elige 2 más · mínimo 2, máximo 4/);
  assert.match(buildCountLabel(r.build, 2), /2 de 4 · mínimo 2/);
  assert.match(buildCountLabel(r.build, 4), /4 de 4 · máximo alcanzado/);
});

test("el carrito suma armados repetidos por línea y los totales cuadran", () => {
  const cart = { "myroll|frito|palta,queso,salmon": 2, "myhandroll|normal|atun,kanikama": 1 };
  const t = computeTotals(cart);
  // roll: 3900+1000+700+500+2000 = 8100 ×2 = 16200; handroll: 2900+0+1000+500 = 4400
  assert.equal(t.n, 3);
  assert.equal(t.t, 16200 + 4400);
  const msg = buildOrderMessage(cart);
  assert.match(msg, /2× Arma tu roll · Frito en panko · Palta, Queso Philadelphia, Salmón/);
  assert.match(msg, /1× Arma tu handroll · Normal · Atún, Kanikama/);
  assert.match(msg, /Total: \$20\.600/);
  // Dos armados distintos del mismo ítem son líneas separadas
  const other = { ...cart, "myroll|clasico|pepino,lechuga": 1 };
  assert.equal(computeTotals(other).n, 4);
  assert.equal(computeTotals(other).t, 16200 + 4400 + 4500);
});

/* ===== Publicación de la carta en el cliente: ETag, caché local y revalidación ===== */
import {
  parseMenuCache, menuChanged, catalogEtag,
} from "../app.js";

test("parseMenuCache valida la copia local del menú (y descarta basura)", () => {
  const good = { menu: [{ k: "tal", n: "Arma el tuyo", items: [{ id: "myroll", n: "Arma tu roll", p: 3900 }] }], etag: '"mabc"' };
  const c = parseMenuCache(JSON.stringify(good));
  assert.equal(c.menu.length, 1);
  assert.equal(c.etag, '"mabc"');
  assert.equal(c.menu[0].items[0].id, "myroll");
  // Sin etag: se acepta la carta, etag vacío
  assert.equal(parseMenuCache({ menu: good.menu }).etag, "");
  // Basura y formas inválidas → null
  assert.equal(parseMenuCache(null), null);
  assert.equal(parseMenuCache(""), null);
  assert.equal(parseMenuCache("{no es json"), null);
  assert.equal(parseMenuCache({ menu: [] }), null);
  assert.equal(parseMenuCache({ menu: [{ k: "x" }] }), null, "categoría sin items");
  assert.equal(parseMenuCache({ menu: [{ n: "sin k", items: [{ id: "a" }] }] }), null, "categoría sin k");
  assert.equal(parseMenuCache({ menu: [{ k: "x", items: [] }] }), null, "categoría vacía");
});

test("menuChanged: un ETag nuevo (o ausente) obliga a repintar; el mismo no", () => {
  assert.equal(menuChanged('"ma"', '"ma"'), false);
  assert.equal(menuChanged('"ma"', '"mb"'), true);
  assert.equal(menuChanged("", '"mb"'), true);
  assert.equal(menuChanged('"ma"', ""), true, "sin ETag nuevo no se puede confiar en que sea igual");
});

test("catalogEtag es estable para el mismo catálogo y cambia si hay un precio distinto", () => {
  const a = catalogEtag(CATS);
  const b = catalogEtag(JSON.parse(JSON.stringify(CATS)));
  assert.equal(a, b, "misma carta → mismo ETag");
  assert.match(a, /^"m[0-9a-f]+"$/);
  const tweak = JSON.parse(JSON.stringify(CATS));
  tweak[0].items[0].p += 1;
  assert.notEqual(catalogEtag(tweak), a, "un precio distinto cambia el ETag");
  // también cambia si se quita una categoría
  assert.notEqual(catalogEtag(CATS.slice(1)), a);
});

test("el menú del cliente se pinta desde la caché local y se revalida con If-None-Match", async () => {
  const { readFile } = await import("node:fs/promises");
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  const client = await readFile(new URL("../api-client.js", import.meta.url), "utf8");
  // Caché local con su clave y saneamiento
  assert.match(app, /const STORE_MENU = "feinkost\.menu\.v1"/);
  assert.match(app, /parseMenuCache\(localStorage\.getItem\(STORE_MENU\)\)/);
  assert.match(app, /localStorage\.setItem\(STORE_MENU, JSON\.stringify\(\{ menu: res\.menu, etag: menuEtag \}\)\)/);
  // Revalidación: ETag guardado → If-None-Match → 304 no repinta; cambio sí
  assert.match(app, /getMenu\(\{ etag: menuEtag \}\)/);
  assert.match(app, /if \(res\.notModified\)\{ apiAvailable = true; return; \}/);
  assert.match(app, /const changed = menuChanged\(menuEtag, res\.etag\);/);
  assert.match(app, /if \(changed\)\{\s*\n\s*renderTabs\(\);/);
  // Al volver a la pestaña se revalida la carta (además del estado abierto)
  assert.match(app, /window\.addEventListener\("focus", refreshMenu\)/);
  // El cliente manda If-None-Match y entiende el 304 sin cuerpo
  assert.match(client, /headers: etag \? \{ "If-None-Match": etag \} : \{\}/);
  assert.match(client, /if \(res\.status === 304\) return \{ ok: false, status: 304, data: null, notModified: true \}/);
  assert.match(client, /return \{ \.\.\.r\.data, etag: r\.etag \|\| null \}/);
});

test("admin: bloque de publicación de la carta (HTML, JS y CSS) sin estilos inline", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../admin.html", import.meta.url), "utf8");
  const js = await readFile(new URL("../admin.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(html, /<div class="menu-sync" id="menuSync">/);
  assert.match(html, /id="menuSyncTitle"/);
  assert.match(html, /id="menuSyncMeta"/);
  assert.match(html, /id="menuCheck"/);
  assert.match(html, /id="menuPublish"/);
  assert.doesNotMatch(html, /style="/);
  // Estado + publicación + listeners
  assert.match(js, /async function loadMenuStatus\(\)/);
  assert.match(js, /const st = await api\("\/api\/admin\/menu\?check=1"\)/);
  assert.match(js, /function renderMenuSync\(st\)/);
  assert.match(js, /async function publishMenuNow\(\)/);
  assert.match(js, /body: JSON\.stringify\(\{ action: "sync" \}\)/);
  assert.match(js, /if \(publish\) publish\.disabled = inSync/);
  assert.match(js, /\$\("#menuPublish"\)\?\.addEventListener\("click", \(\) => publishMenuNow\(\)\)/);
  assert.match(js, /\$\("#menuCheck"\)\?\.addEventListener\("click"/);
  // El listado del menú refresca también el estado de la carta
  assert.match(js, /renderMenuAdmin\(res\.items \|\| \[\]\);\s*\n\s*loadMenuStatus\(\);/);
  // Estilos del bloque (tokens, sin colores fijos nuevos)
  assert.match(css, /\.menu-sync\{/);
  assert.match(css, /\.menu-sync\[data-state="drift"\]\{/);
  assert.match(css, /\.menu-sync\[data-state="error"\]\{/);
  const printIdx = css.indexOf("@media print{");
  assert.ok(printIdx > css.indexOf(".menu-sync{"), "el bloque va antes de la impresión");
});

/* ===== Panel: inicio de sesión, pestañas (dashboard) y editor de la carta ===== */

test("admin.html: pestañas del panel y editor de la carta (HTML sin inline, CSP)", async () => {
  const { readFile } = await import("node:fs/promises");
  const doc = await readFile(new URL("../admin.html", import.meta.url), "utf8");
  // Login existente (correo + contraseña) y cierre de sesión
  assert.match(doc, /<section id="panel" hidden>/);
  assert.match(doc, /id="loginForm"/);
  assert.match(doc, /id="email"[^>]*autocomplete="username"/);
  assert.match(doc, /id="pass"[^>]*type="password"/);
  assert.match(doc, /id="logout"[^>]*hidden/);
  // Pestañas del dashboard: Pedidos / Carta / Opiniones
  assert.match(doc, /<nav class="admin-tabs" id="adminTabs" aria-label="Secciones del panel">/);
  for (const sec of ["pedidos", "carta", "inbox"]) {
    assert.match(doc, new RegExp(`<button type="button" class="tab" data-sec="${sec}">`), `pestaña ${sec}`);
  }
  // Cada sección pertenece a una pestaña
  assert.match(doc, /<section id="daily" aria-labelledby="daily-t" data-sec="pedidos">/);
  assert.match(doc, /<section id="menuAdmin" aria-labelledby="menuAdmin-t" data-sec="carta">/);
  assert.match(doc, /<section id="inbox" aria-labelledby="inbox-t" data-sec="inbox">/);
  assert.match(doc, /<div id="orders" aria-live="polite" data-sec="pedidos"><\/div>/);
  // Editor: cabecera, herramientas, estado y lista
  assert.match(doc, /<div class="ed-head">\s*<h3>Editar la carta<\/h3>/);
  assert.match(doc, /<button type="button" class="btn-ghost-sm" id="edReload">Recargar<\/button>/);
  assert.match(doc, /<button type="button" class="btn-ghost-sm" id="edAddCat">\+ Categoría<\/button>/);
  assert.match(doc, /<button type="button" class="add cfg-add" id="edSaveCarta">Guardar carta<\/button>/);
  assert.match(doc, /id="edState" role="status" aria-live="polite"/);
  assert.match(doc, /<div id="editor" class="ed-list" aria-live="polite"><\/div>/);
  // Diálogo del plato: campos de precio, foto, variantes, extras, armado, destacado/disponible
  assert.match(doc, /<dialog class="ed-dialog" id="edDialog" aria-labelledby="edTitle">/);
  for (const id of ["edCat", "edId", "edName", "edDesc", "edPrice", "edPhotoFile", "edPhotoImg", "edPhoto",
                    "edFeatured", "edAvailable", "edBuildOn", "edBuildMin", "edBuildMax",
                    "edVariants", "edExtras", "edAddVariant", "edAddExtra", "edDelete", "edCancel", "edSaveItem"]) {
    assert.ok(doc.includes(`id="${id}"`), `falta #${id} en el diálogo del plato`);
  }
  assert.match(doc, /<input id="edPhotoFile" type="file" accept="image\/webp,image\/png,image\/jpeg">/);
  assert.match(doc, /<input id="edPrice" type="number" min="0" step="1" inputmode="numeric" required>/);
  assert.match(doc, /<label for="edDesc">Descripción e ingredientes<\/label>/);
  // Diálogo de categoría
  assert.match(doc, /<dialog class="ed-dialog ed-dialog-sm" id="edCatDialog" aria-labelledby="edCatTitle">/);
  for (const id of ["edCatName", "edCatKey", "edCatDelete", "edCatCancel", "edCatSave"]) {
    assert.ok(doc.includes(`id="${id}"`), `falta #${id} en el diálogo de categoría`);
  }
  // Sin estilos ni scripts inline; CSP intacta
  assert.doesNotMatch(doc, /style="|<style>/);
  assert.doesNotMatch(doc, /<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/);
});

test("admin.js: pestañas, editor de carta, guardar y subida de fotos (contratos con la API)", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../admin.js", import.meta.url), "utf8");
  // Pestañas: solo se ve la sección activa
  assert.match(src, /let activeSec = "pedidos";/);
  assert.match(src, /function setSection\(sec\)/);
  assert.match(src, /document\.querySelectorAll\("#adminTabs \[data-sec\]"\)/);
  // Los botones de las pestañas no se ocultan al cambiar de sección
  assert.match(src, /if \(el\.closest\("#adminTabs"\)\) return;/);
  assert.match(src, /setupEditorEvents\(\);\s*\n\s*setSection\("pedidos"\);/);
  // Carga y guardado del catálogo editable
  assert.match(src, /const res = await api\("\/api\/admin\/menu\?edit=1"\)/);
  assert.match(src, /body: JSON\.stringify\(\{ action: "save", catalog, \.\.\.\(force \? \{ force: true \} : \{\}\) \}\)/);
  assert.match(src, /if \(e\.code !== "would_shrink"\) throw e;/);
  assert.match(src, /confirm\(`\$\{e\.message \|\| "La carta nueva tiene muchos menos platos/);
  assert.match(src, /err\.code = data\?\.error \|\| null;/);
  assert.match(src, /validateCatalogClient, readImageFile, photoSrc, itemSummary,/);
  assert.match(src, /const check = validateCatalogClient\(catalog\);/);
  assert.match(src, /async function saveCatalog\(\)/);
  assert.match(src, /\$\("#edSaveCarta"\)\?\.addEventListener\("click", \(\) => saveCatalog\(\)\)/);
  assert.match(src, /\$\("#editor"\)\?\.addEventListener\("click", e => \{/);
  // Diálogo del plato: abrir, leer, guardar y eliminar
  assert.match(src, /function openItemDialog\(itemId, catKey\)/);
  assert.match(src, /function readItemDialog\(\)/);
  assert.match(src, /function saveItemFromDialog\(e\)/);
  assert.match(src, /function closeItemDialog\(\)/);
  assert.match(src, /\$\("#edForm"\)\?\.addEventListener\("submit", saveItemFromDialog\)/);
  assert.match(src, /function deleteCatFromDialog\(\)/);
  assert.match(src, /\$\("#edCatForm"\)\?\.addEventListener\("submit", saveCatFromDialog\)/);
  // La clave/id existente no se cambia (rompería pedidos)
  assert.match(src, /\$\("#edId"\)\.readOnly = !!cat;/);
  assert.match(src, /\$\("#edCatKey"\)\.readOnly = !!cat;/);
  // Fotos: el navegador recorta/comprime y se sube como data URL
  assert.match(src, /async function onPhotoPicked\(file\)/);
  assert.match(src, /const \{ dataUrl, width, height \} = await readImageFile\(file\)/);
  assert.match(src, /const res = await api\("\/api\/photo", \{/);
  assert.match(src, /body: JSON\.stringify\(\{ dataUrl \}\)/);
  assert.match(src, /function updatePhotoPreview\(\)/);
  assert.match(src, /\.\/menu-editor\.js";/);
  // Aviso al salir con cambios sin guardar
  assert.match(src, /window\.addEventListener\("beforeunload", e => \{/);
  // El panel arranca en Pedidos y el editor no se carga hasta abrir la pestaña Carta
  assert.match(src, /if \(activeSec === "carta"\) loadEditorOnce\(\);/);
  assert.match(src, /if \(!editorLoaded && !editorLoading\) loadEditor\(\);/);
  // Logout limpia el editor (no queda la carta de la sesión anterior)
  assert.match(src, /catalog = null;\s*\n\s*catalogDirty = false;\s*\n\s*editorLoaded = false;/);
});

test("styles.css: pestañas del panel y editor (tokens, sin #fff, antes de imprimir)", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  for (const sel of [".admin-tabs{", ".admin-tabs .tab[aria-pressed=\"true\"]", ".ed-head{", ".ed-list{",
                     ".ed-cat{", ".ed-cat-head{", ".ed-item{", ".ed-thumb{", ".ed-dialog{", ".ed-photo{",
                     ".ed-opt-row{", ".ed-dialog-foot{", ".ed-danger{"]) {
    assert.ok(css.includes(sel), `falta ${sel}`);
  }
  // Tokens semánticos (nada de colores fijos nuevos) y el bloque va antes de la impresión.
  // Se excluyen los bloques de paletas, que son solo definiciones de tokens.
  const edCss = css.slice(css.indexOf(".admin-tabs{"), css.indexOf("/* ===== Paletas alternas"));
  assert.doesNotMatch(edCss, /#fff|#ffffff|#000\b/i);
  assert.ok(css.indexOf(".ed-danger{") < css.indexOf("@media print{"), "el editor va antes de la impresión");
  assert.match(css, /\.ed-dialog::backdrop\{background:var\(--scrim\)\}/);
  // Diálogo y editor no se imprimen (solo la comanda)
  assert.match(css, /@media print\{[\s\S]*\.admin-tabs,\.menu-sync,\.ed-head,#edState,#edErr,#editor,\.ed-dialog\{display:none !important\}/);
});

test("editor: el módulo cliente expone la lógica pura (sin DOM) y se precachea", async () => {
  const { readFile } = await import("node:fs/promises");
  const sw = await readFile(new URL("../sw.js", import.meta.url), "utf8");
  assert.match(sw, /const VERSION = "v15"/);
  assert.ok(sw.includes('"/menu-editor.js"'), "sw precachea el módulo del editor");
  // El módulo no toca el DOM al importarse (solo define funciones)
  const ed = await import("../menu-editor.js");
  for (const fn of ["slugify", "uniqueId", "validateCatalogClient", "moveItemToCategory", "photoSrc", "itemSummary"]) {
    assert.equal(typeof ed[fn], "function", `menu-editor.js debe exportar ${fn}`);
  }
});

test("app.js: photoUrl resuelve fotos locales, de Supabase Storage y data URLs", async () => {
  const { photoUrl } = await import("../app.js");
  assert.equal(photoUrl("california.webp"), "photos/california.webp");
  assert.equal(photoUrl(" https://lnumczkramhhfsyfphgr.supabase.co/storage/v1/object/public/menu/menu-abc.webp "),
    "https://lnumczkramhhfsyfphgr.supabase.co/storage/v1/object/public/menu/menu-abc.webp");
  assert.equal(photoUrl("data:image/webp;base64,AAAA"), "data:image/webp;base64,AAAA");
  assert.equal(photoUrl(""), "");
  assert.equal(photoUrl(null), "");
  // La tarjeta y el configurador usan photoUrl (no concatenan photos/ a mano)
  const src = await import("node:fs/promises").then(fs => fs.readFile(new URL("../app.js", import.meta.url), "utf8"));
  assert.doesNotMatch(src, /src="photos\/\$\{esc\(m\.img\)\}"/, "ya no se asume la carpeta photos/");
  assert.match(src, /const photo = photoUrl\(m\.img\);/);
  assert.match(src, /\$\{photoUrl\(m\.img\) \? `<img class="cfg-img" src="\$\{esc\(photoUrl\(m\.img\)\)\}"/);
});

/* ===== Acceso visible al panel del local ===== */

test("acceso al panel: enlace discreto en el pie de las páginas públicas", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const file of ["index.html", "terminos.html", "privacidad.html"]) {
    const doc = await readFile(new URL(`../${file}`, import.meta.url), "utf8");
    assert.match(doc, /<a class="foot-admin" href="admin\.html" rel="nofollow">Acceso del equipo<\/a>/,
      `${file}: falta el enlace al panel del local`);
  }
  // Sigue sin aparecer en el menú principal ni en el sitemap
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const nav = html.slice(html.indexOf('<div class="nav-links" id="navLinks">'));
  const navLinks = nav.slice(0, nav.indexOf("</div>"));
  assert.doesNotMatch(navLinks, /admin\.html/, "el panel no va en la navegación principal");
  const sm = await readFile(new URL("../sitemap.xml", import.meta.url), "utf8");
  assert.doesNotMatch(sm, /admin/, "el panel no se indexa en el sitemap");
});

test("acceso al panel: CSS del enlace del pie, con área táctil de 44 px", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /\.foot-admin\{[^}]*min-height:44px/);
  assert.match(css, /\.foot-admin\{[^}]*text-decoration:none/);
  assert.match(css, /\.foot-admin:hover\{/);
  // No se filtra a los enlaces legales ni al revés
  assert.doesNotMatch(css, /\.foot-links \.foot-admin\{/, "estilos independientes");
});

test("acceso al panel: /admin redirige a /admin.html en Vercel y en local", async () => {
  const { readFile } = await import("node:fs/promises");
  const v = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  const r = (v.redirects || []).find(x => x.source === "/admin");
  assert.ok(r, "vercel.json: falta la redirección /admin → /admin.html");
  assert.equal(r.destination, "/admin.html");
  assert.ok([307, 308].includes(r.statusCode || r.status), "redirección permanente");
  // No tapa /admin.html ni las funciones /api/admin/*
  assert.equal((v.redirects || []).some(x => x.source === "/admin.html"), false);
  assert.equal((v.redirects || []).some(x => /^\/api\/admin/.test(x.source)), false);
  // Sigue sin cleanUrls (los enlaces usan .html)
  assert.equal("cleanUrls" in v, false);
  const serve = await readFile(new URL("../scripts/serve.mjs", import.meta.url), "utf8");
  assert.match(serve, /if \(path === "\/admin"\) \{\s*\n\s*res\.writeHead\(308, \{ Location: "\/admin\.html" \}\)/);
});

/* ===== Paletas alternas de color ===== */

const HEX = /^#([0-9a-f]{6})$/i;
const LUMH = hex => {
  const c = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const RATIOH = (a, b) => { const [x, y] = [LUMH(a), LUMH(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test("paletas alternas: 5 bloques CSS con día, noche (atributo) y noche (sistema)", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  const { PALETTES, DEFAULT_PALETTE } = await import("../theme.js");
  assert.equal(DEFAULT_PALETTE, "sakura", "la paleta por defecto es Sakura");
  const ids = PALETTES.filter(p => p.id !== DEFAULT_PALETTE).map(p => p.id);
  assert.deepEqual(ids, ["sello", "indigo", "matcha", "cobre", "oceano"]);
  for (const id of ids) {
    assert.match(css, new RegExp(`:root\\[data-palette="${id}"\\]\\{[^}]*--paper:#[0-9a-f]{6}`), `${id}: bloque de día`);
    assert.match(css, new RegExp(`:root\\[data-palette="${id}"\\]\\[data-theme="dark"\\]\\{[^}]*color-scheme:dark;`), `${id}: bloque de noche`);
    assert.match(css, new RegExp(`@media \\(prefers-color-scheme:dark\\)\\{\\s*:root\\[data-palette="${id}"\\]:not\\(\\[data-theme="light"\\]\\)\\{`), `${id}: noche del sistema`);
    // Una paleta no duplica componentes: solo tokens
    const i = css.indexOf(`:root[data-palette="${id}"]{`);
    const bloque = css.slice(i, css.indexOf("}", i));
    for (const m of bloque.matchAll(/(^|\s)([a-z-]+)\s*:/g)) {
      assert.ok(m[2].startsWith("--") || m[2] === "color-scheme", `${id}: solo tokens (encontrado ${m[2]})`);
    }
  }
  // Sakura es el valor por defecto de :root (sin atributo); «sello» recupera la identidad original
  assert.match(css, /:root\{[\s\S]{0,400}?--ink:#2b1a22; --ink-2:#48313c; --paper:#fbf1ef;/);
  assert.match(css, /:root\[data-palette="sello"\]\{[^}]*--paper:#fdf3e3/);
  assert.equal(css.includes(':root[data-palette="sakura"]'), false, "Sakura no necesita bloque propio: es :root");
});

test("paletas alternas: contraste WCAG AA en día y en noche", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  const { PALETTES, DEFAULT_PALETTE } = await import("../theme.js");
  const ids = PALETTES.filter(p => p.id !== DEFAULT_PALETTE).map(p => p.id);
  // Lee el bloque de tokens de una paleta concreta (día o noche)
  const tokensPal = (id, noche) => {
    const ini = noche
      ? `:root[data-palette="${id}"][data-theme="dark"]{`
      : `:root[data-palette="${id}"]{`;
    const i = css.indexOf(ini);
    assert.ok(i >= 0, `falta ${ini}`);
    const fin = css.indexOf("}", i);
    const out = {};
    for (const m of css.slice(i, fin).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
    return out;
  };
  const pares = [
    ["--ink", "--paper", 7], ["--ink-2", "--paper", 7], ["--ink", "--paper-2", 7],
    ["--muted", "--paper", 4.5], ["--muted", "--paper-2", 4.5],
    ["--red-2", "--paper", 4.5], ["--red-2", "--paper-2", 4.5], ["--green-text", "--paper", 4.5],
    ["--on-accent", "--red", 4.5], ["--on-accent", "--green", 4.5], ["--on-gold", "--gold", 4.5],
    ["--red-edge", "--paper", 4.5], ["--red-edge", "--paper-2", 4.5],
    ["--on-block", "--block", 7], ["--gold", "--block", 4.5], ["--on-block-soft", "--block", 4.5],
    ["--ink", "--field", 7], ["--muted", "--field", 4.5], ["--ink", "--field-checked", 7],
    ["--red-2", "--gold", 4.5],
  ];
  const paresNoche = pares.concat([
    ["--faint", "--paper", 4.5], ["--focus", "--paper", 3], ["--gold", "--paper", 3], ["--ink-2", "--paper-2", 4.5],
  ]);
  // --on-block-soft es rgba(...) en los bloques oscuros: se compara con --on-block
  const soft = v => (v && v.startsWith("rgba(") ? "#" + v.match(/\d+/g).slice(0, 3).map(n => (+n).toString(16).padStart(2, "0")).join("") : v);
  for (const id of ids) {
    for (const [noche, lista] of [[false, pares], [true, paresNoche.filter(p => !(p[0] === "--red-2" && p[1] === "--gold"))]]) {
      const t = tokensPal(id, noche);
      for (const [a, b, min] of lista) {
        const va = a === "--on-block-soft" ? soft(t[a]) : t[a];
        assert.ok(HEX.test(va || "") && HEX.test(t[b] || ""), `${id}/${noche ? "noche" : "día"}: faltan ${a} o ${b}`);
        const r = RATIOH(va, t[b]);
        assert.ok(r >= min, `${id}/${noche ? "noche" : "día"}: ${a} sobre ${b} = ${r.toFixed(2)} (< ${min})`);
      }
    }
  }
});

test("paletas alternas: theme.js las expone y theme-init.js las aplica antes del pintado", async () => {
  const { readFile } = await import("node:fs/promises");
  const theme = await readFile(new URL("../theme.js", import.meta.url), "utf8");
  assert.match(theme, /export const PALETTE_KEY = "feinkost\.palette"/);
  assert.match(theme, /export const PALETTES = \[/);
  assert.match(theme, /export const normalizePalette = /);
  assert.match(theme, /export function applyPalette\(/);
  assert.match(theme, /root\.setAttribute\("data-palette", p\)/);
  assert.match(theme, /root\.removeAttribute\("data-palette"\)/);
  assert.match(theme, /id="paletteSel"/);
  // Funciones puras reexportadas por app.js
  const { normalizePalette, PALETTES, PALETTE_META } = await import("../app.js");
  assert.equal(normalizePalette("indigo"), "indigo");
  assert.equal(normalizePalette("sello"), "sello");
  assert.equal(normalizePalette("sakura"), "sakura");
  assert.equal(normalizePalette("morado"), null);
  for (const p of PALETTES) assert.ok(HEX.test(PALETTE_META[p.id].light) && HEX.test(PALETTE_META[p.id].dark), `theme-color de ${p.id}`);
  // theme-init.js aplica la paleta guardada (externo, sin inline)
  const init = await readFile(new URL("../theme-init.js", import.meta.url), "utf8");
  assert.match(init, /localStorage\.getItem\("feinkost\.palette"\)/);
  assert.match(init, /document\.documentElement\.setAttribute\("data-palette", pal\)/);
  assert.doesNotMatch(init, /innerHTML|eval\(|document\.write/);
});

test("paletas alternas: selector en el panel del local y sin estilos inline", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../admin.html", import.meta.url), "utf8");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(html, /<label class="palette-pick" for="paletteSel">/);
  assert.match(html, /<select id="paletteSel" name="paletteSel"/);
  for (const id of ["sello", "indigo", "matcha", "sakura", "cobre", "oceano"]) {
    assert.match(html, new RegExp(`<option value="${id}">`), `opción ${id}`);
  }
  assert.doesNotMatch(html, /style="|<style>/);
  // Etiqueta accesible: el texto visible dice «Paleta»
  assert.match(html, /<label class="palette-pick" for="paletteSel"><span>Paleta<\/span>/);
  // Control con área táctil de 44 px y tokens (no colores fijos)
  assert.match(css, /\.palette-pick select\{[^}]*min-height:44px/);
  assert.match(css, /\.palette-pick select\{[^}]*background:var\(--field\);color:var\(--ink\)/);
});
