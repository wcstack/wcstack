/**
 * The page host as an MCP server: eleven tools and one resource.
 *
 * Every tool answers with one JSON object, as text and as `structuredContent`. A failure is the
 * same shape with `error` and `isError` — the agent reads why and tries again. Three things ride along
 * on every answer, there when empty too: what changed in the state (`changed`), what the page asks
 * the network for (`requests`), and what it printed (`console`) — `@wcstack/state` reports a wiring
 * mistake there, and that is the report the agent is here for. Where the page went (`location`,
 * `leaves`) is there when it went somewhere, `stored` when the page stored something, and `returned`
 * when a method answered as pending has returned.
 *
 * The server holds nothing of the page's: that lives in its thread (src/threads.ts), so one `Pages`
 * can stand behind every instance a transport makes (`serveStdio(() => createMcpServer(pages))`), under
 * either protocol revision (2025-11-25, 2026-07-28).
 */
import { McpServer, fromJsonSchema } from "@modelcontextprotocol/server";
import { changesAnswer, stateAnswer, stateAnswerSince } from "./answers.js";
import type { ConsoleMessage } from "./consoleTap.js";
import { SHOWN_VALUE_CHARS, type FireInit, type StateKey } from "./host.js";
import type { Received, RequestAnswer } from "./network.js";
import type { Report } from "./pagePort.js";
import type { SharedAnswer } from "./remote.js";
import type { ServerMessage } from "./streams.js";
import type { Asked, OpenInit, Pages } from "./threads.js";
import { VERSION } from "./version.js";
import type { DialogAnswer, StoredChange } from "./window.js";

/** The resource that mirrors the open page's state. */
export const STATE_URI = "wcs-state://root";

/** The longest answer a tool gives, in characters of JSON; past it the agent is told to ask for less. */
export const MAX_RESULT_CHARS = 100_000;

/** The most changes an answer lists in "changed" (and the most it has in "stored" and "received"); past them, "changedMore" says how many were left out. */
export const MAX_CHANGES = 50;

/** The most requests an answer lists in "requests"; past them, "requestsMore" says how many were left out. */
export const MAX_REQUESTS = 50;

/** The most moves an answer lists in "history": the last ones, after a line that says how many there were before. */
export const MAX_MOVES = 20;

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

/** Something the page stored, or took out of the store. */
export interface Stored {
  readonly key: string;
  /** What is there now, as the page reads it back — JSON as a value, another text as it is — when it is short (as `describe()` shows one). */
  readonly value?: unknown;
  /** The key is gone. */
  readonly removed?: true;
  /** How many characters are there, when they are too many to show. */
  readonly length?: number;
  /** In `sessionStorage`; left out for `localStorage`. */
  readonly session?: true;
}

function storedOf({ key, text, session }: StoredChange): Stored {
  const at = session === true ? { key, session } : { key };
  if (text === null) return { ...at, removed: true };
  if (text.length > SHOWN_VALUE_CHARS) return { ...at, length: text.length };
  try {
    return { ...at, value: JSON.parse(text) as unknown };
  } catch {
    return { ...at, value: text };
  }
}

/** What the page sent over a connection, as an answer lists it: the JSON in it, else its text. */
function receivedOf({ id, data, closed }: Received): Payload {
  if (data === undefined) return { id, closed };
  try {
    return { id, data: JSON.parse(data) as unknown };
  } catch {
    return { id, data };
  }
}

