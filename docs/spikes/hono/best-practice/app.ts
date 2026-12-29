// The app, the same on every runtime. What a runtime brings is in its server.*.ts.
import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { csrf } from "hono/csrf";
import { etag } from "hono/etag";
import { secureHeaders } from "hono/secure-headers";
import { createDraw, type StateFile } from "./draw.ts";
import { createTasks } from "./tasks.ts";
import { aboutPage, layout, tasksBody } from "./views.ts";

export type Runtime = {
  /** The origin the app is reached at, from the configuration. */
  origin: string;
  stateFile: StateFile;
  /** public/, where the runtime does not serve it before the app (Workers does). */
  files?: MiddlewareHandler;
  /** In front of everything: compression, where no proxy does it. */
  before?: MiddlewareHandler[];
};

export function createApp({ origin, stateFile, files, before = [] }: Runtime) {
  const app = new Hono();
  const tasks = createTasks();
  const draw = createDraw(stateFile, origin, (error) => console.error("drawn by the browser instead:", error));

  for (const middleware of before) app.use(middleware);
  // No nonce: every script is a file of ours, and a JSON block is not a script. So the HTML can be compared and kept.
  app.use(secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"], imgSrc: ["'self'", "data:"], objectSrc: ["'none'"], baseUri: ["'none'"], frameAncestors: ["'none'"],
      formAction: ["'self'"],
    },
  }));
  if (files) {
    app.use("/vendor/*", async (c, next) => { await next(); if (c.res.ok) c.header("Cache-Control", "public, max-age=31536000, immutable"); });
    app.get("/:file{.+\\.(js|css)}", files);
  }
  app.use(csrf({ origin }));
  app.use(etag());

  app.get("/", async (c) => {
    c.header("Cache-Control", "private, no-cache"); // kept by the reader's browser only, and asked about each time
    return c.html(layout("Tasks", await draw("/", tasksBody(await tasks.list())), { live: true }));
  });
  app.get("/about", (c) => c.html(aboutPage()));

  app.post("/tasks", async (c) => {
    const text = String((await c.req.parseBody()).text ?? "").trim();
    if (!text || text.length > 200) {
      return c.html(layout("Tasks", await draw("/", tasksBody(await tasks.list(), { text, error: text ? `Too long, 200 characters at most: ${text}` : "Write something." })), { live: true }), 422);
    }
    await tasks.add(text);
    return c.redirect("/", 303);
  });
  app.patch("/tasks/:id{[0-9]+}", async (c) => {
    const task = await tasks.find(Number(c.req.param("id")));
    if (!task) return c.json({ message: "No such task." }, 404);
    const { done } = await c.req.json<{ done?: unknown }>().catch(() => ({ done: undefined }));
    if (typeof done !== "boolean") return c.json({ message: "done must be true or false." }, 422);
    task.done = done;
    return c.json({ id: task.id, done });
  });
  return app;
}
