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
  const cart = { r1: 2, sb1: 1 };
  const msg = buildOrderMessage(cart, "Juan", "Sin cebolla");
  assert.match(msg, /Hola Feinkost! Quiero hacer este pedido/);
  assert.match(msg, /- 2× California Rolls \(\$9\.000\)/);
  assert.match(msg, /- 1× Sushi Burger pollo mechado o apanado \(\$6\.900\)/);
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
