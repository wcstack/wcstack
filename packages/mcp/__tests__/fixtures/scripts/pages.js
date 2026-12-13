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
      return [process.env, window.process.env, clicked];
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
};
