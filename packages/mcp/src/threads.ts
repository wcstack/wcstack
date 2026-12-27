/**
 * The pages of a server, one after another, each in a thread of its own.
 *
 * A page is not only its elements: its code leaves listeners on the window, timers, observers, modules
 * that ran, custom elements, and `@wcstack/state` remembers what it has reported. A browser throws all
 * of it away when it goes to another page. So does this: a page gets a new thread, with its own window
 * and its own copy of every module, and the thread ends when another page is opened. What stays is what
 * stays in a browser — what the site stored.
 *
 * A thread takes most of a second to load what a page needs, so the next one is always made ready
 * beforehand. A page whose code never comes back (an endless loop) is ended with its thread; the server
 * goes on.
 */
import { setTimeout as setNodeTimeout, clearTimeout as clearNodeTimeout } from "node:timers";
import { Worker } from "node:worker_threads";
import type { ConsoleLevel, ConsoleMessage } from "./consoleTap.js";
import { CALL_MS, type PageHostOptions, type Visited } from "./host.js";
import { textOf } from "./json.js";
import { checkOptions, isFunction, isPositiveNumber, isString, type OptionSpec } from "./options.js";
import type { PageCall, PageCalls, Question, Report, Told } from "./pagePort.js";
import { siteIn } from "./site.js";
import type { Contents, DialogAnswer } from "./window.js";

export interface OpenInit {
  /** See `Visited.url`. */
  readonly url?: Visited["url"];
  /** Empties `localStorage`, `sessionStorage` and the cookies first, and sets the clock to the real time; else they keep what the pages before left, as on a reload. */
  readonly fresh?: boolean;
  /**
   * What `localStorage` holds as the page opens, by key, beside what is there: the session of a member
   * who logged in before, a cart. A string is stored as it is, anything else as JSON.
   */
  readonly stored?: Readonly<Record<string, unknown>>;
}

export interface PagesOptions extends PageHostOptions {
  /** The module a page's thread runs (default: the `page-thread.js` beside this one). */
  readonly thread?: URL;
}

/** What a question came to: its value, or why it failed — and, either way, what happened on the page meanwhile. */
export type Asked<T> = ({ readonly value: T; readonly error?: undefined } | { readonly error: string; readonly value?: undefined }) & { readonly report: Report };

/** A call, or a call with how a `confirm()` or `prompt()` it brings up is answered (default `"accept"`). */
export type Asking<C extends PageCall> = C | { readonly call: C; readonly dialog?: DialogAnswer };

export interface Pages {
  /** The directory pages are read from, absolute. */
  readonly root: string;
  /** The open page's file, relative to the root, or `null`. */
  readonly page: string | null;
  /**
   * Opens a page in place of the one open. When there is no such file or address, the page open stays;
   * when the page does not become ready, none is open then.
   */
  open(file: string, init?: OpenInit): Promise<Asked<PageCalls["open"][1]>>;
  /** Asks the open page something. Questions are answered one at a time, in the order they came. */
  ask<C extends Exclude<PageCall, "open">>(call: Asking<C>, ...args: PageCalls[C][0]): Promise<Asked<PageCalls[C][1]>>;
  /** Adds a message to the next report's console. */
  say(level: ConsoleLevel, text: string): void;
  /** Puts a report back, to be in the next one: whoever was to read it did not. */
  keep(report: Report): void;
  /** Calls `listener` whenever the open page's state changed, or which page is open did. Returns the function that stops it. */
  onChange(listener: () => void): () => void;
  /** Ends the pages' threads. */
  close(): Promise<void>;
}

const PAGES_OPTIONS: OptionSpec = {
  root: [isString, "a string"],
  timeout: [isPositiveNumber, "a number of ms above 0"],
  stderr: [isFunction, "a function"],
  thread: [(value) => value instanceof URL, "a URL"],
};

/** How much longer than it may take a page is waited for before it is taken for lost, in ms. */
const GRACE_MS = 5000;

/** The longest a timer of Node's can wait; past it, it does not wait at all. */
const LONGEST_MS = 2 ** 31 - 1;

/**
 * How many of the lines a page printed are kept for the case that it never answers again: the first ones,
 * which may say why, and the last.
 */