const INSTRUCTIONS = [
  "Runs one wcstack page headlessly (happy-dom): its <wcs-state> and its data-wcs bindings work as in a browser, and nothing is displayed.",
  "Start with page_open; open the page again after editing its files.",
  "Then look at the state (state_describe, state_read), change it (state_write, state_call), act as a user would (dom_fire), and check what the page shows (dom_snapshot).",
  'There is no network: you are the server. What the page requests (a wcs-fetch, a fetch() in the state) waits in every answer\'s "requests" ("headers" and "body" are there when it has any) until you answer it with network_respond, so the page can be looked at while it loads. Only a GET for a file under the server\'s root is answered by itself, with the file.',
  'A connection that stays open — a wcs-sse or an EventSource, a wcs-ws or a WebSocket — waits there too, marked "opens": network_respond opens it (or refuses it, with "status" or "fail"), then network_send sends over it, and ends it. What the page sends over a WebSocket is in "received".',
  'A WebSocket marked "remote" is that of the page\'s $remote, and has a protocol of its own, which is spoken for you: answer it with "shared", the values the server has for the paths it names ({} for those the page starts with), and "user", who the page\'s user is. The page\'s changes are then taken and its $remoteCall runs; with network_send, "shared" is what somebody else wrote, and "refuse" the reason the page\'s next changes are refused for.',
  'Every answer\'s "console" lists what the page printed since the last answer (empty: nothing) — @wcstack/state reports wiring mistakes there.',
  'Every answer\'s "changed" says what changed in the state since the last answer ({}: nothing), by path and with the value there now. Under "written": each path something wrote, a row\'s with its indexes ("todos.*.done [1]"). Under "unwritten": each top-level key whose value is not what it was though nothing wrote it — a getter that reads what was written, or a list changed in place, which neither the page nor a getter that reads it follows. A value that is long is named by its type, under "notShown". A path written and put back since is listed too.',
  'An answer has "location" when the page\'s address is not what it was (a router took a link over, a fragment, page_go), and "leaves" when a link, a form or the page\'s code asked for another page and no router took it over, or for this one again (a form whose submit nothing prevented): a browser would load it; here the page stays as it is (page_open opens one).',
  'An answer has "history" when the page did something to its history, in the order it did: "push /items/2" is a new entry (Back leads to the one before), "replace /login" gives the entry there was another address (Back does not lead to the old one), "back /items" and "forward /items" go to one there is.',
  'An answer has "stored" when localStorage (or sessionStorage: "session": true) is not what it was: each key with the "value" there now, or its "length" in characters when it is long, or "removed": true.',
  'A confirm() or prompt() that a call brings up is accepted (a prompt() gives its default text), unless the call says "dialog": "dismiss", and listed in the console with its answer.',
  "Time passes between calls as it does for a user: what a debounce or a timer does since an answer is in the next one. page_wait lets more of it pass at once: the 300 ms of a debounce, the minute of a poll, the hours until a token expires.",
  "Only @wcstack/state, router, fetch, storage, debounce, timer, sse and websocket run here: the elements of another package (wcs-upload) stay undefined, and page_open lists those. The page's own scripts run as in a browser, in its order; page_open lists those that cannot run here, with why (\"scriptsNotRun\").",
].join(" ");

/** What is said of a page's `$remote`, on answering its connection and while it is open. */
const REMOTE = {
  user: { description: 'For a connection marked "remote": who the page\'s user is to the server, as in its status: { "id": "ann", "role": "owner" }.' },
  refuse: { type: ["string", "null"], description: 'For a connection marked "remote": refuses what the page changes or calls from now on, with this reason. null: takes it again.' },
} as const;

/** What `page_open` says of a page that asked for another address as it was loaded. */
const LEFT = 'The page asked for this other address as it was loaded, so a browser would show that one and not what follows here: call page_open with it as "url".';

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

const SELECTOR = { type: "string", description: 'A CSS selector. ">>>" goes into an open shadow root: "my-dial >>> button".' } as const;

const DIALOG = {
  type: "string",
  enum: ["accept", "dismiss"],
  description: 'How a confirm() or a prompt() that this brings up is answered: "accept" (the default) or "dismiss" (Cancel).',
} as const;

