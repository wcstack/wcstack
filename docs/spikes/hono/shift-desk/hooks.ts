// Test hooks, mounted at /api/test (used by wcstack's e2e/tests/shift-desk.spec.ts; never 502, no token):
//   POST /reset?at=<ms>       fresh data, as if the server started at that server time (tokens, joins, counters too)
//   POST /time?at=|add=<ms>   move the server's clock (tickets created and closed meanwhile catch up)
//   POST /tick?ms=            the interval between new tickets (0: none)      POST /ping?ms=   the chat's ping
//   POST /drop                close every stream and socket                   POST /restart?ms=   502 for that long
//   POST /blackhole           stop writing to every open stream and socket without closing them (a connection that
//                             died silently: a laptop's sleep, a NAT, a proxy)
//   POST /token-ttl?ms=  /expire (every access token now)  /revoke (every refresh token so far)
//   POST /burst?n=            n queue events at once                          POST /customer?ticket=&text=
//   GET  /state               the server's view: now, seq, open ids, today, the stream and chat connections, joins
//   GET  /ticket?id=          a ticket with its messages
import { Hono } from "hono";
import { burst, customerSays, desk, lifeTick, moveClock, now, reset, settings, summary, todayStats } from "./desk.ts";
import { blackhole, chatClients, dropAll, forgetDead, startPing, streamClients } from "./live.ts";

/** /restart: every answer is a 502 until then. */
export const outage = { downUntil: 0 };

function hook(name: string, q: (key: string) => string | undefined): object | null {
  switch (name) {
    case "reset":
      reset(q("at") ? Number(q("at")) : Date.now()); dropAll(); forgetDead(); outage.downUntil = 0;
      lifeTick();      // the seeded tickets whose customer already left close now, not half a second into a test
      return { now: now() };
    case "time":
      moveClock({ at: q("at") === undefined ? undefined : Number(q("at")), add: q("add") === undefined ? undefined : Number(q("add")) });
      lifeTick();
      return { now: now() };
    case "tick": settings.tickMs = Number(q("ms") ?? 20000); desk.nextTicketAt = now() + settings.tickMs; return { tickMs: settings.tickMs };
    case "ping": settings.pingMs = Number(q("ms") ?? 20000); startPing(settings.pingMs); return { pingMs: settings.pingMs };
    case "drop": dropAll(); return { dropped: true };
    case "restart": outage.downUntil = Date.now() + Number(q("ms") ?? 5000); dropAll(); return { downUntil: outage.downUntil };
    case "blackhole": return { dead: blackhole() };
    case "token-ttl": settings.tokenTtl = Number(q("ms") ?? 900000); return { tokenTtl: settings.tokenTtl };
    case "expire": for (const record of desk.tokens.values()) record.exp = Math.min(record.exp, now()); return { expired: desk.tokens.size };
    case "revoke": for (const record of desk.refreshTokens.values()) record.revoked = true; return { revoked: desk.refreshTokens.size };
    case "burst": burst(Number(q("n") ?? 100)); return { seq: desk.seq };
    case "customer": {
      const ticket = desk.tickets.get(Number(q("ticket")));
      if (!ticket) return null;
      customerSays(ticket, q("text") ?? "A message from the customer.", Number(q("delay") ?? 0));
      return { ok: true };
    }
    default: return null;
  }
}

export const hooks = new Hono()
  .get("/state", (c) => {
    const open = [...desk.tickets.values()].filter((t) => t.status === "open");
    return c.json({
      now: now(), seq: desk.seq, open: open.length, openIds: open.map((t) => t.id), today: todayStats(),
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      connections: { streams: streamClients.size, chats: [...chatClients].map((client) => client.ticket) },
      streams: desk.streams, joins: desk.joins,
      tickets: Object.fromEntries([...desk.tickets.values()].map((t) => [t.id, { claimedBy: t.claimedBy, status: t.status, messages: t.messages.length }])),
    });
  })
  .get("/ticket", (c) => {
    const ticket = desk.tickets.get(Number(c.req.query("id")));
    return ticket ? c.json({ ...summary(ticket), messages: ticket.messages }) : c.json({ error: "not found" }, 404);
  })
  .post("/*", (c) => {
    const out = hook(c.req.path.split("/api/test/")[1] ?? "", (key) => c.req.query(key));
    return out ? c.json(out) : c.json({ error: "no such hook" }, 404);
  });
