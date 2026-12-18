import test from "node:test";
import assert from "node:assert/strict";
import {
  reference,
  purchaseLine,
  costBreakdown,
  sheetValue,
} from "./sheets.js";
test("Plancha de 29, precio 4 y stock independiente de 9", () => {
  assert.deepEqual(reference(10, 29, 4, 9), {
    cost: "2.900000",
    profit: "1.10",
    margin: "27.50 %",
    value: "26.10",
    loss: false,
  });
  assert.equal(reference(3, 1, 0).cost, "0.333333");
  assert.equal(reference(3, 1, 0).margin, "—");
  assert.ok(reference(10, 29, 2).loss);
});
test("Compras de planchas, de sueltos y mixtas", () => {
  const data = { sheets: 3, packages: 10, sheet: 29, loose: 0, loose_total: 0 };
  assert.deepEqual(purchaseLine(data), {
    ...data,
    qty: 30,
    total: 87,
    cost: "2.900000",
  });
  const loose = purchaseLine({ ...data, sheets: 0, loose: 3, loose_total: 10 });
  assert.equal(loose.qty, 3);
  assert.equal(loose.cost, "3.333333");
  const mixed = purchaseLine({ ...data, loose: 3, loose_total: 10 });
  assert.equal(mixed.qty, 33);
  assert.equal(mixed.total, 97);
});
test("Rechaza negativos, paquetes fraccionarios y divisor cero", () => {
  for (const n of [-1, 0, 0.5, Infinity])
    assert.throws(() => reference(n, 10, 4));
  for (const args of [
    [1, -1, 1],
    [1, 1, -1],
    [1, 1, 1, 0.5],
  ])
    assert.throws(() => reference(...args));
  for (const patch of [
    { packages: 0 },
    { loose: 0.5 },
    { sheets: -1 },
    { sheet: -1 },
    { sheets: 0 },
  ])
    assert.throws(() =>
      purchaseLine({
        sheets: 1,
        packages: 10,
        sheet: 29,
        loose: 0,
        loose_total: 0,
        ...patch,
      }),
    );
});

test("Plancha y promedio se evalúan por separado, sin dividir dos veces", () => {
  for (const [cost, margin, profit, stored] of [
    [23, "8.00 %", "0.20", "-820.00 %"],
    [24, "4.00 %", "0.10", "-860.00 %"],
  ]) {
    const p = { price: 2.5, packages: 10, sheet: cost, cost };
    const { average, sheet, check } = costBreakdown(p);
    assert.equal(average.margin, stored);
    assert.equal(sheet.margin, margin);
    assert.equal(sheet.profit, profit);
    assert.ok(check);
    const valid = costBreakdown({ ...p, cost: "2.350000" });
    assert.equal(valid.average.margin, "6.00 %");
    assert.equal(valid.check, false);
    assert.equal(costBreakdown({ ...p, packages: null }).sheet, null);
  }
});

test("El costo se calcula con el tamaño de cada plancha y sin redondear antes del margen", () => {
  const scott = { sheet: 23, cost: 23, packages: 12, price: 2.5, stock: 3 };
  const nova = { sheet: 24, cost: 24, packages: 12, price: 2.5, stock: 11 };
  assert.deepEqual(costBreakdown(scott).sheet, {
    cost: "1.916667",
    profit: "0.58",
    margin: "23.33 %",
    loss: false,
    value: "0.00",
  });
  assert.equal(costBreakdown(nova).sheet.margin, "20.00 %");
  assert.equal(sheetValue([scott, nova]), "27.75");
  assert.equal(
    sheetValue([scott, nova, { sheet: 12, packages: 6, stock: 2 }]),
    "31.75",
  );
  assert.equal(sheetValue([scott, { stock: 1 }]), null);
  assert.equal(scott.cost, 23);
});
