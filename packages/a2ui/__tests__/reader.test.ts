import { describe, it, expect } from "vitest";
import { DirectJsonStream } from "../src/reader";

const TAG = "<a2ui-json>", END = "</a2ui-json>";
/** n 文字ずつ渡し、text はつないで返す。 */
function read(s: string, n: number): { text: string; messages: unknown[] } {
  const stream = new DirectJsonStream(), messages: unknown[] = [];
  let text = "";
  for (let i = 0; i < s.length; i += n) for (const p of stream.feed(s.slice(i, i + n))) p.type === "text" ? text += p.text : p.type === "a2ui" && messages.push(...p.a2ui);
  return { text, messages };
}

describe("答えの読み取り", () => {
  const cases: [string, string, string, unknown[]][] = [
    ["並び", `Hi ${TAG}[{"a":"}{\\"]"},{"b":{"c":1}}]${END} bye`, "Hi  bye", [{ a: '}{"]' }, { b: { c: 1 } }]],
    ["1 つずつ", `${TAG}\n{"a":1}\n{"b":2}\n${END}`, "", [{ a: 1 }, { b: 2 }]],
    ["ブロックが 2 つ", `${TAG}{"a":1}${END}x${TAG}{"b":"\\\\"}${END}`, "x", [{ a: 1 }, { b: "\\" }]],
    ["囲みの ``` は文字にしない", "a\n```json\n" + `${TAG}\n{"a":1}\n${END}\n` + "```\nb", "a\n\nb", [{ a: 1 }]],
    ["中の ``` も", `${TAG}\n` + '```json\n[{"a":1}]\n```\n' + END, "", [{ a: 1 }]],
    ["属性と大文字", '<A2UI-JSON version="1">{"a":1}</A2UI-JSON>', "", [{ a: 1 }]],
    ["ブロックなし、タグに似た文字", "1 < 2 <b>a2ui</b> ok", "1 < 2 <b>a2ui</b> ok", []],
  ];
  it.each(cases)("%s: どこで切れて届いても同じ", (_n, s, text, messages) => {
    for (const n of [1, 2, 3, 7, 1000]) expect(read(s, n), `${n} 文字ずつ`).toEqual({ text, messages });
  });
  it("揃ったメッセージは、ブロックの終わりを待たずに返す", () => {
    const stream = new DirectJsonStream();
    expect(stream.feed(`a <a2ui-js`)).toEqual([{ type: "text", text: "a " }]);
    expect(stream.feed(`on>[{"a":1},{"b"`)).toEqual([{ type: "a2ui", a2ui: [{ a: 1 }] }]);
    expect(stream.feed(`:2}`)).toEqual([{ type: "a2ui", a2ui: [{ b: 2 }] }]);
  });
  it("読めないものを断る", () => {
    expect(() => read(`${TAG}{a:1}${END}`, 1000)).toThrow(/not JSON/);
    expect(() => read(`${TAG}<p>${END}`, 1000)).toThrow(/Unexpected "<"/);
    expect(() => read("<a2ui>root = Text()</a2ui>", 1000)).toThrow(/Express/);
  });
});
