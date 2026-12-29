// The one place where the app meets wcstack's server rendering.
import { html, raw } from "hono/html";
import { renderToString } from "@wcstack/server-lite";

/** What a runtime has to say: where a state file is, for the server. */
export type StateFile = (pathname: string) => string;
type Body = ReturnType<typeof html>;

/** The page's data, for the state to read under `page`. `<` is escaped: no value can end the block. */
export const seed = (data: object) => html`
  <script type="application/json" id="page-data">${raw(JSON.stringify(data).replace(/</g, "\\u003c"))}</script>
  <wcs-state mount="page" state="page-data"></wcs-state>`;

export function createDraw(stateFile: StateFile, origin: string, onError: (error: unknown) => void) {
  /**
   * Draws a page's body. The path is the request's, the origin is not: the Host header is the client's to choose, and
   * a render's fetch("/…") goes to the origin given here.
   */
  return async (path: string, body: Body) => {
    const markup = String(await (await body).toString()); // both awaits: an async part makes either a promise
    try {
      return raw(await renderToString(markup, {
        url: origin + path,
        resolveModule: ({ pathname }) => stateFile(pathname),
        timeoutMs: 3000,
      }));
    } catch (error) {
      // The same markup works undrawn: the browser draws it from the same data
      onError(error);
      return raw(markup);
    }
  };
}
