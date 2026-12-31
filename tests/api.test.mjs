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

const { fetch: menu } = await import("../api/menu.js");
const { fetch: orders } = await import("../api/orders.js");
const { fetch: order } = await import("../api/order.js");
const { fetch: health } = await import("../api/health.js");
const { fetch: adminOrders } = await import("../api/admin/orders.js");
const { fetch: adminStatus } = await import("../api/admin/status.js");
const { fetch: adminMetrics } = await import("../api/admin/metrics.js");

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
  const r = await call(menu, "/api/menu");
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
  assert.equal(r.data.source, "db");
  assert.equal(r.data.menu.length, 6);
  const sb = r.data.menu.flatMap(c => c.items).find(i => i.id === "sb1");
  assert.equal(sb.variants.length, 4);
  assert.equal(sb.extras.length, 4);
});

test("GET /api/menu rechaza métodos no permitidos", async () => {
  const r = await call(menu, "/api/menu", { method: "POST" });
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
  const r = await call(orders, "/api/orders", {
    method: "POST", headers: { "x-forwarded-for": "203.0.113.8" },
    body: { items: [{ key: "r1", qty: 2 }, { key: "sb1|camaron|palta", qty: 1 }], name: "Test", clientToken: token },
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.idempotent, true);
  assert.equal(r.data.id, createdId);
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
