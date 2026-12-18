import Decimal from "decimal.js";
const D = Decimal.clone({ precision: 40 });
function count(value) {
  if (!Number.isInteger(value) || value < 0 || value > 2147483647)
    throw Error("Usa cantidades enteras no negativas");
  return value;
}
function amount(value, places = 2) {
  if (value == null || value === "") throw Error("Completa los importes");
  const x = new D(value);
  if (!x.isFinite() || x.lt(0) || x.dp() > places)
    throw Error("Importe no válido");
  return x;
}
export function reference(packages, sheet, price, stock = 0) {
  if (!count(packages)) throw Error("Indica los paquetes por plancha");
  const cost = amount(sheet, 6).div(packages).toDP(6);
  const retail = amount(price),
    profit = retail.minus(cost);
  return {
    cost: cost.toFixed(6),
    profit: profit.toFixed(2),
    margin: retail.isZero()
      ? "—"
      : profit.times(100).div(retail).toFixed(2) + " %",
    value: cost.times(count(stock)).toFixed(2),
    loss: profit.lt(0),
  };
}
export function purchaseLine({ sheets, packages, sheet, loose, loose_total }) {
  if (count(sheets) && !count(packages))
    throw Error("Indica los paquetes por plancha");
  const qty = count(sheets * (sheets ? packages : 0) + count(loose));
  if (!qty) throw Error("Agrega planchas o paquetes sueltos");
  const total = amount(sheets ? sheet : 0, 6)
    .times(sheets)
    .plus(amount(loose ? loose_total : 0))
    .toDP(2);
  return {
    qty,
    total: total.toNumber(),
    cost: total.div(qty).toFixed(6),
    sheets,
    packages: sheets ? packages : null,
    sheet: sheets ? sheet : 0,
    loose,
    loose_total: loose ? loose_total : 0,
  };
}

export function costBreakdown(p, price = p.price) {
  const average = reference(1, p.cost, price);
  const sheet =
    Number.isInteger(p.packages) && p.packages > 0 && p.sheet != null
      ? reference(p.packages, p.sheet, price)
      : null;
  const check =
    !!sheet &&
    p.packages > 1 &&
    new D(p.cost).gt(0) &&
    new D(p.cost).eq(p.sheet);
  return { average, sheet, check };
}

export function sheetValue(products) {
  let total = new D(0);
  for (const p of products) {
    if (p.archived || !p.stock) continue;
    if (!p.packages || p.sheet == null) return null;
    total = total.plus(
      new D(reference(p.packages, p.sheet, 0).cost).times(p.stock),
    );
  }
  return total.toFixed(2);
}
