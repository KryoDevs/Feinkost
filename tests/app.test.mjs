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
