/**
 * What the page prints, kept for the agent. `@wcstack/state` reports a wiring mistake on the console
 * (`[wcs/binding-path-missing] … Did you mean "name"?`), and a headless page has nobody watching one:
 * the host keeps the messages and each tool result carries the new ones.
 *
 * It also keeps them off stdout. Over stdio, stdout carries the protocol; one `console.log` from the
 * page would break the stream. Every level goes to `forward` (stderr) instead.
 */
import { format, inspect } from "node:util";

/** The longest text one message keeps; the rest is counted, not kept. */
export const MAX_MESSAGE_CHARS = 2000;

/** An element as its start tag (`<p id="typo" data-wcs="textContent: titel">`), another node by its kind. */
export function showNode(node: { nodeType: number; nodeName?: string; localName?: string; attributes?: Iterable<{ name: string; value: string }>; data?: string }): string {
  if (node.nodeType === 1) {
    const attributes = [...(node.attributes ?? [])].map((a) => (a.value === "" ? ` ${a.name}` : ` ${a.name}="${a.value}"`));
    return `<${node.localName}${attributes.join("")}>`.slice(0, 300);
  }
  if (node.nodeType === 3) return `#text ${JSON.stringify((node.data ?? "").slice(0, 80))}`;
  if (node.nodeType === 8) return `<!--${(node.data ?? "").slice(0, 80)}-->`;
  return node.nodeName ?? "#node";
}

/**
 * One console argument, short enough to read. `@wcstack/state` reports a binding that failed as
 * `console.error(text, error, element)`: the error's message is the report (`[wcs/binding-path-missing]
 * … Did you mean "title"?`), and the element says where — but `util.format` writes a happy-dom element
 * out as 120,000 characters of its properties.
 */
function show(arg: unknown): unknown {
  if (arg instanceof Error) return arg.name === "Error" ? arg.message : `${arg.name}: ${arg.message}`;
  if (typeof arg === "object" && arg !== null) {
    if (typeof (arg as { nodeType?: unknown }).nodeType === "number") return showNode(arg as Parameters<typeof showNode>[0]);
    return inspect(arg, { depth: 2, breakLength: Infinity, maxArrayLength: 20, maxStringLength: 200 });
  }
  if (typeof arg === "function") return `[function ${arg.name || "(anonymous)"}]`;
  return arg;
}

/**
 * A message short enough to read. An inline `<wcs-state>` script runs from a `data:` URL, and a stack
 * names it whole in every line: the page's source, percent-encoded, over and over.
 */
export function shorten(message: string): string {
  const text = message.replace(/data:(?:text|application)\/javascript[;,]\S*?((?::\d+:\d+)?\)?)(?=\s|$)/g, "<inline script>$1");
  return text.length <= MAX_MESSAGE_CHARS ? text : `${text.slice(0, MAX_MESSAGE_CHARS)}… (+${text.length - MAX_MESSAGE_CHARS} characters)`;
}

/** The arguments of one console call as one line of text. */
export function formatMessage(args: readonly unknown[]): string {
  return shorten(format(...args.map(show)));
}

export type ConsoleLevel = "log" | "info" | "debug" | "warn" | "error";

export interface ConsoleMessage {
  readonly level: ConsoleLevel;
  readonly text: string;
  /** How many times in a row the page printed it (left out when once). */
  readonly count?: number;
}

export interface ConsoleTap {
  /** The messages kept since the last call, oldest first; the tap is then empty. */
  take(): ConsoleMessage[];
  /** Keeps a message the page did not print itself (an error the host caught). */
  push(level: ConsoleLevel, text: string): void;
  /** Puts the console's own methods back. */
  restore(): void;
}

const LEVELS: readonly ConsoleLevel[] = ["log", "info", "debug", "warn", "error"];

/** The most messages kept between two `take()`s; older ones go, and a message says how many. */
export const CONSOLE_LIMIT = 200;

/** `isCurrent`: whether what prints is the open page. What a page that is gone prints is forwarded, not kept. */
export function tapConsole(forward: (line: string) => void, limit: number = CONSOLE_LIMIT, isCurrent: () => boolean = () => true): ConsoleTap {
  let kept: { level: ConsoleLevel; text: string; count: number }[] = [];
  let dropped = 0;

  const push = (level: ConsoleLevel, text: string): void => {
    forward(`[${level}] ${text}`);
    if (!isCurrent()) return;
    const last = kept.at(-1);
    if (last !== undefined && last.level === level && last.text === text) {
      last.count++;
      return;
    }
    kept.push({ level, text, count: 1 });
    if (kept.length > limit) {
      kept.shift();
      dropped++;
    }
  };

  const originals = new Map<ConsoleLevel, (...args: unknown[]) => void>();
  for (const level of LEVELS) {
    originals.set(level, console[level]);
    console[level] = (...args: unknown[]): void => push(level, formatMessage(args));
  }

  return {
    take() {
      const out: ConsoleMessage[] = kept.map(({ level, text, count }) => (count === 1 ? { level, text } : { level, text, count }));
      if (dropped > 0) out.unshift({ level: "warn", text: `${dropped} earlier message(s) were dropped (the host keeps the last ${limit}).` });
      kept = [];
      dropped = 0;
      return out;
    },
    push: (level, text) => push(level, shorten(text)),
    restore() {
      for (const [level, original] of originals) console[level] = original;
    },
  };
}
