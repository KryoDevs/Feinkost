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

// La carta publicada en la BD debe coincidir con la del código (CATS): si hay
// deriva, el sitio está sirviendo una carta vieja (p. ej. tras desplegar).
// Solo se comprueba si hay token de admin (el endpoint es privado).
if (process.env.ORDER_WEBHOOK_TOKEN) {
  const chk = await call("GET", "/api/admin/menu?check=1", null, { "X-Admin-Token": process.env.ORDER_WEBHOOK_TOKEN });
  ok(chk.status === 200 && chk.data?.ok, `deriva código↔BD → ${chk.status} (inSync=${chk.data?.inSync})`);
  if (chk.status === 200 && chk.data) {
    ok(chk.data.inSync === true,
      `la carta de la BD coincide con CATS (BD: ${JSON.stringify(chk.data.dbCounts)} · código: ${JSON.stringify(chk.data.counts)})`);
  }
}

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

const noFeedback = await call("POST", "/api/feedback", { message: "" });
ok(noFeedback.status === 422 && noFeedback.data?.error === "empty_message", `feedback vacío → 422 (${noFeedback.data?.error})`);
const badFeedback = await call("POST", "/api/feedback", { kind: "inventado", message: "hola" });
ok(badFeedback.status === 422 && badFeedback.data?.error === "invalid_kind", `feedback con tipo inválido → 422 (${badFeedback.data?.error})`);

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

const fbToken = "smoke_fb_" + Math.random().toString(36).slice(2, 12);
const fb = await call("POST", "/api/feedback", { kind: "suggestion", message: "Prueba automática de humo (se puede ignorar).", contact: "smoke@example.com", clientToken: fbToken });
ok(fb.status === 201 && fb.data?.ok, `POST /api/feedback → ${fb.status}: ${JSON.stringify(fb.data).slice(0, 100)}`);
const fbAgain = await call("POST", "/api/feedback", { kind: "suggestion", message: "Prueba automática de humo (se puede ignorar).", clientToken: fbToken });
ok(fbAgain.status === 200 && fbAgain.data?.idempotent === true && fbAgain.data?.id === fb.data?.id, `feedback idempotente → ${fbAgain.status}`);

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
  const daily = await call("GET", "/api/admin/metrics?daily=7", null, { "X-Admin-Token": adminToken });
  ok(daily.status === 200 && Array.isArray(daily.data?.daily?.daily) && daily.data.daily.daily.length === 7, `métricas por día → ${daily.status} (${daily.data?.daily?.daily?.length} días)`);
  ok(daily.data?.daily?.daily?.some(d => d.orders >= 1), "la serie diaria incluye el pedido de prueba");
  const menuAdmin = await call("GET", "/api/admin/menu", null, { "X-Admin-Token": adminToken });
  ok(menuAdmin.status === 200 && Array.isArray(menuAdmin.data?.items) && menuAdmin.data.items.length >= 10, `menú (admin) → ${menuAdmin.status} (${menuAdmin.data?.items?.length} platos)`);
  const probe = menuAdmin.data?.items?.find(i => i.id === "r1") || menuAdmin.data?.items?.[0];
  if (probe) {
    const off = await call("POST", "/api/admin/menu", { id: probe.id, available: false }, { "X-Admin-Token": adminToken });
    ok(off.status === 200 && off.data?.available === false, `marcar agotado → ${off.status}`);
    const on = await call("POST", "/api/admin/menu", { id: probe.id, available: true }, { "X-Admin-Token": adminToken });
    ok(on.status === 200 && on.data?.available === true, `volver a disponible → ${on.status}`);
  }
  // Editor de la carta: leer el catálogo editable y guardarlo sin cambios
  const edit = await call("GET", "/api/admin/menu?edit=1", null, { "X-Admin-Token": adminToken });
  const catEdit = edit.data?.catalog;
  ok(edit.status === 200 && Array.isArray(catEdit) && catEdit.length >= 5, `carta editable → ${edit.status} (${catEdit?.length || 0} categorías)`);
  if (Array.isArray(catEdit)) {
    const firstItem = catEdit.flatMap(c => c.items || [])[0];
    ok(!!firstItem && "price" in firstItem && "variants" in firstItem && "extras" in firstItem && "build" in firstItem,
      "cada plato editable trae precio, variantes, extras y armado");
    // Guardar el mismo catálogo: no debe cambiar nada (idempotente)
    const same = await call("POST", "/api/admin/menu", { action: "save", catalog: catEdit }, { "X-Admin-Token": adminToken });
    ok(same.status === 200 && same.data?.ok && same.data.changed === false,
      `guardar la carta sin cambios → ${same.status} (changed=${same.data?.changed})`);
    // Un catálogo inválido se rechaza sin tocar la BD
    const badSave = await call("POST", "/api/admin/menu",
      { action: "save", catalog: [{ key: "tal", name: "X", items: [{ id: "x", name: "X", price: -1 }] }] },
      { "X-Admin-Token": adminToken });
    ok(badSave.status === 422, `carta inválida → ${badSave.status} (${badSave.data?.error})`);
  }
  if (!readonly) {
    // Foto: 1x1 PNG válido debe subirse al bucket `menu` y devolver su URL
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    const photo = await call("POST", "/api/photo", { dataUrl: png }, { "X-Admin-Token": adminToken });
    ok(photo.status === 200 && photo.data?.ok && /^menu-[0-9a-f]{16}\.png$/.test(photo.data?.name || ""),
      `subir foto → ${photo.status} (${photo.data?.name || photo.data?.error})`);
    ok(typeof photo.data?.img === "string" && /^\/api\/photo\?name=menu-|\/storage\/v1\/object\/public\/menu\//.test(photo.data?.img || ""),
      `URL de la foto: ${photo.data?.img}`);
    const junk = await call("POST", "/api/photo", { dataUrl: "data:image/png;base64,aGVsbG8gbXVuZG8=" }, { "X-Admin-Token": adminToken });
    ok(junk.status === 422 && junk.data?.error === "invalid_photo", `foto que no es imagen → ${junk.status} (${junk.data?.error})`);
  }
  const badSt = await call("POST", "/api/admin/status", { id, status: "inventado" }, { "X-Admin-Token": adminToken });
  ok(badSt.status === 422, `estado inválido → 422`);
  const inbox = await call("GET", "/api/admin/feedback?limit=5", null, { "X-Admin-Token": adminToken });
  ok(inbox.status === 200 && Array.isArray(inbox.data?.feedback), `admin lista feedback → ${inbox.status} (${inbox.data?.feedback?.length || 0})`);
  ok(inbox.data?.feedback?.some(f => f.id === fb.data?.id), "el mensaje de humo aparece en el buzón");
  const handled = await call("POST", "/api/admin/feedback", { id: fb.data?.id, handled: true }, { "X-Admin-Token": adminToken });
  ok(handled.status === 200 && handled.data?.handled === true, `marcar feedback atendido → ${handled.status}`);
  // dejar el pedido de prueba cancelado para no ensuciar las ventas de producción
  await call("POST", "/api/admin/status", { id, status: "cancelled" }, { "X-Admin-Token": adminToken });
} else {
  console.log("   (sin ORDER_WEBHOOK_TOKEN: se omiten las pruebas de admin)");
}

console.log(fails ? `\n${fails} FALLAS` : "\nTodo OK");
process.exit(fails ? 1 : 0);
