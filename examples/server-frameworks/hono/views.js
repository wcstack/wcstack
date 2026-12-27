import { html, raw } from "hono/html";
import { MENU } from "./menu.js";

const yen = (n) => n.toLocaleString("en-US");

// The page's data for <wcs-state>. `<` is escaped so that no value can end the <script>.
const seed = (data) => html`
  <script type="application/json" id="seed">${raw(JSON.stringify(data).replace(/</g, "\\u003c"))}</script>
  <wcs-state mount="page" state="seed"></wcs-state>`;

const layout = (title, body) => html`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title}</title>
    <link rel="icon" href="data:,">
    <link rel="stylesheet" href="/style.css">
    <script type="module" src="https://cdn.jsdelivr.net/npm/wcstack@5/dist/auto.min.js"></script>
  </head>
  <body>
    <nav><a href="/">Order</a> <a href="/orders">Your orders</a></nav>
    <h1>${title}</h1>
    ${body}
  </body>
</html>`;

export function orderPage({ name, quantities, errors }) {
  const items = MENU.map((item) => ({ ...item, quantity: quantities[item.id] || 0 }));
  const subtotal = (item) => item.price * item.quantity;
  return layout("Order coffee beans", html`
    ${seed({ items: items.map(({ id, price, quantity }) => ({ id, price, quantity })) })}
    <wcs-state src="/order.js"></wcs-state>

    ${errors.length ? html`<ul class="error" role="alert">${errors.map((e) => html`<li>${e}</li>`)}</ul>` : ""}

    <form method="post" action="/orders">
      <label>Name <input name="name" value="${name}" maxlength="50" autocomplete="name" required></label>
      <table>
        <thead><tr><th>Beans (100 g)</th><th class="number">Price</th><th>Bags</th><th class="number">Subtotal</th></tr></thead>
        <tbody>
          ${items.map((item, i) => html`
          <tr>
            <td><label for="${item.id}">${item.name}</label></td>
            <td class="number">¥${yen(item.price)}</td>
            <td><input type="number" id="${item.id}" name="quantity_${item.id}" value="${item.quantity}" min="0" max="${item.stock}"
                       data-wcs="value#init=none: page.items.${i}.quantity"></td>
            <td class="number">¥<span data-wcs="textContent: page.items.${i}.subtotal|locale(en-US)">${yen(subtotal(item))}</span></td>
          </tr>`)}
        </tbody>
      </table>
      <p>Total <strong>¥<output data-wcs="textContent: total|locale(en-US)">${yen(items.reduce((t, item) => t + subtotal(item), 0))}</output></strong></p>
      <button data-wcs="disabled: isEmpty">Place the order</button>
    </form>`);
}

export function ordersPage(orders) {
  return layout("Your orders", html`
    ${seed({ orders: orders.map((order) => ({ ...order, url: `/orders/${order.id}` })) })}
    <wcs-state src="/orders.js"></wcs-state>
    <wcs-fetch manual data-wcs="command.fetch: $command.save; eventToken.value: saved; loading: saving; error: error"></wcs-fetch>

    <template data-wcs="if: isEmpty"><p>No orders yet.</p></template>
    <template data-wcs="if: isEmpty|not">
      <p><span data-wcs="textContent: waiting"></span> waiting to be collected</p>
      <template data-wcs="if: error"><p class="error" role="alert">The order was not changed. Try again.</p></template>
      <table>
        <thead><tr><th>No.</th><th>Name</th><th>Beans</th><th class="number">Total</th><th></th></tr></thead>
        <tbody>
          <template data-wcs="for: page.orders">
            <tr data-wcs="class.collected: .collected">
              <td data-wcs="textContent: .id"></td>
              <td data-wcs="textContent: .name"></td>
              <td data-wcs="textContent: .summary"></td>
              <td class="number">¥<span data-wcs="textContent: .total|locale(en-US)"></span></td>
              <td><button type="button" data-wcs="textContent: .action; onclick: toggle; disabled: saving"></button></td>
            </tr>
          </template>
        </tbody>
      </table>
    </template>`);
}
