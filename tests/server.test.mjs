/**
 * Tests del backend (sin red): validación de pedidos, recálculo de precios,
 * reglas de seguridad y helpers de autenticación.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateOrder, parseLineKey, buildCatalog, findInCatalog, isUuid, LIMITS } from "../server/validate.js";
import { timingSafeEqual } from "../server/admin.js";
import { CATS, ALL } from "../app.js";

const body = over => ({ items: [{ key: "r1", qty: 1 }], ...over });

test("validateOrder acepta un pedido simple y calcula el total", () => {
  const r = validateOrder(body(), CATS);
  assert.equal(r.ok, true);
  assert.equal(r.order.total, 4500);
  assert.equal(r.order.lines.length, 1);
  assert.equal(r.order.lines[0].label, "California Rolls");
});

test("validateOrder recalcula variantes y extras (ignora precios del cliente)", () => {
  const r = validateOrder({
    items: [
      { key: "sb1|camaron|cebollin,palta", qty: 2, price: 1 }, // precio falso del cliente
      { key: "pp1|grande|salsa-blanca", qty: 1 },
    ],
  }, CATS);
  assert.equal(r.ok, true);
  // sb1 camaron(+1000) cebollin(+500) palta(+700) = 9100 × 2 = 18200
  // pp1 grande(+2000) salsa-blanca(+1500) = 6500
  assert.equal(r.order.total, 18200 + 6500);
  const sb = r.order.lines.find(l => l.itemId === "sb1");
  assert.equal(sb.unitPrice, 9100);
  assert.equal(sb.label, "Sushi Burger · Camarón · + Cebollín, Palta");
  assert.equal(sb.variantName, "Camarón");
  assert.deepEqual(sb.extras.map(e => e.id).sort(), ["cebollin", "palta"]);
});

test("validateOrder rechaza pedidos inválidos con códigos claros", () => {
  const cases = [
    [{}, "no_items"],
    [{ items: [] }, "no_items"],
    [{ items: "x" }, "no_items"],
    [{ items: [{ key: "r1", qty: 0 }] }, "invalid_qty"],
    [{ items: [{ key: "r1", qty: -3 }] }, "invalid_qty"],
    [{ items: [{ key: "r1", qty: 1.5 }] }, "invalid_qty"],
    [{ items: [{ key: "r1", qty: 100 }] }, "invalid_qty"],
    [{ items: [{ key: "no-existe", qty: 1 }] }, "invalid_item"],
    [{ items: [{ key: "../../etc", qty: 1 }] }, "invalid_item"],
    [{ items: [{ key: "r1", qty: 1 }, { key: "sb1", qty: 1 }] }, "variant_required"],
    [{ items: [{ key: "sb1|inventada|-", qty: 1 }] }, "variant_required"],
    [{ items: [{ key: "r1|pollo-mechado|-", qty: 1 }] }, "invalid_variant"],
    [{ items: [{ key: "sb1|camaron|hack", qty: 1 }] }, "invalid_extra"],
    [{ items: [{ key: "r1", qty: 1 }], name: "x".repeat(LIMITS.maxName + 1) }, "name_too_long"],
    [{ items: [{ key: "r1", qty: 1 }], notes: "x".repeat(LIMITS.maxNotes + 1) }, "notes_too_long"],
    [{ items: [{ key: "r1", qty: 1 }], clientToken: "xx" }, "invalid_token"],
  ];
  for (const [b, code] of cases) {
    const r = validateOrder(b, CATS);
    assert.equal(r.ok, false, JSON.stringify(b).slice(0, 60));
    assert.equal(r.error, code, JSON.stringify(b).slice(0, 60));
    assert.ok(r.message && r.message.length > 3, "mensaje legible");
  }
});

test("validateOrder rechaza ítems agotados", () => {
  const cats = [{ k: "x", n: "X", items: [{ id: "ag", n: "Agotado", p: 1000, available: false }] }];
  const r = validateOrder({ items: [{ key: "ag", qty: 1 }] }, cats);
  assert.equal(r.ok, false);
  assert.equal(r.error, "unavailable");
});

test("validateOrder fusiona líneas duplicadas y respeta el tope de cantidad", () => {
  const r = validateOrder({ items: [{ key: "r1", qty: 2 }, { key: "r1", qty: 3 }] }, CATS);
  assert.equal(r.ok, true);
  assert.equal(r.order.lines.length, 1);
  assert.equal(r.order.lines[0].qty, 5);
  assert.equal(r.order.total, 5 * 4500);
  const tooMuch = validateOrder({ items: [{ key: "r1", qty: 60 }, { key: "r1", qty: 60 }] }, CATS);
  assert.equal(tooMuch.ok, false);
  assert.equal(tooMuch.error, "invalid_qty");
});

test("validateOrder: total manipulado por el cliente no se usa NUNCA", () => {
  const r = validateOrder({ items: [{ key: "r1", qty: 1, subtotal: 0 }], total: 0, price: 0 }, CATS);
  assert.equal(r.ok, true);
  assert.equal(r.order.total, 4500);
});

test("parseLineKey y findInCatalog", () => {
  assert.deepEqual(parseLineKey("r1"), { id: "r1", variant: null, extras: [] });
  assert.deepEqual(parseLineKey("sb1|camaron|palta,cebollin"), { id: "sb1", variant: "camaron", extras: ["palta", "cebollin"] });
  assert.equal(parseLineKey("a|b|c|d"), null);
  assert.equal(parseLineKey(""), null);
  assert.equal(parseLineKey(null), null);
  assert.equal(parseLineKey("<script>"), null);
  assert.equal(findInCatalog(CATS, "sb1").cat.k, "sb");
  assert.equal(findInCatalog(CATS, "nope"), null);
});

test("buildCatalog reconstruye el catálogo desde filas de la BD", () => {
  const cats = buildCatalog({
    categories: [{ key: "rolls", name: "Rolls", position: 0 }, { key: "vacia", name: "Vacía", position: 1 }],
    items: [
      { id: "r1", category_key: "rolls", name: "California", price: 4500, description: "d", img: "california.webp", featured: true, available: true, position: 0 },
      { id: "sb1", category_key: "rolls", name: "Sushi Burger", price: 6900, description: "d", img: null, featured: false, available: true, position: 1 },
    ],
    options: [
      { id: "camaron", item_id: "sb1", kind: "variant", name: "Camarón", price: 1000, position: 0 },
      { id: "palta", item_id: "sb1", kind: "extra", name: "Palta", price: 700, position: 0 },
    ],
  });
  assert.equal(cats.length, 1, "categorías vacías se omiten");
  const [rolls] = cats;
  assert.equal(rolls.k, "rolls");
  assert.equal(rolls.items.length, 2);
  assert.equal(rolls.items[0].featured, true);
  assert.equal(rolls.items[0].img, "california.webp");
  assert.equal(rolls.items[1].variants[0].id, "camaron");
  assert.equal(rolls.items[1].extras[0].p, 700);
  // El catálogo reconstruido sirve para validar pedidos igual que el de app.js
  const r = validateOrder({ items: [{ key: "sb1|camaron|palta", qty: 1 }] }, cats);
  assert.equal(r.ok, true);
  assert.equal(r.order.total, 6900 + 1000 + 700);
});

test("isUuid acepta v4 y rechaza basura", () => {
  assert.equal(isUuid("3f2b8c1e-9a4d-4f6b-8c2e-1d5a7b9c0e3f"), true);
  assert.equal(isUuid("not-a-uuid"), false);
  assert.equal(isUuid(""), false);
  assert.equal(isUuid(null), false);
  assert.equal(isUuid("3f2b8c1e-9a4d-4f6b-8c2e-1d5a7b9c0e3f; drop table orders"), false);
});

test("timingSafeEqual compara sin romper por longitud", () => {
  assert.equal(timingSafeEqual("abc123", "abc123"), true);
  assert.equal(timingSafeEqual("abc123", "abc124"), false);
  assert.equal(timingSafeEqual("abc", "abcdef"), false);
  assert.equal(timingSafeEqual("", ""), true);
});

test("todos los ítems de ALL se pueden validar contra el catálogo (smoke de coherencia)", () => {
  for (const it of ALL) {
    const hasVariant = !!(it.variants && it.variants.length);
    const v = hasVariant ? it.variants[0] : null;
    // Los armados «a tu gusto» exigen ingredientes: se eligen los primeros `min`
    const ing = it.build ? it.extras.slice(0, it.build.min) : [];
    const parts = [it.id, v ? v.id : "-", ing.length ? ing.map(e => e.id).join(",") : "-"];
    const key = parts.join("|");
    const r = validateOrder({ items: [{ key, qty: 1 }] }, CATS);
    assert.equal(r.ok, true, `falla ${key}: ${r.message}`);
    const expect = it.p + (v?.p || 0) + ing.reduce((a, e) => a + (e.p || 0), 0);
    assert.equal(r.order.total, expect, `total de ${key}`);
  }
});

/* ===== Hora de retiro del pedido (pickupTime) ===== */
import { normalizePickupTime } from "../server/validate.js";

