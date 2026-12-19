import {
  reference,
  purchaseLine,
  costBreakdown,
  sheetValue,
} from "./sheets.js";
import Decimal from "decimal.js";
import { grossProfit } from "./reports.js";
let profile = null;
let costCorrection;
function correctCost(productId, item, name, previous) {
  costCorrection = { productId, item, previous };
  openForm(
    "correct-cost",
    item == null ? "Corregir promedio actual" : "Corregir costo de la venta",
    detailRow("Producto", name) +
      detailRow("Costo registrado por paquete", money(previous)) +
      input(
        "corrected-cost",
        "Costo correcto por paquete (S/)",
        "number",
        'min="0" step="0.000001" required',
      ) +
      input(
        "correction-reason",
        "Motivo o referencia del comprobante",
        "text",
        'maxlength="500" required',
      ) +
      '<p class="hint">' +
      (item == null
        ? "Aplica al inventario actual y a las próximas ventas."
        : "Recalcula la ganancia de esta venta con el costo unitario verificado.") +
      "</p>" +
      error,
    "Guardar corrección",
  );
}
function permissions(next) {
  profile = next;
  const seller = profile?.role === "seller";
  for (const link of document.querySelectorAll(".nav-link"))
    link.hidden = seller && link.dataset.page !== "ventas";
  for (const id of [
    "home-metrics",
    "recent-movements",
    "module-metrics",
    "module-table",
    "module-filters",
    "module-tabs",
  ])
    $("#" + id).replaceChildren();
  $(".table-foot").replaceChildren();
  if (!profile) {
    $("#access")?.remove();
    editTarget = reverseTarget = null;
    search.value = "";
  }
}
function manageDiscounts() {
  openForm(
    "access",
    "Vendedores y descuentos",
    '<label>Acción<select id="access-action"><option value="approval">Autorizar una venta</option><option value="assign">Asignar vendedor o modificar límite</option></select></label>' +
      '<label id="approval-box">Solicitud del vendedor<textarea id="approval" rows="5"></textarea></label>' +
      '<div id="assign-box" hidden>' +
      input("seller-id", "UUID de Supabase Auth") +
      input(
        "limit",
        "Descuento máximo (%)",
        "number",
        'min="0" max="100" step="0.01" value="0"',
      ) +
      "</div>" +
      error,
    "Revisar",
  );
  $("#access-action").onchange = () => {
    $("#assign-box").hidden = val("access-action") !== "assign";
    $("#approval-box").hidden = !$("#assign-box").hidden;
  };
}
async function authorize() {
  if (val("access-action") === "assign") {
    if (!val("seller-id") || !val("limit"))
      throw Error("Completa el UUID y límite");
    if (
      !confirm(
        "¿Dar acceso de venta a " +
          val("seller-id") +
          " con límite de " +
          num("limit") +
          " %?",
      )
    )
      return false;
    await db.assign(val("seller-id"), num("limit"));
  } else {
    const r = JSON.parse(val("approval"));
    if (!/^[a-f0-9-]{36}$/i.test(r.p_user) || !Array.isArray(r.p_items))
      throw Error("Solicitud inválida");
    const list = r.p_items.map(
      (i) => product(i.product_id).name + " × " + Number(i.quantity),
    );
    const total = round(
      sum(r.p_items, (i) => product(i.product_id).price * Number(i.quantity)),
    );
    if (total !== r.p_total || !Number.isFinite(r.p_charged))
      throw Error("Precios o solicitud no válidos");
    if (
      !confirm(
        [
          "Vendedor " + r.p_user,
          ...list,
          "Total " + money(total),
          "Cobrar " + money(r.p_charged),
          "¿Autorizar por 15 minutos?",
        ].join("\n"),
      )
    )
      return false;
    await db.approve({
      p_user: r.p_user,
      p_request: r.p_request,
      p_total: total,
      p_charged: r.p_charged,
      p_items: r.p_items,
    });
  }
  return true;
}
import { summarize } from "./reports.js";
import "./supabase/config.js";
import { createClient } from "@supabase/supabase-js";
import { createGelaData } from "./supabase/adapter.js";
import { connect } from "./supabase/connection.js";
import { downloadCsv } from "./csv.js";
let db;

let editTarget,
  lines = [],
  reverseTarget;
function actions(row, category = false) {
  const members = category ? products.filter((p) => p.cat === row.id) : [row];
  const locked = members.some((p) => sold.has(p.id));
  return {
    label: "",
    render(td) {
      const wrap = document.createElement("div");
      wrap.className = "stock-actions";
      td.append(wrap);
      function button(label, fn, disabled, path) {
        const b = document.createElement("button");
        b.type = "button";
        b.disabled = disabled;
        b.onclick = fn;
        if (path)
          b.innerHTML =
            '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' +
            path +
            '"/></svg>';
        b.append(label);
        if (label === "Eliminar") b.className = "remove";
        wrap.append(b);
      }
      button(
        "Editar",
        () => (category ? changeCategory(row) : productForm(row)),
        locked,
        "M4 16 16 4l4 4L8 20H4zM13 7l4 4",
      );
      button(
        "Eliminar",
        () => {
          if (category) return changeCategory(row, true, members.length);
          editTarget = row;
          openForm(
            "remove",
            "Eliminar producto",
            detailRow("Producto", row.name) +
              "<p>Se archivará el producto y se conservará el historial.</p>" +
              error,
            "Confirmar eliminación",
          );
        },
        locked || (!category && row.stock > 0),
        "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
      );
      if (!category)
        button(
          row.active ? "Desactivar" : "Activar",
          () => {
            editTarget = row;
            openForm(
              "toggle",
              row.active ? "Desactivar producto" : "Activar producto",
              detailRow("Producto", row.name) +
                detailRow("Stock conservado", row.stock) +
                error,
              "Confirmar",
            );
          },
          false,
        );
      const why = locked
        ? "Ventas registradas, incluidas anulaciones o devoluciones. No se puede editar ni eliminar."
        : !category && row.stock
          ? "Para eliminar, resuelve el stock en Movimientos."
          : "";
      if (why) {
        const hint = document.createElement("small");
        hint.textContent = why;
        td.append(hint);
      }
    },
  };
}
function changeCategory(row, remove = false, count = 0) {
  editTarget = row;
  openForm(
    remove ? "remove-category" : "rename-category",
    remove ? "Eliminar categoría" : "Editar categoría",
    (remove
      ? detailRow("Categoría", row.name) +
        (count
          ? select(
              "target",
              "Reasignar todos los productos a",
              cats.filter((c) => c.id !== row.id),
            ) +
            "<small>Si no hay otra categoría, crea una antes de continuar.</small>"
          : "")
      : input("cat-name", "Nombre", "text", 'required maxlength="80"')) + error,
    remove ? "Confirmar eliminación" : "Guardar",
  );
  if (!remove) $("#cat-name").value = row.name;
}
let sold = new Set();
const auto = (id, label) =>
  input(id, label, "text", 'readonly class="calculated"');
const integer = 'min="0" step="1" max="2147483647"';
const currency = 'min="0" step="0.01"';
const packageField = () =>
  input(
    "p-pack",
    "Paquetes por plancha",
    "number",
    'min="1" step="1" required',
  );
