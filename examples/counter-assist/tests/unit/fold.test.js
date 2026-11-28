import { describe, it, expect } from "vitest";
import { EMPTY_ANSWER, createAnswerFold, finishedLength } from "../../public/js/answer/fold.js";
import { tokenize, TOPICS } from "../../server/answers.js";

const calls = [];
const render = (md) => {
  calls.push(md.length);
  return md.trim() ? `<r>${md}</r>` : "";
};
const fold = createAnswerFold(render);

function run(events) {
  return events.reduce((acc, ev) => fold(acc, ev), EMPTY_ANSWER);
}

describe("finishedLength", () => {
  it("cuts after a blank line that follows content", () => {
    expect(finishedLength("# a\n\nb")).toBe(5);
    expect(finishedLength("# a\n")).toBe(0);
    expect(finishedLength("a\n\n\nb\n\nc")).toBe(7);
  });
  it("never cuts inside a code fence", () => {
    expect(finishedLength("```\nx\n\ny\n")).toBe(0);
    expect(finishedLength("```\nx\n\ny\n```\n\nz")).toBe(14);
    expect(finishedLength("~~~\n```\n\n~~~\n\n")).toBe(14);
  });
});

describe("foldAnswer", () => {
  it("starts, folds tokens into text, counts them, and ends", () => {
    const a = run([
      { type: "start", id: "r1", at: 1000 },
      { type: "token", text: "## 見" },
      { type: "token", text: "出し\n\n本" },
      { type: "token", text: "文" },
      { type: "done", tokens: 3, at: 1600 },
    ]);
    expect(a.id).toBe("r1");
    expect(a.md).toBe("## 見出し\n\n本文");
    expect(a.tokens).toBe(3);
    expect(a.blocks.map((b) => b.html)).toEqual(["<r>## 見出し\n\n</r>"]);
    expect(a.tail).toBe("<r>本文</r>");
    expect(a.phase).toBe("done");
    expect(a.ms).toBe(600);
  });

  it("returns a new object every time and never changes the old one", () => {
    const a1 = run([{ type: "start", id: "r", at: 0 }, { type: "token", text: "a\n\n" }]);
    const frozen = JSON.stringify(a1);
    const a2 = fold(a1, { type: "token", text: "b" });
    expect(a2).not.toBe(a1);
    expect(JSON.stringify(a1)).toBe(frozen);
    expect(a2.blocks).toBe(a1.blocks); // no new block: same array, rows untouched
  });

  it("keeps finished blocks' identity while later blocks arrive", () => {
    let a = run([{ type: "start", id: "r", at: 0 }, { type: "token", text: "p1\n\n" }]);
    const first = a.blocks[0];
    a = fold(a, { type: "token", text: "p2\n\np3" });
    expect(a.blocks[0]).toBe(first);
    expect(a.blocks).toHaveLength(2);
  });

  it("renders only the text after the last finished block for each token (not the whole answer)", () => {
    const tokens = tokenize(TOPICS[0].text.repeat(6));
    let a = fold(EMPTY_ANSWER, { type: "start", id: "r", at: 0 });
    calls.length = 0;
    for (const t of tokens) a = fold(a, { type: "token", text: t });
    const longest = Math.max(...calls);
    expect(a.md.length).toBeGreaterThan(5000);
    expect(longest).toBeLessThan(600); // the longest block of the text, not the text
  });

  it("an answer whose code block is still open renders the open block as the tail", () => {
    const a = run([{ type: "start", id: "r", at: 0 }, { type: "token", text: "前\n\n```\nコード\n\n続き" }]);
    expect(a.blocks).toHaveLength(1);
    expect(a.tail).toContain("```\nコード\n\n続き");
  });

  it("adds each source once, in number order", () => {
    const a = run([
      { type: "start", id: "r", at: 0 },
      { type: "source", n: 2, id: "kb-2", title: "B", url: "https://b" },
      { type: "source", n: 1, id: "kb-1", title: "A", url: "https://a" },
      { type: "source", n: 2, id: "kb-2", title: "B", url: "https://b" },
    ]);
    expect(a.sources.map((s) => s.n)).toEqual([1, 2]);
  });

  it("a start resets to a fresh answer", () => {
    const a = run([{ type: "start", id: "a", at: 0 }, { type: "token", text: "x" }, { type: "start", id: "b", at: 5 }]);
    expect(a).toMatchObject({ id: "b", md: "", tokens: 0, phase: "streaming" });
  });

  it("ignores events it does not know", () => {
    const a = run([{ type: "start", id: "a", at: 0 }]);
    expect(fold(a, { type: "mystery" })).toBe(a);
  });
});
