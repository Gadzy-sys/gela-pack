import { Client } from "pg";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { summarize, grossProfit } from "./reports.js";
const uid = () => crypto.randomUUID();
test("PostgreSQL local con sesiones independientes", async (t) => {
  const opts = {
    host: "127.0.0.1",
    port: 55484,
    user: "postgres",
    database: "postgres",
    statement_timeout: 10000,
  };
  const master = new Client(opts);
  await master.connect();
  const name = "gela_test_" + uid().replaceAll("-", "");
  try {
    await master.query("create database " + name);
  } finally {
    await master.end();
  }
  const a = new Client({ ...opts, database: name }),
    b = new Client({ ...opts, database: name });
  await Promise.all([a.connect(), b.connect()]);
  const [owner, seller, other, second] = [uid(), uid(), uid(), uid()];
  const run = async (sql, c = a) => (await c.query(sql)).rows;
  const one = async (sql, c = a) => (await run(sql, c))[0];
  const as = (id, c = a) =>
    run("set role authenticated;set app.uid='" + id + "'", c);
  const items = (id = 1) => JSON.stringify([{ product_id: id, quantity: 1 }]);
  const sale = (id, req = uid(), price = 10) =>
    "select gp_register_sale(null,'Yape'," +
    price +
    ",10,'" +
    items(id) +
    "','" +
    req +
    "') as id";
  try {
    console.log((await one("select version()")).version);
    await run(`do $$begin if not exists(select from pg_roles where rolname='anon') then create role anon;create role authenticated;end if;end$$;
 create schema auth;create schema storage;create table auth.users(id uuid primary key);
 insert into auth.users values('${owner}'),('${seller}'),('${other}'),('${second}');
 create function auth.uid() returns uuid language sql stable as $$select current_setting('app.uid')::uuid$$;
 grant usage on schema auth to authenticated;
 create table storage.buckets(id text,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
 create table storage.objects(bucket_id text,name text);
 set app.uid='${owner}';`);
    await run(readFileSync("supabase/schema.sql", "utf8"));
    await run(
      "insert into gp_categories(name) values('A');insert into gp_suppliers(name) values('B');select gp_create_product(1,'P',12,2,0,1,10)",
    );
    const old = await one(sale(1));
    await run(readFileSync("supabase/004.sql", "utf8"));
    await as(owner);
    await t.test("Conserva venta previa y presentación original", async () => {
      assert.deepEqual(
        await one("select pack_at_sale,cost_at_sale from gp_sale_items"),
        { pack_at_sale: 12, cost_at_sale: "1.000000" },
      );
      assert.equal(old.id, "1");
    });
    await run(
      `select gp_assign('${seller}',10);select gp_assign('${second}',0)`,
    );
    await t.test("RLS y asignación solo administrativa", async () => {
      await as(other);
      await assert.rejects(run(`select gp_assign('${other}',100)`));
      await as(seller);
      for (const table of [
        "gp_products",
        "gp_sales",
        "gp_sale_items",
        "gp_purchases",
        "gp_suppliers",
        "gp_movements",
        "gp_reversals",
        "gp_categories",
      ])
        assert.equal((await run("select * from " + table)).length, 0);
      for (const table of ["gp_sellers", "gp_admins", "gp_exceptions"])
        await assert.rejects(
          run("select * from " + table),
          /permission denied/,
        );
      for (const sql of [
        `insert into gp_admins values('${seller}')`,
        "update gp_sellers set max_discount=100",
        `select gp_assign('${other}',99)`,
        "select gp_set_prices(1,0,0)",
        "select gp_register_purchase(1,1,1,1,current_date,gen_random_uuid())",
        "select gp_reverse(1,'Anulación','x')",
      ])
        await assert.rejects(run(sql));
      assert.deepEqual(Object.keys(await one("select * from gp_catalog()")), [
        "id",
        "name",
        "category_id",
        "category",
        "units_per_pack",
        "stock",
        "price",
      ]);
      await as(owner);
      await assert.rejects(run(`select gp_assign('${owner}',100)`));
    });
    await t.test(
      "Promedio de compra, límite exacto y presentación incompatible",
      async () => {
        await run(
          "select gp_register_purchase(1,1,2,1,current_date,gen_random_uuid())",
        );
        assert.equal(
          (await one("select cost from gp_products")).cost,
          "0.666667",
        );
        await as(seller);
        await assert.rejects(run(sale(1, uid(), 8.99)), /Descuento/);
        const s = await one(sale(1, uid(), 9));
        await as(owner);
        assert.equal(
          (
            await one(
              "select cost_at_sale from gp_sale_items where sale_id=" + s.id,
            )
          ).cost_at_sale,
          "0.666667",
        );
        await run(
          "select gp_adjust_stock(1,'Salida',2,'Merma',current_date,gen_random_uuid());select gp_edit(1,1,'P',24,0,10,true,null)",
        );
        await assert.rejects(
          run("select gp_reverse(1,'Devolución','error')"),
          /Presentación/,
        );
        assert.equal((await run("select * from gp_reversals")).length, 0);
        await run(
          "select gp_edit(1,1,'P',12,0,10,true,null);select gp_register_purchase(1,1,2,1,current_date,gen_random_uuid());select gp_reverse(1,'Devolución','error')",
        );
        assert.equal(
          (await one("select cost from gp_products")).cost,
          "0.666667",
        );
      },
    );
    await t.test(
      "Excepción limitada al vendedor, solicitud, carrito y cobro",
      async () => {
        const r = uid(),
          approve = `select gp_approve('${r}','${seller}','${items()}',10,5)`;
        await run("select gp_create_product(1,'Q',1,1,0,2,10)");
        await as(seller);
        await assert.rejects(run(approve));
        await as(owner);
        await run(approve);
        await as(second);
        await assert.rejects(run(sale(1, r, 5)), /Descuento/);
        await as(seller);
        for (const sql of [sale(2, r, 5), sale(1, r, 4), sale(1, uid(), 5)])
          await assert.rejects(run(sql), /Descuento/);
        const s = await one(sale(1, r, 5));
        assert.equal((await one(sale(1, r, 5))).id, s.id);
        await assert.rejects(run(sale(1, r, 4)), /utilizada/);
        await as(owner);
      },
    );
    async function race(sql, otherSql) {
      await run("begin");
      const first = await one(sql);
      const pending = Promise.allSettled([one(otherSql, b)]);
      try {
        let locked = false;
        for (let i = 0; i < 80 && !locked; i++) {
          locked = (
            await one(
              "select pg_backend_pid()=any(pg_blocking_pids(" +
                b.processID +
                ")) as blocked",
            )
          ).blocked;
          if (!locked) await new Promise((r) => setTimeout(r, 15));
        }
        assert.ok(locked, "Se esperaba una espera de bloqueo real");
      } finally {
        await run("commit");
      }
      return [first, (await pending)[0]];
    }
    await t.test("Una aprobación vencida no permite el descuento", async () => {
      const req = uid();
      await run(
        "select gp_approve('" +
          req +
          "','" +
          seller +
          "','" +
          items() +
          "',10,2)",
      );
      await run(
        "reset role;update gp_exceptions set approved_at=now()-interval '16 minutes' where request_id='" +
          req +
          "'",
      );
      await as(seller);
      await assert.rejects(run(sale(1, req, 2)), /Descuento/);
      await as(owner);
    });
    await as(owner, b);
    await t.test("Dos ventas simultáneas con un solo paquete", async () => {
      const [, last] = await race(sale(2), sale(2));
      assert.match(last.reason.message, /Stock insuficiente/);
      assert.equal(
        (await one("select stock from gp_products where id=2")).stock,
        0,
      );
    });
    await t.test("Reintento simultáneo y anulación simultánea", async () => {
      const sql = sale(1);
      const [first, last] = await race(sql, sql);
      assert.equal(first.id, last.value.id);
      const reverse =
        "select gp_reverse(" + first.id + ",'Anulación','duplicada')";
      const [, again] = await race(reverse, reverse);
      assert.equal(again.reason.code, "23505");
      assert.equal(
        (await one("select stock from gp_products where id=1")).stock,
        2,
      );
    });
    await t.test(
      "Ingresos y utilidad netos de ambas reversiones con auditoría",
      async () => {
        const rows = await run(
          "select s.id,s.charged,s.total,s.operation_date::text as date,r.kind as reversal,r.actor,r.reason,i.cost_at_sale,i.quantity from gp_sales s join gp_sale_items i on i.sale_id=s.id left join gp_reversals r on r.sale_id=s.id",
        );
        assert.equal(
          rows.filter((r) => r.reversal && r.actor === owner && r.reason)
            .length,
          2,
        );
        const report = summarize(
          [],
          rows.map((r) => ({
            ...r,
            charged: +r.charged,
            total: +r.total,
            items: [{ cost: +r.cost_at_sale, qty: r.quantity }],
          })),
          { start: "2000", end: "2100" },
        );
        assert.equal(report[0].revenue, 24);
        assert.equal(grossProfit(report), 20.67);
      },
    );
  } finally {
    await Promise.all([a.end(), b.end()]);
  }
});