export function createMcpServer(pages: Pages): McpServer {
  const mcp = new McpServer(
    { name: "wcs-mcp", version: VERSION },
    { instructions: INSTRUCTIONS, capabilities: { resources: { subscribe: true } } },
  );

  /** An answer: what the page gave, as `shape` puts it, and what happened on the page meanwhile. */
  const answer = async <T>(asked: Promise<Asked<T>>, shape: (value: T, report: Report) => Payload) => {
    const { value, error, report } = await asked;
    let payload: Payload = error === undefined ? shape(value as T, report) : { error };
    let failed = error !== undefined;
    const size = JSON.stringify(payload).length;
    if (!failed && size > MAX_RESULT_CHARS) {
      failed = true;
      payload = {
        error: `The answer is ${size} characters, over the ${MAX_RESULT_CHARS} this server gives. Ask for less: a deeper path (state_read), or a selector (dom_snapshot).`,
      };
    }
    // What changed in the state, what the page asks for, and what it printed ride along; none turns an
    // answer into a failure. All are there when empty too, so that "nothing" is said, not left to be guessed.
    const { changes, requests, console: printed, returned, stored, location, history, leaves, received } = report;
    payload.changed = changesAnswer(changes.slice(0, MAX_CHANGES));
    if (changes.length > MAX_CHANGES) payload.changedMore = changes.length - MAX_CHANGES;
    const listed = fitting(requests, MAX_REQUESTS, 1);
    payload.requests = listed;
    if (listed.length < requests.length) payload.requestsMore = requests.length - listed.length;
    const kept: ConsoleMessage[] = fitting(printed, Infinity);
    if (kept.length < printed.length) {
      kept.push({ level: "warn", text: `${printed.length - kept.length} more message(s) were left out: the answer was full.` });
    }
    payload.console = kept;
    if (received !== undefined) payload.received = received.slice(0, MAX_CHANGES).map(receivedOf);
    if (received !== undefined && received.length > MAX_CHANGES) payload.receivedMore = received.length - MAX_CHANGES;
    if (returned.length > 0) payload.returned = returned;
    if (stored.length > 0) payload.stored = stored.slice(0, MAX_CHANGES).map(storedOf);
    if (stored.length > MAX_CHANGES) payload.storedMore = stored.length - MAX_CHANGES;
    if (location !== undefined) payload.location = location;
    if (history !== undefined) payload.history = history.length <= MAX_MOVES ? history : [`… ${history.length - MAX_MOVES} more before`, ...history.slice(-MAX_MOVES)];
    if (leaves !== undefined) payload.leaves = leaves;
    const text = JSON.stringify(payload);
    return { content: [{ type: "text" as const, text }], structuredContent: payload, ...(failed ? { isError: true } : {}) };
  };

  /** The keys of each page's state as this client was given them last, by file: opened again, a page is told of by what differs. */
  const told = new Map<string, readonly StateKey[]>();
  const stateOf = (page: string, keys: readonly StateKey[] | null): unknown => {
    if (keys === null) return null;
    const before = told.get(page);
    told.set(page, keys);
    return before === undefined ? stateAnswer(keys) : stateAnswerSince(before, keys);
  };

  mcp.registerTool(
    "page_open",
    {
      title: "Open a page",
      description:
        "Opens an HTML file in the headless host, in place of the page open: runs its <wcs-state> and binds the page. Answers with its address (\"location\"), its \"state\" as state_describe gives it — of a file opened before, only what is not as that answer gave it, and \"asBefore\" — \"undefinedElements\" (custom elements on the page that nothing defines here, and which do nothing), \"scriptsNotRun\" (scripts of the page that could not run here, each with why: on another site, no such file, an import that is not to be had), and \"missingScripts\" (packages whose elements run here but which no script of the page defined, @wcstack/state too: in a browser they would do nothing, unless the page's server puts the script in). An answer that begins with \"leaves\" is of a page that asked for another address as it was loaded (its language's, a login): open it with that \"url\". Open the page again after editing its files: it starts anew, as in a browser, with what the site has stored.",
      inputSchema: fromJsonSchema<{ file: string } & OpenInit>({
        type: "object",
        properties: {
          file: { type: "string", description: `The page's file, relative to the server's root directory (${pages.root}).` },
          url: { type: "string", description: 'The address to open it at, for a page that a router shows at several: "/products/3?tab=spec". Leave out for the page\'s <base href>, or its path under the root (that of its directory for an index.html).' },
          fresh: { type: "boolean", description: "true: as a first visit, with localStorage and sessionStorage emptied, at the real time. Else they keep what was stored, and the clock what page_wait made of it, as on a reload." },
          stored: { type: "object", description: 'What localStorage holds as the page opens, by key, beside what is there (with "fresh": alone): { "shop.session": { "token": "t" } } opens it as a member who logged in before. A string is stored as it is, anything else as JSON.' },
        },
        required: ["file"],
      }),
    },
    // (said first: an agent that reads the state of a page no browser would show takes it for the one it asked for)
    ({ file, ...init }) => answer(pages.open(file, init), (opened, { leaves }) => ({
      ...(leaves === undefined ? {} : { leaves, note: LEFT }),
      ...opened,
      state: stateOf(opened.page, opened.state),
    })),
  );

  mcp.registerTool(
    "page_go",
    {
      title: "Go back or forward",
      description:
        "Presses the browser's Back (-1) or Forward (1) button, within the page: to an address the page gave itself since it was opened (a router's navigation, a fragment). Answers with the address it is at then, and how many entries are left to go \"back\" and \"forward\" to. Fails when its history has no such entry.",
      inputSchema: fromJsonSchema<{ steps: number; dialog?: DialogAnswer }>({
        type: "object",
        properties: { steps: { type: "integer", description: "-1 for Back, 1 for Forward, further for more entries." }, dialog: DIALOG },
        required: ["steps"],
      }),
    },
    ({ steps, dialog }) => answer(pages.ask({ call: "go", dialog }, steps), (position) => ({ ...position })),
  );

  mcp.registerTool(
    "page_wait",
    {
      title: "Let time pass",
      description:
        'Lets time pass on the page, at once: its clock (Date too) goes on by "ms", and its timers run on the way, in order, each at its time. Answers with how much "passed" and the page\'s time "now". It stops as soon as the page requests something, so that you can answer it in time: then "stopped" is "request", and "left" says how much of "ms" is still to pass (call again for it). It stops too when the page asks for another page ("leaves"), or has more to run than a few seconds allow ("limit"). Reloading the page with page_open does not turn the clock back, unless "fresh".',
      inputSchema: fromJsonSchema<{ ms: number; through?: boolean; dialog?: DialogAnswer }>({
        type: "object",
        properties: {
          ms: { type: "integer", minimum: 1, description: "How long, in ms: 300, 60000, 86400000 for a day." },
          through: { type: "boolean", description: "true: does not stop for a request, as while the server is slow to answer." },
          dialog: DIALOG,
        },
        required: ["ms"],
      }),
    },
    ({ ms, through, dialog }) => answer(pages.ask({ call: "pass", dialog }, ms, through), (waited) => ({ ...waited })),
  );

  mcp.registerTool(
    "state_describe",
    {
      title: "Describe the state",
      description:
        'Gives the page\'s state by its top-level keys: "data" (lists too) and "getters" with the value each has now, "rowGetters" (a getter with a value per row, by its path: "items.*.subtotal"), "settable" (the getters that can be written), and "methods" with their parameters. "notShown" says what a value is that is long ("array(12)") or undefined: read it, or a row getter\'s, with state_read. "errors" has what a getter threw. A part with nothing in it is left out.',
      annotations: { readOnlyHint: true },
    },
    () => answer(pages.ask("describe"), (keys) => {
      const page = pages.page as string;
      told.set(page, keys);
      return { page, state: stateAnswer(keys) };
    }),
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
    ({ path, indexes }) => answer(pages.ask("read", path, indexes), (value) => (value === undefined ? { value: null, undefined: true } : { value })),
  );

  mcp.registerTool(
    "state_write",
    {
      title: "Write a state path",
      description:
        "Assigns a value at a state path, as the page's own code would: getters that read it and every binding on it follow. Answers with the value read back once the page has followed.",
      inputSchema: fromJsonSchema<{ path: string; value: unknown; indexes?: number[]; dialog?: DialogAnswer }>({
        type: "object",
        properties: { path: PATH, value: { description: "The value to assign: any JSON value." }, indexes: INDEXES, dialog: DIALOG },
        required: ["path", "value"],
      }),
    },
    ({ path, value, indexes, dialog }) => answer(pages.ask({ call: "write", dialog }, path, value, indexes), (written) => ({ value: written })),
  );

  mcp.registerTool(
    "state_call",
    {
      title: "Call a state method",
      description:
        'Calls a method of the state with positional arguments, waits for it (an async method too) and for the page to follow. Answers with what the method returned, { "result": … }, or { "result": null, "undefined": true } when it returned nothing — or { "pending": true } when it has not returned: it waits for the answer to a request and goes on after network_respond, or for something else that did not come in a few seconds (a click on a button of the page, a timer: page_wait). A later answer then has "returned", with what it returned ("result", or its "type" when it is long) or threw ("error"). A method that a row\'s element calls and that reads its row through a "*" path (this["items.*.name"]) has no row here: fire the event on that element (dom_fire) instead.',
      inputSchema: fromJsonSchema<{ method: string; args?: unknown[]; dialog?: DialogAnswer }>({
        type: "object",
        properties: {
          method: { type: "string", description: "The method's key in the state (state_describe lists them)." },
          args: { type: "array", items: {}, description: "The arguments, in order. Leave out for none." },
          dialog: DIALOG,
        },
        required: ["method"],
      }),
    },
    ({ method, args, dialog }) =>
      answer(pages.ask({ call: "call", dialog }, method, args), ({ result, pending }) => {
        if (pending) return { pending };
        return result === undefined ? { result: null, undefined: true } : { result };
      }),
  );

  mcp.registerTool(
    "dom_snapshot",
    {
      title: "Read the rendered HTML",
      description:
        'The page as it is rendered now: the elements a selector matches (one inside another of them is shown there only), or — without one — the whole body (its <wcs-state> and scripts left out). A form control shows what it holds now: "value", "checked", "selected". The rows a for: template renders keep no data-wcs, and a {{ }} text leaves none: such an element carries data-wcs-bound="checked: todos.*.done [1]" — the property, the state path, and the row index of each "*" (state_read\'s path and indexes) — and the comment a for: leaves where its template was names the list: <!--wcs-for: todos-->. These are in this answer only, not on the page, so no selector matches them; event handlers are not listed, and an if: leaves a bare <!--wcs-if-->. An element that begins with <!--shadow root: "my-dial >>>"--> has more to see: that selector shows what is in it.',
      inputSchema: fromJsonSchema<{ selector?: string }>({ type: "object", properties: { selector: SELECTOR } }),
      annotations: { readOnlyHint: true },
    },
    ({ selector }) => answer(pages.ask("snapshot", selector), (html) => ({ html })),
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
          dialog: DIALOG,
          detail: { description: 'Makes the event a CustomEvent with this detail. A "click" with one does nothing by itself.' },
        },
        required: ["selector", "type"],
      }),
    },
    ({ selector, type, ...init }) => answer(pages.ask("fire", selector, type, init), (fired) => ({ ...fired })),
  );

  mcp.registerTool(
    "network_respond",
    {
      title: "Answer a request of the page",
      description:
        'Answers a request listed in "requests" — by its "id" — as the page\'s server would, and waits for the page to follow. Leave a request unanswered to see the page while it loads; answer an older one after a newer one to see a late answer; a request the page gives up is listed once more, with "aborted": true. Opening a page forgets those of the one before. One marked "opens" is a connection: the answer opens it, without a body, and network_send sends over it; another "status" than 200, or "fail", refuses it.',
      inputSchema: fromJsonSchema<{ id: number; dialog?: DialogAnswer } & RequestAnswer & SharedAnswer>({
        type: "object",
        properties: {
          id: { type: "integer", description: 'The request\'s "id".' },
          status: { type: "integer", minimum: 200, maximum: 599, description: "The HTTP status (default 200)." },
          body: { description: 'The body: any JSON value, sent as application/json. For another kind, a string, with its "content-type" in headers. Leave out for an empty one.' },
          headers: { type: "object", additionalProperties: { type: "string" }, description: "Response headers." },
          fail: { type: "boolean", description: "true: no answer comes, and the request fails as without a connection." },
          shared: { type: "object", description: 'For a connection marked "remote": what the server has, by path: { "title": "Home", "items": [ … ] }. A path left out has what the page starts with (or had, when it connects again). Needed to have the page\'s $remote answered for you, if only as {}.' },
          ...REMOTE,
          dialog: DIALOG,
        },
        required: ["id"],
      }),
    },
    ({ id, dialog, ...response }) => answer(pages.ask({ call: "respond", dialog }, id, response), () => ({ answered: id })),
  );

  mcp.registerTool(
    "network_send",
    {
      title: "Send over a connection of the page",
      description:
        'Sends a message over a connection that network_respond opened — an EventSource (wcs-sse) or a WebSocket (wcs-ws), by the "id" its request had — as the page\'s server would, and waits for the page to follow. Or ends it: "close" as the server does, "fail" as a lost connection. An EventSource connects again by itself after 3 s, and a wcs-ws with auto-reconnect when it was not closed with 1000: a new request, with a new id, is in a later answer.',
      inputSchema: fromJsonSchema<{ id: number; dialog?: DialogAnswer; close?: boolean | number } & Omit<ServerMessage, "close"> & SharedAnswer>({
        type: "object",
        properties: {
          id: { type: "integer", description: 'The connection\'s "id": its request\'s.' },
          data: { description: "The message: a string as it is, anything else as JSON." },
          event: { type: "string", description: 'EventSource only: the event\'s name (default "message").' },
          lastEventId: { type: "string", description: 'EventSource only: the message\'s id, which the page gives back as "last-event-id" when it connects again.' },
          retry: { type: "integer", minimum: 0, description: "EventSource only: how long the page waits before it connects again, in ms (default 3000)." },
          close: { type: ["boolean", "integer"], description: "Ends the connection, after the data: true, or a WebSocket's close code (true is 1000)." },
          reason: { type: "string", description: "WebSocket only: the reason beside the close code." },
          fail: { type: "boolean", description: "true: the connection is lost, as when the network goes." },
          shared: { type: "object", description: 'For a connection marked "remote": what somebody else wrote, by path: { "title": "Party" }. A list is given whole.' },
          ...REMOTE,
          dialog: DIALOG,
        },
        required: ["id"],
      }),
    },
    ({ id, dialog, close, ...rest }) => {
      const message: ServerMessage & SharedAnswer = { ...rest, ...(close === false || close === undefined ? {} : { close }) };
      return answer(pages.ask({ call: "send", dialog }, id, message), () => ({ [message.close !== undefined || message.fail === true ? "ended" : "sent"]: id }));
    },
  );

  mcp.registerResource(
    "state",
    STATE_URI,
    {
      title: "The page's state",
      description: "The open page and its state — data and getters by top-level key — as JSON. Updated whenever the state changes or another page is opened.",
      mimeType: "application/json",
    },
    async (uri) => {
      // (no page open, or a page without a <wcs-state>: no value)
      const { value: state = null } = await pages.ask("tree");
      return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify({ page: pages.page, state }) }] };
    },
  );

  // one "resource updated" per drain of the page, to whoever asked for them
  const stop = pages.onChange(() => {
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
