// The API, mounted at /api — the event stream and the receipt upload included.
//   POST   /login { email, password }          → 200 { token, expiresAt, user: { id, name } } | 401
//   Everything below needs Authorization: Bearer <token> (the stream: ?token=) → 401 { error: "expired" | "unauthorized" }
//   GET    /categories                         → [{ id, name, color }]
//   GET    /entries?month=YYYY-MM              → { month, entries } (unsorted)
//   GET    /entries/:id                        → entry | 404
//   POST   /entries { date, amount, categoryId, memo, clientId } → 201 entry | 422 { errors: { field: message } };
//                                                the same clientId again returns the first answer
//   PUT    /entries/:id { …, version }         → 200 entry | 409 { error: "conflict", current: entry } | 404 | 422
//   DELETE /entries/:id                        → 204 | 404
//   POST   /entries/:id/receipt                multipart/form-data, the file in the field "file" (JPEG / PNG / WebP,
//                                                5 MB at most) → 200 { receiptUrl } | 413 | 415
//   GET    /budgets?month=YYYY-MM              → { month, budgets: { [categoryId]: amount } }
//   PUT    /budgets?month=YYYY-MM { budgets }  → 200 { month, budgets } | 422 { errors: { [categoryId]: message } }
//   GET    /events?token=                      text/event-stream: entry-created / entry-updated / entry-deleted and
//                                                budget-updated, each with id: <seq>; honours Last-Event-ID; retry: 3000
//   Every request may add ?delay=<ms> (answer later) or ?fail=1 (answer 500).
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { streamSSE } from "hono/streaming";
import { CATEGORIES, CATEGORY_IDS, USERS, ledger, monthOf, publish, validate, writeEvent } from "./ledger.ts";
import type { Entry, StreamClient, User } from "./ledger.ts";

type Via = "header" | "query" | "none";
export type Env = { Variables: { user: User; via: Via } };

const MAX_BODY = 12 * 1024 * 1024;
const TOO_LARGE = { error: "領収書は5MB以下にしてください" };
const NOT_AN_IMAGE = { error: "JPEG / PNG / WebP の画像のみ使えます" };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The body as JSON, whatever its Content-Type says: {} when it is empty, null when it is not JSON. */
async function readJson(c: Context): Promise<Record<string, any> | null> {
  try { return JSON.parse((await c.req.text()) || "{}"); } catch { return null; }
}
function tokenOf(c: Context): { token: string | null; via: Via } {
  const header = c.req.header("authorization") || "";
  if (header.startsWith("Bearer ")) return { token: header.slice(7), via: "header" };
  const query = c.req.query("token");
  return query ? { token: query, via: "query" } : { token: null, via: "none" };
}
function authUser(token: string | null): { user: User } | { status: 401; error: "unauthorized" | "expired" } {
  const session = token ? ledger.state.sessions.get(token) : undefined;
  if (!session) return { status: 401, error: "unauthorized" };
  if (session.expiresAt <= Date.now()) return { status: 401, error: "expired" };
  return { user: session.user };
}
const RECEIPT = /^\/api\/entries\/(\d+)\/receipt$/;
const authenticated = createMiddleware<Env>(async (c, next) => {
  const { state } = ledger;
  const { token, via } = tokenOf(c);
  const auth = authUser(token);
  if (c.req.path === "/api/events") state.log.streams.push({ at: Date.now(), status: "user" in auth ? 200 : auth.status, lastEventId: c.req.header("last-event-id") ?? null });
  if (!("user" in auth)) {
    const receipt = RECEIPT.exec(c.req.path);
    if (receipt) state.log.uploads.push({ at: Date.now(), entryId: Number(receipt[1]), auth: via, status: auth.status });
    return c.json({ error: auth.error }, auth.status);
  }
  c.set("user", auth.user);
  c.set("via", via);
  await next();
});
const month = createMiddleware(async (c, next) => {
  if (!/^\d{4}-\d{2}$/.test(c.req.query("month") || "")) return c.json({ error: "month=YYYY-MM required" }, 400);
  await next();
});
/** A receipt upload's answer, noted with how its token came. */
function answered<R extends Response>(c: Context<Env>, response: R): R {
  ledger.state.log.uploads.push({ at: Date.now(), entryId: Number(c.req.param("id")), auth: c.get("via"), status: response.status });
  return response;
}

