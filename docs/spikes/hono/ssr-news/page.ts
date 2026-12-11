// The page around the rendered body: @wcstack/server takes and returns the contents of <body>, so the
// <head>, the client's <script>s and the nonce are the server's. Hono's html helper escapes what it
// interpolates; the rendered body and the style sheet go in as they are, with raw().
import { html, raw } from "hono/html";
import { CLIENT_VERSION, LOCAL, SRI } from "./config.ts";
import type { Head } from "./ssr.ts";

const STYLE = `
  :root { --fs: 1rem; }
  * { box-sizing: border-box; }
  body { font-family: system-ui, sans-serif; margin: 0; color: #1d2330; font-size: var(--fs); }
  header.site { background: #1d2330; color: #fff; padding: .75rem 1rem; display: flex; gap: 1rem; align-items: center; flex-wrap: wrap; }
  header.site a { color: #fff; }
  header.site .prefs { margin-left: auto; font-size: .875rem; }
  main { max-width: 52rem; margin: 0 auto; padding: 1rem; }
  ul.articles { list-style: none; padding: 0; }
  ul.articles li { border-bottom: 1px solid #ddd; padding: .75rem 0; }
  ul.articles li.read h2::after { content: " ✓ read"; font-size: .8rem; color: #2e7d32; }
  ul.articles h2 { font-size: 1.15em; margin: 0 0 .25rem; }
  .meta { color: #667; font-size: .85em; }
  .layout { display: grid; grid-template-columns: 1fr 14rem; gap: 1.5rem; }
  .layout aside { border-left: 1px solid #ddd; padding-left: 1rem; font-size: .9em; }
  .comments li { margin: .5rem 0; }
  .comments .pending { opacity: .5; }
  .field-error { color: #b00020; font-size: .85em; }
  .form-error { color: #b00020; }
  .not-found { padding: 2rem 0; }
  @media (max-width: 40rem) { .layout { grid-template-columns: 1fr; } .layout aside { border: 0; padding: 0; } }
`;

// ---------------------------------------------------------------- client scripts
// The client loads the @wcstack/* version the page was rendered with, read from <wcs-ssr version>: a
// client of another minor discards the snapshot, and an older one can fail on newer markup.
// SRI digests come from that GitHub Release's sri.json, never from the CDN; without them the page does
// not go out (fail closed).
type Sri = { packages?: Record<string, { integrity?: string }> };
const sriByVersion = new Map<string, Sri | null>();
async function sriFor(version: string, pkg: string): Promise<string | null> {
  if (!sriByVersion.has(version)) {
    const res = await fetch(`https://github.com/wcstack/wcstack/releases/download/v${version}/sri.json`).catch(() => null);
    sriByVersion.set(version, res?.ok ? ((await res.json()) as Sri) : null);
  }
  return sriByVersion.get(version)?.packages?.["@wcstack/" + pkg]?.integrity ?? null;
}

const CLIENT_PACKAGES = ["fetch", "storage", "router", "state"];   // state last

async function clientScripts(ssrBody: string, nonce: string | undefined) {
  const script = (src: string, integrity?: string) =>
    html`<script type="module"${nonce ? html` nonce="${nonce}"` : ""} src="${src}"${integrity ? html` integrity="${integrity}"` : ""}></script>
  `;
  if (LOCAL) return CLIENT_PACKAGES.map((pkg) => script(`/packages/${pkg}/dist/auto.min.js`));
  const version = CLIENT_VERSION || ssrBody.match(/<wcs-ssr\b[^>]*\sversion="([^"]+)"/)?.[1];
  if (!version) throw new Error("the output has no <wcs-ssr version>: no client version to pin");
  return Promise.all(CLIENT_PACKAGES.map(async (pkg) => {
    if (!SRI) return script(`https://esm.run/@wcstack/${pkg}@${version}/auto`);
    const integrity = await sriFor(version, pkg);
    if (!integrity) throw new Error(`no SRI digest for @wcstack/${pkg}@${version} (the v${version} release's sri.json)`);
    return script(`https://cdn.jsdelivr.net/npm/@wcstack/${pkg}@${version}/dist/auto.min.js`, integrity);
  }));
}

// ---------------------------------------------------------------- page
export async function page(ssrBody: string, head: Head, nonce: string | undefined) {
  return html`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <base href="/">
  <title>${head.title}</title>
  <meta name="description" content="${head.description}">
  <style${nonce ? html` nonce="${nonce}"` : ""}>${raw(STYLE)}</style>
  ${await clientScripts(ssrBody, nonce)}</head>
<body>
${raw(ssrBody)}
</body>
</html>`;
}
