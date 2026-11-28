// Folding an answer's events into one value. Pure and synchronous (the $stream fold contract):
// every call returns a new object; finished blocks keep their identity so the list diff leaves their DOM alone.
//
// Work per token: the text after the last finished block is scanned and rendered again — not the whole answer.
// A block is finished at a blank line outside a code fence.

/**
 * @typedef {{ k: number, html: string }} Block
 * @typedef {{ n: number, id: string, title: string, url: string }} Source
 * @typedef {{
 *   id: string | null, md: string, stableLen: number, blocks: Block[], tail: string,
 *   tokens: number, sources: Source[], phase: "idle" | "streaming" | "done",
 *   startedAt: number, ms: number
 * }} Answer
 */

export const EMPTY_ANSWER = /** @type {Answer} */ (Object.freeze({
  id: null,
  md: "",
  stableLen: 0,
  blocks: /** @type {Block[]} */ (Object.freeze([])),
  tail: "",
  tokens: 0,
  sources: /** @type {Source[]} */ (Object.freeze([])),
  phase: "idle",
  startedAt: 0,
  ms: 0,
}));

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * Length of the leading part of `pending` that consists of finished blocks
 * (everything up to and including the last blank line that is outside a code fence and follows content).
 * `pending` always starts outside a fence, because cuts are only made outside fences.
 * @param {string} pending
 */
export function finishedLength(pending) {
  let cut = 0;
  let pos = 0;
  let fence = null; // the opening marker while inside a fence
  let content = false;
  while (true) {
    const nl = pending.indexOf("\n", pos);
    if (nl < 0) break; // the last line is not complete yet
    const line = pending.slice(pos, nl);
    const m = FENCE.exec(line);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && line.trim() === m[1]) fence = null;
      content = true;
    } else if (m) {
      fence = m[1];
      content = true;
    } else if (line.trim() === "") {
      if (content) cut = nl + 1;
      content = false;
    } else {
      content = true;
    }
    pos = nl + 1;
  }
  return cut;
}

/**
 * @param {(md: string, ctx: { answerId: string }) => string} render  markdown → sanitized HTML
 * @returns {(acc: Answer, ev: any) => Answer}
 */
export function createAnswerFold(render) {
  return function foldAnswer(acc, ev) {
    switch (ev?.type) {
      case "start":
        return { ...EMPTY_ANSWER, id: ev.id, phase: "streaming", startedAt: ev.at ?? 0 };
      case "token": {
        const md = acc.md + ev.text;
        let { stableLen, blocks } = acc;
        let pending = md.slice(stableLen);
        const cut = finishedLength(pending);
        const ctx = { answerId: acc.id ?? "x" };
        if (cut > 0) {
          const html = render(pending.slice(0, cut), ctx);
          blocks = html ? [...blocks, { k: blocks.length, html }] : blocks;
          stableLen += cut;
          pending = pending.slice(cut);
        }
        return { ...acc, md, stableLen, blocks, tail: render(pending, ctx), tokens: acc.tokens + 1 };
      }
      case "source":
        if (acc.sources.some((s) => s.n === ev.n)) return acc;
        return {
          ...acc,
          sources: [...acc.sources, { n: ev.n, id: String(ev.id), title: String(ev.title), url: String(ev.url) }].sort((a, b) => a.n - b.n),
        };
      case "done":
        return { ...acc, phase: "done", ms: Math.max(0, (ev.at ?? acc.startedAt) - acc.startedAt) };
      default:
        return acc;
    }
  };
}
