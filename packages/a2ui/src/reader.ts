// A model's answer as it grows: text with <a2ui-json> blocks in it -> the text, and each A2UI message once it is whole.
import { A2uiError, invalid } from "./errors.js";

/** What a stream reader answers: the shape of `@a2ui/agent`'s `ResponseStream`, so that one can take this one's place. */
export type AnswerPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "a2ui"; readonly a2ui: readonly unknown[] }
  | { readonly type: "error"; readonly error: unknown };
export interface IAnswerStream { feed(chunk: string): readonly AnswerPart[] }

const OPEN = /<a2ui(-json)?(?:\s[^<>]*)?>/i;
const CLOSE = "</a2ui-json>";
const FENCE_BEFORE = /```[\w-]*\s*$/, FENCE_AFTER = /^\s*```/;
/** A text's end that may be the start of a tag, or of the fence before one. */
const MAYBE = /(?:```[\w-]*\s*|`{1,2}$)?(?:<(?:a(?:2(?:u(?:i(?:-(?:j(?:s(?:o(?:n)?)?)?)?)?(?:\s[^<>]*)?)?)?)?)?)?$/i;

export class DirectJsonStream implements IAnswerStream {
  private _rest = "";
  private _inBlock = false;
  private _closed = false;   // a block has just ended: a fence after it goes
  // the message being read: where it began in _rest, how far it was scanned, and what is open there
  private _start = -1;
  private _at = 0;
  private _depth = 0;
  private _inString = false;

  feed(chunk: string): AnswerPart[] {
    this._rest += chunk;
    const out: AnswerPart[] = [];
    while (this._inBlock ? this._block(out) : this._text(out));
    return out;
  }

  private _text(out: AnswerPart[]): boolean {
    if (this._closed) {
      if (/^\s*`{0,2}$/.test(this._rest)) return false;
      this._rest = this._rest.replace(FENCE_AFTER, "");
      this._closed = false;
    }
    const tag = OPEN.exec(this._rest);
    const end = tag ? tag.index : MAYBE.exec(this._rest)!.index;
    const text = tag ? this._rest.slice(0, end).replace(FENCE_BEFORE, "") : this._rest.slice(0, end);
    if (text) out.push({ type: "text", text });
    if (!tag) { this._rest = this._rest.slice(end); return false; }
    if (!tag[1]) throw new A2uiError("VALIDATION_FAILED", "", "An <a2ui> block (A2UI Express) needs a reader of its own: set openStream.");
    this._rest = this._rest.slice(end + tag[0].length);
    this._inBlock = true;
    this._start = -1;
    this._at = this._depth = 0;
    return true;
  }

  /** Reads messages up to the end tag: one after another, or in a list. */
  private _block(out: AnswerPart[]): boolean {
    const s = this._rest;
    for (; this._at < s.length; this._at++) {
      const c = s[this._at];
      if (this._inString) {
        if (c === "\\") this._at++;
        else if (c === '"') this._inString = false;
        continue;
      }
      if (this._start < 0) {
        if (c === "{") { this._start = this._at; this._depth = 1; continue; }
        if (c === "<") {
          const tail = s.slice(this._at, this._at + CLOSE.length).toLowerCase();
          if (tail === CLOSE) {
            this._rest = s.slice(this._at + CLOSE.length);
            this._inBlock = false;
            this._closed = true;
            return true;
          }
          if (CLOSE.startsWith(tail)) return false;
        }
        // (a list's own brackets and commas, and a fence inside the block)
        if (!/[\s[\],`]|[a-z]/i.test(c)) invalid("", `Unexpected "${c}" between A2UI messages.`);
        continue;
      }
      if (c === '"') this._inString = true;
      else if (c === "{") this._depth++;
      else if (c === "}" && --this._depth === 0) {
        let message: unknown;
        try { message = JSON.parse(s.slice(this._start, this._at + 1)); } catch (e) { invalid("", `A message is not JSON: ${(e as Error).message}`); }
        out.push({ type: "a2ui", a2ui: [message] });
        this._rest = s.slice(this._at + 1);
        this._start = -1;
        this._at = 0;
        return true;
      }
    }
    // (an escape at the end of what has come: its second half is read with the next chunk)
    return false;
  }
}
