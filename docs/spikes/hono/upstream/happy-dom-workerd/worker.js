// happy-dom on workerd (Cloudflare Workers' runtime) under `wrangler dev`: make a Window, parse some HTML, serialize it.
// JavaScript evaluation stays off (happy-dom's default).
import { Window } from "happy-dom";

export default {
  async fetch() {
    try {
      const window = new Window({ url: "https://example.com/" });
      window.document.body.innerHTML = `<ul><li>one</li><li>two</li></ul>`;
      const items = [...window.document.querySelectorAll("li")].map((li) => li.textContent);
      const html = window.document.body.innerHTML;
      await window.happyDOM.close();
      return Response.json({ html, items, arrayIsRealms: window.Array === Array });
    } catch (e) {
      return new Response(`${e?.name}: ${e?.message}\n${(e?.stack ?? "").split("\n").slice(1, 5).join("\n")}\n`, { status: 500 });
    }
  },
};
