// @wcstack/server 4.34.0 on workerd (Cloudflare Workers' runtime), under `wrangler dev`:
//   /         a json state             — every render throws in new Window(): happy-dom needs a node:vm that runs code
//   /inline   an inline module state   — with vm aliased (wrangler.alias.jsonc) the json state renders; this one still
//                                        fails: workerd has no import() of a data: URL
//
//   npx wrangler dev                              (wrangler.jsonc)
//   npx wrangler dev --config wrangler.alias.jsonc
import { renderToString } from "@wcstack/server";

const PAGES = {
  "/": `<wcs-state json='{"message":"rendered"}'></wcs-state><p data-wcs="textContent: message"></p>`,
  "/inline": `<wcs-state><script type="module">export default { message: "rendered" };</script></wcs-state><p data-wcs="textContent: message"></p>`,
};

export default {
  async fetch(request) {
    const page = PAGES[new URL(request.url).pathname];
    if (!page) return new Response("not found", { status: 404 });
    try {
      const html = await renderToString(page, { url: request.url });
      return new Response(html.match(/<p[^>]*>[^<]*<\/p>/)?.[0] ?? html);
    } catch (e) {
      return new Response(`render failed: ${e?.name}: ${e?.message}\n`, { status: 500 });
    }
  },
};
