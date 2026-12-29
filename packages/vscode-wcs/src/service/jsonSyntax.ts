/**
 * jsonSyntax.ts — where a text stops being JSON, and which JavaScript habit wrote it that way.
 *
 * `JSON.parse` names a position in V8 only, and no engine says that the text is a JavaScript object: `{ items: [] }`,
 * `{ 'items': [] }`, a comment, a trailing comma, `export default { … }`. A state can be written as JSON or as a
 * module, so the two get mixed (issue #1011 — what the author of the recipe app a person wrote ran into first).
 *
 * pure (no DOM, no vscode).
 */

/** What is written at the place the text stops being JSON. */
export type JsonProblemKind = 'module' | 'comment' | 'unquotedKey' | 'singleQuote' | 'trailingComma' | 'jsValue' | 'other';

export interface JsonProblem {
  readonly kind: JsonProblemKind;
  /** The offending token, as offsets in the text. */
  readonly start: number;
  readonly end: number;
  readonly token: string;
}

/** Whether a server's template fills `text` in, so that what is written is not JSON: its shape is not known here. */
export function isTemplatedJson(text: string): boolean {
  if (!TEMPLATED.test(text)) return false;
  try {
    JSON.parse(text);
    return false;
  } catch {
    return true;
  }
}

/** A server's template (`{{ data | tojson }}`, `<%= json %>`, `${…}`) fills the text in: what is written is not what is parsed. */
const TEMPLATED = /\{\{|\{%|<%|<\?|\$\{|\[\[/;

/** The first place `text` is not JSON; null for JSON, an empty text, and one whose content is filled in or is no attempt at JSON. */
export function findJsonProblem(text: string): JsonProblem | null {
  if (text.trim() === '') return null;
  try {
    JSON.parse(text);
    return null;
  } catch {
    /* read below */
  }
  if (TEMPLATED.test(text)) return null;
  const module = /^\s*(export\s+default|module\.exports|import|export|const|let|var|return)\b/.exec(text);
  if (module !== null) return at('module', module[0].length - module[1].length, module[1].length);

  let i = 0;
  let problem: JsonProblem | null = null;
  function at(kind: JsonProblemKind, start: number, length: number): JsonProblem {
    return { kind, start, end: start + length, token: text.slice(start, start + length) };
  }
  const stop = (kind: JsonProblemKind, length = 1): false => {
    problem ??= at(kind, Math.min(i, Math.max(0, text.length - 1)), length);
    return false;
  };
  /** Moves over whitespace; false at a comment. */
  const space = (): boolean => {
    while (/[ \t\r\n]/.test(text[i] ?? '')) i++;
    return text.startsWith('//', i) || text.startsWith('/*', i) ? stop('comment', 2) : true;
  };
  const string = (): boolean => {
    // oxlint-disable-next-line no-control-regex -- JSON forbids raw control characters in a string
    const m = /^"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"/.exec(text.slice(i));
    if (m === null) return stop('other');
    i += m[0].length;
    return true;
  };
  /** A quoted text in `'…'` or `` `…` ``: its length. */
  const quoted = (): number => /^(['`])(?:\\[\s\S]|(?!\1)[^\\])*\1/.exec(text.slice(i))?.[0].length ?? 1;
  const members = (close: string, member: () => boolean): boolean => {
    i++;
    if (!space()) return false;
    if (text[i] === close) return i++, true;
    for (;;) {
      if (!member() || !space()) return false;
      if (text[i] === close) return i++, true;
      if (text[i] !== ',') return stop('other');
      const comma = i++;
      if (!space()) return false;
      if (text[i] === close) {
        i = comma;
        return stop('trailingComma');
      }
    }
  };
  const key = (): boolean => {
    if (text[i] === "'" || text[i] === '`') return stop('singleQuote', quoted());
    const name = /^(?:[$_\p{L}][$\w\p{L}]*|\d+)/u.exec(text.slice(i));
    if (name !== null) return stop('unquotedKey', name[0].length);
    if (text[i] !== '"') return stop('other');
    if (!string() || !space()) return false;
    if (text[i] !== ':') return stop('other');
    i++;
    return space() && value();
  };
  const value = (): boolean => {
    const c = text[i];
    if (c === '{') return members('}', key);
    if (c === '[') return members(']', value);
    if (c === '"') return string();
    if (c === "'" || c === '`') return stop('singleQuote', quoted());
    const literal = /^(?:true|false|null)\b|^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?(?![\w.])/.exec(text.slice(i));
    if (literal !== null) {
      i += literal[0].length;
      return true;
    }
    const word = /^[$_\p{L}][$\w\p{L}.]*/u.exec(text.slice(i));
    return word === null ? stop('other') : stop('jsValue', word[0].length);
  };

  if (space() && value() && space()) stop('other');
  // (at the top: a placeholder `__STATE__`, an HTML page served for a missing file — not JSON written wrongly)
  const found = problem as JsonProblem | null;
  if (found === null) return null;
  const top = text.slice(0, found.start).trim() === '';
  return top && (found.kind === 'jsValue' || found.kind === 'other') ? null : found;
}
