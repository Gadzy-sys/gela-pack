export async function connect(ui, createGelaData, createClient) {
  const {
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
  } = ui;
  let account = null,
    db,
    epoch = 0;
  const gate = $("#connection-gate"),
    status = $("#connection-status"),
    login = $("#login-form"),
    retry = $("#retry-connection");
  const config = {
    url: import.meta.env?.VITE_SUPABASE_URL || window.GELA_SUPABASE.url,
    publishableKey:
      import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY ||
      window.GELA_SUPABASE.publishableKey,
  };
  const clear = () => {
    account = null;
    epoch++;
    ui.permissions(null);
    db?.reset();
    ui.lines = [];
    fields.replaceChildren();
    if (dlg.open) dlg.close();
    ui.reportRange = null;
    cats.length =
      products.length =
      suppliers.length =
      purchases.length =
      sales.length =
        0;
    ui.movements = [];
    ui.cart = [];
  };

  function block(message, canLogin = false, canRetry = false) {
    document.body.classList.add("connection-pending");
    gate.hidden = false;
    status.textContent = message;
    login.hidden = !canLogin;
    retry.hidden = !canRetry;
  }
  function unblock() {
    gate.hidden = true;
    document.body.classList.remove("connection-pending");
    $("#live-status").textContent = "Conectado";
  }
  if (!config.url || !config.publishableKey) {
    block(
      "Falta configurar la URL de tu proyecto y la clave publicable en supabase/config.js. Todavía no está conectado.",
    );
    return;
  }
  if (/^sb_secret_/i.test(config.publishableKey)) {
    block(
      "No utilices una clave secreta en la aplicación. Usa la clave publicable.",
    );
    return;
  }
  // Also reject legacy service_role key (JWT role check); never attempt to use it.
  if (config.publishableKey.split(".").length === 3) {
    try {
      let jwt = JSON.parse(
        atob(
          config.publishableKey
            .split(".")[1]
            .replace(/-/g, "+")
            .replace(/_/g, "/"),
        ),
      );
      if (jwt.role !== "anon") {
        block("La clave debe ser publicable o anon. No uses service_role.");
        return;
      }
    } catch {
      block("La clave no tiene un formato válido.");
      return;
    }
  }
  if (location.protocol === "file:") {
    block(
      "Abre este modo desde un servidor local (consulta LEEME_SUPABASE.md), no directamente como archivo.",
    );
    return;
  }
  let client;
  try {
    client = createClient(config.url, config.publishableKey);
  } catch (e) {
    block("Configuración no válida: " + e.message);
    return;
  }
  db = ui.db = createGelaData(client);
  clear();
  let loading = false,
    requestId = null;
  const replace = (arr, values) => arr.splice(0, arr.length, ...values);
  async function sync() {
    const version = epoch,
      data = await db.load();
    if (version !== epoch) {
      db.reset();
      throw Error("Sesión modificada");
    }
    ui.permissions(data.profile);
    replace(cats, data.categories);
    replace(products, data.products);
    replace(suppliers, data.suppliers);
    replace(purchases, data.purchases);
    replace(sales, data.sales);
    ui.movements = data.movements;
    route();
  }
  async function start() {
    try {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      if (!data.session) {
        block(
          "Inicia sesión con el usuario que has creado en Supabase Auth.",
          true,
        );
        return;
      }
      account = data.session.user.id;
      await sync();
      unblock();
    } catch (e) {
      block("No se pudo leer la base de datos: " + e.message, false, true);
    }
  }
  retry.onclick = start;
  login.onsubmit = async (e) => {
    e.preventDefault();
    const b = login.querySelector("button");
    b.disabled = true;
    try {
      const { error } = await client.auth.signInWithPassword({
        email: val("login-email"),
        password: $("#login-password").value,
      });
      $("#login-password").value = "";
      if (error) throw error;
      await start();
    } catch (e) {
      block("No se pudo iniciar sesión: " + e.message, true);
    } finally {
      b.disabled = false;
    }
  };
  $("#logout").onclick = async () => {
    if (loading) return;
    block("Cerrando sesión…");
    const { error } = await client.auth.signOut();
    if (error) {
      block(
        "No se pudo cerrar sesión. Cierra la pestaña y vuelve a intentarlo.",
        false,
        true,
      );
      return;
    }
    clear();
    block("Sesión cerrada.", true);
  };
  client.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_IN" && account && account !== session?.user.id) {
      clear();
      block("Cambió la cuenta. Vuelve a consultar.", false, true);
      return;
    }
    if (event === "SIGNED_OUT") {
      clear();
      block("Sesión cerrada. Inicia sesión nuevamente.", true);
    }
  });
  // Every dialog opens with a fresh idempotency ID. Retries of the same operation use the same ID.
  const offlineOpen = ui.openForm;
  ui.openForm = function (...args) {
    if (!dlg.open) requestId = crypto.randomUUID();
    offlineOpen(...args);
    $("#dialog .dialog-info").textContent =
      args[3] === ""
        ? "Detalle registrado en Supabase."
        : "Operación real. Verifica los datos antes de confirmar.";
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    if (ui.dialogType === "detail") {
      dlg.close();
      return;
    }
    if (ui.dialogType === "report") {
      const start = val("r-start"),
        end = val("r-end");
      if (start > end) return invalid("Revisa el rango de fechas.");
      ui.reportRange = { start, end };
      refresh("Periodo aplicado.");
      return;
    }
    const btn = $("#save-dialog");
    loading = true;
    btn.disabled = true;
    let committed = false;
    try {
      switch (ui.dialogType) {
        case "category":
          await db.category(val("cat-name"));
          break;
        case "supplier":
          await db.supplier(
            val("s-name"),
            val("s-ruc"),
            val("s-phone"),
            val("s-address"),
          );
          break;

        case "product":
          await db.edit(
            {
              p_id: ui.editTarget?.id ?? null,
              p_category: num("p-cat"),
              p_name: val("p-name"),
              p_packages: num("p-pack"),
              p_sheet: val("p-sheet"),
              p_stock: ui.editTarget ? null : num("p-stock"),
              p_minimum: num("p-min"),
              p_price: val("p-price"),
              p_photo: ui.editTarget?.photo ?? null,
            },
            $("#photo").files[0],
          );
          break;
        case "remove":
          await db.action(ui.editTarget.id, "remove");
          break;
        case "toggle":
          await db.action(
            ui.editTarget.id,
            ui.editTarget.active ? "disable" : "enable",
          );
          break;
        case "rename-category":
          await db.category(val("cat-name"), ui.editTarget.id);
          break;
        case "remove-category":
          await db.category(
            null,
            ui.editTarget.id,
            true,
            $("#target") ? num("target") : null,
          );
          break;
        case "reverse":
          if (
            !confirm(
              "¿Reponer todos los paquetes y excluir esta venta de los ingresos?",
            )
          )
            return;
          await db.reverse(ui.reverseTarget.raw, val("kind"), val("reason"));
          break;
        case "purchase":
          if (
            val("purchase-product") ||
            val("purchase-cost") ||
            val("purchase-qty") ||
            !ui.lines.length
          )
            throw Error("Agrega los productos a la compra antes de registrar");
          await db.batch(
            num("purchase-supplier"),
            val("purchase-date"),
            ui.lines,
            requestId,
          );
          break;
        case "sale": {
          if (val("sale-product") || !ui.cart.length)
            throw new Error(
              "Agrega los productos a la lista antes de registrar.",
            );
          const charged = num("sale-charged"),
            total = cartTotal();
          if (!Number.isFinite(charged) || charged < 0 || charged > total)
            throw new Error("Importe final no válido.");
          if (
            charged < total &&
            !window.confirm(
              "Total de lista: " +
                money(total) +
                " | Descuento: " +
                money(total - charged) +
                " | Cobro final: " +
                money(charged) +
                ". ¿Confirmar venta?",
            )
          )
            return;
          if (
            ui.profile.role === "seller" &&
            Math.round((total - charged) * 100) * 10000 >
              Math.round(total * 100) * Math.round(ui.profile.limit * 100)
          ) {
            if (!$("#request-data")) {
              fields.insertAdjacentHTML(
                "beforeend",
                '<label>Envía esta solicitud al administrador. Mantén abierta la venta y vuelve a registrar tras la aprobación.<textarea readonly id="request-data"></textarea></label>',
              );
            }
            $("#request-data").value = JSON.stringify({
              p_user: ui.profile.id,
              p_request: requestId,
              p_items: ui.cart.map((x) => ({
                product_id: x.product,
                quantity: x.qty,
              })),
              p_total: total,
              p_charged: charged,
            });
          }
          await db.sale(
            {
              client: val("sale-client") || null,
              payment: val("sale-payment"),
              total,
              charged,
              items: ui.cart,
            },
            requestId,
          );
          break;
        }
        case "access":
          if (!(await ui.authorize())) return;
          break;
        case "movement":
          await db.movement(
            {
              product: num("m-product"),
              type: val("m-type"),
              qty: num("m-qty"),
              reason:
                val("m-reason") +
                (val("m-detail") ? " · " + val("m-detail") : ""),
              date: val("m-date"),
            },
            requestId,
          );
          break;
        case "correct-cost": {
          const { productId, item, previous } = ui.costCorrection;
          await db.correctCost(
            productId,
            item,
            previous,
            val("corrected-cost"),
            val("correction-reason"),
          );
          break;
        }
        case "cost":
          await db.action(
            num("cost-product"),
            "price",
            val("cost-price"),
            $("#p-pack") && val("p-pack") ? num("p-pack") : null,
            $("#p-sheet") && val("p-sheet") ? val("p-sheet") : null,
          );
          break;
        default:
          throw new Error("Operación no disponible");
      }
      committed = true;
      await sync();
      if (ui.dialogType.includes("category")) {
        ui.tab = "categories";
        renderTabs();
        renderTable();
      }
      if (ui.dialogType === "supplier") {
        ui.tab = "suppliers";
        renderTabs();
        renderTable();
      }
      dlg.close();
      toast("Registro guardado en Supabase.");
    } catch (e) {
      if (committed) {
        dlg.close();
        block(
          "La operación fue guardada, pero no se pudo actualizar la vista. No la repitas; vuelve a consultar.",
          false,
          true,
        );
      } else
        invalid(
          "No se confirmó el registro: " +
            e.message +
            ". Revisa el historial si se perdió la conexión antes de repetirlo.",
        );
    } finally {
      loading = false;
      btn.disabled = false;
    }
  };
  await start();
}