test("normalizePickupTime: HH:MM válida, 'asap'/vacío → null, basura → null", () => {
  assert.equal(normalizePickupTime("20:30"), "20:30");
  assert.equal(normalizePickupTime("00:00"), "00:00");
  assert.equal(normalizePickupTime("23:59"), "23:59");
  assert.equal(normalizePickupTime(" 09:05 "), "09:05");
  assert.equal(normalizePickupTime("asap"), null);
  assert.equal(normalizePickupTime(""), null);
  assert.equal(normalizePickupTime(null), null);
  assert.equal(normalizePickupTime(undefined), null);
  for (const bad of ["24:00", "9:05", "20:60", "20:3", "tarde", "20:30:00", 2030, "20h30"]) {
    assert.equal(normalizePickupTime(bad), null, `${bad} debe ser inválida`);
  }
});

test("validateOrder acepta pickupTime válido, lo normaliza y rechaza horas inválidas", () => {
  const ok = validateOrder(body({ pickupTime: "20:30" }), CATS);
  assert.equal(ok.ok, true);
  assert.equal(ok.order.pickupTime, "20:30");
  // "asap" y vacío equivalen a "sin hora"
  assert.equal(validateOrder(body({ pickupTime: "asap" }), CATS).order.pickupTime, null);
  assert.equal(validateOrder(body({ pickupTime: "" }), CATS).order.pickupTime, null);
  assert.equal(validateOrder(body(), CATS).order.pickupTime, null);
  for (const bad of ["24:00", "9:05", "25:61", "a las 8", "20:30 hrs", 2030, "20:30:00"]) {
    const r = validateOrder(body({ pickupTime: bad }), CATS);
    assert.equal(r.ok, false, `${bad} debe rechazarse`);
    assert.equal(r.error, "invalid_pickup_time");
    assert.ok(r.message.length > 5);
  }
});

