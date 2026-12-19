import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { JSDOM } from "jsdom";
const read = (f) => readFileSync(f, "utf8");
test("Migración, compras, permisos, ventas y reversión", async () => {
  const db = new PGlite();
  const owner = crypto.randomUUID(),
    seller = crypto.randomUUID(),
    other = crypto.randomUUID();
  const run = (sql) => db.exec(sql);
  const stock = async () =>
    (await db.query("select stock,cost from gp_products where id=1")).rows[0];
  try {
    await run(`create role anon;create role authenticated;create schema auth;create schema storage;
 create table auth.users(id uuid primary key);
 insert into auth.users values('${owner}'),('${seller}'),('${other}');
 create function auth.uid() returns uuid language sql stable as $$select current_setting('app.uid')::uuid$$;
 grant usage on schema auth to authenticated;
 create table storage.buckets(id text,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
 create table storage.objects(bucket_id text,name text);
 set app.uid='${owner}';`);
    await run(read("supabase/schema.sql"));
    await run(
      "insert into gp_categories(name) values('A');insert into gp_suppliers(name) values('B');select gp_create_product(1,'P',10,10,2,2,6);",
    );
    await run(read("supabase/004.sql"));
    await run(
      `set role authenticated;select gp_assign('${seller}',20);select gp_create_product(1,'Q',1,0,2,1,5)`,
    );
    const batch = `select gp_batch(1,current_date,'${crypto.randomUUID()}','[{"product":1,"qty":10,"total":40},{"product":2,"qty":3,"total":6}]')`;
    await run(batch);
    await run(batch);
    assert.deepEqual(await stock(), { stock: 20, cost: "3.000000" });
    await assert.rejects(
      run(
        batch
          .replace('"product":2', '"product":99')
          .replace(/[a-f0-9-]{36}/, crypto.randomUUID()),
      ),
    );
    assert.equal((await stock()).stock, 20);
    await run(`set app.uid='${other}'`);
    assert.equal(await stock(), undefined);
    await run(`set app.uid='${seller}'`);
    await assert.rejects(run("select gp_set_prices(1,1,1)"));
    const sale = `select gp_register_sale(null,'Yape',10,12,'[{"product_id":1,"quantity":2}]','${crypto.randomUUID()}')`;
    await assert.rejects(
      run(sale.replace('"quantity":2', '"quantity":22')),
      /Stock insuficiente/,
    );
    await run(sale);
    await run(sale);
    assert.equal(await stock(), undefined);
    assert.equal(
      (await db.query("select stock from gp_catalog() where id=1")).rows[0]
        .stock,
      18,
    );
    await assert.rejects(run("select gp_reverse(1,'Anulación','error')"));
    await run(
      `set app.uid='${owner}';select gp_reverse(1,'Devolución','error')`,
    );
    await assert.rejects(run("select gp_reverse(1,'Anulación','error')"));
    assert.equal((await stock()).stock, 20);
    await assert.rejects(
      run(
        "select gp_adjust_stock(1,'Salida',1,'',current_date,gen_random_uuid())",
      ),
    );
    await assert.rejects(
      run(
        "select gp_adjust_stock(1,'Salida',21,'Merma',current_date,gen_random_uuid())",
      ),
    );
    await run("select gp_edit(1,1,'P',10,1,6,false,null)");
    await assert.rejects(
      run(sale.replace(/[a-f0-9-]{36}/, crypto.randomUUID())),
      /Producto no disponible/,
    );
  } finally {
    await db.close();
  }
});
test("Inicio, navegación y calculadora", async () => {
  const { window } = new JSDOM(read("index.html"), {
    url: "https://example.org/gela-pack/",
  });
  window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  window.scrollTo = () => {};
  for (const k of ["window", "document", "location", "localStorage"])
    globalThis[k] = window[k];
  globalThis.BroadcastChannel = undefined;
  const tables = {
    gp_profile: { role: "admin" },
    gp_products: [
      {
        id: 1,
        name: "Vaso",
        category_id: 1,
        units_per_pack: 10,
        minimum_stock: 1,
        cost: 2,
        price: 6,
        stock: 20,
        active: true,
      },
    ],
    gp_categories: [{ id: 1, name: "Vasos" }],
    gp_suppliers: [{ id: 1, name: "Proveedor" }],
    gp_purchases: [
      {
        id: 1,
        product_id: 1,
        supplier_id: 1,
        operation_date: "2026-01-01",
        quantity: 1,
        total: 4,
      },
    ],
    gp_movements: [
      {
        id: 1,
        product_id: 1,
        movement_type: "Entrada",
        quantity: 1,
        reason: "Compra",
        purchase_id: 1,
        operation_date: "2026-01-01",
      },
    ],
  };
  globalThis.fetch = async (url) => {
    const path = new URL(url.url || url).pathname.split("/").pop();
    const result =
      path === "token"
        ? {
            access_token: "test",
            refresh_token: "test",
            expires_in: 3600,
            token_type: "bearer",
            user: { id: crypto.randomUUID() },
          }
        : tables[path] || [];
    return Response.json(result);
  };
  await import("./app.js");
  await new Promise((resolve) => setTimeout(resolve, 100));
  const $ = (s) => document.querySelector(s);
  assert.equal(
    $("#login-form").hidden,
    false,
    $("#connection-status").textContent,
  );
  $("#login-email").value = "test@example.org";
  $("#login-password").value = "local-test";
  await $("#login-form").onsubmit({ preventDefault() {} });
  assert.ok($("#connection-gate").hidden, $("#connection-status").textContent);
  for (const page of [
    "inventario",
    "compras",
    "ventas",
    "movimientos",
    "costos",
    "reportes",
  ]) {
    location.hash = page;
    window.dispatchEvent(new window.Event("hashchange"));
    assert.equal($("#module-list").hidden, false);
    assert.ok($("#module-table th"));
    if (page === "reportes")
      assert.match(
        $("#module-metrics").textContent,
        /Total cobrado por ventas/,
      );
    if (page === "inventario") {
      $("#module-table button").click();
      assert.equal($("#p-name").value, "Vaso");
      assert.equal($("#p-stock"), null);
      assert.equal($("#p-pack").value, "");
      $("#close-dialog").click();
    }
    $("#module-action").click();
    assert.ok($("#dialog").open, page);

    if (page === "inventario") {
      for (const [id, v] of Object.entries({
        pack: 10,
        sheet: 29,
        stock: 9,
        price: 4,
      }))
        $("#p-" + id).value = v;
      $("#p-price").dispatchEvent(new window.Event("input"));
      assert.deepEqual(
        ["cost", "profit", "margin", "value"].map((k) => $("#p-" + k).value),
        ["2.90", "1.10", "27.50 %", "26.10"],
      );
      $("#p-price").value = 2;
      $("#p-price").oninput();
      assert.equal($("#below").hidden, false);
    }
    if (page === "compras") {
      $("#purchase-cat").value = "1";
      $("#purchase-cat").onchange();
      $("#purchase-product").value = "1";
      $("#purchase-product").onchange();
      $("#bundles").value = 3;
      $("#bundles").oninput();
      $("#packs").value = 10;
      $("#sheet-cost").value = 29;
      $("#sheet-cost").oninput();
      assert.equal($("#purchase-qty").value, "30");
      assert.equal($("#purchase-cost").value, "S/ 87.00");
      $("#add-line").click();
      assert.match($("#lines").textContent, /Vaso × 30/);
    }
    $("#close-dialog").click();
  }

  location.hash = "ventas";
  window.dispatchEvent(new window.Event("hashchange"));
  $("#access").click();
  assert.ok($("#approval"));
  $("#close-dialog").click();
  tables.gp_profile = { role: "seller", limit: 5, id: crypto.randomUUID() };
  tables.gp_sheet_catalog = [{ ...tables.gp_products[0], category: "Vasos" }];
  const seen = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    seen.push(new URL(url.url || url).pathname);
    return previousFetch(url);
  };
  await $("#login-form").onsubmit({ preventDefault() {} });
  location.hash = "reportes";
  window.dispatchEvent(new window.Event("hashchange"));
  assert.equal($("#module-title").textContent, "Ventas");
  assert.equal($("#access"), null);
  assert.ok($('[data-page="costos"]').hidden);
  assert.doesNotMatch($("#module-table").textContent, /Costo|Ganancia/);
  assert.match($("#module-table").textContent, /Vaso/);
  $("#module-action").click();
  $("#sale-cat").value = "1";
  $("#sale-cat").onchange();
  $("#sale-product").value = "1";
  $("#sale-product").onchange();
  $("#sale-qty").value = "1";
  $("#add-product").click();
  assert.match($("#cart-list").textContent, /Vaso/);
  $("#sale-payment").value = "Yape";
  window.confirm = () => true;
  await $("#dialog-form").onsubmit({ preventDefault() {} });
  assert.equal($("#dialog").open, false, $("#form-error")?.textContent);
  assert.ok(seen.some((path) => path.endsWith("/gp_register_sale")));
  assert.ok(!seen.some((path) => path.includes("/rest/v1/gp_")));
  window.close();
});

