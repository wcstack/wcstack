/**
 * The page host as an MCP server: nine tools and one resource.
 *
 * Every tool answers with one JSON object, as text and as `structuredContent`. A failure is the
 * same shape with `error` and `isError` — the agent reads why and tries again. Three lists ride along
 * on every answer, there when empty too: what changed in the state (`changed`), what the page asks
 * the network for (`requests`), and what it printed (`console`) — `@wcstack/state` reports a wiring
 * mistake there, and that is the report the agent is here for. Where the page went (`location`,
 * `leaves`) is there when it went somewhere, and `returned` when a method answered as pending has returned.
 *
 * The server holds nothing of its own: the page lives in the host, so one host can stand behind
 * every instance a transport makes (`serveStdio(() => createMcpServer(host))`), under either
 * protocol revision (2025-11-25, 2026-07-28).
 */
import { McpServer, fromJsonSchema } from "@modelcontextprotocol/server";
import type { ConsoleMessage } from "./consoleTap.js";
import type { FireInit, OpenInit, PageHost } from "./host.js";
import { toJsonable } from "./json.js";
import type { RequestAnswer } from "./network.js";
import { VERSION } from "./version.js";

/** The resource that mirrors the open page's state. */
export const STATE_URI = "wcs-state://root";

/** The longest answer a tool gives, in characters of JSON; past it the agent is told to ask for less. */
export const MAX_RESULT_CHARS = 100_000;

/** The most changes an answer lists in "changed"; past them, "changedMore" says how many were left out. */
export const MAX_CHANGES = 50;

/** The most requests an answer lists in "requests"; past them, "requestsMore" says how many were left out. */
export const MAX_REQUESTS = 50;

/**
 * How much room "requests" and "console" each have beside what was asked for, in characters of JSON.
 * The first request is listed whatever it takes: the agent must see it to answer it.
 */
export const MAX_LIST_CHARS = 30_000;

/** The first items that fit in a list's room (`atLeast` of them anyway). */
function fitting<T>(items: readonly T[], most: number, atLeast = 0): T[] {
  let size = 0;
  const kept = items.findIndex((item, i) => {
    size += JSON.stringify(item).length + 1;
    return i >= most || (i >= atLeast && size > MAX_LIST_CHARS);
  });
  return kept === -1 ? [...items] : items.slice(0, kept);
}

/** The answers in the making, by host: one tool at a time, so that what an answer lists is what its own tool brought about. */
const turns = new WeakMap<PageHost, Promise<unknown>>();

const INSTRUCTIONS = [
  "Runs one wcstack page headlessly (happy-dom): its <wcs-state> and its data-wcs bindings work as in a browser, and nothing is displayed.",
  "Start with page_open; open the page again after editing its files.",
  "Then look at the state (state_describe, state_read), change it (state_write, state_call), act as a user would (dom_fire), and check what the page shows (dom_snapshot).",
  'There is no network: you are the server. What the page requests (a wcs-fetch, a fetch() in the state) waits in every answer\'s "requests" ("headers" and "body" are there when it has any) until you answer it with network_respond, so the page can be looked at while it loads. Only a GET for a file under the server\'s root is answered by itself, with the file.',
  'Every answer\'s "console" lists what the page printed since the last answer (empty: nothing) — @wcstack/state reports wiring mistakes there.',
  'Every answer\'s "changed" lists what changed in the state since the last answer (empty: nothing): each path written, with the "indexes" of its rows, then, marked "written": false, each top-level key whose value is not what it was (a getter that reads what was written; a list changed in place, which neither the page nor a getter that reads it follows) — each with the "value" it has now when it is short, else its "type". A path written and put back since is listed too.',
  'An answer has "location" when the page\'s address is not what it was (a router, a fragment, page_go), and "leaves" when a link, a form or the page\'s code asked for another page, or for this one again (a form whose submit nothing prevented): a browser would load it; here the page stays as it is (page_open opens one).',
  "A confirm() or prompt() is accepted unless dom_fire says otherwise, and listed in the console with its answer.",
  "Time passes between calls as it does for a user: what a debounce or a timer does since an answer is in the next one.",
  "Only @wcstack/state, router, fetch, storage, debounce and timer run here: any other custom element (wcs-ws, the page's own) stays undefined, and page_open lists those; the page's other scripts do not run.",
].join(" ");