/* ===== validateFeedback (buzón de opiniones) ===== */
test("validateFeedback normaliza, recorta y aplica los límites", async () => {
  const { validateFeedback, FEEDBACK_KINDS } = await import("../server/validate.js");
  assert.deepEqual(FEEDBACK_KINDS, ["suggestion", "praise", "complaint", "other"]);
  assert.equal(LIMITS.maxFeedback, 600);
  assert.equal(LIMITS.maxContact, 80);
  const ok = validateFeedback({ kind: "praise", message: "  Excelente atención  ", contact: "  @cliente  " });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.feedback, { kind: "praise", message: "Excelente atención", contact: "@cliente", clientToken: null });
  // El tipo por defecto es «suggestion» y el contacto vacío queda en null
  const def = validateFeedback({ message: "Sugerencia" });
  assert.equal(def.feedback.kind, "suggestion");
  assert.equal(def.feedback.contact, null);
  assert.equal(validateFeedback({ message: "hola", contact: "   " }).feedback.contact, null);
  // Largos exactos: 600 y 80 pasan; uno más no
  assert.equal(validateFeedback({ message: "x".repeat(600) }).ok, true);
  assert.equal(validateFeedback({ message: "x".repeat(601) }).error, "message_too_long");
  assert.equal(validateFeedback({ message: "hola", contact: "y".repeat(80) }).ok, true);
  assert.equal(validateFeedback({ message: "hola", contact: "y".repeat(81) }).error, "contact_too_long");
  // Token de idempotencia con la misma regla que los pedidos
  assert.equal(validateFeedback({ message: "hola", clientToken: "web_1234567890abcdef" }).feedback.clientToken, "web_1234567890abcdef");
  assert.equal(validateFeedback({ message: "hola", clientToken: "mal token" }).error, "invalid_token");
});

