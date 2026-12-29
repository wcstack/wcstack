// What a bare JS engine lacks and server-lite's bundle touches. Not general polyfills.
const g = globalThis;
// A binding that fails is reported with console.error and left empty: the entry reads these and fails the render
g.wcsErrors = [];
{ const f = () => {}; g.console = { log: f, warn: f, info: f, debug: f, error: (...a) => { g.wcsErrors.push(a.map((x) => x?.message ?? String(x)).join(" ")); } }; }
if (!g.URL) {
  // http(s) and file URLs, enough for `url`, `src` and `location`
  g.URL = class URL {
    constructor(u, base) {
      u = String(u);
      let m = /^([a-z][a-z\d+.-]*:)(?:\/\/([^/?#]*))?([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(u);
      if (!m) {
        if (base === undefined) throw new TypeError("Invalid URL: " + u);
        const b = new URL(base);
        const r = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(u);
        let p = r[1];
        if (p.startsWith("//")) return new URL(b.protocol + u);
        if (p === "") p = b.pathname; else if (p[0] !== "/") p = b.pathname.replace(/[^/]*$/, "") + p;
        m = [0, b.protocol, b.host, p, r[2] ?? (r[1] === "" ? b.search : ""), r[3]];
      }
      this.protocol = m[1].toLowerCase(); this.host = (m[2] ?? "").toLowerCase();
      const out = [];
      if (m[2] !== undefined) { const segs = (m[3] || "/").split("/"); segs.forEach((s, i) => { if (s === "..") { if (out.length > 1) out.pop(); if (i === segs.length - 1) out.push(""); } else if (s === ".") { if (i === segs.length - 1) out.push(""); } else out.push(s); }); this.pathname = out.join("/"); }
      else this.pathname = m[3];
      this.search = m[4] ?? ""; this.hash = m[5] ?? "";
      [this.hostname, this.port = ""] = this.host.split(":");
      this._auth = m[2] !== undefined;
    }
    get origin() { return this.protocol + "//" + this.host; }
    get href() { return this.protocol + (this._auth ? "//" + this.host : "") + this.pathname + this.search + this.hash; }
    set href(v) { Object.assign(this, new URL(v)); }
    toString() { return this.href; }
    static canParse(u, b) { try { new URL(u, b); return true; } catch { return false; } }
  };
}
if (!g.setTimeout) { g.setTimeout = () => 0; g.clearTimeout = () => {}; }
if (!g.queueMicrotask) g.queueMicrotask = (f) => { Promise.resolve().then(f); };
if (!g.structuredClone) g.structuredClone = (v) => JSON.parse(JSON.stringify(v));
if (!g.Intl) {
  // No Intl here (QuickJS, goja; goja's own toLocaleString even throws). Numbers of the locales that group by three with a
  // comma are written as a browser writes them; anything else fails, rather than differ in silence.
  const COMMA = /^(en(-US|-GB)?|ja(-JP)?|zh(-CN|-TW)?|ko(-KR)?)$/;
  Number.prototype.toLocaleString = function (locale = "en-US", options) {
    if (options !== undefined || !COMMA.test(locale)) throw new RangeError(`This JS engine has no Intl: ${locale} cannot be formatted on the server`);
    const n = Number(this);
    if (!Number.isFinite(n) || Math.abs(n) >= 1e21) throw new RangeError("This JS engine has no Intl: " + n);
    const [int, frac] = String(Math.round(Math.abs(n) * 1000) / 1000).split(".");
    return (n < 0 ? "-" : "") + int.replace(/\B(?=(\d{3})+$)/g, ",") + (frac ? "." + frac : "");
  };
  for (const m of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]) Date.prototype[m] = () => { throw new RangeError("This JS engine has no Intl: dates cannot be formatted on the server"); };
}
