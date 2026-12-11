// The API, mounted at /api — the event stream included.
//   POST /login { user, password }        → 200 { token, refreshToken, expiresAt } | 401
//   POST /refresh { refreshToken }        → 200 { token, expiresAt } | 401 { error: "revoked" }
//   Everything below needs a token → 401 { error: "missing" | "invalid" | "expired" }
//   GET  /tickets?status=open|mine|closed → { seq, tickets } — seq is the last event the snapshot includes
//   GET  /tickets/:id                     → { …ticket, messages } | 404
//   POST /tickets/:id/claim               → 200 ticket | 409 { error: "claimed", by }
//   POST /tickets/:id/replies { text, clientId } → 201 { id, at } | 409 { error: "closed" } | 422 { errors: { text } };
//                                           the same clientId again returns the first answer
//   POST /tickets/:id/close               → 200 ticket
//   GET  /stats/today                     → { date, opened, closed, breached } (the server's local day)
//   GET  /events?since=<seq>&token=       text/event-stream: ticket-created / -updated / -claimed / -closed, each with
//                                           id: <seq>; honours Last-Event-ID; retry: 3000
//   Every answer may be delayed with ?delay=<ms>; ?fail=1 answers 500.
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { streamSSE } from "hono/streaming";
import { closeTicket, desk, emit, login, now, operatorReplies, refresh, summary, todayStats, whoIs } from "./desk.ts";
import type { Ticket } from "./desk.ts";
import { sendEvent, streamClients } from "./live.ts";
import type { StreamClient } from "./live.ts";

export type Env = { Variables: { user: string; ticket: Ticket } };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The request's token: Authorization: Bearer <token>, or ?token= — an EventSource cannot set a header. */
export const tokenOf = (c: { req: { header(name: string): string | undefined; query(name: string): string | undefined } }) => {
  const header = c.req.header("authorization");
  return header?.startsWith("Bearer ") ? header.slice(7) : c.req.query("token");
};
const authenticated = createMiddleware<Env>(async (c, next) => {
  const who = whoIs(tokenOf(c));
  if ("error" in who) return c.json({ error: who.error }, 401);
  c.set("user", who.user);
  await next();
});
const ticket = createMiddleware<Env>(async (c, next) => {
  const found = desk.tickets.get(Number(c.req.param("id")));
  if (!found) return c.json({ error: "not found" }, 404);
  c.set("ticket", found);
  await next();
});
// The body as JSON, whatever its Content-Type says — as the original reads it, and its spec posts JSON with
// no header (a string body goes out as text/plain). validator("json") would not do: it reads a body only
// under a JSON Content-Type, and hands the handler {} otherwise. Each handler says what is wrong with the body.
async function bodyOf(c: { req: { json(): Promise<unknown> } }): Promise<Record<string, unknown>> {
  const value = await c.req.json().catch(() => null);
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export const api = new Hono<Env>()
  .use(async (c, next) => {
    const ms = Number(c.req.query("delay") || 0);
    if (ms) await sleep(ms);
    if (c.req.query("fail") === "1") return c.json({ error: "failed on purpose" }, 500);
    await next();
  })
  .post("/login", async (c) => {
    const { user, password } = await bodyOf(c);
    const session = login(user, password);
    return session ? c.json(session, 200) : c.json({ error: "invalid credentials" }, 401);
  })
  .post("/refresh", async (c) => {
    const session = refresh((await bodyOf(c)).refreshToken);
    return session ? c.json(session, 200) : c.json({ error: "revoked" }, 401);
  })
  .use(authenticated)
  // <wcs-sse>. The stream starts after the event the client names — Last-Event-ID (an EventSource's own
  // reconnection) or ?since= (the page's: the seq of its snapshot, or of the last event it saw) — and stays
  // open until the client goes away.
  .get("/events", (c) => {
    const lastEventId = c.req.header("last-event-id");
    const from = Number(lastEventId ?? c.req.query("since") ?? desk.seq);
    return streamSSE(c, async (stream) => {
      // Nothing is awaited between reading the log and joining the clients: no event falls in between.
      const client: StreamClient = { stream, user: c.get("user") };
      void stream.write("retry: 3000\n\n");      // writeSSE() always writes a data: line, which would be an event
      desk.streams.push({ at: now(), since: Number.isFinite(from) ? from : null, lastEventId: lastEventId ?? null });
      const first = desk.events.findIndex((event) => event.seq > from);
      if (first >= 0) for (let i = first; i < desk.events.length; i++) sendEvent(client, desk.events[i]!);
      streamClients.add(client);
      await new Promise<void>((gone) => stream.onAbort(gone));   // returning would close the stream
      streamClients.delete(client);
    });
  })
  .get("/tickets", (c) => {
    const status = c.req.query("status") ?? "open";
    const user = c.get("user");
    const list = [...desk.tickets.values()].filter((t) =>
      status === "open" ? t.status === "open" : status === "mine" ? t.status === "open" && t.claimedBy === user : t.status === "closed");
    return c.json({ seq: desk.seq, tickets: list.map(summary) });
  })
  .get("/stats/today", (c) => c.json(todayStats()))
  .get("/tickets/:id{[0-9]+}", ticket, (c) => {
    const t = c.get("ticket");
    return c.json({ ...summary(t), messages: t.messages });
  })
  .post("/tickets/:id{[0-9]+}/claim", ticket, (c) => {
    const t = c.get("ticket"), user = c.get("user");
    if (t.claimedBy && t.claimedBy !== user) return c.json({ error: "claimed", by: t.claimedBy }, 409);
    if (t.status !== "open") return c.json({ error: "closed" }, 409);
    if (t.claimedBy !== user) { t.claimedBy = user; emit("ticket-claimed", t); }
    return c.json(summary(t), 200);
  })
  .post("/tickets/:id{[0-9]+}/replies", ticket, async (c) => {
    const t = c.get("ticket");
    const { clientId, text: given } = await bodyOf(c);
    const key = typeof clientId === "string" && clientId ? clientId : null;
    const first = key ? desk.replies.get(key) : undefined;
    if (first) return c.json(first, 201);
    if (t.status !== "open") return c.json({ error: "closed" }, 409);
    const text = typeof given === "string" ? given.trim() : "";
    if (!text || text.length > 2000) return c.json({ errors: { text: text ? "Too long (2000 at most)." : "Write something." } }, 422);
    const reply = operatorReplies(t, c.get("user"), text);
    if (key) desk.replies.set(key, reply);
    return c.json(reply, 201);
  })
  .post("/tickets/:id{[0-9]+}/close", ticket, (c) => {
    const t = c.get("ticket");
    if (t.status === "open") closeTicket(t);
    return c.json(summary(t));
  })
  .all("*", (c) => c.json({ error: "not found" }, 404));