test("validateFeedback rechaza cuerpos y campos inválidos con códigos estables", async () => {
  const { validateFeedback } = await import("../server/validate.js");
  assert.equal(validateFeedback(null).error, "invalid_body");
  assert.equal(validateFeedback([]).error, "invalid_body");
  assert.equal(validateFeedback("hola").error, "invalid_body");
  assert.equal(validateFeedback({}).error, "empty_message");
  assert.equal(validateFeedback({ message: "   " }).error, "empty_message");
  assert.equal(validateFeedback({ message: 123 }).error, "invalid_body");
  assert.equal(validateFeedback({ message: "hola", contact: 42 }).error, "invalid_contact");
  assert.equal(validateFeedback({ kind: "inventado", message: "hola" }).error, "invalid_kind");
  assert.equal(validateFeedback({ kind: "SUGGESTION", message: "hola" }).error, "invalid_kind");
  for (const bad of [{}, { kind: "x", message: "hola" }, { message: "hola", contact: 7 }]) {
    const r = validateFeedback(bad);
    assert.equal(r.ok, false);
    assert.ok(r.message.length > 5, "mensaje legible para el usuario");
  }
});

/* ===== Endurecimiento (ronda 2 de seguridad) ===== */

test("validateOrder rechaza cantidades que no son enteros reales (true, [1], \"01\", \"1.5\")", () => {
  for (const qty of [true, [1], "01", "1.5", "1e2", " 1", null, undefined, "x"]) {
    const r = validateOrder({ items: [{ key: "r1", qty }] }, CATS);
    assert.equal(r.ok, false, `qty=${JSON.stringify(qty)} debe rechazarse`);
    assert.equal(r.error, "invalid_qty", `qty=${JSON.stringify(qty)}`);
  }
  // La cadena decimal canónica sí se acepta (formularios que mandan texto)
  assert.equal(validateOrder({ items: [{ key: "r1", qty: "3" }] }, CATS).order.total, 3 * 4500);
  assert.equal(validateOrder({ items: [{ key: "r1", qty: 2 }] }, CATS).order.total, 2 * 4500);
});

test("validateOrder limpia caracteres de control en nombre, notas y campos nuevos", async () => {
  const { cleanText } = await import("../server/validate.js");
  assert.equal(cleanText("  Ana\u0000\u0007  "), "Ana");
  assert.equal(cleanText("a\tb\nc"), "a\tb\nc", "tabulador y salto de línea se conservan");
  const r = validateOrder({
    items: [{ key: "r1", qty: 1 }],
    name: "Pía\u001B[31m",
    notes: "sin palta\u0000",
    pickupNote: "Retiro\u0007",
    paymentMethod: "Efectivo\u0001",
  }, CATS);
  assert.equal(r.ok, true);
  assert.equal(r.order.name, "Pía[31m");
  assert.equal(r.order.notes, "sin palta");
  assert.equal(r.order.pickupNote, "Retiro");
  assert.equal(r.order.paymentMethod, "Efectivo");
  // Tipos inválidos en los campos nuevos → invalid_body (antes se pasaban crudos)
  for (const bad of [{ pickupNote: 42 }, { paymentMethod: { a: 1 } }]) {
    assert.equal(validateOrder(body(bad), CATS).error, "invalid_body", JSON.stringify(bad));
  }
});