const sheetField = () =>
  input(
    "p-sheet",
    "Costo de la plancha (S/)",
    "number",
    'min="0" step="0.000001" required',
  );
function productForm(p = null) {
  editTarget = p;

  openForm(
    "product",
    p ? "Editar producto" : "Nuevo producto",
    input(
      "photo",
      "Fotografía del producto",
      "file",
      'accept="image/png,image/jpeg,image/webp"',
    ) +
      input(
        "p-name",
        "Nombre del producto",
        "text",
        'required maxlength="100"',
      ) +
      select("p-cat", "Categoría", cats) +
      packageField() +
      (p
        ? ""
        : input(
            "p-stock",
            "Stock inicial (paquetes individuales)",
            "number",
            integer + ' required value="0"',
          )) +
      sheetField() +
      auto("p-cost", "Costo por paquete de referencia (S/)") +
      input(
        "p-price",
        "Precio de venta por paquete (S/)",
        "number",
        currency + " required",
      ) +
      auto("p-profit", "Ganancia bruta por paquete (S/)") +
      auto("p-margin", "Margen de ganancia") +
      input(
        "p-min",
        "Stock mínimo (paquetes individuales)",
        "number",
        integer + ' required value="0"',
      ) +
      '<p id="below" class="sheet-alert" hidden>El precio de venta es inferior al costo de referencia.</p>' +
      (p
        ? '<small class="hint">Costo promedio de inventario: ' +
          money(p.cost) +
          ". Editar la referencia no cambia el promedio ni el stock.</small>"
        : auto("p-value", "Valor del inventario inicial (S/)")) +
      error,
    "Guardar",
    true,
  );
  if (p) {
    for (const [k, v] of Object.entries({
      name: p.name,
      cat: p.cat,
      pack: p.packages,
      sheet: p.sheet,
      price: p.price,
      min: p.min,
    }))
      $("#p-" + k).value = v ?? "";
    if (p.photo) {
      const img = document.createElement("img");
      img.alt = p.name;
      img.width = 94;
      $("#photo").after(img);
      db.photo(p.photo)
        .then((url) => (img.src = url))
        .catch(() => (img.alt = "Foto no disponible"));
    }
  }
  function refreshCost() {
    for (const k of ["cost", "profit", "margin", "value"])
      if ($("#p-" + k)) $("#p-" + k).value = "";
    $("#below").hidden = true;
    try {
      const result = reference(
        num("p-pack"),
        val("p-sheet"),
        val("p-price") || 0,
        p ? 0 : num("p-stock"),
      );
      $("#p-cost").value = new Decimal(result.cost).toFixed(2);
      if (!p) $("#p-value").value = result.value;
      if (val("p-price")) {
        $("#p-profit").value = result.profit;
        $("#p-margin").value = result.margin;
        $("#below").hidden = !result.loss;
      }
    } catch {}
  }
  for (const field of fields.querySelectorAll("input[type=number]"))
    field.oninput = refreshCost;
  refreshCost();
}
function purchaseForm() {
  lines = [];
  openForm(
    "purchase",
    "Registrar compra",
    select("purchase-supplier", "Proveedor", suppliers) +
      comboPair("purchase") +
      input("bundles", "Cantidad de planchas", "number", integer) +
      input("packs", "Paquetes por plancha", "number", 'min="1" step="1"') +
      input(
        "sheet-cost",
        "Costo por plancha (S/)",
        "number",
        'min="0" step="0.000001"',
      ) +
      input("loose", "Paquetes sueltos", "number", integer) +
      input(
        "loose-total",
        "Costo total de los sueltos (S/)",
        "number",
        currency,
      ) +
      auto("purchase-qty", "Total de paquetes") +
      auto("purchase-cost", "Costo de la línea (S/)") +
      auto("purchase-unit", "Costo por paquete (S/)") +
      input(
        "purchase-date",
        "Fecha",
        "date",
        'required value="' + today() + '"',
      ) +
      '<button class="secondary" type="button" id="add-line">Agregar producto</button><div class="form-section" id="lines"></div>' +
      error,
    "Registrar compra",
    true,
  );
  $("#purchase-cat").required = $("#purchase-product").required = false;
  function calculate() {
    for (const id of ["purchase-qty", "purchase-cost", "purchase-unit"])
      $("#" + id).value = "";
    const sheets = num("bundles"),
      loose = num("loose");
    $("#packs").disabled = $("#sheet-cost").disabled = !sheets;
    $("#loose-total").disabled = !loose;
    const line = purchaseLine({
      sheets,
      packages: num("packs"),
      sheet: val("sheet-cost"),
      loose,
      loose_total: val("loose-total"),
    });
    $("#purchase-qty").value = line.qty;
    $("#purchase-cost").value = money(line.total);
    $("#purchase-unit").value = "S/ " + new Decimal(line.cost).toFixed(2);
    return line;
  }
  function preview() {
    try {
      calculate();
    } catch {}
  }
  const pair = bindPair("purchase", () => {
    const p = product(val("purchase-product"));
    $("#packs").value = p?.packages ?? "";
    $("#sheet-cost").value = p?.sheet ?? "";
    for (const id of ["bundles", "loose", "loose-total"])
      $("#" + id).value = "";
    preview();
  });
  for (const field of fields.querySelectorAll("input[type=number]"))
    field.oninput = preview;
  function paint() {
    $("#lines").innerHTML =
      lines
        .map(
          (x, i) =>
            detailRow(product(x.product).name + " × " + x.qty, money(x.total)) +
            '<button type="button" class="table-link" data-remove="' +
            i +
            '">Quitar</button>',
        )
        .join("") +
      detailRow("Total de compra", money(sum(lines, (x) => x.total)));
  }
  $("#lines").onclick = (e) => {
    if (e.target.dataset.remove != null) {
      lines.splice(+e.target.dataset.remove, 1);
      paint();
    }
  };
  $("#add-line").onclick = () => {
    const id = num("purchase-product");
    if (!id) return invalid("Selecciona un producto");
    try {
      lines.push({ product: id, ...calculate() });
    } catch (e) {
      return invalid(e.message);
    }
    pair.c.value = "";
    pair.populate();
    $("#form-error").hidden = true;
    paint();
  };
}

