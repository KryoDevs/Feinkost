/**
 * Tests de integración de las funciones /api (sin red): se ejecutan contra el
 * backend en memoria (FEINKOST_MEMORY=1), que emula las mismas tablas y RPCs
 * de Supabase. Cubren códigos HTTP, validación, idempotencia, auth y rate limit.
 */
import { test, before } from "node:test";
import assert from "node:assert/strict";

process.env.FEINKOST_MEMORY = "1";
process.env.ORDER_WEBHOOK_TOKEN = "test-admin-token-123";
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const { fetch: menuHandler } = await import("../api/menu.js");
const { fetch: orders } = await import("../api/orders.js");
const { fetch: order } = await import("../api/order.js");
const { fetch: health } = await import("../api/health.js");
const { fetch: adminOrders } = await import("../api/admin/orders.js");
const { fetch: adminStatus } = await import("../api/admin/status.js");
const { fetch: adminMetrics } = await import("../api/admin/metrics.js");
const { fetch: feedback } = await import("../api/feedback.js");
const { fetch: adminFeedback } = await import("../api/admin/feedback.js");
const { fetch: adminMenu } = await import("../api/admin/menu.js");
const { CATS } = await import("../app.js");

const call = async (handler, path, { method = "GET", body, headers = {} } = {}) => {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers["Content-Type"] = "application/json";
  }
  const res = await handler(new Request(`https://feinkost.vercel.app${path}`, init));
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
};

const ADMIN = { "x-admin-token": "test-admin-token-123" };
const IP = { "x-forwarded-for": "203.0.113.7" };
let createdId = null;
let token = "test_" + Math.random().toString(36).slice(2, 12);

before(async () => {
  const r = await call(orders, "/api/orders", {
    method: "POST", headers: { ...IP },
    body: { items: [{ key: "r1", qty: 2 }, { key: "sb1|camaron|palta", qty: 1 }], name: "Test", notes: "sin sal", clientToken: token },
  });
  createdId = r.data?.id;
});

test("GET /api/menu devuelve el catálogo desde la BD (memoria)", async () => {
  const r = await call(menuHandler, "/api/menu");
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
  assert.equal(r.data.source, "db");
  assert.equal(r.data.menu.length, CATS.length);
  assert.equal(r.data.menu.length, 7);
  const sb = r.data.menu.flatMap(c => c.items).find(i => i.id === "sb1");
  assert.equal(sb.variants.length, 4);
  assert.equal(sb.extras.length, 4);
  // «Arma el tuyo» viaja desde la BD con su regla de ingredientes
  const tal = r.data.menu.find(c => c.k === "tal");
  assert.ok(tal, "falta la categoría tal");
  assert.deepEqual(tal.items.map(i => i.id), ["myroll", "myhandroll", "mysushi"]);
  for (const it of tal.items){
    assert.ok(it.build && it.build.min > 0 && it.build.max >= it.build.min, `${it.id} sin regla build`);
    assert.equal(it.extras.length >= it.build.max, true, `${it.id}: faltan ingredientes para elegir`);
    assert.ok(it.variants.length >= 1, `${it.id} sin variantes`);
  }
  // Un ítem normal no gana la regla build
  const r1 = r.data.menu.flatMap(c => c.items).find(i => i.id === "r1");
  assert.equal(r1.build, undefined);
});

test("GET /api/menu rechaza métodos no permitidos", async () => {
  const r = await call(menuHandler, "/api/menu", { method: "POST" });
  assert.equal(r.status, 405);
});

test("GET /api/health responde ok con la BD operativa", async () => {
  const r = await call(health, "/api/health");
  assert.equal(r.status, 200);
  assert.equal(r.data.status, "ok");
  assert.equal(r.data.checks.db, "ok");
  assert.equal(r.data.checks.menuSnapshot, "ok");
});