test("validateFeedback limpia caracteres de control sin alterar tabulador ni saltos", async () => {
  const { validateFeedback } = await import("../server/validate.js");
  const r = validateFeedback({ message: "Hola\u0000\u0008 mundo\u001F", contact: "@ana\u0007" });
  assert.equal(r.ok, true);
  assert.equal(r.feedback.message, "Hola mundo");
  assert.equal(r.feedback.contact, "@ana");
});

test("clientIp confía en las cabeceras de Vercel y toma el último salto de X-Forwarded-For", async () => {
  const { clientIp } = await import("../server/ratelimit.js");
  const h = obj => new Headers(obj);
  // x-vercel-forwarded-for manda sobre todo lo demás (no la escribe el cliente)
  assert.equal(clientIp(h({ "x-vercel-forwarded-for": "203.0.113.9, 10.0.0.1", "x-forwarded-for": "1.2.3.4" })), "203.0.113.9");
  assert.equal(clientIp(h({ "x-real-ip": "198.51.100.5", "x-forwarded-for": "1.2.3.4" })), "198.51.100.5");
  // Sin cabeceras de Vercel: el ÚLTIMO valor de X-Forwarded-For (el que vio el proxy más cercano)
  assert.equal(clientIp(h({ "x-forwarded-for": "1.2.3.4, 203.0.113.7" })), "203.0.113.7");
  assert.equal(clientIp(h({})), "unknown");
  assert.equal(clientIp(null), "unknown");
});

test("readJson acota el cuerpo antes de parsear (tamaño declarado y real)", async () => {
  const { readJson } = await import("../server/http.js");
  const req = (body, headers = {}) => new Request("https://x.test/", { method: "POST", body, headers });
  assert.deepEqual(await readJson(req("{}")), { value: {} });
  assert.deepEqual(await readJson(req("{no json")), { invalid: true });
  assert.deepEqual(await readJson(req("")), { invalid: true });
  assert.deepEqual(await readJson(req("x".repeat(50)), 16), { tooLarge: true });
  assert.deepEqual(await readJson(req("{}", { "content-length": "99999" })), { tooLarge: true });
  // El tope es en bytes UTF-8: 8 caracteres "ñ" son 16 bytes, no 8
  const ochoEnyes = "ñ".repeat(8);
  assert.equal(ochoEnyes.length, 8);
  assert.deepEqual(await readJson(req(ochoEnyes), 16), { invalid: true }, "8 ñ = 16 bytes: cabe justo (y no es JSON)");
  assert.deepEqual(await readJson(req("ñ".repeat(9)), 16), { tooLarge: true }, "9 ñ = 18 bytes: se pasa");
});

test("pgRpc solo permite las RPC de la lista cerrada", async () => {
  const { pgRpc, RPC_ALLOWED } = await import("../server/supabase.js");
  for (const fn of ["create_order", "get_metrics", "bump_rate_limit", "mark_feedback_handled", "get_metrics_daily", "set_menu_availability"]) {
    assert.ok(RPC_ALLOWED.has(fn), `RPC_ALLOWED debe incluir ${fn}`);
  }
  await assert.rejects(() => pgRpc("drop_everything", {}), /RPC no permitida/);
  await assert.rejects(() => pgRpc("create_order; drop table orders", {}), /RPC no permitida/);
});

