/**
 * The page host as an MCP server: seven tools and one resource.
 *
 * Every tool answers with one JSON object, as text and as `structuredContent`. A failure is the
 * same shape with `error` and `isError` — the agent reads why and tries again — and whatever the
 * page printed since the last answer rides along as `console` (always there, empty when the page
 * printed nothing): `@wcstack/state` reports a wiring mistake there, and that is the report the
 * agent is here for.
 *
 * The server holds nothing of its own: the page lives in the host, so one host can stand behind
 * every instance a transport makes (`serveStdio(() => createMcpServer(host))`), under either
 * protocol revision (2025-11-25, 2026-07-28).
 */
import { McpServer, fromJsonSchema } from "@modelcontextprotocol/server";
import type { ConsoleMessage } from "./consoleTap.js";
import type { FireInit, PageHost } from "./host.js";
import { toJsonable } from "./json.js";
import { VERSION } from "./version.js";

/** The resource that mirrors the open page's state. */
export const STATE_URI = "wcs-state://root";

/** The longest answer a tool gives, in characters of JSON; past it the agent is told to ask for less. */
export const MAX_RESULT_CHARS = 100_000;

/** The most changes an answer lists in "changed"; past them, "changedMore" says how many were left out. */
export const MAX_CHANGES = 50;

const INSTRUCTIONS = [
  "Runs one wcstack page headlessly (happy-dom): its <wcs-state> and its data-wcs bindings work as in a browser, and nothing is displayed.",
  "Start with page_open; open the page again after editing its files.",
  "Then look at the state (state_describe, state_read), change it (state_write, state_call), act as a user would (dom_fire), and check what the page shows (dom_snapshot).",
  'Every answer\'s "console" lists what the page printed since the last answer (empty: nothing) — @wcstack/state reports wiring mistakes there.',
  'Every answer\'s "changed" lists what changed in the state since the last answer (empty: nothing): each path written, with the "indexes" of its rows, then, marked "written": false, each top-level key whose value is not what it was (a getter that reads what was written; a list changed in place, which the page does not follow) — each with the "value" when it is short, else its "type".',
  "Only @wcstack/state runs here: any other custom element (wcs-fetch, wcs-router, the page's own) stays undefined, and page_open lists those; the page's other scripts do not run.",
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

  const answer = async (work: () => Payload | Promise<Payload>) => {
    let payload: Payload;
    let failed = false;
    try {
      payload = toJsonable(await work()) as Payload;
    } catch (error) {
      failed = true;
      payload = { error: error instanceof Error ? error.message : String(error) };
    }
    let size = JSON.stringify(payload).length;
    if (!failed && size > MAX_RESULT_CHARS) {
      failed = true;
      payload = {
        error: `The answer is ${size} characters, over the ${MAX_RESULT_CHARS} this server gives. Ask for less: a deeper path (state_read), or a selector (dom_snapshot).`,
      };
      size = JSON.stringify(payload).length;
    }
    // What changed in the state, and what the page printed, ride along; neither turns an answer into
    // a failure. Both are there when empty too, so that "nothing" is said, not left to be guessed.
    const changes = host.takeChanges();
    payload.changed = changes.slice(0, MAX_CHANGES);
    if (changes.length > MAX_CHANGES) payload.changedMore = changes.length - MAX_CHANGES;
    size = JSON.stringify(payload).length;
    const printed = host.takeConsole();
    const kept: ConsoleMessage[] = [];
    for (const message of printed) {
      size += JSON.stringify(message).length + 1;
      if (size > MAX_RESULT_CHARS) break;
      kept.push(message);
    }
    if (kept.length < printed.length) {
      kept.push({ level: "warn", text: `${printed.length - kept.length} more message(s) were left out: the answer was full.` });
    }
    payload.console = kept;
    const text = JSON.stringify(payload);
    return { content: [{ type: "text" as const, text }], structuredContent: payload, ...(failed ? { isError: true } : {}) };
  };

  mcp.registerTool(
    "page_open",
    {
      title: "Open a page",
      description:
        "Opens an HTML file in the headless host, in place of the page open: runs its <wcs-state> and binds the page. Answers with the state's keys as state_describe gives them, and the custom elements on the page that nothing defines here. Open the page again after editing its files.",
      inputSchema: fromJsonSchema<{ file: string }>({
        type: "object",
        properties: { file: { type: "string", description: `The page's file, relative to the server's root directory (${host.root}).` } },
        required: ["file"],
      }),
    },
    ({ file }) => answer(async () => ({ ...(await host.open(file)) })),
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
        'Calls a method of the state with positional arguments, waits for it (an async method too) and for the page to follow. Answers with what the method returned, { "result": … }, or { "result": null, "undefined": true } when it returned nothing.',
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
        const result = await host.call(method, args);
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
        'Dispatches an event on the first element a selector matches and waits for the page to follow. It checks the wiring of the HTML, which state_call goes around. A "click" is a user\'s click: it ticks a checkbox, picks a radio button, submits the form of a submit button, reaches the control of a label; a disabled control refuses it. Any other event only runs its handlers, so typing is an "input" with "value". An empty "changed" in the answer says the event reached nothing that writes the state. The answer: "defaultPrevented" (a handler cancelled the event fired); for a click that submitted a form, "submit": { "defaultPrevented" } (a handler cancelled the submit), or "invalid" when the form\'s controls refused to submit — each control, the checks it fails ("valueMissing", …) — and nothing was submitted; and "location" when the event moved the page\'s address — a link or a form asked for another page, which this server does not load (page_open does).',
      inputSchema: fromJsonSchema<{ selector: string; type: string } & FireInit>({
        type: "object",
        properties: {
          selector: SELECTOR,
          type: { type: "string", description: 'The event\'s type: "click", "input", "change", "submit", …' },
          value: { description: "Assigned to the element's value before the event." },
          checked: { type: "boolean", description: 'Assigned to the element\'s checked before the event. Not for a "click", which ticks a checkbox by itself.' },
          detail: { description: 'Makes the event a CustomEvent with this detail. A "click" with one does nothing by itself.' },
        },
        required: ["selector", "type"],
      }),
    },
    ({ selector, type, value, checked, detail }) => answer(async () => ({ ...(await host.fire(selector, type, { value, checked, detail })) })),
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