const FIRST_LINES = 10;
const LAST_LINES = 40;

const NOTHING: Report = { changes: [], requests: [], console: [], returned: [], stored: [] };
const EMPTY: Contents = { local: {}, session: {}, cookies: [] };

/** Word that a thread ended or was given up: why, and what its page printed since its last answer. */
interface Gone {
  readonly kind: "gone";
  readonly why: string;
  readonly printed: readonly ConsoleMessage[];
}

/** A question's answer; word that the thread is gone; or that the question could not be put. */
type Reply =
  | Extract<Told, { kind: "answer" }>
  | Gone
  | { readonly kind: "unasked"; readonly why: string };

interface PageThread {
  ask(question: Omit<Question, "id">, limit: number): Promise<Reply>;
  /** The thread ended, or was given up. */
  readonly isGone: boolean;
  onChanged: () => void;
  onGone: (gone: Gone) => void;
  end(): Promise<void>;
}

/** The lines a page printed, as the messages they were: the host writes one as `[level] text`. */
function messagesOf(lines: readonly string[]): ConsoleMessage[] {
  const out: { level: ConsoleLevel; text: string }[] = [];
  for (const line of lines) {
    const [, level, text] = /^\[(log|info|debug|warn|error)\] (.*)$/s.exec(line) ?? [];
    const last = out.at(-1);
    if (level !== undefined) out.push({ level: level as ConsoleLevel, text });
    else if (last !== undefined) last.text += `\n${line}`;
    else out.push({ level: "log", text: line });
  }
  return out;
}

function startThread(module: URL, options: { root: string; timeout: number }, stderr: (line: string) => void): PageThread {
  // (its streams are neither piped to the process's nor read: what it prints comes as messages)
  const worker = new Worker(module, { workerData: options, stdout: true, stderr: true });
  const waiting = new Map<number, (reply: Reply) => void>();
  let lastId = 0;
  let gone: Gone | null = null;
  /** What the page printed since its last answer, and how many lines between the first and the last are not kept. */
  let first: string[] = [];
  let last: string[] = [];
  let between = 0;
  let isReady = (): void => undefined;
  const ready = new Promise<void>((done) => { isReady = done; });

  const lose = (why: string): void => {
    if (gone !== null) return;
    gone = { kind: "gone", why, printed: messagesOf([...first, ...(between === 0 ? [] : [`[warn] … ${between} lines left out here …`]), ...last]) };
    isReady();
    for (const answer of waiting.values()) answer(gone);
    waiting.clear();
    self.onGone(gone);
  };
  const self: PageThread = {
    async ask(question, limit) {
      // (an idle thread does not keep a process alive; one that is asked does)
      worker.ref();
      await ready;
      if (gone !== null) return gone;
      worker.ref();
      const id = ++lastId;
      const reply = await new Promise<Reply>((answer) => {
        const timer = limit > LONGEST_MS ? undefined : setNodeTimeout(() => {
          lose(`it did not come back within ${Math.round(limit / 1000)} s (an endless loop in its code?)`);
          void worker.terminate();
        }, limit);
        waiting.set(id, (said) => {
          waiting.delete(id);
          clearNodeTimeout(timer);
          answer(said);
        });
        try {
          worker.postMessage({ id, ...question } satisfies Question);
        } catch (error) {
          // (a function among the arguments, …)
          waiting.get(id)?.({ kind: "unasked", why: textOf(error) });
        }
      });
      // (not one that is ending: whoever closes it waits for that)
      if (waiting.size === 0 && !self.isGone) worker.unref();
      return reply;
    },
    get isGone() {
      return gone !== null;
    },
    onChanged: () => undefined,
    onGone: () => undefined,
    async end() {
      lose("it was closed");
      await worker.terminate();
    },
  };
  worker.on("message", (told: Told) => {
    switch (told.kind) {
      case "ready":
        worker.unref();
        isReady();
        break;
      case "failed":
        lose(`its thread could not start: ${told.why}`);
        void worker.terminate();
        break;
      case "printed":
        if (first.length < FIRST_LINES) first.push(told.line);
        else if (last.push(told.line) > LAST_LINES) {
          last.shift();
          between++;
        }
        stderr(told.line);
        break;
      case "changed":
        self.onChanged();
        break;
      case "answer":
        if (told.report !== undefined) {
          first = [];
          last = [];
          between = 0;
        }
        waiting.get(told.id)?.(told);
    }
  });
  worker.on("error", (error: unknown) => lose(`its thread failed: ${textOf(error)}`));
  worker.on("exit", (code) => lose(`its thread ended with exit code ${code} (process.exit() in its code?)`));
  return self;
}