test("normalizeDaily tolera respuestas incompletas y coacciona tipos", async () => {
  const { normalizeDaily } = await import("../api/admin/metrics.js");
  const vacio = normalizeDaily(null);
  assert.deepEqual(vacio.daily, []);
  assert.deepEqual(vacio.topItems, []);
  assert.equal(vacio.avgTicketCLP, 0);
  const parcial = normalizeDaily({
    days: "14",
    daily: [{ date: "2026-12-31T00:00:00", orders: "3", revenueCLP: "12000", cancelled: "1" }, { nope: true }],
    topItems: [{ name: "Sushi Burger", qty: "2", revenueCLP: "14800" }, null],
    avgTicketCLP: "6000",
  });
  assert.equal(parcial.days, 14);
  assert.equal(parcial.daily.length, 1);
  assert.deepEqual(parcial.daily[0], { date: "2026-12-31", orders: 3, revenueCLP: 12000, cancelled: 1 });
  assert.deepEqual(parcial.topItems, [{ name: "Sushi Burger", qty: 2, revenueCLP: 14800 }]);
  assert.equal(parcial.avgTicketCLP, 6000);
});

test("normalizeMetrics tolera respuestas incompletas de get_metrics", async () => {
  const { normalizeMetrics } = await import("../api/admin/metrics.js");
  const vacio = normalizeMetrics(null);
  assert.equal(vacio.orders.total, 0);
  assert.deepEqual(vacio.orders.byStatus, {});
  assert.equal(vacio.feedback.pending, 0);
  const parcial = normalizeMetrics({ orders: { total: "3", byStatus: { ready: "2" } }, feedback: { total: 1, pending: 1, byKind: { praise: 1 } }, counters: { orders_created: "3" } });
  assert.equal(parcial.orders.total, 3);
  assert.equal(parcial.orders.byStatus.ready, 2);
  assert.equal(parcial.feedback.byKind.praise, 1);
  assert.equal(parcial.counters.orders_created, 3);
});

test("toItemsArray desenvuelve items doble codificados (string JSON dentro de jsonb)", async () => {
  const { toItemsArray } = await import("../server/validate.js");
  const lines = [{ label: "California Rolls", qty: 2, subtotal: 9000 }];
  assert.deepEqual(toItemsArray(lines), lines, "array normal");
  assert.deepEqual(toItemsArray(JSON.stringify(lines)), lines, "un string JSON → array");
  assert.deepEqual(toItemsArray(JSON.stringify(JSON.stringify(lines))), lines, "doble string");
  assert.deepEqual(toItemsArray(null), []);
  assert.deepEqual(toItemsArray("no es json"), []);
  assert.deepEqual(toItemsArray({}), []);
});

test("create_order se llama con el array real de líneas (no JSON.stringify)", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../api/orders.js", import.meta.url), "utf8");
  assert.match(src, /p_items: order\.lines,/);
  assert.doesNotMatch(src, /JSON\.stringify\(order\.lines\)/);
});

/* ===== Armados «a tu gusto»: regla de ingredientes en el servidor ===== */
import { validateOrder as vOrder } from "../server/validate.js";

const keyBuild = (id, n = 2) => {
  const it = ALL.find(i => i.id === id);
  return `${id}|${it.variants[0].id}|${it.extras.slice(0, n).map(e => e.id).join(",")}`;
};

test("validateOrder acepta un armado con ingredientes dentro del rango y cobra cada uno", () => {
  const r = findInCatalog(CATS, "myroll").item;
  const k = "myroll|frito|salmon,palta";
  const res = vOrder({ items: [{ key: k, qty: 1 }] }, CATS);
  assert.equal(res.ok, true, res.message);
  const line = res.order.lines[0];
  assert.equal(line.unitPrice, r.p + 1000 + 2000 + 700);
  assert.equal(line.total ?? line.subtotal, line.unitPrice);
  assert.equal(line.label, "Arma tu roll · Frito en panko · Salmón, Palta");
  assert.deepEqual(line.extras.map(e => e.id).sort(), ["palta", "salmon"]);
});

test("validateOrder rechaza armados con menos ingredientes que el mínimo", () => {
  const res = vOrder({ items: [{ key: "myroll|clasico|-", qty: 1 }] }, CATS);
  assert.equal(res.ok, false);
  assert.equal(res.error, "build_min");
  assert.match(res.message, /al menos 2 ingredientes/);
  // Un solo ingrediente tampoco pasa
  const one = vOrder({ items: [{ key: "myroll|clasico|palta", qty: 1 }] }, CATS);
  assert.equal(one.ok, false);
  assert.equal(one.error, "build_min");
});

