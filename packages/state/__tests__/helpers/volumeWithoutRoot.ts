/** The pages of volume-without-root*.test.ts: each in a shadow root of its own, connected. */
let seq = 0;

/** A shadow root holding `html`, connected; `state` is given to the first root `<wcs-state>` in it. */
export function pageOf(html: string, state?: Record<string, any>): ShadowRoot {
  const host = document.createElement(`vwr-page-${seq++}`);
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = html;
  if (state !== undefined) (root.querySelector("wcs-state:not([mount])") as any).setInitialState(state);
  document.body.appendChild(host);
  return root;
}

/** Waits for the page's tasks: the volume's load, the look after `load`, a graft. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
}
