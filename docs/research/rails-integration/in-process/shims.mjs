// What a bare V8 (mini_racer) lacks, as far as this prototype needs it. Not a complete URL.
const RE = /^([a-z][a-z\d+.-]*:)(?:\/\/([^/?#]*))?([^?#]*)(\?[^#]*)?(#.*)?$/i;
class URL {
  constructor(input, base) {
    let s = String(input), m = RE.exec(s);
    if (!m) {
      if (base === undefined) throw new TypeError("Invalid URL");
      const b = new URL(base);
      if (s.startsWith("//")) s = b.protocol + s;
      else if (s.startsWith("/")) s = b.protocol + "//" + b.host + s;
      else if (s === "" || s[0] === "#" || s[0] === "?") s = b.protocol + "//" + b.host + b.pathname + (s[0] === "#" || s === "" ? b.search : "") + s;
      else s = b.protocol + "//" + b.host + b.pathname.replace(/[^/]*$/, "") + s;
      m = RE.exec(s);
    }
    const out = []; for (const p of m[3].split("/").slice(1)) if (p === "..") out.pop(); else if (p !== ".") out.push(p);
    this.protocol = m[1].toLowerCase(); this.host = (m[2] ?? "").toLowerCase(); this.pathname = this.protocol === "data:" ? m[3] : "/" + out.join("/"); this.search = m[4] ?? ""; this.hash = m[5] ?? "";
    this.hostname = this.host.replace(/:\d+$/, ""); this.port = /:(\d+)$/.exec(this.host)?.[1] ?? "";
  }
  get origin() { return this.protocol === "file:" ? "null" : this.protocol + "//" + this.host; }
  get href() { return (this.protocol === "data:" ? this.protocol : this.protocol + "//" + this.host) + this.pathname + this.search + this.hash; }
  toString() { return this.href; }
}
URL.canParse = (u, b) => { try { new URL(u, b); return true; } catch { return false; } };
globalThis.URL = URL;
globalThis.queueMicrotask ??= (f) => { Promise.resolve().then(f); };