test("validateOrder rechaza armados con más ingredientes que el máximo", () => {
  const key = keyBuild("myhandroll", 4); // el máximo del handroll es 3
  const res = vOrder({ items: [{ key, qty: 1 }] }, CATS);
  assert.equal(res.ok, false);
  assert.equal(res.error, "build_max");
  assert.match(res.message, /como máximo 3 ingredientes/);
});

test("validateOrder ignora ingredientes duplicados y no deja pasar desconocidos", () => {
  const dup = vOrder({ items: [{ key: "myroll|clasico|palta,palta", qty: 1 }] }, CATS);
  assert.equal(dup.ok, false, "el duplicado no completa el mínimo");
  assert.equal(dup.error, "build_min");
  const good = vOrder({ items: [{ key: "myroll|clasico|palta,queso,palta", qty: 1 }] }, CATS);
  assert.equal(good.ok, true, good.message);
  assert.deepEqual(good.order.lines[0].extras.map(e => e.id).sort(), ["palta", "queso"]);
  const bad = vOrder({ items: [{ key: "myroll|clasico|palta,queso,inventado", qty: 1 }] }, CATS);
  assert.equal(bad.ok, false);
  assert.equal(bad.error, "invalid_extra");
  // El sushi no admite el salmón entre sus ingredientes
  const sushi = vOrder({ items: [{ key: "mysushi|pollo-mechado|salmon,palta", qty: 1 }] }, CATS);
  assert.equal(sushi.ok, false);
  assert.equal(sushi.error, "invalid_extra");
});

test("buildCatalog reconstruye la regla build desde menu_items (build_min/build_max)", () => {
  const categories = [{ key: "tal", name: "Arma el tuyo", position: 0 }];
  const items = [
    { id: "myroll", category_key: "tal", name: "Arma tu roll", description: "", price: 3900, build_min: 2, build_max: 4 },
    { id: "r9", category_key: "tal", name: "Normal", description: "", price: 1000, build_min: null, build_max: null },
  ];
  const options = [
    { id: "clasico", item_id: "myroll", kind: "variant", name: "Clásico", price: 0, position: 0 },
    { id: "salmon", item_id: "myroll", kind: "extra", name: "Salmón", price: 2000, position: 1 },
    { id: "palta", item_id: "myroll", kind: "extra", name: "Palta", price: 700, position: 2 },
  ];
  const cats = buildCatalog({ categories, items, options });
  const roll = cats[0].items.find(i => i.id === "myroll");
  assert.deepEqual(roll.build, { min: 2, max: 4 });
  assert.equal(roll.extras.length, 2);
  assert.equal(roll.variants.length, 1);
  const normal = cats[0].items.find(i => i.id === "r9");
  assert.equal(normal.build, undefined);
  // Si falta build_max se usa el mínimo como tope
  const soloMin = buildCatalog({
    categories, items: [{ ...items[0], build_max: null }], options,
  });
  assert.deepEqual(soloMin[0].items[0].build, { min: 2, max: 2 });
});

/* ===== Publicador de la carta: payload, deriva y preservación de agotados ===== */
const { catalogPayload, diffCatalog, keepAvailability } = await import("../server/menu-sync.js");

test("catalogPayload convierte CATS en filas de menu_* (incluida la regla build)", () => {
  const p = catalogPayload(CATS);
  assert.equal(p.categories.length, CATS.length);
  assert.equal(p.items.length, CATS.flatMap(c => c.items).length);
  assert.ok(p.options.length > 0);
  const roll = p.items.find(i => i.id === "myroll");
  assert.deepEqual([roll.build_min, roll.build_max], [2, 4]);
  assert.equal(roll.category_key, "tal");
  assert.equal(p.items.find(i => i.id === "r1").build_min, null);
  // Opciones: las variantes y extras de cada ítem, con su kind
  const rollOpts = p.options.filter(o => o.item_id === "myroll");
  assert.ok(rollOpts.some(o => o.kind === "variant" && o.id === "frito"));
  assert.ok(rollOpts.some(o => o.kind === "extra" && o.id === "salmon"));
  // Sin ids duplicados dentro del mismo ítem (PK compuesta item_id+id)
  for (const it of p.items){
    const ids = p.options.filter(o => o.item_id === it.id).map(o => o.id);
    assert.equal(new Set(ids).size, ids.length, `${it.id}: opciones repetidas`);
  }
});