/** One report after another, as one. */
const joined = (first: Report, then: Report): Report => ({
  ...first,
  ...then,
  changes: [...first.changes, ...then.changes],
  // (what waits is in the later one; what was given up before it is said once)
  requests: [...then.requests, ...first.requests.filter(({ aborted }) => aborted)],
  console: [...first.console, ...then.console],
  returned: [...first.returned, ...then.returned],
  stored: [...first.stored, ...then.stored],
  ...(first.history === undefined ? {} : { history: [...first.history, ...then.history ?? []] }),
  ...(first.received === undefined ? {} : { received: [...first.received, ...then.received ?? []] }),
});

export function createPages(options: PagesOptions = {}): Pages {
  checkOptions("createPages()", options, PAGES_OPTIONS);
  const site = siteIn(options.root ?? process.cwd(), "createPages()");
  const timeout = options.timeout ?? 10_000;
  const stderr = options.stderr ?? ((line: string) => { process.stderr.write(`${line}\n`); });
  const module = options.thread ?? new URL("./page-thread.js", import.meta.url);

  const live = new Set<PageThread>();
  const start = (): PageThread => {
    const thread = startThread(module, { root: site.root, timeout }, stderr);
    live.add(thread);
    return thread;
  };
  const end = async (thread: PageThread): Promise<void> => {
    live.delete(thread);
    await thread.end();
  };
  let spare: PageThread | null = start();
  let open: { readonly page: string; readonly thread: PageThread } | null = null;
  /** Why the page that was open is not any more, when it ended by itself. */
  let lost: string | null = null;
  let closed = false;
  /** What the site has stored, as far as the reports said: where the next page starts when the last one cannot be asked. */
  let stored: Contents = EMPTY;
  let lastRequest = 0;
  /** How far the pages' clock is ahead of the real one: it does not go back when another page is opened. */
  let ahead = 0;
  /** What the next report of the open page starts with. */
  let left: Report = NOTHING;
  /** What the server itself has to say, whichever page is open. */
  let notes: readonly ConsoleMessage[] = [];
  const listeners = new Set<() => void>();
  const say = (level: ConsoleLevel, text: string): void => {
    notes = [...notes, { level, text }];
  };
  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        say("error", `A change listener threw: ${textOf(error)}`);
      }
    }
  };

  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work);
    queue = next.catch(() => undefined);
    return next;
  };

  /** Reads what a report says of the site. */
  const learn = (report: Report): Report => {
    for (const { id } of report.requests) lastRequest = Math.max(lastRequest, id);
    for (const { key, text, session } of report.stored) {
      const area = session === true ? "session" : "local";
      const { [key]: _before, ...others } = stored[area];
      stored = { ...stored, [area]: text === null ? others : { ...others, [key]: text } };
    }
    if (report.cookies !== undefined) stored = { ...stored, cookies: report.cookies };
    if (report.ahead !== undefined) ({ ahead } = report);
    return report;
  };
  /** The report to give now: what was kept for it, and what there is. */
  const take = (report: Report = NOTHING): Report => {
    const whole = joined({ ...left, console: [...left.console, ...notes] }, learn(report));
    left = NOTHING;
    notes = [];
    return whole;
  };

  /** What a reply comes to. */
  const read = <T>(reply: Reply): Asked<T> => {
    if (reply.kind === "unasked") return { error: `That cannot be sent to the page: ${reply.why}`, report: take() };
    // (the page is closed by now, and what it printed is kept: see `open`)
    if (reply.kind === "gone") return { error: refusal() as string, report: take() };
    const report = take(reply.report);
    return reply.error === undefined ? { value: reply.value as T, report } : { error: reply.error, report };
  };

  const refusal = (): string | null => {
    if (closed) return "The pages are closed.";
    if (open !== null) return null;
    return lost === null ? `No page is open. Open one first: page_open { "file": "index.html" }.` : `The page was closed: ${lost}. Open it again once that is mended.`;
  };

  /** The report of the page open, for an answer that is not about it. */
  const reportNow = async (): Promise<Report> => {
    if (open === null) return take();
    return read(await open.thread.ask({ call: "wait", args: [] }, CALL_MS + GRACE_MS)).report;
  };

  return {
    root: site.root,
    get page() {
      return open?.page ?? null;
    },

    open(file, init = {}) {
      return inTurn(async () => {
        if (closed) return { error: refusal() as string, report: take() };
        let page: string;
        let given: [string, string][];
        try {
          ({ page } = site.visit(file, init.url));
          given = Object.entries(init.stored ?? {})
            .filter(([, value]) => value !== undefined)
            .map(([key, value]) => {
              const text = typeof value === "string" ? value : JSON.stringify(value) as string | undefined;
              if (text === undefined) throw new Error(`"stored" has a value for "${key}" that cannot be stored.`);
              return [key, text];
            });
        } catch (error) {
          // the page open stays, and the answer is as any other: what waits, what happened
          return { error: textOf(error), report: await reportNow() };
        }
        // the page before goes first, as in a browser: what it stored to the last is there for the new one
        const before = open;
        if (before !== null) {
          const reply = await before.thread.ask({ call: "contents", args: [] }, GRACE_MS);
          if (reply.kind === "answer" && reply.error === undefined) stored = reply.value as Contents;
          if (reply.kind === "answer" && reply.report !== undefined) learn({ ...reply.report, stored: [] });
          before.thread.onGone = () => undefined;
          open = null;
          await end(before.thread);
        }
        // (while the page before was asked: no thread may be started any more)
        if (closed) return { error: refusal() as string, report: take() };
        // what it did since its last answer is not told: in the answer about this page it would be this page's
        left = NOTHING;
        lost = null;
        if (init.fresh === true) [stored, ahead] = [EMPTY, 0];
        stored = { ...stored, local: { ...stored.local, ...Object.fromEntries(given) } };

        // (one that ended while it waited — its files were being rewritten — is no use)
        const thread = spare === null || spare.isGone ? start() : spare;
        spare = null;
        const visited: Visited = { url: init.url, stored, lastRequest, ahead };
        const reply = await thread.ask({ call: "open", args: [file, visited] }, timeout + GRACE_MS);
        if (reply.kind === "answer" && reply.error === undefined) {
          open = { page, thread };
          thread.onChanged = notify;
          thread.onGone = ({ why, printed }) => {
            open = null;
            lost = why;
            left = joined(left, { ...NOTHING, console: printed });
            live.delete(thread);
            notify();
          };
        } else await end(thread);
        // (only now: it would slow down the one that is opening)
        if (!closed) spare = start();
        notify();
        if (reply.kind === "gone") return { error: closed ? refusal() as string : `"${page}" could not be opened: ${reply.why}.`, report: take({ ...NOTHING, console: reply.printed }) };
        return read(reply);
      });
    },

    ask<C extends Exclude<PageCall, "open">>(asking: Asking<C>, ...args: PageCalls[C][0]) {
      const { call, dialog } = typeof asking === "string" ? { call: asking, dialog: undefined } : asking;
      return inTurn(async (): Promise<Asked<PageCalls[C][1]>> => {
        const refused = refusal();
        if (call === "tree") {
          // asked on the side: what there is to tell waits for an answer that is read
          const reply = open === null ? null : await open.thread.ask({ call, args }, CALL_MS + GRACE_MS);
          if (reply?.kind === "answer" && reply.error === undefined) return { value: reply.value as PageCalls[C][1], report: NOTHING };
          return { error: reply?.kind === "answer" ? reply.error as string : refusal() as string, report: NOTHING };
        }
        if (refused !== null || open === null) return { error: refused as string, report: take() };
        return read(await open.thread.ask({ call, args, ...(dialog === undefined ? {} : { dialog }) }, CALL_MS + GRACE_MS));
      });
    },

    say,

    keep(report) {
      left = joined(report, left);
    },

    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async close() {
      closed = true;
      listeners.clear();
      await Promise.all([...live].map(end));
      await queue;
      open = null;
    },
  };
}
