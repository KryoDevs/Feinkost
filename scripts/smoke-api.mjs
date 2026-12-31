#!/usr/bin/env node
/**
 * Smoke test de la API contra un servidor local o producción.
 *   node scripts/smoke-api.mjs [baseUrl]
 * Por defecto http://localhost:3000. No requiere red externa salvo el propio server.
 */
const args = process.argv.slice(2);
const readonly = args.includes("--readonly");
const base = (args.find(a => !a.startsWith("--")) || "http://localhost:3000").replace(/\/$/, "");
let fails = 0;
const ok = (c, m) => { console.log((c ? "OK   " : "FALLA") + " " + m); if (!c) fails++; };

async function call(method, path, body, headers = {}) {
  try {
    const res = await fetch(base + path, {
      method,
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch {}
    return { status: res.status, data, text };
  } catch (e) {
    return { status: 0, error: e.message };
  }
}

const menu = await call("GET", "/api/menu");
ok(menu.status === 200 && menu.data?.ok, `GET /api/menu → ${menu.status} (${menu.data?.source})`);
ok(Array.isArray(menu.data?.menu) && menu.data.menu.length >= 5, "menú con al menos 5 categorías");

const health = await call("GET", "/api/health");
ok(health.status === 200 && health.data?.status === "ok", `GET /api/health → ${health.status}/${health.data?.status}`);

const noItems = await call("POST", "/api/orders", { items: [] });
ok(noItems.status === 422 && noItems.data?.error === "no_items", `pedido vacío → 422 (${noItems.data?.error})`);

const badItem = await call("POST", "/api/orders", { items: [{ key: "hack", qty: 1 }] });
ok(badItem.status === 422 && badItem.data?.error === "invalid_item", `ítem inválido → 422 (${badItem.data?.error})`);

const badQty = await call("POST", "/api/orders", { items: [{ key: "r1", qty: 999 }] });
ok(badQty.status === 422 && badQty.data?.error === "invalid_qty", `cantidad inválida → 422 (${badQty.data?.error})`);

const badId = await call("GET", "/api/order?id=123");
ok(badId.status === 400, `id inválido → 400`);
const unknown = await call("GET", "/api/order?id=3f2b8c1e-9a4d-4f6b-8c2e-1d5a7b9c0e3f");
ok(unknown.status === 404, `id inexistente → 404`);

const unauth = await call("GET", "/api/admin/orders");
ok(unauth.status === 401, `admin sin token → 401`);
const badToken = await call("GET", "/api/admin/orders", null, { "X-Admin-Token": "nope" });
ok(badToken.status === 401, `admin con token malo → 401`);

if (readonly) {
  console.log("   (modo --readonly: no se crean pedidos ni se llama a admin)");
  console.log(fails ? `\n${fails} FALLAS` : "\nTodo OK (readonly)");
  process.exit(fails ? 1 : 0);
}

const token = "smoke_" + Math.random().toString(36).slice(2, 12);
const created = await call("POST", "/api/orders", {
  items: [{ key: "r1", qty: 2 }, { key: "sb1|camaron|palta", qty: 1 }],
  name: "Smoke Test", notes: "sin cebolla", clientToken: token,
});
ok(created.status === 201 && created.data?.ok, `POST /api/orders → ${created.status}: ${JSON.stringify(created.data).slice(0, 140)}`);
ok(created.data?.total === 2 * 4500 + (6900 + 1000 + 700), `total recalculado en servidor = ${created.data?.total}`);
ok(/^[A-Z0-9]{6}$/.test(created.data?.shortCode || ""), `código corto: ${created.data?.shortCode}`);
ok(created.data?.status === "pending", "estado inicial pending");

// idempotencia
const again = await call("POST", "/api/orders", {
  items: [{ key: "r1", qty: 2 }], name: "Smoke Test", clientToken: token,
});
ok(again.status === 200 && again.data?.idempotent === true && again.data?.id === created.data?.id, `reintento idempotente → ${again.status}`);

const id = created.data?.id;
const lookup = await call("GET", `/api/order?id=${id}`);
ok(lookup.status === 200 && lookup.data?.shortCode === created.data?.shortCode, `GET /api/order → ${lookup.status}`);
ok(!("name" in (lookup.data || {})) && !("notes" in (lookup.data || {})), "la consulta pública no expone nombre/notas");

const adminToken = process.env.ORDER_WEBHOOK_TOKEN || "";
if (adminToken) {
  const list = await call("GET", "/api/admin/orders?limit=5", null, { "X-Admin-Token": adminToken });
  ok(list.status === 200 && Array.isArray(list.data?.orders), `admin lista pedidos → ${list.status} (${list.data?.orders?.length || 0})`);
  const st = await call("POST", "/api/admin/status", { id, status: "confirmed" }, { "X-Admin-Token": adminToken });
  ok(st.status === 200 && st.data?.status === "confirmed", `cambiar estado → ${st.status}/${st.data?.status}`);
  const after = await call("GET", `/api/order?id=${id}`);
  ok(after.data?.status === "confirmed", `estado visible públicamente: ${after.data?.status}`);
  const metrics = await call("GET", "/api/admin/metrics", null, { "X-Admin-Token": adminToken });
  ok(metrics.status === 200 && metrics.data?.orders?.total >= 1, `métricas → total=${metrics.data?.orders?.total}`);
  const prom = await call("GET", "/api/admin/metrics?format=prom", null, { "X-Admin-Token": adminToken });
  ok(prom.status === 200 && /feinkost_orders_total \d+/.test(prom.text || ""), "métricas Prometheus");
  const badSt = await call("POST", "/api/admin/status", { id, status: "inventado" }, { "X-Admin-Token": adminToken });
  ok(badSt.status === 422, `estado inválido → 422`);
  // dejar el pedido de prueba cancelado para no ensuciar las ventas de producción
  await call("POST", "/api/admin/status", { id, status: "cancelled" }, { "X-Admin-Token": adminToken });
} else {
  console.log("   (sin ORDER_WEBHOOK_TOKEN: se omiten las pruebas de admin)");
}

console.log(fails ? `\n${fails} FALLAS` : "\nTodo OK");
process.exit(fails ? 1 : 0);
