// A render that fails: the browser draws the page from the same data (Node only, the app is the same)
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { expect, test } from "@playwright/test";
import { createApp } from "../app.ts";

test("描画に失敗しても、ブラウザーが同じデータから描く", async ({ page }) => {
  const root = join(import.meta.dirname, "..", "public"), port = Number(process.env.PORT) + 50, origin = `http://localhost:${port}`;
  const server = serve({ fetch: createApp({ origin, stateFile: () => join(root, "missing.js"), files: serveStatic({ root }) }).fetch, port });
  const errors: string[] = [];
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) errors.push(m.text()); });
  const html = await (await fetch(origin)).text();
  expect(html).not.toContain("<wcs-ssr");
  await page.goto(origin);
  await expect(page.locator("li")).toHaveCount(2);
  await page.locator("li").nth(1).locator("button").click();
  await expect(page.locator("li.done")).toHaveCount(2);
  expect(errors).toEqual([]);
  server.close();
});