test("POST /api/orders crea el pedido con total recalculado en el servidor", async () => {
  const fresh = "web_" + Math.random().toString(36).slice(2, 14);
  const r = await call(orders, "/api/orders", {
    method: "POST", headers: IP,
    body: {
      items: [{ key: "pp1|grande|salsa-blanca", qty: 2, price: 1 }], // precio mentiroso
      total: 1, name: "  Ana  ", notes: "  sin palta ",
      clientToken: fresh,
    },
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.ok, true);
  assert.equal(r.data.total, 2 * (3000 + 2000 + 1500)); // 13000
  assert.match(r.data.shortCode, /^[A-Z0-9]{6}$/);
  assert.equal(r.data.status, "pending");
  assert.equal(r.data.id, r.data.id.toLowerCase());
  assert.match(r.data.id, /^[0-9a-f-]{36}$/);
});

test("POST /api/orders es idempotente con el mismo clientToken", async () => {
  const before = (await call(adminMetrics, "/api/admin/metrics", { headers: ADMIN })).data.counters.orders_created;
  const r = await call(orders, "/api/orders", {
    method: "POST", headers: { "x-forwarded-for": "203.0.113.8" },
    body: { items: [{ key: "r1", qty: 2 }, { key: "sb1|camaron|palta", qty: 1 }], name: "Test", clientToken: token },
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.idempotent, true);
  assert.equal(r.data.id, createdId);
  // La RPC deduplica en la BD (ON CONFLICT): el reintento no crea ni cuenta otro pedido
  const after = (await call(adminMetrics, "/api/admin/metrics", { headers: ADMIN })).data.counters.orders_created;
  assert.equal(after, before, "un reintento idempotente no incrementa orders_created");
});

test("POST /api/orders rechaza payloads inválidos sin tocar la BD", async () => {
  const before = (await call(adminMetrics, "/api/admin/metrics", { headers: ADMIN })).data.orders.total;
  const cases = [
    [{ items: [] }, "no_items"],
    [{ items: [{ key: "r1", qty: 0 }] }, "invalid_qty"],
    [{ items: [{ key: "no-existe", qty: 1 }] }, "invalid_item"],
    [{ items: [{ key: "sb1", qty: 1 }] }, "variant_required"],
    [{ items: [{ key: "sb1|camaron|inventado", qty: 1 }] }, "invalid_extra"],
    [{ items: [{ key: "r1", qty: 1 }], name: "x".repeat(200) }, "name_too_long"],
    [{ items: [{ key: "r1", qty: 1 }], notes: "x".repeat(600) }, "notes_too_long"],
    [{ items: [{ key: "r1", qty: 1 }], clientToken: "bad token!" }, "invalid_token"],
  ];
  for (const [body, code] of cases) {
    const r = await call(orders, "/api/orders", { method: "POST", headers: { "x-forwarded-for": "203.0.113.9" }, body });
    assert.equal(r.status, 422, JSON.stringify(body).slice(0, 50));
    assert.equal(r.data.error, code, JSON.stringify(body).slice(0, 50));
    assert.ok(r.data.message.length > 3);
  }
  const after = (await call(adminMetrics, "/api/admin/metrics", { headers: ADMIN })).data.orders.total;
  assert.equal(after, before, "ningún pedido inválido se guardó");
});

test("POST /api/orders con JSON malformado → 400", async () => {
  const res = await orders(new Request("https://x/api/orders", { method: "POST", body: "{no es json", headers: { "Content-Type": "application/json" } }));
  assert.equal(res.status, 400);
  const data = await res.json();
  assert.equal(data.error, "invalid_json");
});

test("GET /api/order devuelve el estado sin filtrar datos privados", async () => {
  const r = await call(order, `/api/order?id=${createdId}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.id, createdId);
  assert.equal(r.data.status, "pending");
  assert.equal(r.data.total, 2 * 4500 + (6900 + 1000 + 700)); // 17600
  assert.equal(r.data.lines.length, 2);
  assert.equal("name" in r.data, false);
  assert.equal("notes" in r.data, false);
  assert.equal("clientToken" in r.data, false);
});

test("GET /api/order valida el id (400/404)", async () => {
  assert.equal((await call(order, "/api/order?id=abc")).status, 400);
  assert.equal((await call(order, "/api/order")).status, 400);
  const r = await call(order, "/api/order?id=3f2b8c1e-9a4d-4f6b-8c2e-1d5a7b9c0e3f");
  assert.equal(r.status, 404);
});

test("admin: sin token o con token malo → 401", async () => {
  assert.equal((await call(adminOrders, "/api/admin/orders")).status, 401);
  assert.equal((await call(adminOrders, "/api/admin/orders", { headers: { "x-admin-token": "otro" } })).status, 401);
  assert.equal((await call(adminMetrics, "/api/admin/metrics")).status, 401);
  assert.equal((await call(adminStatus, "/api/admin/status", { method: "POST", body: { id: createdId, status: "ready" } })).status, 401);
});

test("admin: lista de pedidos con token y sin exponer el id de otros", async () => {
  const r = await call(adminOrders, "/api/admin/orders?limit=10", { headers: ADMIN });
  assert.equal(r.status, 200);
  assert.equal(r.data.via, "token");
  assert.ok(r.data.orders.length >= 2);
  const mine = r.data.orders.find(o => o.id === createdId);
  assert.ok(mine, "aparece el pedido creado");
  assert.equal(mine.name, "Test");
  assert.equal(mine.items[0].label, "California Rolls");
  const filtered = await call(adminOrders, "/api/admin/orders?status=pending", { headers: ADMIN });
  assert.ok(filtered.data.orders.every(o => o.status === "pending"));
  const badStatus = await call(adminOrders, "/api/admin/orders?status=hack", { headers: ADMIN });
  assert.equal(badStatus.status, 422);
});

test("admin: cambia el estado y se refleja en la consulta pública", async () => {
  const r = await call(adminStatus, "/api/admin/status", { method: "POST", headers: ADMIN, body: { id: createdId, status: "confirmed" } });
  assert.equal(r.status, 200);
  assert.equal(r.data.status, "confirmed");
  const pub = await call(order, `/api/order?id=${createdId}`);
  assert.equal(pub.data.status, "confirmed");
  const step = await call(adminStatus, "/api/admin/status", { method: "POST", headers: ADMIN, body: { id: createdId, status: "preparing" } });
  assert.equal(step.data.status, "preparing");
  const invalid = await call(adminStatus, "/api/admin/status", { method: "POST", headers: ADMIN, body: { id: createdId, status: "inventado" } });
  assert.equal(invalid.status, 422);
  const badId = await call(adminStatus, "/api/admin/status", { method: "POST", headers: ADMIN, body: { id: "x", status: "ready" } });
  assert.equal(badId.status, 400);
  const unknown = await call(adminStatus, "/api/admin/status", { method: "POST", headers: ADMIN, body: { id: "3f2b8c1e-9a4d-4f6b-8c2e-1d5a7b9c0e3f", status: "ready" } });
  assert.equal(unknown.status, 404);
});

test("admin: métricas de negocio coherentes", async () => {
  const r = await call(adminMetrics, "/api/admin/metrics", { headers: ADMIN });
  assert.equal(r.status, 200);
  assert.ok(r.data.orders.total >= 2);
  assert.ok(r.data.orders.revenueCLP > 0);
  assert.ok(r.data.orders.byStatus.pending >= 1);
  assert.equal(typeof r.data.counters.orders_created, "number");
});

test("rate limit: más de 20 pedidos en la ventana desde la misma IP → 429", async () => {
  let last = null;
  for (let i = 0; i < 21; i++) {
    last = await call(orders, "/api/orders", {
      method: "POST", headers: { "x-forwarded-for": "198.51.100.77" },
      body: { items: [{ key: "no-existe", qty: 1 }] }, // inválido, no crea pedidos
    });
  }
  assert.equal(last.status, 429);
  assert.equal(last.data.error, "rate_limited");
  assert.ok(Number(last.headers.get("retry-after")) > 0);
});

/* ===== Hora de retiro (pickupTime) de extremo a extremo ===== */
test("POST /api/orders guarda pickupTime y GET /api/order lo devuelve", async () => {
  const fresh = "web_" + Math.random().toString(36).slice(2, 14);
  const r = await call(orders, "/api/orders", {
    method: "POST", headers: { "x-forwarded-for": "203.0.113.20" },
    body: { items: [{ key: "r1", qty: 1 }], name: "Pía", pickupTime: "20:30", clientToken: fresh },
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.pickupTime, "20:30");
  const g = await call(order, `/api/order?id=${r.data.id}`);
  assert.equal(g.status, 200);
  assert.equal(g.data.pickupTime, "20:30");
  // "asap" (lo antes posible) se guarda como null
  const r2 = await call(orders, "/api/orders", {
    method: "POST", headers: { "x-forwarded-for": "203.0.113.21" },
    body: { items: [{ key: "r1", qty: 1 }], pickupTime: "asap", clientToken: fresh + "b" },
  });
  assert.equal(r2.status, 201);
  assert.equal(r2.data.pickupTime, null);
  // Hora inválida → 422 invalid_pickup_time sin crear pedido
  const bad = await call(orders, "/api/orders", {
    method: "POST", headers: { "x-forwarded-for": "203.0.113.22" },
    body: { items: [{ key: "r1", qty: 1 }], pickupTime: "25:99" },
  });
  assert.equal(bad.status, 422);
  assert.equal(bad.data.error, "invalid_pickup_time");
  // El admin ve la hora de retiro
  const adm = await call(adminOrders, "/api/admin/orders?limit=50", { headers: ADMIN });
  assert.equal(adm.status, 200);
  const found = adm.data.orders.find(o => o.id === r.data.id);
  assert.ok(found, "el pedido aparece en el panel admin");
  assert.equal(found.pickupTime, "20:30");
  assert.equal(found.name, "Pía");
});

test("POST /api/orders: la idempotencia devuelve también pickupTime", async () => {
  const fresh = "web_" + Math.random().toString(36).slice(2, 14);
  const first = await call(orders, "/api/orders", {
    method: "POST", headers: { "x-forwarded-for": "203.0.113.23" },
    body: { items: [{ key: "r1", qty: 1 }], pickupTime: "21:15", clientToken: fresh },
  });
  assert.equal(first.status, 201);
  const again = await call(orders, "/api/orders", {
    method: "POST", headers: { "x-forwarded-for": "203.0.113.23" },
    body: { items: [{ key: "r1", qty: 1 }], pickupTime: "21:15", clientToken: fresh },
  });
  assert.equal(again.status, 200);
  assert.equal(again.data.idempotent, true);
  assert.equal(again.data.pickupTime, "21:15");
  assert.equal(again.data.id, first.data.id);
});


/* ===== Buzón de opiniones (feedback) ===== */
let feedbackId = null;
const fbToken = "web_" + Math.random().toString(36).slice(2, 14);

test("POST /api/feedback guarda un mensaje validado y devuelve su id", async () => {
  const r = await call(feedback, "/api/feedback", {
    method: "POST", headers: { "x-forwarded-for": "203.0.113.40" },
    body: { kind: "praise", message: "  El sushi burger estaba increíble  ", contact: "  @cliente ", clientToken: fbToken },
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.ok, true);
  assert.match(r.data.id, /^[0-9a-f-]{36}$/);
  assert.ok(r.data.createdAt);
  feedbackId = r.data.id;
  // No devuelve el texto ni el contacto (el buzón solo se lee desde admin)
  assert.equal("message" in r.data, false);
  assert.equal("contact" in r.data, false);
});

test("POST /api/feedback es idempotente con el mismo clientToken", async () => {
  const r = await call(feedback, "/api/feedback", {
    method: "POST", headers: { "x-forwarded-for": "203.0.113.40" },
    body: { kind: "praise", message: "El sushi burger estaba increíble", clientToken: fbToken },
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.idempotent, true);
  assert.equal(r.data.id, feedbackId);
});

test("POST /api/feedback rechaza payloads inválidos sin guardar nada", async () => {
  const before = (await call(adminMetrics, "/api/admin/metrics", { headers: ADMIN })).data.feedback.total;
  const cases = [
    [{ message: "" }, "empty_message"],
    [{ message: "   " }, "empty_message"],
    [{ kind: "suggestion" }, "empty_message"],
    [{ kind: "inventado", message: "hola" }, "invalid_kind"],
    [{ message: 123 }, "invalid_body"],
    [{ message: "x".repeat(601) }, "message_too_long"],
    [{ message: "hola", contact: "y".repeat(81) }, "contact_too_long"],
    [{ message: "hola", contact: 42 }, "invalid_contact"],
    [{ message: "hola", clientToken: "bad token!" }, "invalid_token"],
  ];
  for (const [body, code] of cases) {
    const r = await call(feedback, "/api/feedback", { method: "POST", headers: { "x-forwarded-for": "203.0.113.41" }, body });
    assert.equal(r.status, 422, JSON.stringify(body).slice(0, 60));
    assert.equal(r.data.error, code, JSON.stringify(body).slice(0, 60));
    assert.ok(r.data.message.length > 3);
  }
  const after = (await call(adminMetrics, "/api/admin/metrics", { headers: ADMIN })).data.feedback.total;
  assert.equal(after, before, "ningún mensaje inválido se guardó");
});

test("POST /api/feedback: método y JSON inválidos", async () => {
  const get = await call(feedback, "/api/feedback");
  assert.equal(get.status, 405);
  const res = await feedback(new Request("https://feinkost.vercel.app/api/feedback", { method: "POST", body: "{no es json", headers: { "Content-Type": "application/json" } }));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "invalid_json");
});

test("admin feedback: requiere token y lista los mensajes del buzón", async () => {
  assert.equal((await call(adminFeedback, "/api/admin/feedback")).status, 401);
  assert.equal((await call(adminFeedback, "/api/admin/feedback", { headers: { "x-admin-token": "otro" } })).status, 401);
  const r = await call(adminFeedback, "/api/admin/feedback?limit=10", { headers: ADMIN });
  assert.equal(r.status, 200);
  assert.equal(r.data.via, "token");
  const mine = r.data.feedback.find(f => f.id === feedbackId);
  assert.ok(mine, "aparece el mensaje recién creado");
  assert.equal(mine.kind, "praise");
  assert.equal(mine.message, "El sushi burger estaba increíble");
  assert.equal(mine.contact, "@cliente");
  assert.equal(mine.handled, false);
  assert.ok(mine.createdAt);
});

test("admin feedback: marca atendido y reabre; valida el id", async () => {
  const done = await call(adminFeedback, "/api/admin/feedback", { method: "POST", headers: ADMIN, body: { id: feedbackId, handled: true } });
  assert.equal(done.status, 200);
  assert.equal(done.data.handled, true);
  let list = await call(adminFeedback, "/api/admin/feedback?limit=10", { headers: ADMIN });
  assert.equal(list.data.feedback.find(f => f.id === feedbackId).handled, true);
  const reopen = await call(adminFeedback, "/api/admin/feedback", { method: "POST", headers: ADMIN, body: { id: feedbackId, handled: false } });
  assert.equal(reopen.data.handled, false);
  const badId = await call(adminFeedback, "/api/admin/feedback", { method: "POST", headers: ADMIN, body: { id: "x", handled: true } });
  assert.equal(badId.status, 400);
  const unknown = await call(adminFeedback, "/api/admin/feedback", { method: "POST", headers: ADMIN, body: { id: "3f2b8c1e-9a4d-4f6b-8c2e-1d5a7b9c0e3f", handled: true } });
  assert.equal(unknown.status, 404);
});

test("métricas: el buzón aparece en JSON, en Prometheus y en health", async () => {
  const m = await call(adminMetrics, "/api/admin/metrics", { headers: ADMIN });
  assert.equal(m.status, 200);
  assert.ok(m.data.feedback.total >= 1);
  assert.ok(m.data.feedback.pending >= 1);
  assert.equal(m.data.feedback.byKind.praise >= 1, true);
  assert.equal(m.data.counters.feedback_received >= 1, true);
  const prom = await call(adminMetrics, "/api/admin/metrics?format=prom", { headers: ADMIN });
  assert.equal(prom.status, 200);
  assert.match(prom.data, /feinkost_feedback_total \d+/);
  assert.match(prom.data, /feinkost_feedback_pending \d+/);
  const h = await call(health, "/api/health");
  assert.equal(h.status, 200);
  assert.equal(h.data.checks.feedback, "ok");
});

test("rate limit: el buzón comparte el limitador (12 mensajes / 10 min por IP)", async () => {
  let last = null;
  for (let i = 0; i < 13; i++) {
    last = await call(feedback, "/api/feedback", {
      method: "POST", headers: { "x-forwarded-for": "198.51.100.88" },
      body: { message: "" }, // inválido, no guarda nada pero cuenta para el limitador
    });
  }
  assert.equal(last.status, 429);
  assert.equal(last.data.error, "rate_limited");
  assert.ok(Number(last.headers.get("retry-after")) > 0);
});

/* ===== Endurecimiento HTTP (ronda 2 de seguridad) ===== */
const { fetch: orderStatus } = await import("../api/order-status.js");

test("cuerpo demasiado grande → 413 payload_too_large (sin parsear)", async () => {
  const huge = "x".repeat(20000);
  for (const [handler, path] of [[orders, "/api/orders"], [feedback, "/api/feedback"]]) {
    const r = await call(handler, path, {
      method: "POST", headers: { "x-forwarded-for": "203.0.113.60" },
      body: { items: [{ key: "r1", qty: 1 }], notes: huge, message: huge },
    });
    assert.equal(r.status, 413, `${path} debe responder 413`);
    assert.equal(r.data.error, "payload_too_large");
  }
});

test("el limitador corre ANTES de parsear: cuerpo enorme desde IP agotada → 429", async () => {
  const ip = { "x-forwarded-for": "198.51.100.90" };
  let last = null;
  for (let i = 0; i < 13; i++) {
    last = await call(feedback, "/api/feedback", { method: "POST", headers: ip, body: { message: "" } });
  }
  assert.equal(last.status, 429);
  // Ya agotada la cuota: un cuerpo gigante ni se lee (429, no 413)
  const big = await call(feedback, "/api/feedback", {
    method: "POST", headers: ip, body: { message: "x".repeat(30000) },
  });
  assert.equal(big.status, 429);
  assert.equal(big.data.error, "rate_limited");
  assert.ok(Number(big.headers.get("retry-after")) > 0);
});

test("POST /api/order-status: mismas credenciales que el panel y validación estricta", async () => {
  // Sin credenciales → 401
  assert.equal((await call(orderStatus, "/api/order-status", { method: "POST", body: { id: createdId, status: "ready" } })).status, 401);
  assert.equal((await call(orderStatus, "/api/order-status", { method: "POST", headers: { "x-admin-token": "otro" }, body: { id: createdId, status: "ready" } })).status, 401);
  // GET no permitido
  assert.equal((await call(orderStatus, "/api/order-status", { headers: ADMIN })).status, 405);
  // Con token: id inválido → 400; estado inválido → 422; inexistente → 404
  assert.equal((await call(orderStatus, "/api/order-status", { method: "POST", headers: ADMIN, body: { id: "x", status: "ready" } })).status, 400);
  assert.equal((await call(orderStatus, "/api/order-status", { method: "POST", headers: ADMIN, body: { id: createdId, status: "inventado" } })).status, 422);
  assert.equal((await call(orderStatus, "/api/order-status", { method: "POST", headers: ADMIN, body: { id: "3f2b8c1e-9a4d-4f6b-8c2e-1d5a7b9c0e3f", status: "ready" } })).status, 404);
  // Con token y datos válidos → 200 y se refleja en la consulta pública
  const ok = await call(orderStatus, "/api/order-status", { method: "POST", headers: ADMIN, body: { id: createdId, status: "confirmed" } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.status, "confirmed");
  const pub = await call(order, `/api/order?id=${createdId}`);
  assert.equal(pub.data.status, "confirmed");
});

test("admin feedback: handled debe ser booleano real (\"false\", 0 o null → 422)", async () => {
  for (const handled of ["false", "true", 0, 1, null, undefined, {}, []]) {
    const r = await call(adminFeedback, "/api/admin/feedback", { method: "POST", headers: ADMIN, body: { id: feedbackId, handled } });
    assert.equal(r.status, 422, `handled=${JSON.stringify(handled)}`);
    assert.equal(r.data.error, "invalid_handled");
  }
  // El mensaje no cambió por los intentos inválidos
  const list = await call(adminFeedback, "/api/admin/feedback?limit=10", { headers: ADMIN });
  assert.equal(list.data.feedback.find(f => f.id === feedbackId).handled, false);
});

test("health expone el check de la RPC de métricas y el buzón", async () => {
  const h = await call(health, "/api/health");
  assert.equal(h.status, 200);
  assert.equal(h.data.checks.api, "ok");
  assert.equal(h.data.checks.metrics, "ok");
  assert.equal(h.data.checks.feedback, "ok");
  assert.equal(typeof h.data.checks.dbLatencyMs, "number");
});

/* ===== Menú: disponibilidad en caliente y métricas por día ===== */

test("admin menu: requiere credenciales y lista los platos con su disponibilidad", async () => {
  const noAuth = await call(adminMenu, "/api/admin/menu");
  assert.equal(noAuth.status, 401);
  const r = await call(adminMenu, "/api/admin/menu", { headers: ADMIN });
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
  assert.ok(r.data.items.length >= 10);
  const r1 = r.data.items.find(i => i.id === "r1");
  assert.equal(r1.name, "California Rolls");
  assert.equal(r1.categoryKey, "rolls");
  assert.equal(r1.available, true);
  assert.equal(typeof r1.price, "number");
});

test("admin menu: marca agotado un plato, bloquea pedidos y lo vuelve a habilitar", async () => {
  const off = await call(adminMenu, "/api/admin/menu", {
    method: "POST", headers: ADMIN, body: { id: "r1", available: false },
  });
  assert.equal(off.status, 200);
  assert.equal(off.data.available, false);

  // El catálogo público lo refleja
  const menuRes = await call(menuHandler, "/api/menu");
  const r1 = menuRes.data.menu.flatMap(c => c.items).find(i => i.id === "r1");
  assert.equal(r1.available, false);

  // Y /api/orders lo rechaza con 422 unavailable
  const blocked = await call(orders, "/api/orders", {
    method: "POST", headers: { "x-forwarded-for": "203.0.113.31" },
    body: { items: [{ key: "r1", qty: 1 }], clientToken: "tok_unavail_" + Math.random().toString(36).slice(2, 10) },
  });
  assert.equal(blocked.status, 422);
  assert.equal(blocked.data.error, "unavailable");

  const on = await call(adminMenu, "/api/admin/menu", {
    method: "POST", headers: ADMIN, body: { id: "r1", available: true },
  });
  assert.equal(on.status, 200);
  assert.equal(on.data.available, true);
  const ok = await call(orders, "/api/orders", {
    method: "POST", headers: { "x-forwarded-for": "203.0.113.32" },
    body: { items: [{ key: "r1", qty: 1 }], clientToken: "tok_avail_" + Math.random().toString(36).slice(2, 10) },
  });
  assert.equal(ok.status, 201);
});

test("admin menu: valida el cuerpo (id, booleano real, plato inexistente) y el método", async () => {
  const badId = await call(adminMenu, "/api/admin/menu", { method: "POST", headers: ADMIN, body: { id: "../x", available: false } });
  assert.equal(badId.status, 400);
  assert.equal(badId.data.error, "invalid_id");
  for (const available of ["false", 0, null, undefined]) {
    const r = await call(adminMenu, "/api/admin/menu", { method: "POST", headers: ADMIN, body: { id: "r1", available } });
    assert.equal(r.status, 422, `available=${JSON.stringify(available)} debe ser 422`);
    assert.equal(r.data.error, "invalid_available");
  }
  const nope = await call(adminMenu, "/api/admin/menu", { method: "POST", headers: ADMIN, body: { id: "no-existe", available: false } });
  assert.equal(nope.status, 404);
  const wrong = await call(adminMenu, "/api/admin/menu", { method: "DELETE", headers: ADMIN });
  assert.equal(wrong.status, 405);
});

test("métricas por día: serie completa, top de platos y ticket promedio", async () => {
  const r = await call(adminMetrics, "/api/admin/metrics?daily=7", { headers: ADMIN });
  assert.equal(r.status, 200);
  const d = r.data.daily;
  assert.equal(d.days, 7);
  assert.equal(d.timezone, "America/Santiago");
  assert.equal(d.daily.length, 7);
  // Días consecutivos y en orden
  for (let i = 1; i < d.daily.length; i++) {
    const [a, b] = [new Date(d.daily[i - 1].date), new Date(d.daily[i].date)];
    assert.equal(Math.round((b - a) / 86400000), 1, "la serie es diaria y consecutiva");
  }
  const today = d.daily[d.daily.length - 1];
  assert.ok(today.orders >= 1, "el pedido de prueba cae en el día de hoy (hora de Chile)");
  assert.ok(today.revenueCLP >= 9000);
  assert.ok(d.topItems.length >= 1);
  assert.equal(d.topItems[0].name, "California Rolls");
  assert.ok(d.topItems[0].qty >= 2);
  assert.ok(d.avgTicketCLP > 0);
  // Los días sin pedidos vienen en cero (no se omiten)
  assert.ok(d.daily.some(x => x.orders === 0));
});

test("métricas por día: exige admin y acota la ventana pedida", async () => {
  const noAuth = await call(adminMetrics, "/api/admin/metrics?daily=7");
  assert.equal(noAuth.status, 401);
  const big = await call(adminMetrics, "/api/admin/metrics?daily=999", { headers: ADMIN });
  assert.equal(big.status, 200);
  assert.equal(big.data.daily.days, 90, "la ventana se acota a 90 días");
});

test("POST /api/orders guarda items como ARRAY (sin doble codificación)", async () => {
  const tok = "tok_items_" + Math.random().toString(36).slice(2, 10);
  const created = await call(orders, "/api/orders", {
    method: "POST", headers: { "x-forwarded-for": "203.0.113.41" },
    body: { items: [{ key: "hr5", qty: 1 }], clientToken: tok },
  });
  assert.equal(created.status, 201);
  // /api/order devuelve las líneas (si items hubiera quedado como string, lines sería [])
  const pub = await call(order, `/api/order?id=${created.data.id}`);
  assert.equal(pub.status, 200);
  assert.equal(Array.isArray(pub.data.lines), true);
  assert.equal(pub.data.lines.length, 1);
  assert.equal(pub.data.lines[0].label, "Kimbap");
  // y el panel (admin) también las ve
  const list = await call(adminOrders, "/api/admin/orders?limit=100", { headers: ADMIN });
  const row = list.data.orders.find(o => o.id === created.data.id);
  assert.ok(row, "el pedido aparece en el panel");
  assert.equal(row.items.length, 1);
  assert.equal(row.items[0].label, "Kimbap");
});

/* ===== «Arma el tuyo»: la regla de ingredientes viaja de la BD al pedido ===== */
test("POST /api/orders rechaza un armado sin los ingredientes mínimos (422 build_min)", async () => {
  const r = await call(orders, "/api/orders", {
    method: "POST", headers: { ...IP },
    body: { items: [{ key: "myroll|clasico|-", qty: 1 }] },
  });
  assert.equal(r.status, 422);
  assert.equal(r.data.error, "build_min");
  assert.match(r.data.message, /al menos 2 ingredientes/);
});

test("POST /api/orders rechaza un armado con demasiados ingredientes (422 build_max)", async () => {
  const r = await call(orders, "/api/orders", {
    method: "POST", headers: { ...IP },
    body: { items: [{ key: "myhandroll|normal|salmon,camaron,atun,kanikama,palta", qty: 1 }] },
  });
  assert.equal(r.status, 422);
  assert.equal(r.data.error, "build_max");
});

test("POST /api/orders acepta un armado válido y recalcula el total con sus ingredientes", async () => {
  const r = await call(orders, "/api/orders", {
    method: "POST", headers: { ...IP },
    body: { items: [{ key: "myroll|frito|salmon,palta", qty: 1 }], name: "Armado", clientToken: "armado-token-0001" },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // 3900 + 1000 (frito) + 2000 (salmón) + 700 (palta) = 7600
  assert.equal(r.data.total, 7600);
  assert.equal(r.data.shortCode.length, 6);
});

/* ===== Publicación de la carta: estado (deriva) y sync desde el panel ===== */

test("admin menu ?check=1: requiere admin y compara la BD con el catálogo del sitio", async () => {
  const noAuth = await call(adminMenu, "/api/admin/menu?check=1");
  assert.equal(noAuth.status, 401);
  const r = await call(adminMenu, "/api/admin/menu?check=1", { headers: ADMIN });
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
  assert.equal(r.data.inSync, true);
  assert.deepEqual(r.data.counts, { categories: CATS.length, items: CATS.flatMap(c => c.items).length, options: r.data.dbCounts.options });
  assert.equal(r.data.dbCounts.categories, r.data.counts.categories);
  assert.equal(r.data.dbCounts.items, r.data.counts.items);
});

test("admin menu: un plato agotado en caliente NO cuenta como deriva", async () => {
  const off = await call(adminMenu, "/api/admin/menu", { method: "POST", headers: ADMIN, body: { id: "r2", available: false } });
  assert.equal(off.status, 200);
  const chk = await call(adminMenu, "/api/admin/menu?check=1", { headers: ADMIN });
  assert.equal(chk.data.inSync, true, "agotar un plato es operación, no desincronización");
  assert.deepEqual(chk.data.drift.items.changed, []);
  await call(adminMenu, "/api/admin/menu", { method: "POST", headers: ADMIN, body: { id: "r2", available: true } });
});

test("admin menu: publicar la carta (action sync) es idempotente y conserva agotados", async () => {
  // Agotar un plato y publicar: la publicación no lo vuelve a habilitar
  await call(adminMenu, "/api/admin/menu", { method: "POST", headers: ADMIN, body: { id: "r3", available: false } });
  const first = await call(adminMenu, "/api/admin/menu", { method: "POST", headers: ADMIN, body: { action: "sync" } });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.ok, true);
  assert.equal(first.data.inSync, true);
  assert.equal(first.data.counts.items, CATS.flatMap(c => c.items).length);
  const menu = await call(menuHandler, "/api/menu");
  const r3 = menu.data.menu.flatMap(c => c.items).find(i => i.id === "r3");
  assert.equal(r3.available, false, "publicar no revierte los agotados del panel");
  // El catálogo sigue completo y con las reglas build intactas
  const tal = menu.data.menu.find(c => c.k === "tal");
  assert.ok(tal && tal.items.length === 3);
  assert.ok(tal.items.every(i => i.build && i.build.min >= 1));
  // Segunda publicación: ya está al día → changed false
  const again = await call(adminMenu, "/api/admin/menu", { method: "POST", headers: ADMIN, body: { action: "sync" } });
  assert.equal(again.status, 200);
  assert.equal(again.data.changed, false);
  // Rehabilitar r3 y verificar que vuelve a estar disponible
  await call(adminMenu, "/api/admin/menu", { method: "POST", headers: ADMIN, body: { id: "r3", available: true } });
});

test("admin menu: sync valida force y requiere admin", async () => {
  const noAuth = await call(adminMenu, "/api/admin/menu", { method: "POST", body: { action: "sync" } });
  assert.equal(noAuth.status, 401);
  const badForce = await call(adminMenu, "/api/admin/menu", { method: "POST", headers: ADMIN, body: { action: "sync", force: "si" } });
  assert.equal(badForce.status, 422);
  assert.equal(badForce.data.error, "invalid_force");
});

test("GET /api/menu responde ETag estable y 304 con If-None-Match", async () => {
  const r1 = await call(menuHandler, "/api/menu");
  assert.equal(r1.status, 200);
  const etag = r1.headers.get("etag");
  assert.match(etag, /^"m[0-9a-f]+"$/);
  // Mismo catálogo → mismo ETag
  const r2 = await call(menuHandler, "/api/menu");
  assert.equal(r2.headers.get("etag"), etag);
  // Con If-None-Match → 304 sin cuerpo
  const res304 = await menuHandler(new Request("https://feinkost.vercel.app/api/menu", {
    headers: { "If-None-Match": etag },
  }));
  assert.equal(res304.status, 304);
  assert.equal(await res304.text(), "");
  assert.equal(res304.headers.get("etag"), etag);
  // Otro ETag → 200 con la carta
  const r200 = await call(menuHandler, "/api/menu", { headers: { "If-None-Match": '"otro"' } });
  assert.equal(r200.status, 200);
  assert.ok(r200.data.menu.length > 0);
  // HEAD no trae cuerpo
  const head = await menuHandler(new Request("https://feinkost.vercel.app/api/menu", { method: "HEAD" }));
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  assert.equal(head.headers.get("etag"), etag);
});

/* ===== Publicador: protección anti-borrado y force ===== */

test("publishMenu sin force no reescribe si ya está en sincronía; con force sí", async () => {
  const { publishMenu } = await import("../server/menu-sync.js");
  const total = CATS.flatMap(c => c.items).length;
  const quiet = await publishMenu();
  assert.equal(quiet.ok, true);
  assert.equal(quiet.changed, false, "sin cambios no se escribe de nuevo");
  assert.equal(quiet.counts.items, total);
  const forced = await publishMenu({ force: true });
  assert.equal(forced.ok, true);
  assert.equal(forced.changed, true, "force reemplaza aunque coincida");
  assert.equal(forced.counts.items, total);
  // Tras el reemplazo forzado la carta sigue completa y en sincronía
  const chk = await call(adminMenu, "/api/admin/menu?check=1", { headers: ADMIN });
  assert.equal(chk.data.inSync, true);
  assert.equal(chk.data.dbCounts.items, total);
});

test("la RPC sync_menu_catalog se niega a vaciar la carta salvo force (anti-borrado)", async () => {
  const { memRpc, mem } = await import("../server/memory.js");
  const total = CATS.flatMap(c => c.items).length;
  const tiny = memRpc("sync_menu_catalog", {
    p_categories: [{ key: "tal", name: "x", position: 0 }],
    p_items: [{ id: "zz", category_key: "tal", name: "x", price: 1 }],
    p_options: [],
  });
  assert.equal(tiny.ok, false);
  assert.equal(tiny.error, "would_shrink");
  assert.match(tiny.message, /1 platos/);
  assert.equal(mem.items.length, total, "la carta publicada quedó intacta");
  // Con p_force el reemplazo es intencional
  const forced = memRpc("sync_menu_catalog", {
    p_categories: [{ key: "tal", name: "x", position: 0 }],
    p_items: [{ id: "zz", category_key: "tal", name: "x", price: 1 }],
    p_options: [],
    p_force: true,
  });
  assert.equal(forced.ok, true);
  assert.equal(mem.items.length, 1);
  // y se puede volver a publicar la carta completa
  const back = await call(adminMenu, "/api/admin/menu", { method: "POST", headers: ADMIN, body: { action: "sync" } });
  assert.equal(back.status, 200, JSON.stringify(back.data));
  assert.equal(back.data.counts.items, total);
});

test("syncErrorStatus: would_shrink es 409, no_configured 503 y el resto 500", async () => {
  const mod = await import("../api/admin/menu.js");
  assert.equal(typeof mod.syncErrorStatus, "function");
  assert.equal(mod.syncErrorStatus("would_shrink"), 409);
  assert.equal(mod.syncErrorStatus("not_configured"), 503);
  assert.equal(mod.syncErrorStatus("sync_failed"), 500);
  assert.equal(mod.syncErrorStatus(undefined), 500);
});

/* ===== Editor de la carta: leer, guardar (precio/foto/ingredientes) y foto ===== */

test("admin menu ?edit=1: devuelve la carta publicada como catálogo editable y requiere admin", async () => {
  const noAuth = await call(adminMenu, "/api/admin/menu?edit=1");
  assert.equal(noAuth.status, 401);
  const r = await call(adminMenu, "/api/admin/menu?edit=1", { headers: ADMIN });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ok, true);
  assert.ok(Array.isArray(r.data.catalog) && r.data.catalog.length >= 5);
  const tal = r.data.catalog.find(c => c.key === "tal");
  assert.ok(tal, "la categoría tal está");
  const myroll = tal.items.find(i => i.id === "myroll");
  assert.deepEqual(myroll.build, { min: 2, max: 4 });
  assert.equal(myroll.variants.length, 2);
  assert.ok(myroll.extras.length >= 10);
  // Los campos editables están todos
  for (const k of ["id", "name", "description", "price", "img", "featured", "available", "variants", "extras", "build"]) {
    assert.ok(k in myroll, `falta ${k}`);
  }
});

test("admin menu action save: cambia precio, foto, descripción e ingredientes y se ve en /api/menu", async () => {
  const before = await call(adminMenu, "/api/admin/menu?edit=1", { headers: ADMIN });
  const catalog = structuredClone(before.data.catalog);
  const tal = catalog.find(c => c.key === "tal");
  const myroll = tal.items.find(i => i.id === "myroll");
  // Editar: precio, foto (data URL de 1x1 webp), descripción, un extra con precio y uno nuevo
  myroll.price = 4200;
  myroll.description = "Armado nuevo con ingredientes frescos.";
  myroll.img = "data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/vuUAAA=";
  myroll.extras.find(e => e.id === "palta").price = 900;
  myroll.extras.push({ id: "jengibre", name: "Jengibre encurtido", price: 600 });
  myroll.variants.push({ id: "temporada", name: "Frito en panko + sésamo", price: 1200 });
  const save = await call(adminMenu, "/api/admin/menu", {
    method: "POST", headers: ADMIN,
    body: { action: "save", catalog },
  });
  assert.equal(save.status, 200, JSON.stringify(save.data));
  assert.equal(save.data.ok, true);
  assert.equal(save.data.changed, true);

  // La carta pública lo refleja
  const pub = await call(menuHandler, "/api/menu");
  const pubMyroll = pub.data.menu.flatMap(c => c.items).find(i => i.id === "myroll");
  assert.equal(pubMyroll.p, 4200);
  assert.equal(pubMyroll.d, "Armado nuevo con ingredientes frescos.");
  assert.equal(pubMyroll.extras.find(e => e.id === "palta").p, 900);
  assert.equal(pubMyroll.extras.find(e => e.id === "jengibre").p, 600);
  assert.equal(pubMyroll.variants.find(v => v.id === "temporada").p, 1200);
  assert.ok(pubMyroll.img.startsWith("data:image/webp;base64,"), "la foto subida viaja en la carta pública");
  assert.deepEqual(pubMyroll.build, { min: 2, max: 4 }, "la regla de armado se conserva");

  // Un pedido usa el precio nuevo
  const order = await call(orders, "/api/orders", {
    method: "POST", headers: { "x-forwarded-for": "203.0.113.77" },
    body: { items: [{ key: "myroll|clasico|palta,jengibre", qty: 1 }], clientToken: "tok_edit_" + Math.random().toString(36).slice(2, 10) },
  });
  assert.equal(order.status, 201, JSON.stringify(order.data));
  assert.equal(order.data.total, 4200 + 900 + 600);

  // Restaurar la carta original (CATS) para el resto de los tests
  const back = await call(adminMenu, "/api/admin/menu", { method: "POST", headers: ADMIN, body: { action: "sync" } });
  assert.equal(back.status, 200, JSON.stringify(back.data));
  const after = await call(menuHandler, "/api/menu");
  assert.equal(after.data.menu.flatMap(c => c.items).find(i => i.id === "myroll").p, 3900);
});

test("admin menu action save: valida el catálogo y no guarda nada si es inválido", async () => {
  const before = await call(menuHandler, "/api/menu");
  const countBefore = before.data.menu.length;
  const bad = await call(adminMenu, "/api/admin/menu", {
    method: "POST", headers: ADMIN,
    body: { action: "save", catalog: [{ key: "tal", name: "X", items: [{ id: "a", name: "A", price: -1 }] }] },
  });
  assert.equal(bad.status, 422);
  assert.equal(bad.data.error, "invalid_price");
  const empty = await call(adminMenu, "/api/admin/menu", {
    method: "POST", headers: ADMIN, body: { action: "save", catalog: [] },
  });
  assert.equal(empty.status, 422);
  assert.equal(empty.data.error, "empty_catalog");
  const noAuth = await call(adminMenu, "/api/admin/menu", { method: "POST", body: { action: "save", catalog: [] } });
  assert.equal(noAuth.status, 401);
  // La carta publicada sigue intacta
  const after = await call(menuHandler, "/api/menu");
  assert.equal(after.data.menu.length, countBefore);
});

test("admin photo: sube una foto (WebP/PNG/JPEG por magic bytes), valida y requiere admin", async () => {
  const { fetch: photoHandler } = await import("../api/photo.js");
  const callPhoto = async (body, headers = ADMIN) => {
    const res = await photoHandler(new Request("https://feinkost.vercel.app/api/photo", {
      method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
    }));
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch {}
    return { status: res.status, data };
  };
  const noAuth = await callPhoto({ dataUrl: "data:image/webp;base64,AAAA" }, {});
  assert.equal(noAuth.status, 401);

  // PNG 1x1 real (magic bytes PNG)
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  const ok = await callPhoto({ dataUrl: png });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.ok, true);
  assert.match(ok.data.name, /^menu-[0-9a-f]{16}\.png$/);
  assert.ok(ok.data.img, "devuelve la URL de la foto");
  // Misma foto otra vez → mismo nombre (content-addressed)
  const again = await callPhoto({ dataUrl: png });
  assert.equal(again.data.name, ok.data.name);

  // Basura: no es imagen
  const notImg = await callPhoto({ dataUrl: "data:image/png;base64,aGVsbG8gbXVuZG8gZXN0byBubyBlcyB1bmEgaW1hZ2Vu" });
  assert.equal(notImg.status, 422);
  assert.equal(notImg.data.error, "invalid_photo");
  // Tipo no aceptado
  const gif = await callPhoto({ dataUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" });
  assert.equal(gif.status, 422);
  // Cuerpo que no es data URL de imagen
  const badBody = await callPhoto({ dataUrl: "javascript:alert(1)" });
  assert.equal(badBody.status, 422);
  const noBody = await callPhoto({});
  assert.equal(noBody.status, 422);
});

test("photo (modo memoria): sirve la foto subida y rechaza nombres raros o fuera de memoria", async () => {
  const { fetch: photoHandler } = await import("../api/photo.js");
  const { fetch: servePhoto } = await import("../api/photo.js");
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  const up = await photoHandler(new Request("https://feinkost.vercel.app/api/photo", {
    method: "POST", headers: { "Content-Type": "application/json", ...ADMIN }, body: JSON.stringify({ dataUrl: png }),
  }));
  const upData = await up.json();
  assert.equal(upData.ok, true);
  assert.equal(upData.img, `/api/photo?name=${upData.name}`);
  // Se sirve con su content-type
  const got = await servePhoto(new Request(`https://feinkost.vercel.app${upData.img}`));
  assert.equal(got.status, 200);
  assert.equal(got.headers.get("content-type"), "image/png");
  assert.equal((await got.arrayBuffer()).byteLength > 0, true);
  // Nombre con ruta o inexistente → 404
  const bad = await servePhoto(new Request("https://feinkost.vercel.app/api/photo?name=../../etc/passwd"));
  assert.equal(bad.status, 404);
  const missing = await servePhoto(new Request("https://feinkost.vercel.app/api/photo?name=menu-0000000000000000.png"));
  assert.equal(missing.status, 404);
});

test("admin menu action save: protege de borrar la carta por error (would_shrink) y force lo permite", async () => {
  const before = await call(adminMenu, "/api/admin/menu?edit=1", { headers: ADMIN });
  const catalog = structuredClone(before.data.catalog);
  const total = catalog.reduce((a, c) => a + c.items.length, 0);
  // Recorte a 2 categorías con 1 plato cada una (mucho menos de la mitad)
  const shrunk = catalog.slice(0, 2).map(c => ({ ...c, items: c.items.slice(0, 1) }));
  const res = await call(adminMenu, "/api/admin/menu", {
    method: "POST", headers: ADMIN, body: { action: "save", catalog: shrunk },
  });
  assert.equal(res.status, 409, JSON.stringify(res.data));
  assert.equal(res.data.error, "would_shrink");
  assert.match(res.data.message, /2 platos/);
  const mid = await call(menuHandler, "/api/menu");
  assert.equal(mid.data.menu.flatMap(c => c.items).length, total, "la carta publicada quedó intacta");
  // Con force se aplica de verdad
  const forced = await call(adminMenu, "/api/admin/menu", {
    method: "POST", headers: ADMIN, body: { action: "save", catalog: shrunk, force: true },
  });
  assert.equal(forced.status, 200, JSON.stringify(forced.data));
  assert.equal(forced.data.counts.items, 2);
  const after = await call(menuHandler, "/api/menu");
  assert.equal(after.data.menu.flatMap(c => c.items).length, 2);
  assert.equal(after.data.menu.length, 2);
  // force con tipo inválido se rechaza
  const badForce = await call(adminMenu, "/api/admin/menu", {
    method: "POST", headers: ADMIN, body: { action: "save", catalog: shrunk, force: "yes" },
  });
  assert.equal(badForce.status, 422);
  assert.equal(badForce.data.error, "invalid_force");
  // Restaurar la carta completa para el resto de la suite
  const back = await call(adminMenu, "/api/admin/menu", { method: "POST", headers: ADMIN, body: { action: "sync" } });
  assert.equal(back.status, 200, JSON.stringify(back.data));
  assert.equal(back.data.counts.items, total);
});