import { summarize, salesMargin } from "./reports.js";
test("Reportes con descuentos, costo histórico y reversión", () => {
  const date = "2026-12-01",
    sale = { date, total: 10, charged: 9, items: [{ qty: 2, cost: 3 }] };
  const rows = summarize(
    [{ date, total: 13 }],
    [sale, { ...sale, reversal: {} }, { ...sale, date: "2025-12-01" }],
    { start: date, end: date },
  );
  assert.deepEqual(rows, [
    { date, revenue: 9, discount: 1, spent: 13, qty: 2, cost: 6 },
  ]);
});

import { grossProfit } from "./reports.js";
test("Redondeo final de utilidades positivas y negativas", () => {
  assert.equal(grossProfit([{ revenue: 1, cost: 1.005 }]), -0.01);
  assert.equal(grossProfit([{ revenue: 1, cost: 0.995 }]), 0.01);
  assert.equal(
    grossProfit([
      { revenue: 1, cost: 0.994999 },
      { revenue: 1, cost: 0.994999 },
    ]),
    0.01,
  );
});

test("Reportes suma la ganancia por venta después del descuento", () => {
  const date = "2026-12-19";
  const products = [
    { id: 1, sheet: 23, packages: 12 },
    { id: 2, sheet: 24, packages: 12 },
  ];
  const sale = {
    date,
    total: 12.5,
    charged: 11.5,
    items: [
      { product: 1, qty: 3, price: 2.5, cost: 23 },
      { product: 2, qty: 2, price: 2.5, cost: 24 },
    ],
  };
  const range = { start: date, end: date };
  assert.equal(salesMargin([sale], products, range), 1.75);
  assert.equal(
    salesMargin([{ ...sale, charged: 12.5 }], products, range),
    2.75,
  );
  assert.equal(
    salesMargin(
      [sale, sale, { ...sale, reversal: {} }, { ...sale, date: "2026-12-18" }],
      products,
      range,
    ),
    3.5,
  );
  assert.equal(salesMargin([sale], products.slice(0, 1), range), null);
  assert.equal(salesMargin([], products, range), 0);
});
