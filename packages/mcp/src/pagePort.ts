/**
 * A page host behind a port: what runs in a page's thread (src/page-thread.ts), and what its parent
 * (src/threads.ts) says to it. One question at a time, each answered with what it came to and with a
 * report of what happened on the page since the last answer, made in the same turn.
 */
import type { ConsoleMessage } from "./consoleTap.js";
import { createPageHost, type OpenedPage, type PageHost, type PageHostOptions, type Position, type Returned, type StateChange, type StateKey, type CallResult, type FireResult, type Waited, type Whereabouts } from "./host.js";
import { textOf, toJsonable } from "./json.js";
import type { PageRequest, Received } from "./network.js";
import type { Contents, DialogAnswer, StoredChange } from "./window.js";

/** What a page can be asked, by the name of the `PageHost` method: the arguments, and the answer. */
export interface PageCalls {
  open: [args: Parameters<PageHost["open"]>, value: OpenedPage];
  describe: [args: [], value: StateKey[]];
  read: [args: Parameters<PageHost["read"]>, value: unknown];
  write: [args: Parameters<PageHost["write"]>, value: unknown];
  call: [args: Parameters<PageHost["call"]>, value: CallResult];
  snapshot: [args: Parameters<PageHost["snapshot"]>, value: string];
  fire: [args: Parameters<PageHost["fire"]>, value: FireResult];
  go: [args: Parameters<PageHost["go"]>, value: Position];
  respond: [args: Parameters<PageHost["respond"]>, value: void];
  send: [args: Parameters<PageHost["send"]>, value: void];
  pass: [args: Parameters<PageHost["pass"]>, value: Waited];
  /** Nothing but the report. */
  wait: [args: [], value: void];
  /** All that the site has stored. */
  contents: [args: [], value: Contents];
  /** (Without a report: what it would tell waits for the next answer.) */
  tree: [args: [], value: Record<string, unknown>];
}

export type PageCall = keyof PageCalls;

/** What happened on the page since the last answer. */
export interface Report extends Whereabouts {
  readonly changes: readonly StateChange[];
  readonly requests: readonly PageRequest[];
  /** What the page sent over its open connections, when it sent something. */
  readonly received?: readonly Received[];
  readonly console: readonly ConsoleMessage[];
  readonly returned: readonly Returned[];
  readonly stored: readonly StoredChange[];
  /** What the page did to its history (`PageHost.takeMoves()`), when it did something. */
  readonly history?: readonly string[];
  /** The cookies, when they changed. */
  readonly cookies?: readonly string[];
  /** How far the page's clock is ahead of the real one, when it is. */
  readonly ahead?: number;
}

export interface Question {
  readonly id: number;
  readonly call: PageCall;
  readonly args: readonly unknown[];
  /** How a `confirm()` or `prompt()` it brings up is answered (default `"accept"`). */
  readonly dialog?: DialogAnswer;
}

/** What the thread says: that it is ready for a page (or why it will not be), a line the page printed, that its state changed, or the answer to a question. */
export type Told =
  | { readonly kind: "ready" }
  | { readonly kind: "failed"; readonly why: string }
  | { readonly kind: "printed"; readonly line: string }
  | { readonly kind: "changed" }
  | { readonly kind: "answer"; readonly id: number; readonly value?: unknown; readonly error?: string; readonly report?: Report };

/** The part of a `MessagePort` this needs. */
export interface Port {
  on(event: "message", listener: (question: Question) => void): unknown;
  postMessage(told: Told): void;
}

/** Makes a page host and answers the port's questions with it. Says "ready" once it can open a page. */
export async function servePage(port: Port, options: PageHostOptions): Promise<PageHost> {
  const host = await createPageHost(options);
  const perform = (call: PageCall, args: readonly unknown[]): unknown =>
    call === "wait" ? undefined : (host[call] as (...args: readonly unknown[]) => unknown)(...args);
  /** One part of the report. The page's own code may be in the way — a value in its state that throws when it is looked at. */
  const part = <T>(take: () => T, without: T): T => {
    try {
      return take();
    } catch (error) {
      host.report("error", `Part of what happened on the page cannot be told: ${textOf(error)}`);
      return without;
    }
  };
  const reportNow = (): Report => {
    const cookies = part(() => host.takeCookies(), undefined);
    const received = part(() => host.takeReceived(), []);
    const history = part(() => host.takeMoves(), []);
    return {
      changes: part(() => host.takeChanges(), []),
      requests: part(() => host.takeRequests(), []),
      returned: part(() => host.takeReturned(), []),
      stored: part(() => host.takeStored(), []),
      ...(cookies === undefined ? {} : { cookies }),
      ...(host.ahead === 0 ? {} : { ahead: host.ahead }),
      ...part(() => host.takeWhereabouts(), {}),
      ...(history.length === 0 ? {} : { history }),
      ...(received.length === 0 ? {} : { received }),
      // (last: the others may have added to it)
      console: host.takeConsole(),
    };
  };
  port.on("message", ({ id, call, args, dialog = "accept" }) => {
    void (async () => {
      let came: { value: unknown } | { error: string };
      host.answerDialogs(dialog);
      try {
        // (a function or an element in the state could not be sent as it is)
        came = { value: toJsonable(await perform(call, args)) };
      } catch (error) {
        came = { error: textOf(error) };
      }
      host.answerDialogs("accept");
      try {
        port.postMessage({ kind: "answer", id, ...came, ...(call === "tree" ? {} : { report: reportNow() }) });
      } catch (error) {
        // (without an answer the page would be taken for one that hangs)
        port.postMessage({ kind: "answer", id, error: `The answer cannot be sent: ${textOf(error)}` });
      }
    })();
  });
  // (a page may write many times in a turn: one word for them)
  let saying = false;
  host.onChange(() => {
    if (saying) return;
    saying = true;
    queueMicrotask(() => {
      saying = false;
      port.postMessage({ kind: "changed" });
    });
  });
  port.postMessage({ kind: "ready" });
  return host;
}
