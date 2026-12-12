// hono-wcstack's seed helpers (../hono-wcstack/seed.ts) inside Hono's own html helper and JSX, and why they are needed:
// what Hono offers for a JSON script breaks the JSON or lets a value end the block. Here because this folder has hono
// installed.   node --test seed.test.ts   (npm test)
import { test } from "node:test";
import assert from "node:assert/strict";
import { html, raw } from "hono/html";
import { jsx } from "hono/jsx";
import { seedId, seedJson, seedScript, seedVolume, seedVolumes } from "../hono-wcstack/index.ts";

// U+2028 and U+2029 by their codes: written as such in a source file, they end the line
const LS = String.fromCharCode(0x2028), PS = String.fromCharCode(0x2029);
const value = { name: `</script><script>alert(1)</script><!--<script>&${LS}${PS}`, roles: ["admin", "editor"] };

/** The text of the first <script type="application/json"> of `markup`, as the HTML parser ends it: at "</script>". */
const blockText = (markup: string): string => markup.split('type="application/json"')[1].replace(/^[^>]*>/, "").split("</script>")[0];

test("seedJson: < > & と U+2028・U+2029 は \\u で書かれ、JSON.parse で元に戻る", () => {
  const json = seedJson(value);
  assert.doesNotMatch(json, new RegExp(`[<>&${LS}${PS}]`));
  assert.match(json, /\\u003c\/script\\u003e/);
  assert.deepEqual(JSON.parse(json), value);
});

test("seedJson・seedVolume: volume にならないものは書かない", () => {
  assert.throws(() => seedJson([1, 2] as object), TypeError);
  assert.throws(() => seedJson(new Date(0)), TypeError);
  assert.throws(() => seedVolume("items.*", {}), TypeError);       // a mount path is static
  assert.throws(() => seedVolume("a b", {}), TypeError);
  assert.throws(() => seedScript("two words", {}), TypeError);
});

test("seedVolume: データのブロック、続いてそれを mount する volume。属性の値はエスケープする", () => {
  assert.equal(String(seedVolume("user", { name: "Alice" })),
    `<script type="application/json" id="wcs-seed-user">{"name":"Alice"}</script>\n<wcs-state mount="user" state="wcs-seed-user"></wcs-state>`);
  assert.equal(seedId("shop.cart"), "wcs-seed-shop.cart");
  assert.match(String(seedScript('a"b', {})), /id="a&#34;b"/);
  assert.equal(String(seedVolumes({ a: {}, b: {} })), `${seedVolume("a", {})}\n${seedVolume("b", {})}`);
});

test("Hono の html`` に入れても、JSX の子にしても、そのまま入る（エスケープし直されない）", () => {
  const seed = seedVolume("user", value);
  assert.equal(String(html`<body>${seed}</body>`), `<body>${seed}</body>`);
  assert.equal(String(jsx("body", {}, seed)), `<body>${seed}</body>`);
  assert.deepEqual(JSON.parse(blockText(String(html`<body>${seed}</body>`))), value);
});

test("比べ: Hono だけで書くと、html`` では JSON が壊れ、raw() では値がブロックを終える", () => {
  // html`` escapes the value as HTML text, which a <script> does not decode
  const escaped = String(html`<script type="application/json">${JSON.stringify(value)}</script>`);
  assert.match(blockText(escaped), /&quot;/);
  assert.throws(() => JSON.parse(blockText(escaped)), SyntaxError);
  // raw() puts it in as it is: the block ends at the "</script>" of the value
  const unescaped = String(html`<script type="application/json">${raw(JSON.stringify(value))}</script>`);
  assert.equal(blockText(unescaped), '{"name":"');
  assert.match(unescaped, /<script>alert\(1\)<\/script>/);
});