type Payload = Record<string, unknown>;

const PATH = {
  type: "string",
  description: 'A state path: a key, or a dot path under one. "*" stands for a list row: "items.*.name".',
} as const;

const INDEXES = {
  type: "array",
  items: { type: "integer", minimum: 0 },
  description: 'One row index per "*" in the path, outermost first, from 0. Leave out for a path without "*".',
} as const;

const SELECTOR = { type: "string", description: "A CSS selector." } as const;

export function createMcpServer(host: PageHost): McpServer {
  const mcp = new McpServer(
    { name: "wcs-mcp", version: VERSION },
    { instructions: INSTRUCTIONS, capabilities: { resources: { subscribe: true } } },
  );

  const make = async (work: () => Payload | Promise<Payload>) => {
    let payload: Payload;
    let failed = false;
    try {
      payload = toJsonable(await work()) as Payload;
    } catch (error) {
      failed = true;
      payload = { error: error instanceof Error ? error.message : String(error) };
    }
    const size = JSON.stringify(payload).length;
    if (!failed && size > MAX_RESULT_CHARS) {
      failed = true;
      payload = {
        error: `The answer is ${size} characters, over the ${MAX_RESULT_CHARS} this server gives. Ask for less: a deeper path (state_read), or a selector (dom_snapshot).`,
      };
    }
    // What changed in the state, what the page asks for, and what it printed ride along; none turns an
    // answer into a failure. All are there when empty too, so that "nothing" is said, not left to be guessed.
    const changes = host.takeChanges();
    payload.changed = changes.slice(0, MAX_CHANGES);
    if (changes.length > MAX_CHANGES) payload.changedMore = changes.length - MAX_CHANGES;
    const requests = host.takeRequests();
    const listed = fitting(requests, MAX_REQUESTS, 1);
    payload.requests = listed;
    if (listed.length < requests.length) payload.requestsMore = requests.length - listed.length;
    const printed = host.takeConsole();
    const kept: ConsoleMessage[] = fitting(printed, Infinity);
    if (kept.length < printed.length) {
      kept.push({ level: "warn", text: `${printed.length - kept.length} more message(s) were left out: the answer was full.` });
    }
    payload.console = kept;
    const returned = host.takeReturned();
    if (returned.length > 0) payload.returned = returned;
    Object.assign(payload, host.takeWhereabouts());
    const text = JSON.stringify(payload);
    return { content: [{ type: "text" as const, text }], structuredContent: payload, ...(failed ? { isError: true } : {}) };
  };

  const answer = (work: () => Payload | Promise<Payload>) => {
    const next = (turns.get(host) ?? Promise.resolve()).then(() => make(work));
    turns.set(host, next.catch(() => undefined));
    return next;
  };

  mcp.registerTool(
    "page_open",
    {
      title: "Open a page",
      description:
        "Opens an HTML file in the headless host, in place of the page open: runs its <wcs-state> and binds the page. Answers with its address (\"location\"), the state's keys as state_describe gives them, \"undefinedElements\" (custom elements on the page that nothing defines here, and which do nothing), and \"missingScripts\" (packages whose elements run here but which no script of the page loads: in a browser they would do nothing). Open the page again after editing its files. (@wcstack/state reports some mistakes once in the server's life: an empty console after a reopen does not show that one is gone.)",
      inputSchema: fromJsonSchema<{ file: string } & OpenInit>({
        type: "object",
        properties: {
          file: { type: "string", description: `The page's file, relative to the server's root directory (${host.root}).` },
          url: { type: "string", description: 'The address to open it at, for a page that a router shows at several: "/products/3?tab=spec". Leave out for the page\'s <base href>, or its path under the root (that of its directory for an index.html).' },
          fresh: { type: "boolean", description: "true: as a first visit, with localStorage and sessionStorage emptied. Else they keep what was stored, as on a reload." },
        },
        required: ["file"],
      }),
    },
    ({ file, url, fresh }) => answer(async () => ({ ...(await host.open(file, { url, fresh })) })),
  );

  mcp.registerTool(
    "page_go",
    {
      title: "Go back or forward",
      description:
        "Presses the browser's Back (-1) or Forward (1) button, within the page: to an address the page gave itself since it was opened (a router's navigation, a fragment). Fails when its history has no such entry.",
      inputSchema: fromJsonSchema<{ steps: number }>({
        type: "object",
        properties: { steps: { type: "integer", description: "-1 for Back, 1 for Forward, further for more entries." } },
        required: ["steps"],
      }),
    },
    ({ steps }) =>
      answer(async () => {
        await host.go(steps);
        return {};
      }),
  );

  mcp.registerTool(
    "state_describe",
    {
      title: "Describe the state",
      description:
        'Lists the top-level keys of the page\'s state: data, lists, getters (a path getter\'s key is its path, "items.*.subtotal") and methods (with their parameters). "type" is what a value is now, and "value" the value itself when it is short — read a longer one, or a path getter\'s, with state_read. A getter that throws gives "error".',
      annotations: { readOnlyHint: true },
    },
    () => answer(() => ({ page: host.page, keys: host.describe() })),
  );

  mcp.registerTool(
    "state_read",
    {
      title: "Read a state path",
      description: 'Reads the value at a state path. A value that is not there answers { "value": null, "undefined": true }.',
      inputSchema: fromJsonSchema<{ path: string; indexes?: number[] }>({
        type: "object",
        properties: { path: PATH, indexes: INDEXES },
        required: ["path"],
      }),
      annotations: { readOnlyHint: true },
    },
    ({ path, indexes }) =>
      answer(() => {
        const value = host.read(path, indexes);
        return value === undefined ? { value: null, undefined: true } : { value };
      }),
  );

  mcp.registerTool(
    "state_write",
    {
      title: "Write a state path",
      description:
        "Assigns a value at a state path, as the page's own code would: getters that read it and every binding on it follow. Answers with the value read back once the page has followed.",
      inputSchema: fromJsonSchema<{ path: string; value: unknown; indexes?: number[] }>({
        type: "object",
        properties: { path: PATH, value: { description: "The value to assign: any JSON value." }, indexes: INDEXES },
        required: ["path", "value"],
      }),
    },
    ({ path, value, indexes }) => answer(async () => ({ value: await host.write(path, value, indexes) })),
  );

  mcp.registerTool(
    "state_call",
    {
      title: "Call a state method",
      description:
        'Calls a method of the state with positional arguments, waits for it (an async method too) and for the page to follow. Answers with what the method returned, { "result": … }, or { "result": null, "undefined": true } when it returned nothing — or { "pending": true } when it has not returned: it waits for the answer to a request and goes on after network_respond, or for something else that did not come in a few seconds (a click on a button of the page). A later answer then has "returned", with what it returned ("result", or its "type" when it is long) or threw ("error"). A method that a row\'s element calls and that reads its row through a "*" path (this["items.*.name"]) has no row here: fire the event on that element (dom_fire) instead.',
      inputSchema: fromJsonSchema<{ method: string; args?: unknown[] }>({
        type: "object",
        properties: {
          method: { type: "string", description: "The method's key in the state (state_describe lists them)." },
          args: { type: "array", items: {}, description: "The arguments, in order. Leave out for none." },
        },
        required: ["method"],
      }),
    },
    ({ method, args }) =>
      answer(async () => {
        const { result, pending } = await host.call(method, args);
        if (pending) return { pending };
        return result === undefined ? { result: null, undefined: true } : { result };
      }),
  );

  mcp.registerTool(
    "dom_snapshot",
    {
      title: "Read the rendered HTML",
      description:
        'The page as it is rendered now: the elements a selector matches, or — without one — the whole body (its <wcs-state> and scripts left out). A form control shows what it holds now: "value", "checked", "selected". The rows a for: template renders keep no data-wcs, and a {{ }} text leaves none: such an element carries data-wcs-bound="checked: todos.*.done [1]" — the property, the state path, and the row index of each "*" (state_read\'s path and indexes) — and the comment a for: leaves where its template was names the list: <!--wcs-for: todos-->. These are in this answer only, not on the page, so no selector matches them; event handlers are not listed, and an if: leaves a bare <!--wcs-if-->.',
      inputSchema: fromJsonSchema<{ selector?: string }>({ type: "object", properties: { selector: SELECTOR } }),
      annotations: { readOnlyHint: true },
    },
    ({ selector }) => answer(() => ({ html: host.snapshot(selector) })),
  );

  mcp.registerTool(
    "dom_fire",
    {
      title: "Fire a DOM event",
      description:
        'Dispatches an event on the first element a selector matches and waits for the page to follow. It checks the wiring of the HTML, which state_call goes around. A "click" is a user\'s click: it ticks a checkbox, picks a radio button, submits the form of a submit button, reaches the control of a label; a click on a disabled control, or inside one, is refused. Any other event only runs its handlers, so typing is an "input" with "value". An empty "changed" in the answer says that nothing was written: the event has no handler there, or one ran and wrote nothing. The answer: "defaultPrevented" (a handler cancelled the event fired); for a click that submitted a form, "submit": { "defaultPrevented" } (a handler cancelled the submit), or "invalid" when the form\'s controls refused to submit — each control, the checks it fails ("valueMissing", …) — and nothing was submitted.',
      inputSchema: fromJsonSchema<{ selector: string; type: string } & FireInit>({
        type: "object",
        properties: {
          selector: SELECTOR,
          type: { type: "string", description: 'The event\'s type: "click", "input", "change", "submit", …' },
          value: { description: "Assigned to the element's value before the event." },
          checked: { type: "boolean", description: 'Assigned to the element\'s checked before the event. Not for a "click", which ticks a checkbox by itself.' },
          dialog: { type: "string", enum: ["accept", "dismiss"], description: 'How a confirm() or a prompt() that the event brings up is answered: "accept" (the default; a prompt() gives its default text) or "dismiss" (Cancel).' },
          detail: { description: 'Makes the event a CustomEvent with this detail. A "click" with one does nothing by itself.' },
        },
        required: ["selector", "type"],
      }),
    },
    ({ selector, type, ...init }) => answer(async () => ({ ...(await host.fire(selector, type, init)) })),
  );

  mcp.registerTool(
    "network_respond",
    {
      title: "Answer a request of the page",
      description:
        'Answers a request listed in "requests" — by its "id" — as the page\'s server would, and waits for the page to follow. Leave a request unanswered to see the page while it loads; answer an older one after a newer one to see a late answer; a request the page gives up is listed once more, with "aborted": true. Opening a page forgets those of the one before.',
      inputSchema: fromJsonSchema<{ id: number } & RequestAnswer>({
        type: "object",
        properties: {
          id: { type: "integer", description: 'The request\'s "id".' },
          status: { type: "integer", minimum: 200, maximum: 599, description: "The HTTP status (default 200)." },
          body: { description: 'The body: any JSON value, sent as application/json. For another kind, a string, with its "content-type" in headers. Leave out for an empty one.' },
          headers: { type: "object", additionalProperties: { type: "string" }, description: "Response headers." },
          fail: { type: "boolean", description: "true: no answer comes, and the request fails as without a connection." },
        },
        required: ["id"],
      }),
    },
    ({ id, ...response }) =>
      answer(async () => {
        await host.respond(id, response);
        return { answered: id };
      }),
  );

  mcp.registerResource(
    "state",
    STATE_URI,
    {
      title: "The page's state",
      description: "The open page and its state — data and getters by top-level key — as JSON. Updated whenever the state changes or another page is opened.",
      mimeType: "application/json",
    },
    (uri) => {
      let tree: Record<string, unknown> | null;
      try {
        tree = host.tree();
      } catch {
        // no page open, or a page without a <wcs-state>
        tree = null;
      }
      return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(toJsonable({ page: host.page, state: tree })) }] };
    },
  );

  // one "resource updated" per drain of the page, to whoever asked for them
  const stop = host.onChange(() => {
    if (!mcp.isConnected()) return;
    mcp.server.sendResourceUpdated({ uri: STATE_URI }).catch(() => undefined);
  });
  const closed = mcp.server.onclose;
  mcp.server.onclose = () => {
    stop();
    closed?.();
  };

  return mcp;
}
