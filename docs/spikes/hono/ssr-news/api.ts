// The JSON API, mounted at /api. The page's <wcs-fetch> elements and its state call it — from the browser, and
// from the server while it renders a page (ssr.ts).
import { Hono } from "hono";
import { validator } from "hono/validator";
import { ENV_DELAY, log } from "./config.ts";
import { addComment, articles, commentsOf } from "./data.ts";
import type { RenderBindings } from "./ssr.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const api = new Hono<{ Bindings: RenderBindings }>()
  .use(async (c, next) => {
    const url = new URL(c.req.url);
    const delay = Number(url.searchParams.get("delay") || ENV_DELAY);
    if (delay) await sleep(delay);
    // c.env.render is set only by a call the server made itself: no request from the network can carry it
    log(`API ${c.req.method} ${url.pathname}${url.search} (${c.env.render ? "from a render, in process" : "over HTTP"})`);
    await next();
    c.header("Cache-Control", "no-store");
  })
  .get("/articles", (c) =>
    c.json(articles.map(({ id, title, summary, publishedAt }) => ({ id, title, summary, publishedAt }))))
  .get("/articles/:id{[0-9]+}", (c) => {
    const article = articles.find((a) => a.id === Number(c.req.param("id")));
    if (!article) return c.json({ error: "not found" }, 404);
    const { id, title, body, publishedAt } = article;
    return c.json({ id, title, body, publishedAt }, 200);
  })
  .get("/articles/:id{[0-9]+}/comments", (c) => {
    const list = commentsOf(Number(c.req.param("id")));
    return list ? c.json(list, 200) : c.json({ error: "not found" }, 404);
  })
  .post(
    "/articles/:id{[0-9]+}/comments",
    async (c, next) => {
      if (!commentsOf(Number(c.req.param("id")))) return c.json({ error: "not found" }, 404);
      if (c.req.query("fail") === "1") return c.json({ error: "internal error" }, 500);   // (test)
      await next();
    },
    // What <wcs-fetch> hands to state on a 422 is the body's text: state.js reads { errors } from it.
    validator("json", (value, c) => {
      const text: unknown = value?.text;
      if (typeof text !== "string" || text.trim() === "") return c.json({ errors: { text: "required" } }, 422);
      return { author: String(value.author || "anonymous"), text };
    }),
    (c) => {
      const { author, text } = c.req.valid("json");
      return c.json(addComment(Number(c.req.param("id")), author, text), 201);
    },
  );

export type ApiType = typeof api;
