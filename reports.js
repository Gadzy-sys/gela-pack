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
    if (d) d.spent += purchase.total;
  }
  for (const sale of sales) {
    if (sale.reversal) continue;
    const d = day(sale.date);
    if (!d) continue;
    d.revenue += sale.charged;
    d.discount += sale.total - sale.charged;
    for (const item of sale.items) {
      d.qty += item.qty;
      d.cost += item.qty * (item.cost ?? NaN);
    }
  }
  return [...days.values()].sort((a, b) => b.date.localeCompare(a.date));
}
