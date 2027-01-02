import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";

// サーバーが描いたページの、ボリュームの getter の値（5.7）。ボリュームのファイルがルートより後に届いても、サーバーが描いた文字と行は
// 消えず、行は捨てられない。5.6 までは、届くまでのあいだ空になった（getter は snapshot に入らず、接ぎ木で初めて届く）。

const packages = new URL("../../packages/", import.meta.url);
const { parseFragment } = createRequire(new URL("server-lite/package.json", packages))("parse5");
const { compilePage, drawPage } = await import(fileURLToPath(new URL("state/dist/string.js", packages)));

const VOLUME = `{ names: ["x", "y"], get list() { return this.names.map((name) => ({ id: name, name })); }, get title() { return "T" + this.names.length; } }`;
const HTML = `<wcs-state json='{"z":1}' enable-ssr></wcs-state><wcs-state mount="m" src="/volume.js"></wcs-state>
<h1 data-wcs="textContent: m.title"></h1><ul><template data-wcs="for: m.list"><li data-wcs="textContent: .name"></li></template></ul><p data-wcs="textContent: z"></p>`;

test("ボリュームのファイルが遅れても、サーバーの描いた getter の値は消えない", async ({ page }) => {
  const said: string[] = [];
  page.on("console", (m) => { if (m.type() !== "log") said.push(m.text()); });
  page.on("pageerror", (e) => said.push(e.message));
  const parse = (html: string) => parseFragment(html, { sourceCodeLocationInfo: true });
  const drawn = await drawPage(compilePage(parse(HTML), (context: unknown, html: string) => parseFragment(context, html, {}), []), { z: 1 }, { volumes: [{ state: new Function(`return ${VOLUME}`)() }] });
  let arrive!: () => void;
  const held = new Promise<void>((ok) => (arrive = ok));
  await page.route("**/page", (r) => r.fulfill({ contentType: "text/html", body: `<!DOCTYPE html><link rel="icon" href="data:,"><body>${drawn}<script type="module" src="/packages/state/dist/auto.min.js"></script>` }));
  await page.route("**/volume.js", async (r) => { await held; await r.fulfill({ contentType: "text/javascript", body: `export default ${VOLUME};` }); });
  await page.addInitScript(() => {
    const gone: string[] = ((window as any).gone = []);
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.removedNodes) if (n.nodeName === "LI") gone.push(n.textContent!);
      const h1 = document.querySelector("h1");
      if (h1 && document.querySelector("p") && h1.textContent === "") gone.push("the heading");
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  const asked = page.waitForRequest("**/volume.js");
  await page.goto("/page");
  await asked;
  await page.waitForTimeout(100);
  await expect(page.locator("h1")).toHaveText("T2");
  await expect(page.locator("li")).toHaveText(["x", "y"]);
  arrive();
  await page.evaluate(() => (document.querySelector("wcs-state") as any).initializePromise);
  await page.evaluate(() => (document.querySelector("wcs-state") as any).createState("writable", (s: any) => { s["m.names"] = ["x", "y", "z"]; }));
  await expect(page.locator("li")).toHaveText(["x", "y", "z"]);
  await expect(page.locator("h1")).toHaveText("T3");
  expect([await page.evaluate(() => (window as any).gone), said]).toEqual([[], []]);
});
