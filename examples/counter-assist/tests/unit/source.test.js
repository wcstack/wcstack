import { describe, it, expect, vi, afterEach } from "vitest";
import { lineSplitter, eventParser, openAnswerStream } from "../../public/js/answer/source.js";

function streamOf(chunks, { keepOpen = false } = {}) {
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(ch);
      if (!keepOpen) c.close();
    },
  });
}
async function collect(stream) {
  const out = [];
  const reader = stream.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return { out };
      out.push(value);
    }
  } catch (error) {
    return { out, error };
  }
}
const lines = (...objs) => objs.map((o) => (typeof o === "string" ? o : JSON.stringify(o)) + "\n").join("");

afterEach(() => vi.useRealTimers());

describe("lineSplitter", () => {
  it("joins lines split across chunks and drops blank lines", async () => {
    const { out } = await collect(streamOf(['{"a":', '1}\n\n{"b"', ":2}\r\n", '{"c":3}']).pipeThrough(lineSplitter()));
    expect(out).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
  });
});

describe("eventParser (the answer's lines)", () => {
  const parse = (text, opts = {}) =>
    collect(streamOf([text], opts).pipeThrough(lineSplitter()).pipeThrough(eventParser({ id: "q1", now: () => 42, ...opts })));

  it("adds start, passes tokens and sources, ends on done", async () => {
    const { out, error } = await parse(lines({ type: "token", text: "あ" }, { type: "source", n: 1, id: "kb", title: "T", url: "https://x" }, { type: "done", tokens: 1, ms: 5 }));
    expect(error).toBeUndefined();
    expect(out.map((e) => e.type)).toEqual(["start", "token", "source", "done"]);
    expect(out[0]).toEqual({ type: "start", id: "q1", at: 42 });
  });

  it("an error line fails the stream with its message", async () => {
    const { out, error } = await parse(lines({ type: "token", text: "a" }, { type: "error", message: "落ちました" }));
    expect(out.map((e) => e.type)).toEqual(["start", "token"]);
    expect(error.message).toBe("落ちました");
  });

  it("a line that is not JSON fails the stream", async () => {
    const { error } = await parse(lines({ type: "token", text: "a" }, "this is not json"));
    expect(error.code).toBe("malformed");
  });

  it("the end without a done line fails the stream", async () => {
    const { error } = await parse(lines({ type: "token", text: "a" }));
    expect(error.message).toBe("応答が途中で切れました");
  });

  it("nothing after done is used", async () => {
    const { out } = await parse(lines({ type: "done", tokens: 0 }, { type: "token", text: "late" }));
    expect(out.map((e) => e.type)).toEqual(["start", "done"]);
  });

  it("15 seconds without a line fails the stream (応答が途絶えました)", async () => {
    vi.useFakeTimers();
    const p = parse(lines({ type: "token", text: "a" }), { keepOpen: true });
    await vi.advanceTimersByTimeAsync(14999);
    await vi.advanceTimersByTimeAsync(2);
    const { out, error } = await p;
    expect(out.map((e) => e.type)).toEqual(["start", "token"]);
    expect(error.message).toBe("応答が途絶えました");
  });
});

describe("openAnswerStream", () => {
  const req = { id: "q", question: "粗大ごみ", history: [{ q: "前", a: "答" }] };

  it("posts the question and history with the abort signal", async () => {
    const fetch = vi.fn(async () => new Response(lines({ type: "done", tokens: 0 }), { status: 200 }));
    const ac = new AbortController();
    await collect(await openAnswerStream(req, ac.signal, { fetch }));
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("/api/ask");
    expect(JSON.parse(init.body)).toEqual({ question: "粗大ごみ", history: [{ q: "前", a: "答" }] });
    expect(init.signal).toBe(ac.signal);
  });

  it("a 500 before the first token rejects with the status", async () => {
    const fetch = async () => new Response(JSON.stringify({ error: "x" }), { status: 500 });
    await expect(openAnswerStream(req, new AbortController().signal, { fetch })).rejects.toThrow("サーバーエラー (500)");
  });

  it("a 429 says the limit", async () => {
    const fetch = async () => new Response(JSON.stringify({ error: "上限" }), { status: 429 });
    await expect(openAnswerStream(req, new AbortController().signal, { fetch })).rejects.toThrow("上限");
  });

  it("cancelling the stream cancels the response body", async () => {
    let cancelled = false;
    const body = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(lines({ type: "token", text: "a" })));
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetch = async () => new Response(body, { status: 200 });
    const s = await openAnswerStream(req, new AbortController().signal, { fetch });
    const reader = s.getReader();
    await reader.read();
    await reader.cancel();
    await new Promise((r) => setTimeout(r, 20));
    expect(cancelled).toBe(true);
  });
});
