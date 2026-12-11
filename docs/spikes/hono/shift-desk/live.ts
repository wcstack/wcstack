// The open connections: the event streams (<wcs-sse>, Hono's streamSSE) and the chats (<wcs-ws>, the runtime's
// upgradeWebSocket), and the two ways a test loses them — closed by the server, or left open with nothing
// written any more.
import type { SSEStreamingApi } from "hono/streaming";
import type { WSContext } from "hono/ws";
import { runtime } from "./runtime.ts";

export type StreamEvent = { seq: number; type: string; data: unknown };
export type StreamClient = { stream: SSEStreamingApi; user: string };
export type ChatClient = { ws: WSContext; ticket: number; user: string };

export const streamClients = new Set<StreamClient>();
export const chatClients = new Set<ChatClient>();
/** /api/test/blackhole: connections lost without a close. */
const dead = new Set<StreamClient | ChatClient>();

// ---------------------------------------------------------------- the stream
// writeSSE is not awaited: every call does the same work before it reaches the stream's writer, so the
// frames go out in the order of the calls (a burst keeps its ids ascending).
export function sendEvent(client: StreamClient, event: StreamEvent): void {
  if (dead.has(client)) return;
  void client.stream.writeSSE({ id: String(event.seq), event: event.type, data: JSON.stringify(event.data) });
}
export function broadcast(event: StreamEvent): void {
  for (const client of streamClients) sendEvent(client, event);
}

// ---------------------------------------------------------------- the chat
function chatSend(client: ChatClient, message: object): void {
  if (dead.has(client) || client.ws.readyState !== 1) return;
  client.ws.send(JSON.stringify(message));
}
export function toTicket(ticketId: number, message: object): void {
  for (const client of chatClients) if (client.ticket === ticketId) chatSend(client, message);
}

let pingTimer: ReturnType<typeof setInterval> | undefined;
/** The chat's application-level ping: what <wcs-ws stale-after> measures the silence against. */
export function startPing(ms: number): void {
  clearInterval(pingTimer);
  pingTimer = setInterval(() => { for (const client of chatClients) chatSend(client, { type: "ping" }); }, ms);
}

// ---------------------------------------------------------------- outages
// Closing as a crash does: no last chunk, no close frame. stream.close() and ws.close() are the polite endings,
// and so is Hono's stream.abort(): the client sees the response end cleanly. A response fails when its body stream
// fails, which the stream's writer can do — the same on every runtime, but through a field TypeScript calls
// private. A chat socket is the runtime's (runtime.ts).
export function cutStream(stream: SSEStreamingApi): void {
  const { writer } = stream as unknown as { writer: WritableStreamDefaultWriter };
  writer.abort(new Error("dropped by a test hook")).catch(() => {});
}
export function dropAll(): void {
  for (const client of streamClients) cutStream(client.stream);
  streamClients.clear();
  for (const client of chatClients) runtime().cutSocket(client.ws);
  chatClients.clear();
}
export function blackhole(): number {
  for (const client of streamClients) { dead.add(client); streamClients.delete(client); }
  for (const client of chatClients) { dead.add(client); chatClients.delete(client); }
  return dead.size;
}
export const forgetDead = (): void => dead.clear();