export const api = new Hono<Env>()
  .use(async (c, next) => {
    const ms = Math.min(Number(c.req.query("delay")) || 0, 60000);
    if (ms > 0) await sleep(ms);
    if (c.req.query("fail") === "1") return c.json({ error: "failed on purpose" }, 500);
    await next();
  })
  .post("/login", async (c) => {
    const b = await readJson(c);
    const email = String(b?.email || "").toLowerCase();
    // an address the table itself holds: an inherited key ("constructor", "__proto__") has no password either
    // (the original logged those in until wcstack/wcstack#849)
    const account = Object.hasOwn(USERS, email) ? USERS[email] : undefined;
    if (!b || !account || account.password !== b.password) return c.json({ error: "invalid credentials" }, 401);
    const token = randomUUID();
    const expiresAt = Date.now() + ledger.state.ttl;
    const user = { id: account.id, name: account.name };
    ledger.state.sessions.set(token, { user, expiresAt });
    return c.json({ token, expiresAt: new Date(expiresAt).toISOString(), user }, 200);
  })
  .use(authenticated)
  // <wcs-sse auto-reconnect>. An EventSource's own reconnection names the last event it saw (Last-Event-ID):
  // what came after it is sent again.
  .get("/events", (c) => streamSSE(c, async (stream) => {
    const { state } = ledger;
    const client: StreamClient = { stream };
    void stream.write("retry: 3000\n\n");                  // writeSSE() always writes a data: line, which would be an event
    const last = Number(c.req.header("last-event-id"));
    if (Number.isFinite(last) && last > 0) for (const record of state.events) if (record.id > last) writeEvent(client, record);
    const streams = state.streams;                          // the set of this data: a reset replaces it
    streams.add(client);
    const heartbeat = setInterval(() => void stream.write(": hb\n\n"), 15000);   // a comment: no event
    await new Promise<void>((gone) => stream.onAbort(gone));                     // returning would close the stream
    clearInterval(heartbeat);
    streams.delete(client);
  }))
  .get("/categories", (c) => c.json(CATEGORIES))
  .get("/entries", month, (c) => {
    const m = c.req.query("month")!;
    return c.json({ month: m, entries: [...ledger.state.entries.values()].filter((e) => monthOf(e.date) === m) });
  })
  .post("/entries", async (c) => {
    const { state } = ledger;
    const b = await readJson(c);
    if (!b) return c.json({ error: "bad json" }, 400);
    const first = b.clientId ? state.clients.get(b.clientId) : undefined;
    if (first) return c.json(first, 201);
    const errors = validate(b);
    if (Object.keys(errors).length) return c.json({ errors }, 422);
    const entry: Entry = { id: state.nextId++, date: b.date, amount: b.amount, categoryId: b.categoryId, memo: b.memo || "", receiptUrl: null, createdBy: c.get("user"), version: 1, updatedAt: new Date().toISOString() };
    state.entries.set(entry.id, entry);
    if (b.clientId) state.clients.set(b.clientId, entry);
    publish("entry-created", entry);
    return c.json(entry, 201);
  })
  // <wcs-upload>: one file in the field "file" (the tag's default field name), the token in a header its
  // <wcs-upload-header> sets. bodyLimit() refuses a request body over 12 MB — by its Content-Length, before a
  // byte of it is kept (server.ts reads the rest and drops it, so that the browser gets the answer);
  // parseBody() hands the part over as a File.
  .post(
    "/entries/:id{[0-9]+}/receipt",
    async (c, next) => {
      if (!ledger.state.entries.has(Number(c.req.param("id")))) return answered(c, c.json({ error: "not found" }, 404));
      await next();
    },
    bodyLimit({ maxSize: MAX_BODY, onError: (c) => answered(c, c.json(TOO_LARGE, 413)) }),
    async (c) => {
      const { state } = ledger;
      const entry = state.entries.get(Number(c.req.param("id")))!;
      // all: every part of a name (<wcs-upload multiple> sends its files under one name); parseBody() alone keeps
      // the last. The first one is the receipt, as in the original.
      const sent = (await c.req.parseBody({ all: true }).catch(() => ({} as Record<string, unknown>))).file;
      const file = Array.isArray(sent) ? sent[0] : sent;
      if (file === undefined) return answered(c, c.json({ error: "file required" }, 400));
      if (!(file instanceof File)) return answered(c, c.json(NOT_AN_IMAGE, 415));           // a text field of that name
      if (file.size > state.maxReceipt) return answered(c, c.json(TOO_LARGE, 413));
      const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as Record<string, string>)[file.type];
      if (!ext) return answered(c, c.json(NOT_AN_IMAGE, 415));
      const name = `r${entry.id}-${Date.now()}.${ext}`;
      state.receipts.set(name, { type: file.type, data: await file.bytes() });
      entry.receiptUrl = `/receipts/${name}`;
      entry.updatedAt = new Date().toISOString();
      publish("entry-updated", entry);
      return answered(c, c.json({ receiptUrl: entry.receiptUrl }, 200));
    },
  )
  .get("/entries/:id{[0-9]+}", (c) => {
    const entry = ledger.state.entries.get(Number(c.req.param("id")));
    return entry ? c.json(entry, 200) : c.json({ error: "not found" }, 404);
  })
  .delete("/entries/:id{[0-9]+}", (c) => {
    const id = Number(c.req.param("id"));
    const entry = ledger.state.entries.get(id);
    if (!entry) return c.json({ error: "not found" }, 404);
    ledger.state.entries.delete(id);
    publish("entry-deleted", { id, month: monthOf(entry.date) });
    return c.body(null, 204);
  })
  .put("/entries/:id{[0-9]+}", async (c) => {
    const entry = ledger.state.entries.get(Number(c.req.param("id")));
    const b = await readJson(c);
    if (!entry) return c.json({ error: "not found" }, 404);
    if (!b) return c.json({ error: "bad json" }, 400);
    const errors = validate(b);
    if (Object.keys(errors).length) return c.json({ errors }, 422);
    if (b.version !== entry.version) return c.json({ error: "conflict", current: entry }, 409);
    Object.assign(entry, { date: b.date, amount: b.amount, categoryId: b.categoryId, memo: b.memo || "", version: entry.version + 1, updatedAt: new Date().toISOString() });
    publish("entry-updated", entry);
    return c.json(entry, 200);
  })
  .get("/budgets", month, (c) => {
    const m = c.req.query("month")!;
    return c.json({ month: m, budgets: ledger.state.budgets.get(m) || {} });
  })
  .put("/budgets", month, async (c) => {
    const m = c.req.query("month")!;
    const b = await readJson(c);
    const budgets: Record<string, number> = {};
    const errors: Record<string, string> = {};
    for (const [key, value] of Object.entries(b?.budgets || {})) {
      if (!CATEGORY_IDS.has(key)) continue;
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0) errors[key] = "0以上の整数で入力してください";
      else budgets[key] = value;
    }
    if (Object.keys(errors).length) return c.json({ errors }, 422);
    ledger.state.budgets.set(m, budgets);
    publish("budget-updated", { month: m, budgets });
    return c.json({ month: m, budgets }, 200);
  })
  .all("*", (c) => c.json({ error: "not found" }, 404));