function reverseSale(x) {
  reverseTarget = x;
  openForm(
    "reverse",
    "Revertir venta completa " + x.id,
    select("kind", "Operación", [
      { id: "Anulación", name: "Anulación" },
      { id: "Devolución", name: "Devolución" },
    ]) +
      input("reason", "Motivo", "text", "required") +
      error,
    "Reponer stock",
  );
}
function pageTable(cols, rows, page = 0) {
  const bar = $(".table-foot");
  bar.replaceChildren();
  function button(label, fn, disabled = false) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "secondary";
    b.textContent = label;
    b.onclick = fn;
    b.disabled = disabled;
    bar.append(b);
  }
  if (active === "reportes") {
    const range = reportRange || {
      start: today().slice(0, 7) + "-01",
      end: today(),
    };
    const counts = new Map(
      products.filter((p) => p.active).map((p) => [p.id, 0]),
    );
    for (const s of sales)
      if (!s.reversal && s.date >= range.start && s.date <= range.end)
        for (const i of s.items)
          counts.set(i.product, (counts.get(i.product) || 0) + i.qty);
    const sorted = [...counts].sort((a, b) => b[1] - a[1]);
    const describe = (r) => product(r[0]).name + " (" + r[1] + " paq.)";
    if (sorted.length)
      bar.append(
        "Mayor rotación · " +
          describe(sorted[0]) +
          " | Menor rotación · " +
          describe(sorted.at(-1)),
      );
    bar.append(
      " Stock bajo · " +
        (products
          .filter((p) => p.active && p.stock <= p.min)
          .map((p) => p.name)
          .join(", ") || "Ninguno"),
    );
  }
  button("Exportar CSV", () =>
    cols.at(-1) === "Acciones"
      ? downloadCsv(
          cols.slice(0, -1),
          rows.map((row) => row.slice(0, -1)),
        )
      : downloadCsv(cols, rows),
  );
  if (rows.length > 25) {
    button("Anterior", () => pageTable(cols, rows, page - 1), !page);
    bar.append(" " + (page + 1) + " / " + Math.ceil(rows.length / 25) + " ");
    button(
      "Siguiente",
      () => pageTable(cols, rows, page + 1),
      (page + 1) * 25 >= rows.length,
    );
  }
  tableRender(cols, rows.slice(page * 25, page * 25 + 25));
}
const icons = {
  home: '<path d="M3 10.5 12 3l9 7.5V21h-6v-7H9v7H3z"/>',
  box: '<path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M7.5 5l9 4"/>',
  bag: '<path d="M5 8h14l2 13H3zM9 8V6a3 3 0 0 1 6 0v2"/>',
  cart: '<path d="M2 4h3l3 12h11l2-8H6M9 21h.01M18 21h.01"/><circle cx="9" cy="21" r="1"/><circle cx="18" cy="21" r="1"/>',
  transfer: '<path d="M3 8h17m-5-5 5 5-5 5M21 16H4m5-5-5 5 5 5"/>',
  wallet:
    '<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 9V5l14-2M21 11h-5a2 2 0 0 0 0 4h5"/>',
  chart: '<path d="M3 3v18h18M8 17v-5m5 5V7m5 10v-8"/>',
  alert: '<path d="M12 3 2 21h20L12 3zM12 9v5m0 3h.01"/>',
  calendar:
    '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 11v6m0-10h.01"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
};
function drawIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((e) => {
    e.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true">' +
      (icons[e.dataset.icon] || "") +
      "</svg>";
  });
}
const $ = (s) => document.querySelector(s);
const money = (n) => "S/ " + Number(n).toFixed(2);
const round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const norm = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
const dateText = (s) =>
  new Intl.DateTimeFormat("es-PE", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(s + "T00:00:00Z"));
const cats = [],
  products = [],
  suppliers = [],
  purchases = [],
  sales = [];
let movements = [];
const cat = (id) => cats.find((x) => x.id === +id);
const product = (id) => products.find((x) => x.id === +id);
const supplier = (id) => suppliers.find((x) => x.id === +id);
const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);
const nums = (list) => list.reduce((a, x) => Math.max(a, Number(x.id)), 0) + 1;
const nextCode = (list, prefix) =>
  prefix +
  "-" +
  String(
    Math.max(0, ...list.map((x) => Number(x.id.split("-")[1]) || 0)) + 1,
  ).padStart(4, "0");
const modules = {
  inventario: {
    title: "Inventario",
    desc: "Consulta los productos y las existencias de tu negocio.",
    action: "Nuevo producto",
    secondary: "Nueva categoría",
    table: "Catálogo de productos",
  },
  compras: {
    title: "Compras",
    desc: "Visualiza los pedidos y las adquisiciones a proveedores.",
    action: "Registrar compra",
    secondary: "Registrar proveedor",
    table: "Compras registradas",
  },
  ventas: {
    title: "Ventas",
    desc: "Consulta el registro de ventas y las salidas comerciales.",
    action: "Registrar venta",
    table: "Historial de ventas",
  },
  movimientos: {
    title: "Movimientos",
    desc: "Revisa cada entrada y salida del almacén.",
    action: "Nuevo movimiento",
    table: "Historial de movimientos",
  },
  costos: {
    title: "Costos y precios",
    desc: "Compara el costo por paquete de la plancha con el promedio registrado en inventario.",
    action: "Vista de costo",
    table: "Detalle de costos",
  },
  reportes: {
    title: "Reportes",
    desc: "Vista consolidada de los principales indicadores del negocio.",
    action: "Configurar reporte",
    table: "Resumen por periodo",
  },
};
const illustrationSources = {
  inventario: "/gela-pack/assets/inventario.webp",
  compras: "/gela-pack/assets/compras.webp",
  ventas: "/gela-pack/assets/ventas.webp",
  movimientos: "/gela-pack/assets/movimientos.webp",
  costos: "/gela-pack/assets/costos.webp",
  reportes: "/gela-pack/assets/reportes.webp",
};
const descriptions = {
  inventario: "Colaboradora contando vasos y revisando existencias.",
  compras: "Proveedor y colaborador recibiendo una caja de productos.",
  ventas: "Vendedor entregando una bolsa de compra a una clienta.",
  movimientos: "Colaboradores organizando traslados de cajas.",
  costos:
    "Responsable de costos revisando una calculadora y una etiqueta de precio.",
  reportes: "Colaboradores revisando un gráfico.",
};
const tagClass = {
  Disponible: "in",
  Recibido: "in",
  Entrada: "in",
  Salida: "out",
  "Stock bajo": "low",
  Agotado: "low",
  Pendiente: "low",
};
let active = "inicio",
  tab = "main",
  dialogType = "",
  cart = [],
  saleOverride = false,
  reportRange = null;
const search = $("#search"),
  dlg = $("#dialog"),
  form = $("#dialog-form"),
  fields = $("#fields");
