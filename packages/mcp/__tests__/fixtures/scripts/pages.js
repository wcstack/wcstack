/**
 * Pages whose own scripts do something, without wcstack. Each is opened in a real browser (record.mjs, by
 * hand) and in the host (scripts.test.ts); then `after()` runs in it and says what came of it. What
 * the page throws is recorded beside that. `tick()` waits, `start` is `history.length` before the page.
 */
const script = (code) => `<script>${code}</script>`;

export const PAGES = {
  // ---- the window and the globals are one
  ga4: {
    head: `<script async src="https://www.googletagmanager.com/gtag/js?id=G-X"></script>
      <script>window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', 1); gtag('config', 'G-X');</script>`,
    after: () => [dataLayer.map((a) => [...a]), window.dataLayer === dataLayer, typeof window.gtag],
  },
  gtm: {
    head: script(`(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s);j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','GTM-X');`),
    after: () => [dataLayer, [...document.scripts].map((s) => s.src)],
  },
  namespace: {
    head: script(`window.App = { api: "/v2" }; App.ready = true; App = Object.assign(App, { again: 1 }); Late = 1; window.Late++; var Declared = 1; window.Declared = 2; delete window.Gone;`),
    after: () => [App, window.App === App, Late, window.Late, Declared, "Late" in window, typeof Never, "Never" in window, Object.hasOwn(window, "App")],
  },
  umd: {
    head: script(`(function (root, factory) { root.Lib = factory(); })(this, function () { return { v: 1 }; });`) + script(`(function (g) { g.Lib2 = { v: Lib.v + 1 }; })(typeof self !== "undefined" ? self : this);`),
    after: () => [Lib.v, window.Lib.v, Lib2.v, self === window],
  },
  onlyForScripts: {
    head: script(`const A = 1; let B = 2; class C {} var D = 4; function E() {}`) + script(`window.seen = [A, B, typeof C, D, typeof E];`),
    after: () => [seen, window.A, window.B, window.C, window.D, typeof window.E],
  },
  lateGlobal: {
    head: script(`document.addEventListener("DOMContentLoaded", function () { window.App = { hi: function () { return "hi"; } }; });`),
    after: () => App.hi(),
  },
  wrapped: {
    head: script(`
      const native = { fetch: window.fetch, confirm: window.confirm };
      window.seen = [];
      window.fetch = function (url, init) { seen.push(url); return Promise.resolve("mine"); };
      window.confirm = function () { return "asked"; };
      const later = window.setTimeout;
      window.setTimeout = function (work, ms) { seen.push("timer"); return later.call(window, work, ms); };
      window.CustomEvent = class extends CustomEvent { get mine() { return true; } };`),
    async after() {
      const answer = await fetch("/api/a");
      const out = [answer, confirm("?"), window.fetch === fetch, window.confirm === confirm, new CustomEvent("x").mine, seen.slice()];
      await new Promise((done) => { setTimeout(done, 0); });
      return [...out, seen.slice()];
    },
  },
  process: {
    head: script(`var process = { env: { NODE_ENV: "production" } }; window.global = window;`),
    body: `<button id="b">b</button>`,
    async after() {
      document.querySelector("#b").addEventListener("click", () => { console.log("clicked"); window.clicked = true; });
      document.querySelector("#b").click();
      return [process.env.NODE_ENV, window.process.env.NODE_ENV, clicked];
    },
  },
  // ---- the document as the head is read
  body: {
    head: script(`window.seen = [document.body]; document.body.classList.add("dark");`),
    after: () => [seen, document.body.className],
  },
  pieces: {
    head: `<meta name="api" content="/v2"><link id="theme" rel="stylesheet" href="/light.css"><style id="s">a{}</style><script type="application/json" id="config">{"a":1}</script>
      <script id="me" data-x="1">window.seen = [document.currentScript.id, document.currentScript.dataset.x, document.currentScript.parentNode.localName, document.currentScript.nextSibling, JSON.parse(document.getElementById("config").textContent), document.getElementById("theme").rel, document.getElementById("s").localName, document.querySelector("meta[name=late]")];
      document.getElementById("theme").href = "/dark.css"; document.currentScript.remove();</script><meta name="late"><title>a < b &amp; c</title><noscript><meta name="no"></noscript>`,
    after: () => [seen, document.title, document.getElementById("theme").getAttribute("href"), document.getElementById("me"), document.querySelector("meta[name=no]"), document.currentScript],
  },
  write: {
    head: script(`document.write('<meta name="a"><base href="/x/">'); window.seen = [document.querySelector("meta[name=a]") !== null, document.baseURI.slice(-3)];`) + `<meta name="b">`,
    after: () => [seen, [...document.querySelectorAll("meta")].map((m) => m.name), new URL("y", document.baseURI).pathname],
  },
  loading: {
    head: script(`
      var seen = [document.readyState];
      var body = function () { return document.body && document.body.childElementCount; };
      document.addEventListener("readystatechange", function () { seen.push("state " + document.readyState + " " + body()); });
      document.onreadystatechange = function () { seen.push("on " + document.readyState); };
      document.addEventListener("DOMContentLoaded", function () { seen.push("DOMContentLoaded " + document.readyState + " " + !!document.querySelector("#late")); });
      window.addEventListener("DOMContentLoaded", function () { seen.push("window too"); });
      window.addEventListener("load", function () { seen.push("load " + document.readyState); });
      window.addEventListener("pageshow", function (e) { seen.push("pageshow " + e.persisted); });
      onload = function () { seen.push("onload"); };`),
    body: `<p></p><p id="late"></p>`,
    after: () => seen,
  },
  bodyOnload: {
    head: script(`var seen = []; function start(what) { seen.push(what); }`),
    attributes: ` onload="start('body ' + (event.type))" onhashchange="start('hash')" onclick="start('click ' + (this === document.body))"`,
    async after() {
      location.hash = "x";
      document.body.click();
      await tick();
      return seen;
    },
  },
  // ---- the scripts of the body, where they are reached
  bodyInline: {
    head: script(`var seen = [];`),
    body: `<p id="a">a</p><section><script id="s1">seen.push([document.readyState, !!document.getElementById("a"), !!document.getElementById("b"), document.currentScript.id, document.currentScript.parentNode.localName, document.currentScript.nextSibling]);
      document.getElementById("a").textContent = "set"; var mine = 1;</script><p id="b">b</p></section>
      <script>seen.push([!!document.getElementById("b"), mine, document.body.childElementCount]); document.body.appendChild(document.createElement("hr"));</script><i id="c"></i>`,
    after: () => [seen, document.getElementById("a").textContent, [...document.body.children].map((e) => e.localName), window.mine],
  },
  bodyWrite: {
    head: script(`var seen = [];`),
    body: `<ul><script>document.write("<li id='w'>one</li><script>seen.push(!!document.getElementById('w'), document.currentScript.parentNode.localName)<\\/script><li>two</li>"); seen.push("wrote");</script><li>three</li></ul>`,
    after: () => [seen, [...document.querySelectorAll("li")].map((e) => e.textContent)],
  },
  bodyThrows: {
    head: script(`var seen = [];`),
    body: `<script>seen.push(1); nope();</script><script>seen.push(</script><script src="/no-such.js" onerror="seen.push('error ' + event.type)" onload="seen.push('load')"></script><script>seen.push(2);</script>`,
    after: () => seen,
  },
  notScripts: {
    head: script(`var seen = [];`),
    body: `<script type="text/plain">seen.push("plain")</script><script nomodule>seen.push("old")</script><noscript><script>seen.push("noscript")</script></noscript>
      <template><script>seen.push("template")</script></template><script type="module" nomodule>seen.push("module all the same")</script><script type="TEXT/JavaScript">seen.push("upper")</script><script language="vbscript">seen.push("vb")</script>`,
    after: () => seen,
  },
  // ---- deferred scripts and modules
  order: {
    files: { "order-defer.js": `seen.push("defer " + document.readyState + " " + document.currentScript.id);`, "order-module.js": `import "/order-dep.js"; seen.push("module " + document.readyState + " " + document.currentScript + " " + this);`, "order-dep.js": `seen.push("dep"); export {};`, "order-classic.js": `seen.push("classic " + document.currentScript.id);` },
    head: script(`var seen = []; document.addEventListener("readystatechange", function () { seen.push("state " + document.readyState); });
        document.addEventListener("DOMContentLoaded", function () { seen.push("DOMContentLoaded"); }); window.addEventListener("load", function () { seen.push("load"); });`)
      + `<script type="module">seen.push("head module " + !!document.getElementById("end") + " " + document.readyState); var own = 1; window.ofThis = typeof this;</script><script defer id="d" src="/order-defer.js"></script><script type="module" src="order-module.js" onload="seen.push('loaded')"></script><script id="c" src="order-classic.js"></script>`,
    body: `<script type="module">seen.push("body module"); await 0; seen.push("after await");</script><script defer>seen.push("defer inline");</script><script type="module" src="/order-module.js"></script><p id="end"></p><script>seen.push("last");</script>`,
    after: () => [seen, typeof own, ofThis],
  },
  moduleImports: {
    files: { "deep/lib.js": `export const at = import.meta.url.replace(location.origin, ""); export const beside = new URL("./data.json?x=1", import.meta.url).href.replace(location.origin, ""); export { name } from "./part.js";`, "deep/part.js": `export const name = "part"; export const count = { n: 0 };` },
    head: `<base href="/deep/"><script type="importmap">{"imports":{"part":"/deep/part.js"}}</script>`,
    body: `<script type="module">import * as lib from "./lib.js"; import { count } from "part"; import { count as same } from "/deep/part.js"; const late = await import("./part.js"); count.n++;
      window.found = [lib.at, lib.beside, lib.name, same.n, late.count.n, import.meta.url.replace(location.origin, "")];</script><script type="module">import { count } from "part"; window.sameCount = count;</script>
      <script>window.byClassic = import("./lib.js").then((m) => m.name);</script>`,
    after: async () => [found, sameCount.n, await byClassic],
  },
  moduleThrows: {
    files: { "throws-dep.js": `throw new Error("from the dependency");` },
    head: script(`var seen = []; window.addEventListener("error", function (event) { if (event.error) seen.push("heard " + event.error.message); });`),
    body: `<script type="module">seen.push(1); gone();</script><script type="module">import "/throws-dep.js"; seen.push("never");</script><script type="module" onerror="seen.push('element')">import "/not-there.js"; seen.push("never");</script><script type="module">seen.push(2);</script>`,
    after: () => seen,
  },
  moduleWaits: {
    head: script(`var seen = []; document.addEventListener("DOMContentLoaded", function () { seen.push("DOMContentLoaded"); });`),
    body: `<script type="module">seen.push("starts"); await new Promise((done) => { window.go = done; }); seen.push("goes on");</script><script type="module">seen.push("next");</script>`,
    async after() { const before = seen.slice(); go(); await tick(); return [before, seen]; },
  },
  // ---- scripts the page adds
  added: {
    files: { "added-1.js": `seen.push("file " + document.currentScript.id); window.lib = 1;`, "added-2.js": `seen.push("second");` },
    head: script(`var seen = [];`),
    body: `<template id="t"><script>seen.push("cloned")</script></template><div id="host"></div><script>
      var add = function (set) { var s = document.createElement("script"); set(s); document.head.appendChild(s); return s; };
      add(function (s) { s.textContent = "seen.push('inline ' + (document.currentScript.parentNode === document.head))"; }); seen.push("after inline");
      add(function (s) { s.id = "x"; s.src = "/added-1.js"; s.onload = function () { seen.push("onload " + lib); }; }); seen.push("after src " + typeof lib);
      var late = add(function () {}); late.src = "/added-2.js"; late.async = false;
      add(function (s) { s.src = "/nowhere.js"; s.onerror = function () { seen.push("onerror"); }; });
      document.getElementById("host").innerHTML = "<script>seen.push('never')<\\/script>";
      document.body.appendChild(document.getElementById("t").content.cloneNode(true)); seen.push("after clone");
    </script>`,
    async after() {
      await tick();
      const s = document.createElement("script"); s.type = "module"; s.textContent = "seen.push('module');"; document.body.append(s);
      const again = document.head.querySelector("script[id=x]"); document.body.append(again);
      await tick();
      // (which of the files comes first is the network's)
      return [seen.filter((s) => !/^(?:file|second|onload|onerror)/.test(s)), seen.filter((s) => /^(?:file|second|onload|onerror)/.test(s)).sort(), seen.indexOf("file x") < seen.indexOf("onload 1")];
    },
  },
  // ---- custom elements: there before their class is
  upgraded: {
    head: script(`var seen = [];`) + `<script type="module">
      class X extends HTMLElement { #n = 1; static observedAttributes = ["a", "c"]; constructor() { super(); seen.push("new " + this.id + " " + this.childElementCount + " " + this.isConnected); }
        attributeChangedCallback(name, was, now) { seen.push(this.id + " " + name + " " + was + " " + now); } connectedCallback() { seen.push("in " + this.id + " " + this.#n + " " + this.parentNode.localName); } }
      customElements.whenDefined("x-x").then((C) => { seen.push("defined " + (C === X)); });
      customElements.define("x-x", X); seen.push("next line");</script>`,
    body: `<x-x id="one" a="1" b="2" c="3"><x-x id="two"><b></b></x-x></x-x><script>window.kept = document.getElementById("two"); kept.own = 5; seen.push(kept.constructor.name, typeof kept.connectedCallback);</script><template><x-x id="no"></x-x></template><x-x id="three" c></x-x>`,
    after: () => [seen, kept === document.getElementById("two"), kept.own, kept.constructor.name, document.querySelector("x-x b").localName],
  },
  definedInBody: {
    head: script(`var seen = [];`),
    body: `<z-z id="early"></z-z><y-y id="one"><b></b></y-y><script>customElements.define("y-y", class extends HTMLElement { connectedCallback() { seen.push(this.id + " " + this.childElementCount); } });</script><y-y id="two"><b></b></y-y>
      <script>customElements.define("z-z", class extends HTMLElement { constructor() { super(); throw new Error("no " + this.id); } });</script><p id="p"></p><z-z id="bad"></z-z>`,
    after: () => [seen, !!document.getElementById("p")],
  },
  upgradedShadow: {
    head: script(`var seen = [];`),
    body: `<w-w id="one">text</w-w><script type="module">
      customElements.define("v-v", class extends HTMLElement { connectedCallback() { seen.push("v in " + this.getRootNode().host?.id); } });
      customElements.define("w-w", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = "<v-v></v-v><slot></slot>"; } connectedCallback() { seen.push("w " + this.shadowRoot.childElementCount); } });</script>`,
    after: () => [seen, document.getElementById("one").id, window.one === document.getElementById("one")],
  },
  // ---- what is thrown
  throws: {
    head: script(`var seen = []; window.onerror = function (message, source, line, column, error) { seen.push([typeof message, typeof source, typeof line, error && error.message]); };
      var heard = []; window.addEventListener("error", function (event) { heard.push(event.error.message); });`) + script(`before = 1; missing(); rest = 1;`) + script(`var next = 1;`),
    body: `<button id="b">b</button>`,
    async after() {
      document.querySelector("#b").addEventListener("click", () => { gone(); });
      document.querySelector("#b").click();
      return [seen, heard, before, typeof rest, next];
    },
  },
  throwsLoaded: {
    head: script(`document.addEventListener("DOMContentLoaded", function () { nope(); }); window.addEventListener("load", function () { nor(); });`),
    after: () => 1,
  },
  // ---- handlers in the markup
  inline: {
    head: script(`var seen = []; function toggle(what) { seen.push(what); }`),
    body: `<form id="f"><input name="q" value="tea"><button id="b" type="button" onclick="toggle([this.id, event.type, q.value, typeof form])">b</button></form>
      <a id="stay" href="/elsewhere" onclick="toggle('stay'); return false">s</a><p id="p" onclick="toggle('p')"><b id="in">x</b></p><i id="bad" onclick="toggle(">x</i>`,
    async after() {
      for (const id of ["b", "stay", "in"]) document.getElementById(id).click();
      document.getElementById("p").setAttribute("onclick", "toggle('changed')");
      document.getElementById("in").click();
      document.getElementById("p").onclick = () => toggle("set");
      document.getElementById("in").click();
      document.getElementById("p").removeAttribute("onclick");
      document.getElementById("in").click();
      await tick();
      return [seen, location.pathname];
    },
  },
  // ---- going somewhere as the page loads, and where a click is
  hashInHead: {
    head: script(`location.hash = "#/home";`),
    after: () => [history.length - start, location.hash],
  },
  hashAtLoad: {
    head: script(`window.addEventListener("load", function () { location.hash = "#/home"; }); window.addEventListener("pageshow", function () { location.hash = "#/shown"; });`),
    after: () => [history.length - start, location.hash],
  },
  linkTakenOut: {
    head: script(`navigation.addEventListener("navigate", function (e) { window.went = e.destination.url.split("/").pop() + " " + e.sourceElement.id; e.preventDefault(); });`),
    body: `<a id="a" href="/next"><b id="b">x</b></a><div id="host"><i id="i">y</i></div>`,
    async after() {
      const out = [];
      document.querySelector("#b").addEventListener("click", (e) => { e.target.remove(); });
      document.querySelector("#b").click();
      out.push(went);
      const root = document.querySelector("#host").attachShadow({ mode: "open" });
      root.innerHTML = `<a id="slotted" href="/slot"><slot></slot></a>`;
      document.querySelector("#i").click();
      await tick();
      return [...out, went.split(" ")[0]];
    },
  },
  // ---- found by a review: what is easily written, and does something else in a browser than here
  afterBody: {
    document: `<!DOCTYPE html><html><head><title>t</title><script>var seen = [];</script><p id="early">early</p><meta name="late"></head><body class="b"><p id="p">loading</p></body><script>p.textContent = "ready"; seen.push(document.currentScript.parentNode.localName);</script><i id="i"></i></html>`,
    after: () => [seen, p.textContent, [...document.body.children].map((e) => e.localName), document.body.className, document.querySelector("meta[name=late]").parentNode.localName, [...document.head.children].map((e) => e.localName)],
  },
  lessThan: {
    head: script(`var seen = [];`),
    body: `<ul id="u"></ul><script>for(let i=0;i<3;i++)u.append(i)</script><p id="after">after</p><script type="module">window.small=(n)=>n<5</script><style>@media (width<600px){p{color:red}}</style><textarea>a<b</textarea><b id="last"></b><script>seen.push(u.textContent, !!after, "a</b"<"b")</script>`,
    after: () => [seen, small(4), document.querySelector("style").textContent, document.querySelector("textarea").value, !!document.getElementById("last")],
  },
  innerHtml: {
    head: script(`var seen = []; customElements.define("h-tag", class extends HTMLElement { static observedAttributes = ["a"]; constructor() { super(); seen.push("new " + this.getAttribute("a") + " " + this.childNodes.length); } attributeChangedCallback(n, o, v) { seen.push(n + v); }
      connectedCallback() { seen.push("in " + this.textContent); const t = this.textContent; this.innerHTML = "<b>#" + t + "</b>"; } });`),
    body: `<ul id="u"></ul><div id="s"></div>`,
    after() {
      u.innerHTML = "<li><h-tag a='1'>x</h-tag></li>";
      const loose = document.createElement("div"); loose.innerHTML = "<h-tag a='2'>y</h-tag>"; seen.push(loose.firstChild.constructor.name); document.body.append(loose);
      s.attachShadow({ mode: "open" }).innerHTML = "<h-tag a='3'>z</h-tag>";
      const t = document.createElement("template"); t.innerHTML = "<h-tag a='4'>t</h-tag>"; seen.push(t.content.firstChild.constructor.name);
      const copy = document.importNode(t.content, true); seen.push("imported " + (copy.firstChild.constructor.name !== "HTMLElement")); document.body.append(copy);
      return [seen, u.innerHTML, loose.innerHTML, s.shadowRoot.innerHTML];
    },
  },
  constructedOnce: {
    head: script(`let count = 0; customElements.define("c-a", class extends HTMLElement { constructor() { super(); this.n = ++count; } connectedCallback() { this.textContent = "item " + this.n; } });`),
    body: `<c-a></c-a><template><c-a></c-a></template><c-a></c-a>`,
    after: () => [[...document.querySelectorAll("c-a")].map((e) => e.textContent), count],
  },
  texts: {
    files: { "bad-module.js": `throw new Error("bad")`, "hash.js": `#!/usr/bin/env node\nseen.push("hashbang");` },
    head: script(`var seen = []; window.onerror = function (message) { seen.push(message); };`),
    body: `<p data-x="<script>no</script>" title='<style>'>x</p><noscript><p class="off">off</p></noscript><textarea>
first</textarea><script>const top = 1;</script><script>(function () { const top = 2; seen.push(top); })();</script><script type=" module ">seen.push("spaces")</script><script type="module" src="/bad-module.js" onload="seen.push('load')"></script><script type="module" src="/hash.js"></script>
      <script type="module">const map = document.createElement("script"); map.type = "importmap"; map.textContent = '{"imports":{"added":"/hash.js"}}'; document.head.append(map); await import("added"); seen.push("by an added map");
        const code = URL.createObjectURL(new Blob(["export const n = 5;"], { type: "text/javascript" })); seen.push((await import(code)).n); const file = URL.createObjectURL(new Blob(["a,b"], { type: "text/csv" })); seen.push(file.startsWith("blob:"), await (await fetch(file)).text()); URL.revokeObjectURL(file);</script>`,
    async after() { await tick(); return [seen, document.querySelector("p").dataset.x, document.querySelector("p").title, document.querySelectorAll(".off").length, document.querySelector("noscript").textContent, document.querySelector("textarea").value]; },
  },
  elementNames: {
    body: `<p id="first">1</p><p id="second">2</p><p id="third">3</p><p id="fourth">4</p><script>var first = document.getElementById("first"); var second = 5; function third() { return "f"; }
      window.names = [first.textContent, second, window.second, typeof third, fourth.textContent]; first.remove(); names.push(first.textContent, window.first === first); fourth.remove(); names.push(typeof fourth, "fourth" in window);</script>
      <script type="module">const fourth = "module's"; names.push(fourth, second, typeof window.third); document.body.insertAdjacentHTML("beforeend", "<b id='second'></b><b id='fifth'></b>"); names.push(second, fifth.localName, window.fifth.localName);</script>`,
    after: () => names,
  },
  upgradedOnce: {
    head: script(`var seen = [];`),
    body: `<template id="t"><u-a id="cloned" a="1"><b></b></u-a></template><div id="h"></div><u-a id="one" a="1"></u-a><u-a id="two"></u-a><script>var loose = document.createElement("div"); loose.innerHTML = "<u-a id='loose'></u-a>"; var two = document.getElementById("two");
      customElements.define("u-a", class extends HTMLElement { static observedAttributes = ["a", "c"]; constructor() { super(); seen.push("new " + this.id); if (this.id === "one") { this.setAttribute("c", "9"); two.remove(); } }
        attributeChangedCallback(n, o, v) { seen.push(this.id + " " + n + v); } connectedCallback() { seen.push("in " + this.id); } disconnectedCallback() { seen.push("out " + this.id); } });</script>`,
    after() {
      seen.push("--"); h.append(t.content.cloneNode(true)); seen.push("--"); h.append(loose); seen.push("--"); h.append(two); seen.push("--");
      h.append(document.getElementById("one").cloneNode(true)); document.body.append(h); seen.push("--");
      for (const [name, options] of [["nodash"], ["u-a"], ["u-b", undefined]]) try { customElements.define(name, class extends HTMLElement {}, options); } catch (e) { seen.push(e.name); }
      return [seen, window.one instanceof HTMLCollection];
    },
  },
  badConstructor: {
    head: script(`var seen = []; customElements.define("bad-child", class extends HTMLElement { constructor() { super(); this.innerHTML = "<h2>Card</h2>"; } }); customElements.define("bad-attribute", class extends HTMLElement { constructor() { super(); this.className = "x"; } });
      customElements.define("good-one", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }); } });`),
    body: `<div id="h"><bad-child id="parsed"></bad-child></div>`,
    after() {
      for (const name of ["bad-child", "bad-attribute", "good-one"]) { const e = document.createElement(name); h.append(e); seen.push([name, e.outerHTML, e instanceof HTMLUnknownElement, e instanceof customElements.get(name)]); }
      // (what is there already may be given children as it is upgraded)
      h.insertAdjacentHTML("beforeend", "<later-one></later-one>"); customElements.define("later-one", class extends HTMLElement { constructor() { super(); this.innerHTML = "<i></i>"; } });
      return [seen, document.getElementById("parsed").outerHTML, h.lastChild.outerHTML];
    },
  },
  templateScripts: {
    head: script(`var seen = [];`),
    body: `<template id="t"><script>seen.push("from a template")</script></template><table><tbody><tr><td>1</td></tr><script>seen.push("in a table " + document.currentScript.parentNode.localName)</script><tr><td>2</td></tr></tbody></table><div id="h"></div><script id="once">seen.push("once")</script>`,
    after() {
      h.append(t.content.cloneNode(true)); h.append(t.content);
      h.append(document.getElementById("once").cloneNode(true));
      const other = document.createElement("template"); other.innerHTML = "<script>seen.push('never')<\/script>"; h.append(other.content.cloneNode(true));
      h.append(document.createRange().createContextualFragment("<script>seen.push('fragment')<\/script>"));
      return [seen, document.querySelector("table").textContent];
    },
  },
  undeclared: {
    head: script(`var seen = [];`),
    body: `<script type="module">try { for (counter = 0; counter < 3; counter++); seen.push("worked"); } catch (e) { seen.push(e.name + " " + e.message); } window.Shared = 1; Shared = 2; seen.push(window.Shared); globalThis.Other = 3; seen.push(window.Other, Other);
      Object.defineProperty(window, "Defined", { configurable: true, value: 4 }); seen.push(Defined, typeof process, typeof Buffer, typeof global, typeof setImmediate); try { process.env.X; } catch { seen.push("no process"); }</script><p id="named"></p><script>Sloppy = 5; seen.push(window.Sloppy, named.id, typeof nothing);</script>`,
    after: () => seen,
  },
  importMaps: {
    files: { "maps/a.js": `import name from "inner"; export default "a " + name;`, "maps/b.js": `export default "b";`, "maps/c.js": `export default "c";` },
    head: script(`var seen = [];`) + `<script type="module">import("late").then((m) => seen.push("late " + m.default), (e) => seen.push("late no")); import("inner").catch(() => seen.push("no inner"));</script><script type="importmap">{"imports":{"bad":"maps/b.js","a":"./maps/a.js","late":"./maps/b.js"},"scopes":{"/maps/":{"inner":"./maps/c.js"}}}</script>`,
    body: `<script type="module">import a from "a"; seen.push(a); await import("bad").then(() => seen.push("bad works"), () => seen.push("bad fails")); seen.push(import.meta.resolve("a").replace(location.origin, ""), import.meta.resolve("./x.js").replace(location.origin, "")); const { url } = import.meta; seen.push(url.replace(location.origin, "")); const text = "pass import.meta.url to it"; seen.push(text);
      try { import.meta.resolve("nothing"); } catch (e) { seen.push(e.name); }</script>`,
    after: async () => { await tick(); return seen.sort(); },
  },
  associated: {
    head: script(`var seen = []; customElements.define("f-none", class extends HTMLElement { constructor() { super(); this.i = this.attachInternals(); try { this.i.setFormValue("x"); } catch (e) { seen.push(e.name); } try { this.i.form; } catch (e) { seen.push(e.name); } } });
      customElements.define("f-some", class extends HTMLElement { static formAssociated = true; constructor() { super(); this.i = this.attachInternals(); this.i.setFormValue("y"); } formResetCallback() { seen.push("reset"); } });`),
    body: `<form id="f" action="/sent"><f-none name="a"></f-none><f-some name="b"></f-some><button id="go">go</button></form>`,
    after() {
      f.addEventListener("submit", (e) => { e.preventDefault(); seen.push("submitted " + JSON.stringify([...new FormData(f)])); });
      f.addEventListener("invalid", (e) => { seen.push("invalid " + e.target.localName); }, true);
      go.click(); document.querySelector("f-some").i.setValidity({ customError: true }, "no"); go.click(); f.noValidate = true; go.click(); f.reset();
      return [seen, f.checkValidity()];
    },
  },
  microtasks: {
    head: script(`var seen = [];`),
    files: { "micro-1.js": `(async () => { for (let i = 0; i < 5; i++) await null; window.M2 = 1; })();`, "micro-2.js": `seen.push(typeof M2);`, "micro-dep.js": `await new Promise((done) => { setTimeout(done, 40); }); window.M3 = 1; export {};` },
    body: `<script>(async () => { for (let i = 0; i < 5; i++) await null; window.M1 = 1; })();</script><script>seen.push(typeof M1);</script><script defer src="/micro-1.js"></script><script defer src="/micro-2.js"></script><script type="module">import "/micro-dep.js";</script><script type="module">seen.push(typeof M3);</script>`,
    after: () => seen,
  },
  definedSelector: {
    head: script(`var seen = [];`),
    body: `<d-one></d-one><d-two></d-two><p></p><script>customElements.define("d-one", class extends HTMLElement {});</script>`,
    after: () => [[...document.querySelectorAll(":not(:defined)")].map((e) => e.localName), document.querySelectorAll("body > :defined").length, document.querySelector("d-two").matches(":defined"), document.querySelector("d-one:defined") !== null, document.querySelector("p").closest(":not(:defined)")],
  },
  rejections: {
    head: script(`var seen = []; window.addEventListener("unhandledrejection", function (e) { seen.push(e.reason.message, e.promise instanceof Promise); e.preventDefault(); });`),
    body: `<script>Promise.reject(new Error("nobody caught it"));</script>`,
    after: async () => { await tick(); return seen; },
  },
  connectedOrder: {
    head: script(`var seen = []; for (const name of ["o-a", "o-b"]) customElements.define(name, class extends HTMLElement { connectedCallback() { seen.push("in " + this.id); } disconnectedCallback() { seen.push("out " + this.id); } });`),
    body: `<div id="h"></div>`,
    after() {
      const tree = document.createElement("div"); const outer = document.createElement("o-a"); outer.id = "outer"; const inner = document.createElement("o-b"); inner.id = "inner"; outer.append(inner); tree.append(outer);
      h.append(tree); tree.remove(); h.innerHTML = "<o-a id='one'><o-b id='two'></o-b></o-a>"; return seen;
    },
  },
  writes: {
    files: { "write-defer.js": `document.write("<i id='no'></i>"); seen.push("wrote");` },
    head: script(`var seen = [];`),
    body: `<script>document.writeln("<b id='yes'></b>"); seen.push(!!document.getElementById("yes"));</script><script defer src="/write-defer.js"></script>`,
    after: () => [seen, !!document.getElementById("yes"), !!document.getElementById("no"), document.body.childElementCount],
  },
};
