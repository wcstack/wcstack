// node --test test/pages.test.ts — every page the app draws can be drawn without a DOM, and both sides are one version
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkPage } from "@wcstack/server-lite";
import { WCSTACK, tasksBody } from "../views.ts";

const root = join(import.meta.dirname, "..");
const version = (name: string): string => JSON.parse(readFileSync(join(root, "node_modules", name, "package.json"), "utf8")).version;

test("どのページも DOM なしで描ける", async () => {
  for (const body of [tasksBody([]), tasksBody([{ id: 1, text: "a", done: false }], { error: "x" })]) {
    const answer = await checkPage(String(await (await body).toString()), { url: "http://localhost/", resolveModule: ({ pathname }) => join(root, "public", pathname) });
    assert.deepEqual(answer.ok ? [] : answer.reasons, []);
  }
});

test("ブラウザーの wcstack とサーバーの server-lite は同じ版", () => {
  assert.equal(version("wcstack"), version("@wcstack/server-lite"));
  assert.ok(WCSTACK.includes(version("wcstack")));
});