const metrics = (arr, selector) => {
  $(selector).innerHTML = arr
    .map(
      (x, i) =>
        '<article class="metric"><span class="metric-icon ' +
        (x[2] === "alert" ? "amber" : i === 1 ? "turquoise" : "") +
        '"><i data-icon="' +
        x[2] +
        '"></i></span><span class="metric-label">' +
        esc(x[0]) +
        "</span><strong>" +
        esc(x[1]) +
        "</strong><small>" +
        esc(x[3]) +
        "</small></article>",
    )
    .join("");
  drawIcons($(selector));
};
const connectedPage = !!document.querySelector("#connection-gate");
if (connectedPage) {
  cats.length =
    products.length =
    suppliers.length =
    purchases.length =
    sales.length =
    movements.length =
      0;
  document.querySelector(".section-title span").textContent = "Resumen diario";
}
function periodReport() {
  return summarize(
    purchases,
    sales,
    reportRange || { start: today().slice(0, 7) + "-01", end: today() },
  );
}
function profitText(value) {
  return Number.isFinite(value) ? money(round(value)) : "Sin costo histórico";
}
function reportMetrics() {
  const rows = periodReport(),
    revenue = sum(rows, (d) => d.revenue),
    profit = grossProfit(rows);
  return [
    [
      "Ventas cobradas",
      money(revenue),
      "cart",
      sum(rows, (d) => d.qty) + " paquetes vendidos",
    ],
    ["Compras", money(sum(rows, (d) => d.spent)), "bag", "En el periodo"],
    ["Ganancia bruta", profitText(profit), "wallet", "Después de descuentos"],
    [
      "Margen bruto",
      revenue && Number.isFinite(profit)
        ? ((profit / revenue) * 100).toFixed(2) + " %"
        : "—",
      "chart",
      "Sobre ventas cobradas",
    ],
  ];
}
const daily = () => {
  const d = today();
  return {
    p: purchases.filter((x) => x.date === d),
    s: sales.filter((x) => !x.reversal && x.date === d),
    m: movements.filter((x) => x.date === d),
  };
};
function updateMetrics() {
  if (profile?.role === "seller") {
    metrics(
      [
        [
          "Productos disponibles",
          products.filter((p) => p.stock > 0).length,
          "box",
          "En stock",
        ],
        [
          "Descuento máximo",
          profile.limit + " %",
          "cart",
          "Sin autorización adicional",
        ],
      ],
      "#module-metrics",
    );
    return;
  }
  const { p, s, m } = daily(),
    low = products.filter((x) => x.active && x.stock <= x.min).length,
    incoming = sum(
      m.filter((x) => x.type === "Entrada"),
      (x) => x.qty,
    ),
    outgoing = sum(
      m.filter((x) => x.type === "Salida"),
      (x) => x.qty,
    );
  metrics(
    [
      [
        "Productos registrados",
        products.filter((p) => !p.archived).length,
        "box",
        "En el catálogo",
      ],
      [
        "Ventas de hoy",
        money(sum(s, (x) => x.charged)),
        "cart",
        s.length + " operaciones",
      ],
      [
        "Compras de hoy",
        money(sum(p, (x) => x.total)),
        "bag",
        p.length + " operaciones",
      ],
      ["Stock bajo", low, "alert", "Productos por reponer"],
    ],
    "#home-metrics",
  );
  const map = {
    inventario: [
      [
        "Productos registrados",
        products.filter((p) => !p.archived).length,
        "box",
        "En el catálogo",
      ],
      [
        "Paquetes disponibles",
        sum(products, (x) => x.stock),
        "box",
        "Stock total",
      ],
      ["Stock bajo", low, "alert", "Productos por reponer"],
    ],
    compras: [
      ["Compras de hoy", p.length, "bag", "Operaciones"],
      [
        "Inversión de hoy",
        money(sum(p, (x) => x.total)),
        "wallet",
        "Total del día",
      ],
      ["Proveedores", suppliers.length, "bag", "En el directorio"],
    ],
    ventas: [
      ["Ventas de hoy", s.length, "cart", "Operaciones"],
      [
        "Ingresos de hoy",
        money(sum(s, (x) => x.charged)),
        "wallet",
        "Total del día",
      ],
      [
        "Paquetes vendidos",
        sum(s, (x) => sum(x.items, (y) => y.qty)),
        "box",
        "Paquetes",
      ],
    ],
    movimientos: [
      ["Entradas de hoy", incoming, "bag", "Paquetes"],
      ["Salidas de hoy", outgoing, "cart", "Paquetes"],
      ["Movimientos de hoy", m.length, "transfer", "Registros"],
    ],
    costos: [
      active === "costos" && tab === "main"
        ? (() => {
            const value = sheetValue(products);
            return [
              "Valor de referencia",
              value == null ? "—" : "S/ " + value,
              "wallet",
              value == null
                ? "Faltan datos de plancha"
                : "Stock al costo por plancha",
            ];
          })()
        : [
            "Valor de inventario",
            "S/ " +
              products
                .reduce(
                  (n, x) => n.plus(new Decimal(x.cost).times(x.stock)),
                  new Decimal(0),
                )
                .toFixed(2),
            "wallet",
            "Al costo promedio por paquete",
          ],
      [
        "Productos con costo",
        products.filter((p) => !p.archived).length,
        "box",
        "En el catálogo",
      ],
      [
        "Precios registrados",
        products.filter((p) => !p.archived).length,
        "chart",
        "Productos",
      ],
    ],
    reportes: active === "reportes" ? reportMetrics() : [],
  };
  if (map[active]) metrics(map[active], "#module-metrics");
  $("#recent-movements").innerHTML = movements
    .slice(0, 3)
    .map(
      (x) =>
        "<tr><td>" +
        esc(product(x.product).name) +
        '</td><td><span class="tag ' +
        tagClass[x.type] +
        '">' +
        x.type +
        "</span></td><td>" +
        (x.type === "Entrada" ? "+" : "−") +
        x.qty +
        "</td><td>" +
        esc(dateText(x.date)) +
        "</td></tr>",
    )
    .join("");
}
function tableRender(cols, rows) {
  const table = $("#module-table");
  table.replaceChildren();
  const head = table.createTHead().insertRow();
  cols.forEach((c) => {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = c;
    head.append(th);
  });
  const body = table.createTBody();
  rows.forEach((row) => {
    const tr = body.insertRow();
    row.forEach((cell) => {
      const td = tr.insertCell();
      if (cell?.render) cell.render(td);
      else if (cell && typeof cell === "object") {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "table-link";
        btn.textContent = cell.label;
        btn.onclick = cell.action;
        td.append(btn);
      } else if (tagClass[cell]) {
        const span = document.createElement("span");
        span.className = "tag " + tagClass[cell];
        span.textContent = cell;
        td.append(span);
      } else td.textContent = cell;
    });
  });
  $("#empty").hidden = !!rows.length;
}
function queryMatch(xs) {
  return xs.some((x) => norm(x).includes(norm(search.value)));
}
function opt(list, placeholder, selected = "") {
  return (
    '<option value="">' +
    esc(placeholder) +
    "</option>" +
    list
      .map(
        (x) =>
          '<option value="' +
          esc(x.id) +
          '"' +
          (String(x.id) === String(selected) ? " selected" : "") +
          ">" +
          esc(x.name) +
          "</option>",
      )
      .join("")
  );
}
function comboPair(
  prefix,
  catTitle = "Categoría",
  prodTitle = "Producto",
  all = false,
) {
  return (
    "<label>" +
    catTitle +
    '<select id="' +
    prefix +
    '-cat" ' +
    (all ? "" : "required") +
    ">" +
    opt(cats, all ? "Todas las categorías" : "Seleccionar categoría") +
    "</select></label><label>" +
    prodTitle +
    '<select id="' +
    prefix +
    '-product" ' +
    (all ? "" : "required disabled") +
    '><option value="">' +
    (all ? "Todos los productos" : "Seleccionar categoría primero") +
    "</option></select></label>"
  );
}
function bindPair(prefix, callback = () => {}, all = false) {
  const c = $("#" + prefix + "-cat"),
    p = $("#" + prefix + "-product");
  function populate() {
    let ps = products.filter(
      (x) => (all || x.active) && (!c.value || x.cat === +c.value),
    );
    p.innerHTML = opt(
      all || c.value ? ps : [],
      all ? "Todos los productos" : "Seleccionar producto",
    );
    p.value = "";
    p.disabled = !all && !c.value;
    callback();
  }
  c.onchange = populate;
  p.onchange = callback;
  populate();
  return { c, p, populate };
}
function renderFilters() {
  const box = $("#module-filters");
  box.hidden = active !== "movimientos";
  box.replaceChildren();
  if (active === "compras" && tab === "main") {
    box.hidden = false;
    box.innerHTML =
      select("by-supplier", "Proveedor", suppliers, "Todos", false) +
      comboPair("by", "Categoría", "Producto", true) +
      input("by-date", "Fecha", "date") +
      '<button class="secondary" id="clear-buy">Limpiar filtros</button>';
    bindPair("by", renderTable, true);
    $("#by-supplier").onchange = $("#by-date").onchange = renderTable;
    $("#clear-buy").onclick = () => {
      search.value = "";
      renderFilters();
      renderTable();
    };
  }
  if (active === "movimientos") {
    box.innerHTML =
      '<label>Tipo de movimiento<select id="filter-type"><option value="">Todos</option><option>Entrada</option><option>Salida</option></select></label>' +
      comboPair("filter", "Categoría", "Producto", true) +
      '<label>Desde<input type="date" id="filter-start"></label><label>Hasta<input type="date" id="filter-end"></label><label>Motivo<select id="filter-reason"><option value="">Todos</option>' +
      [...new Set(movements.map((x) => x.reason))]
        .map((x) => "<option>" + esc(x) + "</option>")
        .join("") +
      '</select></label><button class="secondary" type="button" id="clear-filter">Limpiar filtros</button>';
    bindPair("filter", renderTable, true);
    ["filter-type", "filter-start", "filter-end", "filter-reason"].forEach(
      (id) => ($("#" + id).onchange = renderTable),
    );
    $("#clear-filter").onclick = () => {
      search.value = "";
      renderFilters();
      renderTable();
    };
  }
}
function renderTable() {
  sold = new Set(sales.flatMap((s) => s.items.map((i) => i.product)));
  if (active === "inicio") return;
  if (active === "compras" && tab === "suppliers")
    $("#module-filters").hidden = true;
  let cols,
    rows,
    heading = modules[active].table;
  if (profile?.role === "seller") {
    heading = "Productos para venta";
    cols = ["Producto", "Categoría", "Paquetes por plancha", "Stock", "Precio"];
    rows = products
      .filter((p) => queryMatch([p.name, cat(p.cat).name]))
      .map((p) => [
        p.name,
        cat(p.cat).name,
        p.packages ?? "—",
        p.stock,
        money(p.price),
      ]);
  } else if (active === "inventario" && tab === "categories") {
    heading = "Categorías registradas";
    cols = ["Categoría", "Productos", "Acciones"];
    rows = cats
      .filter((x) => queryMatch([x.name]))
      .map((x) => [
        x.name,
        String(products.filter((p) => p.cat === x.id && !p.archived).length),
        actions(x, true),
      ]);
  } else if (active === "inventario") {
    cols = [
      "Producto",
      "Categoría",
      "Paquetes por plancha",
      "Stock (paquetes)",
      "Promedio/paq.",
      "Precio/paq.",
      "Estado",
      "Acciones",
    ];
    rows = products
      .filter(
        (x) => !x.archived && queryMatch([x.name, cat(x.cat).name, x.stock]),
      )
      .map((x) => [
        x.name,
        cat(x.cat).name,
        x.packages ?? "—",
        String(x.stock),
        money(x.cost),
        money(x.price),
        !x.active
          ? "Inactivo"
          : x.stock === 0
            ? "Agotado"
            : x.stock <= x.min
              ? "Stock bajo"
              : "Disponible",
        actions(x),
      ]);
  } else if (active === "compras" && tab === "suppliers") {
    heading = "Proveedores registrados";
    cols = ["Proveedor", "RUC", "Teléfono", "Dirección"];
    rows = suppliers
      .filter((x) => queryMatch([x.name, x.ruc, x.phone, x.address]))
      .map((x) => [x.name, x.ruc || "—", x.phone || "—", x.address || "—"]);
  } else if (active === "compras") {
    cols = ["N.º de compra", "Proveedor", "Fecha", "Total", "Estado"];
    rows = purchases
      .filter(
        (x) =>
          (!val("by-supplier") || num("by-supplier") === x.supplier) &&
          (!val("by-date") || val("by-date") === x.date) &&
          x.items.some(
            (i) =>
              (!val("by-cat") || product(i.product).cat === num("by-cat")) &&
              (!val("by-product") || num("by-product") === i.product),
          ) &&
          queryMatch([
            x.id,
            supplier(x.supplier).name,
            ...x.items.flatMap((i) => [
              product(i.product).name,
              cat(product(i.product).cat).name,
            ]),
            x.date,
            dateText(x.date),
            x.date.split("-").reverse().join("/"),
          ]),
      )
      .map((x) => [
        { label: x.id, action: () => purchaseDetail(x) },
        supplier(x.supplier).name,
        dateText(x.date),
        money(x.total),
        x.status,
      ]);
  } else if (active === "ventas") {
    cols = [
      "N.º de venta",
      "Cliente",
      "Productos",
      "Total cobrado",
      "Método de pago",
      "Fecha",
    ];
    rows = sales
      .filter((x) =>
        queryMatch([
          x.id,
          x.client || "Cliente no registrado",
          x.items.map((y) => y.name).join(" "),
          money(x.charged),
          x.payment,
          x.date,
          dateText(x.date),
        ]),
      )
      .map((x) => [
        {
          label: x.id + (x.reversal ? " · " + x.reversal.kind : ""),
          action: () => saleDetail(x),
        },
        x.client || "Cliente no registrado",
        x.items
          .map(
            (y) =>
              y.name +
              " × " +
              y.qty +
              (y.pack ? " (" + y.pack + " uds./paq.)" : ""),
          )
          .join(", "),
        money(x.charged),
        x.payment,
        dateText(x.date),
      ]);
  } else if (active === "movimientos") {
    cols = [
      "Producto",
      "Categoría",
      "Tipo",
      "Cantidad (paq.)",
      "Motivo",
      "Referencia",
      "Fecha",
    ];
    const v = (id) => $("#" + id)?.value || "";
    rows = movements
      .filter((x) => {
        const p = product(x.product);
        return (
          (!v("filter-type") || x.type === v("filter-type")) &&
          (!v("filter-cat") || p.cat === +v("filter-cat")) &&
          (!v("filter-product") || x.product === +v("filter-product")) &&
          (!v("filter-start") || x.date >= v("filter-start")) &&
          (!v("filter-end") || x.date <= v("filter-end")) &&
          (!v("filter-reason") || x.reason === v("filter-reason")) &&
          queryMatch([
            p.name,
            cat(p.cat).name,
            x.type,
            x.reason,
            x.ref,
            x.date,
            dateText(x.date),
          ])
        );
      })
      .map((x) => [
        product(x.product).name,
        cat(product(x.product).cat).name,
        x.type,
        (x.type === "Entrada" ? "+" : "−") + x.qty,
        x.reason,
        x.ref,
        dateText(x.date),
      ]);
  } else if (active === "costos") {
    const inventory = tab === "average";
    heading = inventory
      ? "Rentabilidad al costo promedio"
      : "Rentabilidad según la plancha";
    cols = [
      "Producto",
      ...(inventory
        ? ["Stock", "Promedio/paq."]
        : ["Plancha", "Paq./plancha", "Costo/paq."]),
      "Venta/paq.",
      "Ganancia/paq.",
      "Margen",
    ];
    rows = products
      .filter(
        (x) =>
          !x.archived && queryMatch([x.name, cat(x.cat).name, money(x.price)]),
      )
      .map((x) => {
        const { average, sheet, check } = costBreakdown(x);
        const basis = inventory ? average : sheet;
        const label = x.name + (check ? " · Revisar promedio" : "");
        return [
          { label, action: () => costForm(x.id) },
          ...(inventory
            ? [x.stock]
            : [sheet ? money(x.sheet) : "—", x.packages ?? "—"]),
          basis ? "S/ " + new Decimal(basis.cost).toFixed(2) : "Sin referencia",
          money(x.price),
          basis ? "S/ " + basis.profit : "—",
          basis?.margin ?? "—",
        ];
      });
  } else {
    const range = reportRange || {
      start: today().slice(0, 7) + "-01",
      end: today(),
    };
    heading = dateText(range.start) + " – " + dateText(range.end);
    cols = [
      "Fecha",
      "Cobrado",
      "Descuentos",
      "Compras",
      "Paquetes vendidos",
      "Costo vendido",
      "Ganancia bruta",
    ];
    rows = periodReport()
      .filter((d) => queryMatch([d.date, dateText(d.date)]))
      .map((d) => [
        dateText(d.date),
        money(d.revenue),
        money(d.discount),
        money(d.spent),
        String(d.qty),
        Number.isFinite(d.cost) ? money(d.cost) : "Sin costo histórico",
        profitText(grossProfit([d])),
      ]);
  }
  $("#table-title").textContent = heading;
  pageTable(cols, rows);
}
function renderTabs() {
  const tabs = $("#module-tabs");
  const items =
    active === "costos"
      ? [
          ["main", "Por plancha"],
          ["average", "Promedio de inventario"],
        ]
      : active === "inventario"
        ? [
            ["main", "Productos"],
            ["categories", "Categorías"],
          ]
        : active === "compras"
          ? [
              ["main", "Compras"],
              ["suppliers", "Proveedores"],
            ]
          : [];
  tabs.hidden = !items.length;
  tabs.innerHTML = items
    .map(
      ([id, label]) =>
        '<button type="button" class="tab ' +
        (tab === id ? "selected" : "") +
        '" data-tab="' +
        id +
        '" aria-pressed="' +
        (tab === id) +
        '">' +
        label +
        "</button>",
    )
    .join("");
  tabs.querySelectorAll("button").forEach(
    (b) =>
      (b.onclick = () => {
        tab = b.dataset.tab;
        if (active === "costos") updateMetrics();
        search.value = "";
        renderTabs();
        setPlaceholder();
        renderFilters();
        renderTable();
      }),
  );
}
function setPlaceholder() {
  search.placeholder =
    active === "compras" && tab === "main"
      ? "N.º de compra, proveedor o fecha"
      : active === "ventas"
        ? "N.º, cliente, producto, fecha…"
        : "Buscar en la lista";
}
function route() {
  const key = location.hash.slice(1);
  active = Object.hasOwn(modules, key) ? key : "inicio";
  if (profile?.role === "seller") active = "ventas";
  $("#access")?.remove();
  if (active === "ventas" && profile?.role === "admin") {
    const b = document.createElement("button");
    b.id = "access";
    b.className = "secondary";
    b.textContent = "Vendedores y descuentos";
    b.onclick = manageDiscounts;
    $("#module-action").after(b);
  }
  tab = "main";
  $("#inicio").hidden = active !== "inicio";
  $("#module").hidden = active === "inicio";
  document.querySelectorAll(".nav-link").forEach((a) => {
    let selected = a.dataset.page === active;
    a.classList.toggle("active", selected);
    if (selected) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  document.title =
    (active === "inicio" ? "Inicio" : modules[active].title) + " · Gela Pack";
  if (active !== "inicio") {
    const m = modules[active];
    const art = $("#module-image");
    art.src = illustrationSources[active];
    art.alt = descriptions[active];
    $("#module-title").textContent = m.title;
    $("#module-desc").textContent = m.desc;
    $("#module-action span").textContent = m.action;
    $("#module-secondary").hidden = !m.secondary;
    $("#module-secondary span").textContent = m.secondary || "";
    search.value = "";
    renderTabs();
    setPlaceholder();
    renderFilters();
    renderTable();
    drawIcons();
  }
  updateMetrics();
  window.scrollTo({ top: 0, behavior: "instant" });
}
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.hidden = true), 4000);
}
function refresh(message) {
  dlg.close();
  if (active !== "inicio") {
    setPlaceholder();
    if (active === "movimientos") renderFilters();
    renderTable();
  }
  updateMetrics();
  toast(message);
}
function openForm(type, title, html, saveLabel = "Guardar", wide = false) {
  dialogType = type;
  $("#dialog-title").textContent = title;
  fields.innerHTML = html;
  $("#save-dialog").textContent = saveLabel;
  $("#save-dialog").hidden = !saveLabel;
  $("#cancel-dialog").textContent = saveLabel ? "Cancelar" : "Cerrar";
  dlg.classList.toggle("wide", wide);
  $("#dialog .dialog-info").textContent = saveLabel
    ? "Verifica los datos antes de guardar."
    : "Detalle registrado.";
  if (!dlg.open) dlg.showModal();
  drawIcons(dlg);
}
function input(id, label, type = "text", attrs = "") {
  return (
    "<label>" +
    label +
    '<input id="' +
    id +
    '" type="' +
    type +
    '" ' +
    attrs +
    "></label>"
  );
}
function select(
  id,
  label,
  options,
  placeholder = "Seleccionar",
  required = true,
) {
  return (
    "<label>" +
    label +
    '<select id="' +
    id +
    '" ' +
    (required ? "required" : "") +
    ">" +
    opt(options, placeholder) +
    "</select></label>"
  );
}
function val(id) {
  return $("#" + id).value.trim();
}
function num(id) {
  return Number(val(id));
}
function invalid(msg) {
  const e = $("#form-error");
  if (e) {
    e.textContent = msg;
    e.hidden = false;
  } else toast(msg);
}
const error = '<p class="form-error" id="form-error" role="alert" hidden></p>';
function categoryForm() {
  openForm(
    "category",
    "Nueva categoría",
    input(
      "cat-name",
      "Nombre de categoría",
      "text",
      'required maxlength="80"',
    ) + error,
    "Registrar categoría",
  );
}

