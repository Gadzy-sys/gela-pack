export function createGelaData(client) {
  const unwrap = async (query) => {
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return data;
  };
  const cache = new Map();
  async function list(table, append = false) {
    const rows = append ? (cache.get(table) || []).slice() : [];
    for (;;) {
      const page = await unwrap(
        client
          .from(table)
          .select(
            table === "gp_sale_items"
              ? "*,cost_text:cost_at_sale::text"
              : table === "gp_products"
                ? "*,cost_text:cost::text"
                : "*",
          )
          .gt("id", rows.at(-1)?.id || 0)
          .order("id")
          .limit(500),
      );
      rows.push(...page);
      if (page.length < 500) break;
    }
    // A concurrent transaction may commit a lower sequence number later.
    if (append && cache.has(table)) {
      const { count, error } = await client
        .from(table)
        .select("id", { head: true, count: "exact" });
      if (error) throw error;
      if (count !== rows.length) {
        cache.delete(table);
        return list(table, true);
      }
    }
    if (append) cache.set(table, rows);
    return rows.slice();
  }
  const rpc = (name, args = {}) => unwrap(client.rpc(name, args));
  const code = (prefix, id) => prefix + "-" + String(id).padStart(4, "0");
  const bucket = client.storage.from("gp-products");
  return {
    reset: () => cache.clear(),
    async photo(path) {
      return (await unwrap(bucket.createSignedUrl(path, 600))).signedUrl;
    },
    async edit(p, file) {
      if (file?.size) {
        const path = (await rpc("gp_workspace")) + "/" + crypto.randomUUID();
        await unwrap(bucket.upload(path, file));
        p.p_photo = path;
      }
      return rpc("gp_sheet_product", p);
    },
    reverse: (p_sale, p_kind, p_reason) =>
      rpc("gp_reverse", { p_sale, p_kind, p_reason }),
    batch: (p_supplier, p_date, p_lines, p_request) =>
      rpc("gp_batch", { p_supplier, p_date, p_lines, p_request }),

    assign: (p_user, p_limit) => rpc("gp_assign", { p_user, p_limit }),
    approve: (r) => rpc("gp_approve", r),
    async load() {
      const profile = await rpc("gp_profile");
      if (profile?.role === "seller") {
        cache.clear();
        const products = [],
          categories = new Map();
        for (;;) {
          const page = await rpc("gp_sheet_catalog", {
            p_after: products.at(-1)?.id || 0,
          });
          for (const p of page) {
            categories.set(p.category_id, {
              id: +p.category_id,
              name: p.category,
            });
            products.push({
              id: +p.id,
              name: p.name,
              cat: +p.category_id,
              packages: p.packages_per_sheet ?? null,
              stock: +p.stock,
              price: +p.price,
              active: true,
            });
          }
          if (page.length < 500) break;
        }
        return {
          profile,
          products,
          categories: [...categories.values()],
          sales: [],
          movements: [],
          purchases: [],
          suppliers: [],
        };
      }
      if (profile?.role !== "admin") throw Error("Cuenta sin rol autorizado");

      const [c, s, b, v, details, m, reversals] = await Promise.all([
        list("gp_categories"),
        list("gp_suppliers"),
        ...["gp_purchases", "gp_sales", "gp_sale_items", "gp_movements"].map(
          (t) => list(t, t !== "gp_sale_items"),
        ),
        (async () => {
          const rows = [];
          for (;;) {
            const page = await unwrap(
              client
                .from("gp_reversals")
                .select("*")
                .order("sale_id")
                .range(rows.length, rows.length + 499),
            );
            rows.push(...page);
            if (page.length < 500)
              return new Map(rows.map((x) => [x.sale_id, x]));
          }
        })(),
      ]);
      const p = await list("gp_products");
      const batches = new Map(),
        bySale = new Map();
      for (const row of details) {
        if (!bySale.has(row.sale_id)) bySale.set(row.sale_id, []);
        bySale.get(row.sale_id).push(row);
      }
      const refs = new Map();
      for (const x of b) {
        const key = x.batch_id || x.id;
        if (!batches.has(key))
          batches.set(key, {
            id: code("C", x.id),
            supplier: +x.supplier_id,
            total: 0,
            date: x.operation_date,
            status: "Recibido",
            items: [],
          });
        const batch = batches.get(key);
        refs.set(x.id, batch.id);
        batch.items.push({
          product: +x.product_id,
          qty: +x.quantity,
          detail: x.sheet_detail,
          total: +x.total,
        });
        batch.total += Number(x.total);
      }
      const eq = Number;
      return {
        profile,
        purchases: [...batches.values()].reverse(),
        categories: c
          .filter((x) => !x.archived)
          .map((x) => ({ id: eq(x.id), name: x.name })),
        products: p.map((x) => ({
          active: x.active,
          photo: x.photo,
          id: eq(x.id),
          name: x.name,
          cat: eq(x.category_id),
          archived: x.archived,
          packages: x.packages_per_sheet ?? null,
          sheet: x.sheet_cost ?? null,
          stock: eq(x.stock),
          min: eq(x.minimum_stock),
          cost: x.cost_text ?? eq(x.cost),
          price: eq(x.price),
        })),
        suppliers: s.map((x) => ({
          id: eq(x.id),
          name: x.name,
          ruc: x.ruc || "",
          phone: x.phone || "",
          address: x.address || "",
        })),
        sales: v.reverse().map((x) => ({
          raw: x.id,
          reversal: reversals.get(x.id),
          id: code("V", x.id),
          client: x.client,
          items: (bySale.get(x.id) || []).map((y) => ({
            id: y.id,
            product: eq(y.product_id),
            name: y.product_name,
            qty: eq(y.quantity),
            price: eq(y.price),
            pack: y.pack_at_sale ?? null,
            cost: y.cost_text ?? y.cost_at_sale ?? null,
          })),
          total: eq(x.total),
          charged: eq(x.charged),
          payment: x.payment,
          date: x.operation_date,
        })),
        movements: m.reverse().map((x) => ({
          product: eq(x.product_id),
          type: x.movement_type,
          qty: eq(x.quantity),
          reason: x.reason,
          ref: x.purchase_id
            ? refs.get(x.purchase_id)
            : x.sale_id
              ? code("V", x.sale_id)
              : "—",
          date: x.operation_date,
        })),
      };
    },
    correctCost: (p_product, p_sale_item, p_previous, p_cost, p_reason) =>
      rpc("gp_correct_cost", {
        p_product,
        p_sale_item,
        p_previous,
        p_cost,
        p_reason,
      }),
    category: (p_name, p_id = null, p_remove = false, p_target = null) =>
      rpc("gp_category_change", { p_name, p_id, p_remove, p_target }),
    action: (
      p_id,
      p_action,
      p_price = null,
      p_packages = null,
      p_sheet = null,
    ) =>
      rpc("gp_product_action", {
        p_id,
        p_action,
        p_price,
        p_packages,
        p_sheet,
      }),
    supplier: (name, ruc, phone, address) =>
      unwrap(
        client.from("gp_suppliers").insert({
          name,
          ruc: ruc || null,
          phone: phone || null,
          address: address || null,
        }),
      ),
    sale: (s, request) =>
      rpc("gp_register_sale", {
        p_client: s.client,
        p_payment: s.payment,
        p_charged: s.charged,
        p_expected_total: s.total,
        p_items: s.items.map((x) => ({
          product_id: x.product,
          quantity: x.qty,
        })),
        p_request: request,
      }),
    movement: (m, request) =>
      rpc("gp_adjust_stock", {
        p_product: m.product,
        p_type: m.type,
        p_qty: m.qty,
        p_reason: m.reason,
        p_date: m.date,
        p_request: request,
      }),
  };
}
