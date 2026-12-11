// The support desk itself (memory): the server's clock, tickets, tokens, the event log, and the desk's own
// life — a ticket every now and then, customers who leave, carl who claims one. Nothing here knows Hono.
import { randomBytes } from "node:crypto";
import { broadcast, toTicket } from "./live.ts";
import type { StreamEvent } from "./live.ts";

type Priority = "urgent" | "high" | "normal" | "low";
export type Message = { id: string; from: string; text: string; at: number };
export type Ticket = {
  id: number; subject: string; customer: string; priority: Priority;
  createdAt: number; slaMinutes: number; claimedBy: string | null; status: "open" | "closed"; closedAt: number | null;
  messages: Message[]; autoCloseAt: number;
};

const USERS: Record<string, string> = { ana: "pw", ben: "pw", carl: "pw" };
const SLA: Record<Priority, number> = { urgent: 15, high: 60, normal: 240, low: 480 };
const PRIORITIES: Priority[] = ["low", "normal", "normal", "normal", "high", "high", "urgent"];
const SUBJECTS = ["Cannot log in", "Invoice is wrong", "App crashes on start", "Refund request",
  "Password reset mail never arrives", "Order stuck in transit", "Two charges on my card",
  "Export to CSV is empty", "Where is my parcel?", "Account locked", "Wrong size delivered",
  "Coupon not accepted", "Sync fails on Android", "Change delivery address", "Data missing after update"];
const CUSTOMERS = ["Mia Becker", "Noah Klein", "Emma Wolf", "Liam Braun", "Sofia Neumann", "Lukas Hoffmann",
  "Hana Sato", "Ken Ito", "Yui Tanaka", "Ola Nordmann", "Ines Duarte", "Tomás Silva"];
const EVENTS_CAP = 60000;

// ---------------------------------------------------------------- the server's clock
let offset = 0;                                  // server time = real time + offset
export const now = (): number => Date.now() + offset;
export function moveClock({ at, add }: { at?: number; add?: number }): void {
  if (at !== undefined) offset = at - Date.now();
  if (add !== undefined) offset += add;
}

// ---------------------------------------------------------------- data
export const settings = {
  tokenTtl: Number(process.env.TOKEN_TTL || 15 * 60 * 1000),
  tickMs: Number(process.env.TICK_MS ?? 20000),
  pingMs: Number(process.env.PING_MS || 20000),
};
export const desk = {
  tokens: new Map<string, { user: string; exp: number }>(),
  refreshTokens: new Map<string, { user: string; revoked: boolean }>(),
  tickets: new Map<number, Ticket>(),
  replies: new Map<string, { id: string; at: number }>(),     // by clientId: the first answer, given again
  events: [] as StreamEvent[],
  joins: [] as { ticket: number; user: string; at: number }[],
  streams: [] as { at: number; since: number | null; lastEventId: string | null }[],
  seq: 0,
  nextTicketId: 1,
  nextTicketAt: 0,
};