function supplierForm() {
  openForm(
    "supplier",
    "Registrar proveedor",
    input(
      "s-name",
      "Nombre / razón social",
      "text",
      'required maxlength="100"',
    ) +
      input(
        "s-ruc",
        "RUC (opcional)",
        "text",
        'inputmode="numeric" maxlength="11" pattern="[0-9]{11}"',
      ) +
      input("s-phone", "Teléfono (opcional)", "tel") +
      input("s-address", "Dirección (opcional)") +
      error,
    "Registrar proveedor",
  );
}

function saleForm() {
  cart = [];
  saleOverride = false;
  openForm(
    "sale",
    "Registrar venta",
    input(
      "sale-client",
      "Cliente (opcional)",
      "text",
      'placeholder="Sin datos del cliente"',
    ) +
      '<section class="form-section"><h3>Agregar productos</h3><div class="form-grid">' +
      comboPair("sale") +
      input(
        "sale-qty",
        "Cantidad (paquetes)",
        "number",
        'placeholder="Cantidad" inputmode="numeric"',
      ) +
      input(
        "sale-price",
        "Precio por paquete (S/)",
        "number",
        'min="0" step="0.01" readonly',
      ) +
      '</div><p class="hint" id="sale-stock">Selecciona un producto para consultar su stock.</p><button type="button" class="secondary" id="add-product"><i data-icon="plus"></i> Agregar producto</button></section><section class="form-section"><h3>Productos de esta venta</h3><div id="cart-list" class="cart-list"></div></section><section class="form-section"><div class="summary-row"><span>Total según precios</span><strong id="sale-total">S/ 0.00</strong></div><div class="form-grid">' +
      select(
        "sale-payment",
        "Método de pago",
        ["Efectivo", "Yape", "Plin", "Transferencia", "Tarjeta", "Otro"].map(
          (x) => ({ id: x, name: x }),
        ),
      ) +
      input(
        "sale-charged",
        "Importe final (se recalcula al cambiar productos) (S/)",
        "number",
        'min="0" step="0.01" required value="0"',
      ) +
      '</div><div class="summary-row"><span>Descuento</span><strong id="sale-discount">S/ 0.00</strong></div></section>' +
      error,
    "Registrar venta",
    true,
  );
  $("#sale-cat").required = false;
  $("#sale-product").required = false;
  const pair = bindPair("sale", () => {
    let p = product(val("sale-product"));
    $("#sale-price").value = p ? p.price.toFixed(2) : "";
    $("#sale-stock").textContent = p
      ? "Stock disponible: " +
        (p.stock -
          sum(
            cart.filter((i) => i.product === p.id),
            (i) => i.qty,
          )) +
        " paquetes."
      : "Selecciona un producto para consultar su stock.";
  });
  $("#sale-qty").onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      $("#add-product").click();
    }
  };
  $("#add-product").onclick = () => {
    const p = product(val("sale-product")),
      q = num("sale-qty");
    if (!p || !Number.isInteger(q) || q < 1)
      return invalid("Selecciona un producto e ingresa una cantidad válida.");
    if (
      q +
        sum(
          cart.filter((i) => i.product === p.id),
          (i) => i.qty,
        ) >
      p.stock
    )
      return invalid("La cantidad supera el stock disponible.");
    const existing = cart.find((i) => i.product === p.id);
    if (existing) existing.qty += q;
    else cart.push({ product: p.id, name: p.name, qty: q, price: p.price });
    pair.c.value = "";
    pair.populate();
    $("#sale-qty").value = "";
    $("#form-error").hidden = true;
    renderCart();
    pair.c.focus();
  };
  $("#sale-charged").oninput = () => {
    saleOverride = true;
    updateCartTotals();
  };
  renderCart();
}
function cartTotal() {
  return round(sum(cart, (x) => x.qty * x.price));
}
function updateCartTotals() {
  const total = cartTotal();
  $("#sale-total").textContent = money(total);
  const charged = $("#sale-charged");
  charged.max = total.toFixed(2);
  if (!saleOverride) charged.value = total.toFixed(2);
  $("#sale-discount").textContent = money(
    Math.max(0, total - (Number(charged.value) || 0)),
  );
}
function renderCart() {
  saleOverride = false;
  const list = $("#cart-list");
  if (!cart.length) {
    list.innerHTML =
      '<p class="hint cart-empty">Aún no hay productos agregados.</p>';
    updateCartTotals();
    return;
  }
  list.innerHTML = cart
    .map(
      (x, i) =>
        '<div class="cart-line"><div><strong>' +
        esc(x.name) +
        "</strong><small>" +
        money(x.price) +
        ' por paquete</small></div><label class="cart-qty">Cantidad<input aria-label="Cantidad de ' +
        esc(x.name) +
        '" type="number" min="1" max="' +
        product(x.product).stock +
        '" step="1" value="' +
        x.qty +
        '" data-qty="' +
        i +
        '"></label><strong>' +
        money(x.qty * x.price) +
        '</strong><button class="icon-btn remove" type="button" data-remove="' +
        i +
        '" aria-label="Eliminar ' +
        esc(x.name) +
        '"><i data-icon="close"></i></button></div>',
    )
    .join("");
  drawIcons(list);
  list.querySelectorAll("[data-remove]").forEach(
    (b) =>
      (b.onclick = () => {
        cart.splice(+b.dataset.remove, 1);
        renderCart();
        $("#sale-product").dispatchEvent(new Event("change"));
      }),
  );
  list.querySelectorAll("[data-qty]").forEach(
    (b) =>
      (b.onchange = () => {
        const x = cart[+b.dataset.qty],
          q = Number(b.value);
        if (!Number.isInteger(q) || q < 1 || q > product(x.product).stock) {
          invalid("Revisa la cantidad y el stock disponible.");
          b.value = x.qty;
          return;
        }
        x.qty = q;
        renderCart();
        $("#sale-product").dispatchEvent(new Event("change"));
      }),
  );
  updateCartTotals();
}
function movementForm() {
  openForm(
    "movement",
    "Nuevo movimiento",
    select("m-type", "Tipo de movimiento", [
      { id: "Entrada", name: "Entrada" },
      { id: "Salida", name: "Salida" },
    ]) +
      comboPair("m") +
      input(
        "m-qty",
        "Cantidad (paquetes)",
        "number",
        'required min="1" step="1"',
      ) +
      select("m-reason", "Motivo", [
        { id: "Ajuste de inventario", name: "Ajuste de inventario" },
        { id: "Devolución", name: "Devolución" },
        { id: "Mercadería dañada", name: "Mercadería dañada" },
        { id: "Otro", name: "Otro" },
      ]) +
      input("m-detail", "Detalle (opcional)") +
      input("m-date", "Fecha", "date", 'required value="' + today() + '"') +
      '<p class="hint">Registra solo ajustes manuales. Las compras y ventas ya generan movimientos automáticamente.</p>' +
      error,
    "Registrar movimiento",
  );
  bindPair("m");
}
function costForm(id) {
  openForm(
    "cost",
    "Vista de costo",
    select(
      "cost-product",
      "Producto",
      products.filter((p) => !p.archived),
    ) +
      input(
        "cost-cost",
        "Costo promedio por paquete (S/)",
        "text",
        'readonly class="calculated"',
      ) +
      input(
        "cost-price",
        "Precio de venta (S/)",
        "number",
        'min="0" step="0.01" required',
      ) +
      '<div id="cost-comparison" class="form-section"></div><p class="sheet-alert" id="price-alert" hidden>El precio de venta es inferior al costo promedio.</p><div id="legacy" class="form-section"></div>' +
      error,
    "Guardar precios",
  );
  const p = $("#cost-product");
  const warn = () => {
    const box = $("#cost-comparison");
    box.replaceChildren();
    const x = product(p.value);
    if (x && val("cost-price") && $("#cost-price").checkValidity()) {
      const { average, sheet, check } = costBreakdown(x, val("cost-price"));
      box.innerHTML =
        (sheet
          ? detailRow(
              "Plancha de " + x.packages + " paquetes",
              money(x.sheet),
            ) +
            detailRow(
              "Referencia por paquete",
              "S/ " + new Decimal(sheet.cost).toFixed(2),
            ) +
            detailRow(
              "Ganancia según plancha",
              "S/ " + sheet.profit + " · " + sheet.margin,
            )
          : "") +
        detailRow(
          "Ganancia según promedio",
          "S/ " + average.profit + " · " + average.margin,
        ) +
        (x.stock > 0
          ? '<button type="button" class="secondary" id="correct-average">Corregir promedio actual</button>'
          : "") +
        (check
          ? '<p class="sheet-alert">El promedio de un paquete coincide con el costo de toda la plancha. Revisa el costo inicial y las compras antes de fijar el precio. Cambiar el precio no corrige el promedio.</p>'
          : "");
      const correctionButton = $("#correct-average");
      if (correctionButton)
        correctionButton.onclick = () =>
          correctCost(x.id, null, x.name, x.cost);
    }
    $("#price-alert").hidden =
      !p.value ||
      !val("cost-price") ||
      num("cost-price") >= Number(product(p.value).cost);
  };
  $("#cost-price").oninput = warn;
  p.onchange = () => {
    const x = product(p.value);
    $("#cost-cost").value = x ? money(x.cost) : "";
    $("#legacy").innerHTML =
      x && x.packages == null
        ? "<p>Referencia opcional de plancha. No cambia el costo promedio.</p>" +
          (packageField() + sheetField()).replaceAll("required", "")
        : "";
    $("#cost-price").value = x ? x.price : "";
    warn();
  };
  if (id) {
    p.value = id;
    p.onchange();
  }
}
function reportForm() {
  openForm(
    "report",
    "Configurar reporte",
    input(
      "r-start",
      "Desde",
      "date",
      'required value="' +
        (reportRange?.start || today().slice(0, 7) + "-01") +
        '"',
    ) +
      input(
        "r-end",
        "Hasta",
        "date",
        'required value="' + (reportRange?.end || today()) + '"',
      ) +
      error,
    "Aplicar",
  );
}
function detailRow(label, value) {
  return (
    '<div class="summary-row"><span>' +
    esc(label) +
    "</span><strong>" +
    esc(value) +
    "</strong></div>"
  );
}
function saleDetail(x) {
  openForm(
    "detail",
    "Venta " + x.id,
    detailRow("Cliente", x.client || "Cliente no registrado") +
      detailRow("Fecha", dateText(x.date)) +
      '<div class="form-section">' +
      x.items
        .map(
          (y) =>
            detailRow(
              y.name +
                " × " +
                y.qty +
                (y.pack ? " (" + y.pack + " uds./paq.)" : ""),
              money(y.qty * y.price),
            ) +
            (!x.reversal && profile?.role === "admin" && y.cost != null
              ? detailRow("Costo guardado por paquete", money(y.cost)) +
                '<button type="button" class="table-link" data-correct-item="' +
                esc(y.id) +
                '">Corregir costo de esta línea</button>'
              : ""),
        )
        .join("") +
      "</div>" +
      detailRow("Total", money(x.total)) +
      detailRow("Descuento", money(x.total - x.charged)) +
      detailRow("Total cobrado", money(x.charged)) +
      detailRow("Método de pago", x.payment) +
      (x.reversal
        ? detailRow(x.reversal.kind, x.reversal.reason) +
          detailRow("Responsable", x.reversal.actor) +
          detailRow(
            "Fecha de reversión",
            new Date(x.reversal.created_at).toLocaleString("es-PE"),
          )
        : '<button type="button" class="secondary" id="reverse">Anular o devolver venta</button>'),
    "",
    true,
  );
  if (!x.reversal) $("#reverse").onclick = () => reverseSale(x);
  for (const button of fields.querySelectorAll("[data-correct-item]")) {
    const item = x.items.find(
      (line) => String(line.id) === button.dataset.correctItem,
    );
    button.onclick = () =>
      correctCost(item.product, item.id, item.name, item.cost);
  }
}
function purchaseDetail(x) {
  openForm(
    "detail",
    "Compra " + x.id,
    detailRow("Proveedor", supplier(x.supplier).name) +
      x.items
        .map(
          (i) =>
            detailRow(product(i.product).name + " × " + i.qty, money(i.total)) +
            (i.detail
              ? detailRow(
                  "Presentación",
                  [
                    i.detail.sheets
                      ? i.detail.sheets +
                        " plancha(s) × " +
                        i.detail.packages +
                        " a " +
                        money(i.detail.sheet)
                      : "",
                    i.detail.loose
                      ? i.detail.loose +
                        " sueltos por " +
                        money(i.detail.loose_total)
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" + "),
                )
              : ""),
        )
        .join("") +
      detailRow("Costo total", money(x.total)) +
      detailRow("Fecha", dateText(x.date)) +
      detailRow("Estado", x.status),
    "",
  );
}
$("#close-dialog").onclick = () => dlg.close();
$("#cancel-dialog").onclick = () => dlg.close();
search.oninput = renderTable;
$("#module-action").onclick = () =>
  (
    ({
      inventario: productForm,
      compras: purchaseForm,
      ventas: saleForm,
      movimientos: movementForm,
      costos: () => costForm(),
      reportes: reportForm,
    })[active] || (() => {})
  )();
