import { chromium } from "playwright-core";
import { preview } from "vite";
import assert from "node:assert/strict";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const base =
  "http://127.0.0.1:" + server.httpServer.address().port + "/gela-pack/";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const width of [360, 390, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    page.setDefaultTimeout(3000);
    const errors = [],
      calls = {};
    page.on("pageerror", (e) => errors.push(e.message));
    const p = {
      id: 1,
      name: "Vaso",
      category_id: 1,
      packages_per_sheet: 10,
      sheet_cost: 29,
      cost: 2.9,
      price: 4,
      minimum_stock: 0,
      stock: 9,
      active: true,
    };
    const date = new Date().toLocaleDateString("en-CA", {
      timeZone: "America/Lima",
    });
    const mock = {
      token: {
        access_token: "local",
        refresh_token: "local",
        expires_in: 3600,
        token_type: "bearer",
        user: { id: crypto.randomUUID() },
      },
      gp_profile: { role: "admin" },
      gp_categories: [
        { id: 1, name: "Vasos" },
        { id: 2, name: "Otros" },
      ],
      gp_products: [
        p,
        {
          ...p,
          id: 2,
          name: "Vendido",
          category_id: 2,
          cost: 23,
          sheet_cost: 23,
          packages_per_sheet: 12,
          price: 2.5,
        },
      ],
      gp_sale_items: [
        {
          id: 1,
          product_id: 2,
          sale_id: 1,
          quantity: 1,
          cost_at_sale: 23,
          price: 2.5,
          product_name: "Vendido",
        },
      ],
      gp_sales: [{ id: 1, total: 2.5, charged: 2.4, operation_date: date }],
      gp_suppliers: [{ id: 1, name: "Proveedor" }],
    };
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.hostname === "127.0.0.1") return route.continue();
      if (!url.hostname.endsWith(".supabase.co")) return route.abort();
      const key = url.pathname.split("/").pop();
      if (req.method() === "POST" && key !== "token")
        calls[key] = req.postDataJSON();
      if (key === "gp_correct_cost") {
        const payload = req.postDataJSON();
        if (payload.p_sale_item)
          mock.gp_sale_items[0].cost_at_sale = payload.p_cost;
        else mock.gp_products[1].cost = payload.p_cost;
      }
      return route.fulfill({
        json: mock[key] ?? [],
        headers: {
          "access-control-allow-origin": "*",
          "content-range": "0-0/0",
        },
      });
    });
    const $ = (s) => page.locator(s);
    const click = async (s) => {
      await $(s).click();
      if (s.startsWith("[data-page="))
        await page.waitForFunction(
          (selector) =>
            document.querySelector(selector).classList.contains("active"),
          s,
        );
    };
    const fit = async () =>
      assert.ok(
        await page.evaluate(() =>
          [
            document.documentElement,
            document.querySelector("#fields"),
            document.querySelector("#dialog"),
          ].every((x) => x.scrollWidth <= x.clientWidth + 2),
        ),
        "ancho " + width,
      );
    await page.goto(base + "#inventario");
    await $("#login-email").fill("test@example.org");
    await $("#login-password").fill("test");
    await click("#login-form button");
    await $("#module-table tbody").waitFor();
    assert.equal(
      await $(".stock-actions").nth(1).locator("button:disabled").count(),
      2,
    );
    await click("#module-action");
    await fit();
    for (const [id, v] of Object.entries({
      name: "Nuevo",
      pack: 10,
      sheet: 29,
      stock: 9,
      price: 4,
    }))
      await $("#p-" + id).fill(String(v));
    await $("#p-cat").selectOption("1");
    assert.equal(await $("#p-margin").inputValue(), "27.50 %");
    assert.equal(await $("#p-value").inputValue(), "26.10");
    await click("#save-dialog");
    await $("#dialog").waitFor({ state: "hidden" });
    assert.equal(calls.gp_sheet_product.p_stock, 9);
    await $(".stock-actions").first().locator("button").first().click();
    await fit();
    assert.equal(await $("#p-stock").count(), 0);
    assert.equal(await $("#p-pack").inputValue(), "10");
    await click("#cancel-dialog");
    await click('[data-tab="categories"]');
    assert.equal(
      await $(".stock-actions").nth(1).locator("button:disabled").count(),
      2,
    );
    await $(".stock-actions").first().locator(".remove").click();
    await fit();
    assert.equal(await $("#target").count(), 1);
    await click("#cancel-dialog");
    await click('[data-page="compras"]');
    await click("#module-action");
    await fit();
    await $("#purchase-supplier").selectOption("1");
    await $("#purchase-cat").selectOption("1");
    await $("#purchase-product").selectOption("1");
    await $("#bundles").fill("3");
    assert.equal(await $("#purchase-cost").inputValue(), "S/ 87.00");
    await $("#loose").fill("2");
    await $("#loose-total").fill("6");
    assert.equal(await $("#purchase-qty").inputValue(), "32");
    await click("#add-line");
    await click("#save-dialog");
    await $("#dialog").waitFor({ state: "hidden" });
    assert.equal(calls.gp_batch.p_lines[0].total, 93);
    await click('[data-page="costos"]');
    await $('[data-tab="average"]').waitFor();
    const row = $("#module-table tbody tr").nth(1);
    assert.match(await row.innerText(), /23\.33 %/);
    assert.match(await row.innerText(), /1\.92/);
    assert.match(await $("#module-metrics").innerText(), /43\.35/);
    await row.locator("button").click();
    assert.match(
      await $("#cost-comparison").innerText(),
      /Revisa el costo inicial/,
    );
    await fit();
    await click("#cancel-dialog");
    await click('[data-tab="average"]');
    assert.match(await row.innerText(), /-820.00 %/);
    assert.match(await $("#module-metrics").innerText(), /233\.10/);

    await click('[data-page="reportes"]');
    assert.equal(await $("#module-list").isVisible(), true);
    assert.equal(await $("#module-metrics .metric").count(), 3);
    assert.match(
      await $("#module-metrics .metric").nth(2).innerText(),
      /0\.48/,
    );
    assert.match(await $("#module-metrics").innerText(), /2\.40/);
    await click("#module-action");
    const dateField = $("#r-start");
    const first = await dateField.inputValue();
    await $("#r-end").fill(first);
    await click("#save-dialog");
    await $("#dialog").waitFor({ state: "hidden" });
    if (first !== date)
      assert.match(
        await $("#module-metrics strong").first().innerText(),
        /0\.00/,
      );
    await click("#module-action");
    await $("#r-end").fill(date);
    await click("#save-dialog");
    await $("#dialog").waitFor({ state: "hidden" });
    await click('[data-page="ventas"]');
    await click("#module-table tbody button");
    await click('[data-correct-item="1"]');
    await $("#corrected-cost").fill("1.916667");
    await $("#correction-reason").fill(
      "Costo de una plancha entre sus 12 paquetes",
    );
    await click("#save-dialog");
    await $("#dialog").waitFor({ state: "hidden" });
    assert.equal(calls.gp_correct_cost.p_sale_item, 1);
    assert.equal(calls.gp_correct_cost.p_previous, 23);
    await click('[data-page="reportes"]');
    assert.match(await $("#module-metrics").innerText(), /2\.40/);
    assert.equal(await $("#module-list").isVisible(), true);
    await click('[data-page="costos"]');
    await $("#module-table tbody tr").nth(1).locator("button").click();
    await click("#correct-average");
    await $("#corrected-cost").fill("1.916667");
    await $("#correction-reason").fill("Costo promedio comprobado");
    await click("#save-dialog");
    await $("#dialog").waitFor({ state: "hidden" });
    assert.equal(calls.gp_correct_cost.p_sale_item, null);
    assert.equal(await $("#report-day-filter").isVisible(), false);
    await click('[data-page="reportes"]');
    await $("#report-day").selectOption(date);
    const margin = $("#module-metrics .metric").nth(2);
    assert.match(await margin.innerText(), /Margen de ganancia del día/);
    assert.match(await margin.innerText(), /0\.48/);
    assert.equal(await $("#module-table tbody tr").count(), 1);
    await $("#report-day").selectOption("");
    assert.match(await margin.innerText(), /Margen de ganancia del periodo/);
    assert.match(await $("#module-table tbody").innerText(), /2\.40/);
    assert.doesNotMatch(
      await $("#module-metrics .metric").first().innerText(),
      /-20\.50|0\.48/,
    );
    assert.deepEqual(errors, []);
    console.log(
      width +
        " px OK · alta, edición, acciones bloqueadas, reasignación y compra mixta",
    );
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
