import Decimal from "decimal.js";
import { reference } from "./sheets.js";
const D = Decimal.clone({ precision: 40 });
export function grossProfit(rows) {
  return rows
    .reduce((n, row) => n.plus(row.revenue).minus(row.cost), new D(0))
    .toDecimalPlaces(2)
    .toNumber();
}
export function summarize(purchases, sales, range) {
  const days = new Map();
  function day(date) {
    if (date < range.start || date > range.end) return null;
    if (!days.has(date))
      days.set(date, {
        date,
        revenue: 0,
        spent: 0,
        qty: 0,
        cost: 0,
        discount: 0,
      });
    return days.get(date);
  }
  for (const purchase of purchases) {
    const d = day(purchase.date);
    if (d) d.spent = new D(d.spent).plus(purchase.total).toNumber();
  }
  for (const sale of sales) {
    if (sale.reversal) continue;
    const d = day(sale.date);
    if (!d) continue;
    d.revenue = new D(d.revenue).plus(sale.charged).toNumber();
    d.discount = new D(d.discount)
      .plus(sale.total)
      .minus(sale.charged)
      .toNumber();
    for (const item of sale.items) {
      d.qty += item.qty;
      d.cost = new D(d.cost)
        .plus(new D(item.cost ?? NaN).times(item.qty))
        .toNumber();
    }
  }
  return [...days.values()].sort((a, b) => b.date.localeCompare(a.date));
}

export function salesMargin(sales, products, { start, end }) {
  const productsById = new Map(
    products.map((product) => [product.id, product]),
  );
  const unitCosts = new Map();
  let margin = new D(0);

  for (const sale of sales) {
    if (sale.reversal || sale.date < start || sale.date > end) continue;
    let saleMargin = new D(sale.charged);
    for (const item of sale.items) {
      if (!unitCosts.has(item.product)) {
        const product = productsById.get(item.product);
        if (!product?.packages || product.sheet == null) return null;
        unitCosts.set(
          item.product,
          reference(product.packages, product.sheet, 0).cost,
        );
      }
      saleMargin = saleMargin.minus(
        new D(unitCosts.get(item.product)).times(item.qty),
      );
    }
    margin = margin.plus(saleMargin);
  }

  return margin.toDecimalPlaces(2).toNumber();
}