let rng: () => number = Math.random;
const rnd = (n: number) => Math.floor(rng() * n);
export const pick = <T>(list: T[]): T => list[rnd(list.length)]!;
function seeded(seed: number): () => number {   // a small deterministic generator: the same data after every reset
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function reset(at = Date.now()): void {
  offset = at - Date.now();
  rng = seeded(42);
  Object.assign(desk, {
    tokens: new Map(), refreshTokens: new Map(), tickets: new Map(), replies: new Map(),
    events: [], joins: [], streams: [], seq: 0, nextTicketId: 1,
  });
  for (let i = 0; i < 25; i++) createTicket(now() - (25 - i) * 4 * 60000, true);   // a morning's worth
  desk.nextTicketAt = now() + settings.tickMs;
}

export function summary(ticket: Ticket) {
  const { messages, autoCloseAt: _autoCloseAt, ...rest } = ticket;
  return { ...rest, lastMessageAt: messages.length ? messages[messages.length - 1]!.at : ticket.createdAt, messageCount: messages.length };
}
export function emit(type: string, ticket: Ticket): void {
  desk.seq += 1;
  const event: StreamEvent = { seq: desk.seq, type, data: summary(ticket) };
  desk.events.push(event);
  if (desk.events.length > EVENTS_CAP) desk.events.splice(0, desk.events.length - EVENTS_CAP);
  broadcast(event);
}
export function createTicket(at = now(), quiet = false): Ticket {
  const priority = pick(PRIORITIES);
  const id = desk.nextTicketId++;
  const ticket: Ticket = {
    id, subject: pick(SUBJECTS), customer: pick(CUSTOMERS), priority,
    createdAt: at, slaMinutes: SLA[priority], claimedBy: null, status: "open", closedAt: null,
    messages: [{ id: `m${id}-0`, from: "customer", text: "Hello, I need help: " + pick(SUBJECTS).toLowerCase() + ".", at }],
    autoCloseAt: at + (10 + rnd(80)) * 60000,    // the customer goes away unless an operator claims it
  };
  desk.tickets.set(id, ticket);
  if (!quiet) emit("ticket-created", ticket);
  return ticket;
}
export function closeTicket(ticket: Ticket, at = now()): void {
  ticket.status = "closed";
  ticket.closedAt = at;
  emit("ticket-closed", ticket);
}
// The server's own life: a ticket every tickMs of *server* time (catching up after a clock jump), tickets nobody
// claimed close themselves, and carl claims one now and then.
export function lifeTick(): void {
  const t0 = now();
  const { tickMs } = settings;
  let made = 0;
  while (tickMs > 0 && desk.nextTicketAt <= t0 && made < 4000) {
    createTicket(desk.nextTicketAt);
    desk.nextTicketAt += tickMs;
    made += 1;
  }
  if (tickMs > 0 && desk.nextTicketAt <= t0) desk.nextTicketAt = t0 + tickMs;
  for (const ticket of desk.tickets.values()) {
    if (ticket.status !== "open") continue;
    if (!ticket.claimedBy && ticket.autoCloseAt <= t0) closeTicket(ticket, ticket.autoCloseAt);
    else if (ticket.claimedBy === "carl" && ticket.autoCloseAt + 5 * 60000 <= t0) closeTicket(ticket, t0);
  }
  if (made && rng() < 0.25) {
    const free = [...desk.tickets.values()].filter((t) => t.status === "open" && !t.claimedBy);
    if (free.length) { const ticket = pick(free); ticket.claimedBy = "carl"; emit("ticket-claimed", ticket); }
  }
}

// ---------------------------------------------------------------- tokens
export function login(user: unknown, password: unknown) {
  if (typeof user !== "string" || !Object.hasOwn(USERS, user) || USERS[user] !== password) return null;
  const refreshToken = randomBytes(12).toString("hex");
  desk.refreshTokens.set(refreshToken, { user, revoked: false });
  return { ...issueToken(user), refreshToken };
}
export function refresh(refreshToken: unknown) {
  const record = typeof refreshToken === "string" ? desk.refreshTokens.get(refreshToken) : undefined;
  return !record || record.revoked ? null : issueToken(record.user);
}
function issueToken(user: string) {
  const token = randomBytes(12).toString("hex");
  const exp = now() + settings.tokenTtl;
  desk.tokens.set(token, { user, exp });
  return { token, expiresAt: exp };
}
export function whoIs(token: string | undefined): { user: string } | { error: "missing" | "invalid" | "expired" } {
  if (!token) return { error: "missing" };
  const record = desk.tokens.get(token);
  if (!record) return { error: "invalid" };
  if (record.exp <= now()) return { error: "expired" };
  return { user: record.user };
}

// ---------------------------------------------------------------- today
function localDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function todayStats() {
  const t0 = now();
  const day = localDate(t0);
  let opened = 0, closed = 0, breached = 0;
  for (const ticket of desk.tickets.values()) {
    if (localDate(ticket.createdAt) === day) opened += 1;
    if (ticket.closedAt && localDate(ticket.closedAt) === day) closed += 1;
    const deadline = ticket.createdAt + ticket.slaMinutes * 60000;
    if (deadline <= t0 && localDate(deadline) === day && (ticket.closedAt ?? Infinity) > deadline) breached += 1;
  }
  return { date: day, opened, closed, breached };
}

// ---------------------------------------------------------------- the conversation
export function customerSays(ticket: Ticket, text: string, wait = 2500 + rnd(3500)): void {
  const live = () => ticket.status === "open" && desk.tickets.get(ticket.id) === ticket;    // not closed, and not from before a reset
  setTimeout(() => {
    if (!live()) return;
    toTicket(ticket.id, { type: "typing", from: "customer" });
    setTimeout(() => {
      if (!live()) return;
      const message: Message = { id: `m${ticket.id}-${ticket.messages.length}`, from: "customer", text, at: now() };
      ticket.messages.push(message);
      toTicket(ticket.id, { type: "message", ...message });
      emit("ticket-updated", ticket);
    }, 1500);
  }, wait);
}
export function operatorReplies(ticket: Ticket, user: string, text: string): { id: string; at: number } {
  const message: Message = { id: `m${ticket.id}-${ticket.messages.length}`, from: user, text, at: now() };
  ticket.messages.push(message);
  toTicket(ticket.id, { type: "message", ...message });
  emit("ticket-updated", ticket);
  customerSays(ticket, pick(["Thank you!", "That did not work.", "OK, trying that now.", "Can you check again?", "Great, it works."]));
  return { id: message.id, at: message.at };
}
/** n queue events at once (a test hook). */
export function burst(n: number): void {
  for (let i = 0; i < n; i++) {
    const open = [...desk.tickets.values()].filter((t) => t.status === "open");
    if (i % 5 === 0 || !open.length) createTicket(); else emit("ticket-updated", pick(open));
  }
}
/** Sometimes the customer types first. */
export function customerMayTypeFirst(ticketId: number): void {
  const ticket = desk.tickets.get(ticketId);
  if (ticket && rng() < 0.15) customerSays(ticket, pick(["Any news?", "Hello?", "I tried again, still broken.", "Thanks for looking."]), 0);
}