$("#module-secondary").onclick = () =>
  active === "inventario" ? categoryForm() : supplierForm();
window.addEventListener("hashchange", route);
document.querySelector(".date").innerHTML =
  '<i data-icon="calendar"></i> ' +
  esc(
    new Intl.DateTimeFormat("es-PE", {
      dateStyle: "long",
      timeZone: "America/Lima",
    }).format(new Date()),
  );
drawIcons();
route();

connect(
  {
    $,
    cats,
    products,
    suppliers,
    purchases,
    sales,
    route,
    dlg,
    fields,
    form,
    val,
    num,
    invalid,
    refresh,
    toast,
    money,
    cartTotal,
    renderTabs,
    renderTable,
    permissions,
    authorize,
    get profile() {
      return profile;
    },
    get movements() {
      return movements;
    },
    set movements(v) {
      movements = v;
    },
    get reportRange() {
      return reportRange;
    },
    set reportRange(v) {
      reportRange = v;
    },
    get cart() {
      return cart;
    },
    set cart(v) {
      cart = v;
    },
    get lines() {
      return lines;
    },
    set lines(v) {
      lines = v;
    },
    get costCorrection() {
      return costCorrection;
    },
    get editTarget() {
      return editTarget;
    },
    set editTarget(v) {
      editTarget = v;
    },
    get reverseTarget() {
      return reverseTarget;
    },
    set reverseTarget(v) {
      reverseTarget = v;
    },
    get openForm() {
      return openForm;
    },
    set openForm(v) {
      openForm = v;
    },
    get tab() {
      return tab;
    },
    set tab(v) {
      tab = v;
    },
    get dialogType() {
      return dialogType;
    },
    set dialogType(v) {
      dialogType = v;
    },
    get db() {
      return db;
    },
    set db(v) {
      db = v;
    },
  },
  createGelaData,
  createClient,
);