test("diffCatalog: en sincronía, faltantes, sobrantes y cambios", () => {
  const payload = catalogPayload(CATS);
  const db = {
    categories: payload.categories.map(c => ({ ...c, updated_at: "x" })), // columnas extra no cuentan
    items: payload.items.map(i => ({ ...i, updated_at: "x" })),
    options: payload.options.map(o => ({ ...o })),
  };
  const clean = diffCatalog(db, payload);
  assert.equal(clean.matches, true, JSON.stringify(clean).slice(0, 300));

  // Falta un plato en la BD
  const sinR1 = { ...db, items: db.items.filter(i => i.id !== "r1"), options: db.options.filter(o => o.item_id !== "r1") };
  const d1 = diffCatalog(sinR1, payload);
  assert.equal(d1.matches, false);
  assert.deepEqual(d1.items.missing, ["r1"]);

  // Sobra un plato en la BD
  const conExtra = { ...db, items: [...db.items, { ...payload.items[0], id: "fantasma" }] };
  const d2 = diffCatalog(conExtra, payload);
  assert.equal(d2.matches, false);
  assert.deepEqual(d2.items.extra, ["fantasma"]);

  // Cambia un precio (precio distinto entre BD y CATS)
  const conPrecioViejo = {
    ...db,
    items: db.items.map(i => (i.id === "r1" ? { ...i, price: 1 } : i)),
  };
  const d3 = diffCatalog(conPrecioViejo, payload);
  assert.equal(d3.matches, false);
  assert.deepEqual(d3.items.changed, ["r1"]);

  // Opciones: la clave es (item_id, id) — el mismo id en otro ítem no choca
  const sinUnaOpcion = { ...db, options: db.options.filter(o => !(o.item_id === "myroll" && o.id === "palta")) };
  const d4 = diffCatalog(sinUnaOpcion, payload);
  assert.equal(d4.matches, false);
  assert.deepEqual(d4.options.missing, ["myroll::palta"]);
  // y quitar la palta de myhandroll no se confunde con la de myroll
  const d5 = diffCatalog(db, payload);
  assert.equal(d5.options.missing.length, 0);
});

test("keepAvailability: publicar la carta no reactiva los platos agotados en el panel", () => {
  const payload = catalogPayload(CATS);
  const dbItems = payload.items.map(i => ({ ...i, available: i.id !== "r1" && i.id !== "myroll" ? true : false }));
  dbItems.find(i => i.id === "r1").available = false;
  dbItems.find(i => i.id === "myroll").available = false;
  const kept = keepAvailability(payload, dbItems);
  assert.equal(kept.items.find(i => i.id === "r1").available, false, "r1 sigue agotado");
  assert.equal(kept.items.find(i => i.id === "myroll").available, false, "myroll sigue agotado");
  assert.equal(kept.items.find(i => i.id === "r2").available, true, "el resto sigue disponible");
  // El payload original no se muta
  assert.equal(payload.items.find(i => i.id === "r1").available, true);
  // Sin filas en la BD se devuelve tal cual
  assert.equal(keepAvailability(payload, []).items.find(i => i.id === "r1").available, true);
  // Si CATS marca algo como no disponible, se respeta (aunque la BD lo tenga disponible)
  const withOff = { ...payload, items: payload.items.map(i => (i.id === "r5" ? { ...i, available: false } : i)) };
  const allOn = payload.items.map(i => ({ ...i, available: true }));
  assert.equal(keepAvailability(withOff, allOn).items.find(i => i.id === "r5").available, false);
});
