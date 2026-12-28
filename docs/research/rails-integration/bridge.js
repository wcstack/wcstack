// Research prototype, not product code: see docs/rails-integration-study.md §2. Load it as a module in the
// <head>, before @wcstack/state. `?bridge=cache,stream,morph` chooses the parts; `#order`, `#menu` and
// `cart` are the names of the order page it was tried on.
const ROOT = "wcs-state:not([mount]):not([bind-component])";
const pristine = new Map();
const remember = (body) => { if (body.querySelector(ROOT)) pristine.set(location.href, body.cloneNode(true)); };
remember(document.body);
const opts = new URLSearchParams(location.search).get("bridge").split(",");

if (opts.includes("cache")) {
  document.addEventListener("turbo:before-cache", () => {
    const root = document.querySelector(ROOT);
    if (!root) return;
    for (const v of document.querySelectorAll("wcs-state[mount][state]")) {
      const seed = document.getElementById(v.getAttribute("state"));
      root.createState("readonly", (s) => { seed.textContent = JSON.stringify(s[v.getAttribute("mount")]).replace(/</g, "\\u003c"); });
      seed.dataset.kept = v.getAttribute("mount");
    }
  });
  document.addEventListener("turbo:before-render", (e) => {
    const copy = e.detail.newBody;
    const kept = copy.querySelectorAll("script[data-kept]");
    if (!kept.length) return remember(copy);
    const page = pristine.get(location.href)?.cloneNode(true);
    if (!page) return;
    const snap = page.querySelector("wcs-ssr > script");
    const data = {};
    for (const k of kept) { page.querySelector("#" + k.id).textContent = k.textContent; data[k.dataset.kept] = JSON.parse(k.textContent); }
    if (snap) snap.textContent = JSON.stringify(data).replace(/</g, "\\u003c");
    for (const f of copy.querySelectorAll("select[id],input[id],textarea[id]")) { const t = page.querySelector("#" + f.id); if (t && f.type !== "password") { if (f.localName === "select") t.selectedIndex = f.selectedIndex; else t.setAttribute("value", f.value); } }
    copy.replaceChildren(...page.childNodes);
  });
}
const binder = () => globalThis[Symbol.for("wcstack.binder")];
if (opts.includes("morph")) {
  // leave what the root binds alone, take the server's data as data
  document.addEventListener("turbo:before-morph-element", (e) => {
    if (e.target.closest("#order")) e.preventDefault();
  });
  document.addEventListener("turbo:morph", (e) => {
    const root = document.querySelector(ROOT);
    const seed = e.detail.newElement.querySelector?.("#menu") ?? document.querySelector("#menu");
    if (root && seed) root.createState("writable", (s) => { s.cart = JSON.parse(seed.textContent); });
  });
}
if (opts.includes("stream")) {
  document.addEventListener("turbo:before-stream-render", (e) => {
    const render = e.detail.render;
    e.detail.render = async (stream) => {
      const gone = ["replace", "update", "remove"].includes(stream.action) ? stream.targetElements.flatMap((t) => stream.action === "update" ? [...t.children] : [t]) : [];
      for (const g of gone) binder()?.release?.(g);
      const added = [...stream.templateContent.children];
      const mo = []; const obs = new MutationObserver((r) => mo.push(...r)); obs.observe(document.body, { childList: true, subtree: true });
      await render(stream);
      mo.push(...obs.takeRecords()); obs.disconnect();
      const top = new Set(mo.flatMap((r) => [...r.addedNodes]).filter((n) => n.nodeType === 1 && n.isConnected));
      for (const n of top) if (![...top].some((o) => o !== n && o.contains(n))) binder()?.bind(n);
    };
  });
}
