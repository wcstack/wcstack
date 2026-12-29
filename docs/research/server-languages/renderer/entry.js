import "./host.js";
import { files } from "./shims.js";
import { renderToString } from "@wcstack/server-lite";

const g = globalThis;
const SEED = "/__wcs_seed__.json";
let seed = "null";
g.fetch = async (url) => {
  if (new URL(url).pathname !== SEED) throw new TypeError("fetch: this renderer has no network: " + url);
  return { ok: true, status: 200, json: async () => JSON.parse(seed) };
};
g.wcsFiles = (json) => { files.map = JSON.parse(json); };

/**
 * `template` is the same text for every request, so it is parsed once. What differs comes apart from it:
 * `data` (JSON) is what <wcs-state mount="…" state="seed"> reads, `slots` (JSON, name → text) fills %%name%% in the result.
 * The host then runs the engine's job queue; the result is left in `wcsResult`. One render at a time.
 */
g.wcsRender = (template, url, data, slots) => {
  const out = (g.wcsResult = { done: false, html: "", error: "" });
  const end = (html, error) => { out.html = html; out.error = error; out.done = true; };
  g.wcsErrors.length = 0;
  seed = data || "null";
  const html = data ? template.replace('state="seed"', `src="${SEED}"`) : template;
  renderToString(html, { url, timeoutMs: 0, resolveModule: (u) => u.pathname }).then((h) => {
    if (g.wcsErrors.length) return end("", g.wcsErrors.join("; "));
    if (data) {
      const tag = `<script type="application/json" id="seed">${data.replace(/</g, "\\u003c")}</script>`;
      h = h.replace(/<wcs-state [^>]*src="\/__wcs_seed__\.json"/, (m) => tag + m.replace(`src="${SEED}"`, 'state="seed"'));
    }
    const fill = slots ? JSON.parse(slots) : {};
    h = h.replace(/%%(\w+)%%/g, (m, name) => name in fill ? String(fill[name]).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`) : m);
    end(h, "");
  }).catch((e) => end("", String(e?.message ?? e) + (e?.reasons ? " " + e.reasons.map((r) => `${r.message} (${r.line}:${r.column})`).join("; ") : "")));
};
