import { Client } from "pg";
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
const uid = () => crypto.randomUUID();
test("005 en una copia local de la base de ensayo anterior", async (t) => {
  const template = process.env.GELA_TEST_TEMPLATE;
  assert.match(template || "", /^gela_test_[a-f0-9]{32}$/);
  const opts = {
    host: "127.0.0.1",
    port: 55484,
    user: "postgres",
    database: "postgres",
    statement_timeout: 8000,
  };
  const master = new Client(opts);
  await master.connect();
  const name = "sheets_" + uid().replaceAll("-", "");
  try {
    await master.query("create database " + name + " template " + template);
  } finally {
    await master.end();
  }
  const a = new Client({ ...opts, database: name }),
    b = new Client({ ...opts, database: name });
  await Promise.all([a.connect(), b.connect()]);
  const run = async (sql, c = a) => (await c.query(sql)).rows;
  const one = async (sql, c = a) => (await run(sql, c))[0];
  const as = (id, c = a) =>
    run("set role authenticated;set app.uid='" + id + "'", c);
  try {
    const historic = "select * from gp_sale_items order by id";
    const before = await run(historic);
    assert.ok(before.length);
    await run(readFileSync("supabase/005.sql", "utf8"));
    await t.test(
      "Sin conversión de unidades anteriores ni cambios históricos",
      async () => {
        assert.deepEqual(await run(historic), before);
        assert.equal(
          (
            await run(
              "select id from gp_products where packages_per_sheet is not null or sheet_cost is not null",
            )
          ).length,
          0,
        );
      },
    );
    await t.test(
      "Completar referencia antigua sin alterar costos ni ventas",
      async () => {
        const item = before[0];
        await as(item.owner_id);
        const original = await one(
          "select price,cost,stock,units_per_pack from gp_products where id=" +
            item.product_id,
        );
        await run(
          "select gp_product_action(" +
            item.product_id +
            ",'price'," +
            original.price +
            ",10,29)",
        );
        const changed = await one(
          "select price,cost,stock,units_per_pack from gp_products where id=" +
            item.product_id,
        );
        assert.deepEqual(changed, original);
        await assert.rejects(
          run(
            "select gp_product_action(" +
              item.product_id +
              ",'price'," +
              original.price +
              ",20,40)",
          ),
          /Referencia/,
        );
        await run("reset role");
        assert.deepEqual(await run(historic), before);
      },
    );
    const owner = uid(),
      seller = uid();
    await run(
      `insert into auth.users values('${owner}'),('${seller}');insert into gp_admins values('${owner}')`,
    );
    await as(owner);
    await as(owner, b);
    await run(
      `select gp_assign('${seller}',0);insert into gp_suppliers(name) values('Prueba');select gp_category_change(null,'Envases',false,null);select gp_category_change(null,'Vasos',false,null)`,
    );
    const [c, d] = (await run("select id from gp_categories order by id")).map(
      (x) => x.id,
    );
    const supplier = (await one("select id from gp_suppliers")).id;
    const save = (id, stock = "null", sheet = 29) =>
      "select gp_sheet_product(" +
      id +
      "," +
      c +
      ",'Vaso 1',10," +
      sheet +
      "," +
      stock +
      ",2,4,null) as id";
    const id = (await one(save(null, 9))).id;
    const state = () =>
      one(
        "select stock,cost,sheet_cost,packages_per_sheet,archived,active,units_per_pack from gp_products where id=" +
          id,
      );
    const action = (kind) =>
      "select gp_product_action(" + id + ",'" + kind + "')";
    const batch = (lines) =>
      "select gp_batch(" +
      supplier +
      ",current_date,'" +
      uid() +
      "','" +
      JSON.stringify(lines.map((l) => ({ product: id, ...l }))) +
      "')";
    await t.test(
      "Stock inicial independiente y edición sin sustituir promedio",
      async () => {
        const p = await state();
        assert.equal(p.units_per_pack, null);
        assert.equal(p.stock, 9);
        assert.equal(p.cost, "2.900000");
        assert.equal(
          (
            await one(
              "select round(cost*stock,2) v from gp_products where id=" + id,
            )
          ).v,
          "26.10",
        );
        await run(save(id, "null", 30));
        assert.equal((await state()).cost, p.cost);
        await assert.rejects(run(save(id, 2)), /movimientos/);
        await assert.rejects(run(action("remove")), /existencias/);
      },
    );
    await t.test(
      "Planchas, paquetes sueltos, promedio y solicitud repetida",
      async () => {
        const q = batch([
          {
            sheets: 3,
            packages: 10,
            sheet: 29,
            loose: 0,
            loose_total: 0,
            qty: 500,
            total: 999,
          },
        ]);
        await run(q);
        await run(q);
        assert.equal((await state()).stock, 39);
        assert.deepEqual(await one("select quantity,total from gp_purchases"), {
          quantity: 30,
          total: "87.00",
        });
        await run(
          batch([
            { sheets: 0, packages: null, sheet: 0, loose: 1, loose_total: 4 },
          ]),
        );
        assert.equal((await state()).cost, "2.927500");
        assert.equal((await state()).sheet_cost, "30.000000");
        await assert.rejects(
          run(
            batch([
              { sheets: 1, packages: 0, sheet: 2, loose: 0, loose_total: 0 },
            ]),
          ),
        );
        await assert.rejects(
          run(
            batch([
              { sheets: 1.5, packages: 10, sheet: 2, loose: 0, loose_total: 0 },
            ]),
          ),
        );
      },
    );
    await t.test("Permisos de vendedor y rutas antiguas", async () => {
      await assert.rejects(
        run("select gp_edit(" + id + "," + c + ",'X',1,0,1,true,null)"),
        /permission denied/,
      );
      await as(seller);
      for (const sql of [
        action("remove"),
        action("disable"),
        save(id),
        "select gp_category_change(" + c + ",'X',false,null)",
        "select gp_category_change(" + c + ",null,true," + d + ")",
        "insert into gp_categories(name) values('X')",
        "update gp_products set price=1",
      ])
        await assert.rejects(
          run(sql),
          /Solo administradores|permission denied/,
        );
      assert.equal(
        (await one("select * from gp_sheet_catalog()")).packages_per_sheet,
        10,
      );
      await as(owner);
    });
    await t.test(
      "Categorías, reasignación y archivo con historial",
      async () => {
        await run(
          "select gp_category_change(" + c + ",'  Tipo   A ',false,null)",
        );
        await assert.rejects(
          run("select gp_category_change(" + d + ",' tipo a ',false,null)"),
          /registrado/,
        );
        await assert.rejects(
          run("select gp_category_change(" + c + ",null,true,null)"),
          /otra categoría/,
        );
        await run("select gp_category_change(" + c + ",null,true," + d + ")");
        assert.equal(
          (await one("select category_id from gp_products where id=" + id))
            .category_id,
          d,
        );
        await run(
          "select gp_adjust_stock(" +
            id +
            ",'Salida',40,'Ajuste',current_date,gen_random_uuid())",
        );
        await run(action("remove"));
        assert.equal((await state()).archived, true);
        assert.equal((await run("select * from gp_purchases")).length, 2);
        assert.equal((await run("select * from gp_movements")).length, 4);
      },
    );
    await t.test(
      "Venta simultánea bloquea cambios incluso tras devolución",
      async () => {
        const x = (
          await one(
            "select gp_sheet_product(null," +
              d +
              ",'Otro',10,29,1,0,4,null) id",
          )
        ).id;
        const edit =
          "select gp_sheet_product(" +
          x +
          "," +
          d +
          ",'Cambio',10,30,null,0,4,null)";
        await run("begin", b);
        const sid = (
          await one(
            "select gp_register_sale(null,'Yape',4,4,'[{\"product_id\":" +
              x +
              ',"quantity":1}]\',gen_random_uuid()) id',
            b,
          )
        ).id;
        const pending = assert.rejects(run(edit), /ventas registradas/);
        try {
          let blocked = false;
          for (let i = 0; i < 60 && !blocked; i++) {
            blocked = (
              await one(
                "select pg_backend_pid()=any(pg_blocking_pids(" +
                  a.processID +
                  ")) blocked",
                b,
              )
            ).blocked;
            if (!blocked) await new Promise((r) => setTimeout(r, 10));
          }
          assert.ok(blocked);
        } finally {
          await run("commit", b);
        }
        await pending;
        await run("select gp_reverse(" + sid + ",'Devolución','Prueba')");
        for (const sql of [
          edit,
          "select gp_product_action(" + x + ",'remove')",
          "select gp_category_change(" + d + ",'Cambio',false,null)",
          "select gp_category_change(" + d + ",null,true,null)",
        ])
          await assert.rejects(run(sql), /ventas registradas/);
        await run(
          "select gp_product_action(" +
            x +
            ",'price',5);select gp_product_action(" +
            x +
            ",'disable')",
        );
        assert.deepEqual(
          await one("select stock,price,active from gp_products where id=" + x),
          { stock: 1, price: "5.00", active: false },
        );
        assert.deepEqual(
          await one(
            "select price,cost_at_sale,pack_at_sale from gp_sale_items where sale_id=" +
              sid,
          ),
          { price: "4.00", cost_at_sale: "2.900000", pack_at_sale: null },
        );
      },
    );

    await t.test(
      "Corrección auditada de costos de inventario y venta",
      async () => {
        await run("reset role");
        await run(readFileSync("supabase/006.sql", "utf8"));
        await as(owner);
        const created = await one(
          "select gp_sheet_product(null," +
            d +
            ",'Auditoría',12,23,10,0,2.50,null) id",
        );
        const p = created.id;
        await run(
          "select gp_correct_cost(" +
            p +
            ",null,1.916667,23,'Simular registro en unidad incorrecta')",
        );
        const sale = await one(
          `select gp_register_sale(null,'Yape',2.5,2.5,'${JSON.stringify([{ product_id: p, quantity: 1 }])}',gen_random_uuid()) id`,
        );
        const item = await one(
          "select id, cost_at_sale from gp_sale_items where sale_id=" + sale.id,
        );
        assert.equal(item.cost_at_sale, "23.000000");
        const correction =
          "select gp_correct_cost(" +
          p +
          "," +
          item.id +
          ",23,1.916667,'Plancha 23 entre 12 paquetes')";
        await as(seller);
        await assert.rejects(run(correction), /Solo administradores/);
        assert.deepEqual(await run("select * from gp_cost_corrections"), []);
        await as(owner);
        await assert.rejects(
          run("select gp_correct_cost(" + p + ",null,23,'NaN','Prueba')"),
          /costo unitario/,
        );
        await run(
          "select gp_correct_cost(" +
            p +
            ",null,23,1.916667,'Costo de inventario')",
        );
        assert.equal(
          (
            await one(
              "select cost_at_sale from gp_sale_items where id=" + item.id,
            )
          ).cost_at_sale,
          "23.000000",
        );
        await run(correction);
        await assert.rejects(run(correction), /costo cambió/);
        assert.deepEqual(
          await one(
            "select charged, price, quantity, round(charged-i.cost_at_sale*i.quantity,2) profit from gp_sales s join gp_sale_items i on i.sale_id=s.id where s.id=" +
              sale.id,
          ),
          { charged: "2.50", price: "2.50", quantity: 1, profit: "0.58" },
        );
        assert.equal(
          (
            await one(
              "select previous_cost from gp_cost_corrections where sale_item_id=" +
                item.id,
            )
          ).previous_cost,
          "23.000000",
        );
        await run(
          "select gp_reverse(" + sale.id + ",'Devolución','Caso de ensayo')",
        );
        assert.deepEqual(
          await one("select stock,cost from gp_products where id=" + p),
          { stock: 10, cost: "1.916667" },
        );
        await assert.rejects(run(correction), /anulada o devuelta/);
      },
    );
  } finally {
    await Promise.all([a.end(), b.end()]);
  }
});
