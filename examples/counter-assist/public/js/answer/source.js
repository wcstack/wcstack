// The answer stream's source for `$stream` (state) — `(args, signal) => Promise<ReadableStream>`.
// fetch → bytes → text → lines → parsed events. Cancellation: the runtime cancels the reader on a restart or
// on disconnect, which cancels this chain down to the response body; the signal is also passed to fetch.

export const SILENCE_MS = 15000;

export class AnswerError extends Error {
  /** @param {string} message @param {string} code */
  constructor(message, code) {
    super(message);
    this.name = "AnswerError";
    this.code = code;
  }
}

/** Splits text chunks into lines (the last partial line waits for the next chunk). */
export function lineSplitter() {
  let buf = "";
  return new TransformStream({
    transform(chunk, controller) {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        if (line.trim()) controller.enqueue(line);
      }
    },
    flush(controller) {
      if (buf.trim()) controller.enqueue(buf);
    },
  });
}

/**
 * Lines → events. Adds a `start` event first and stamps `done` with the client's clock.
 * Errors the stream on: an `error` line, a line that is not JSON, the end without `done`, and silence.
 * @param {{ id: string, silenceMs?: number, now?: () => number }} opts
 */
export function eventParser({ id, silenceMs = SILENCE_MS, now = () => Date.now() }) {
  let timer = null;
  let finished = false;
  let ctrl;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      try {
        ctrl.error(new AnswerError("応答が途絶えました", "silence"));
      } catch {
        // the stream was cancelled meanwhile (where Transformer.cancel is not supported, the timer outlives it)
      }
    }, silenceMs);
  };
  return new TransformStream(/** @type {Transformer<string, any> & { cancel?: () => void }} */ ({
    start(controller) {
      ctrl = controller;
      controller.enqueue({ type: "start", id, at: now() });
      arm();
    },
    transform(line, controller) {
      if (finished) return;
      arm();
      let ev;
      try {
        ev = JSON.parse(line);
      } catch {
        finished = true;
        clearTimeout(timer);
        controller.error(new AnswerError("応答の形式が不正です", "malformed"));
        return;
      }
      if (ev?.type === "token" && typeof ev.text === "string") controller.enqueue({ type: "token", text: ev.text });
      else if (ev?.type === "source") controller.enqueue({ type: "source", n: ev.n, id: ev.id, title: ev.title, url: ev.url });
      else if (ev?.type === "done") {
        finished = true;
        clearTimeout(timer);
        controller.enqueue({ type: "done", tokens: ev.tokens, at: now() });
        controller.terminate();
      } else if (ev?.type === "error") {
        finished = true;
        clearTimeout(timer);
        controller.error(new AnswerError(String(ev.message || "回答の生成に失敗しました"), "server"));
      }
    },
    flush(controller) {
      clearTimeout(timer);
      if (!finished) {
        finished = true;
        controller.error(new AnswerError("応答が途中で切れました", "truncated"));
      }
    },
    cancel() {
      finished = true;
      clearTimeout(timer);
    },
  }));
}

/**
 * Called only with a request: `$stream` does not call its source while `args` returns null (4.33).
 * @param {{ id: string, question: string, history: { q: string, a: string }[] }} req
 * @param {AbortSignal} signal
 * @param {{ fetch?: typeof fetch, silenceMs?: number, url?: string }} [deps]
 */
export async function openAnswerStream(req, signal, deps = {}) {
  const doFetch = deps.fetch ?? globalThis.fetch.bind(globalThis);
  let res;
  try {
    res = await doFetch(deps.url ?? "/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: req.question, history: req.history ?? [] }),
      signal,
    });
  } catch (e) {
    if (signal.aborted) throw e;
    throw new AnswerError("サーバーに接続できません（ネットワークを確認してください）", "network");
  }
  if (!res.ok) {
    let msg = "";
    try {
      msg = (await res.json()).error ?? "";
    } catch {}
    const label = res.status === 429 ? "同時に生成できる回答の上限です" : `サーバーエラー (${res.status})`;
    throw new AnswerError(msg ? `${label}: ${msg}` : label, "http");
  }
  return res.body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(lineSplitter())
    .pipeThrough(eventParser({ id: req.id, silenceMs: deps.silenceMs }));
}
