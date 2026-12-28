import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { getSignedCookie, setSignedCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { MENU } from "./menu.js";
import { orderPage, ordersPage } from "./views.js";

const SECRET = process.env.COOKIE_SECRET ?? "for-development-only";
const app = new Hono();

app.use(serveStatic({ root: "./public" }));
// Refuses a form sent from another site by its Origin / Sec-Fetch-Site: there is no token to pass around.
app.use(csrf());

// A visitor's orders are in a signed cookie, so that the example needs no database.
const readOrders = async (c) => JSON.parse((await getSignedCookie(c, SECRET, "orders")) || "[]");
const writeOrders = (c, orders) =>
  setSignedCookie(c, "orders", JSON.stringify(orders.slice(0, 10)), SECRET, { httpOnly: true, sameSite: "Lax", path: "/" });

app.get("/", (c) => c.html(orderPage({ name: "", quantities: {}, errors: [] })));

app.post("/orders", async (c) => {
  const form = await c.req.parseBody();
  const name = String(form.name ?? "").trim();
  const quantities = Object.fromEntries(MENU.map((item) => [item.id, Number(form[`quantity_${item.id}`] || 0)]));

  const errors = [];
  if (!name || name.length > 50) errors.push("Enter your name, in 50 characters or fewer.");
  if (MENU.some(({ id, stock }) => !Number.isInteger(quantities[id]) || quantities[id] < 0 || quantities[id] > stock)) {
    errors.push("Choose a quantity we have in stock.");
  } else if (MENU.every(({ id }) => quantities[id] === 0)) {
    errors.push("Choose at least one bag.");
  }
  if (errors.length) return c.html(orderPage({ name, quantities, errors }), 422);

  const orders = await readOrders(c);
  const lines = MENU.filter(({ id }) => quantities[id] > 0);
  await writeOrders(c, [
    {
      id: (orders[0]?.id ?? 0) + 1,
      name,
      summary: lines.map((item) => `${quantities[item.id]} × ${item.name}`).join(", "),
      // the price is the server's: the total the page showed is not sent
      total: lines.reduce((total, item) => total + item.price * quantities[item.id], 0),
      collected: false,
    },
    ...orders,
  ]);
  return c.redirect("/orders", 303);
});

app.get("/orders", async (c) => c.html(ordersPage(await readOrders(c))));

app.patch("/orders/:id", async (c) => {
  const orders = await readOrders(c);
  const order = orders.find(({ id }) => id === Number(c.req.param("id")));
  if (!order) return c.json({ message: "No such order." }, 404);
  const { collected } = await c.req.json();
  if (typeof collected !== "boolean") return c.json({ message: "collected must be true or false." }, 422);
  order.collected = collected;
  await writeOrders(c, orders);
  return c.json({ id: order.id, collected });
});

const port = Number(process.env.PORT ?? 3000);
serve({ fetch: app.fetch, port }, () => console.log(`http://localhost:${port}`));
