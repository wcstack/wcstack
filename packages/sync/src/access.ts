/**
 * Who comes in, and into which room. What must not be forgotten is required here, and a name that nobody would read stops the
 * start: a rule that is misspelled is no rule.
 */
import type { Access } from "@wcstack/state/hub";
import { ownBrowser } from "./single";

/** Whoever is signed in. The rules get it as it is; the pages see its `id` and `name`, or what `profile` gives. */
export interface User {
  id: string | number;
  [claim: string]: any;
}
export interface SignedIn {
  user: User;
  /** Until when (ms since 1970): the connection ends then. */
  expires?: number;
}
type Nobody = null | undefined | false;
export type Answer<T> = T | Promise<T>;

type Rules = Pick<Access, "shape" | "write" | "commands" | "profile">;
type RoomName = string | number;
/**
 * `room`: the state a person comes to: its name (letters, digits, `_`, `-`; 64 at most), or null for no entry. `{ name, user }`: with what
 * they are in this room (`{ ...user, role: "owner" }`), for the rules. `false`: there is one state, for all.
 */
interface Shared extends Rules {
  mode?: undefined;
  authenticate(req: Request): Answer<SignedIn | Nobody>;
  room: false | ((user: any, params: URLSearchParams) => Answer<RoomName | { name: RoomName; user: User } | Nobody>);
}
/** A state of one's own: for each browser, by a cookie, or for each user when `authenticate` is given. */
interface Single extends Rules {
  mode: "single";
  authenticate?(req: Request): Answer<SignedIn | Nobody>;
  /** How long the browser keeps its cookie; without it, until it is closed. */
  days?: number;
}
export type SyncAccess = Shared | Single;

/** Both kinds as the server asks them. */
export interface Gate {
  authenticate(req: Request): Answer<SignedIn | Nobody>;
  /** ... of a page: a browser that comes for the first time gets its cookie. */
  begin(req: Request): Answer<(SignedIn & { cookie?: string }) | Nobody>;
  room: Shared["room"];
}
const RULES = ["mode", "authenticate", "shape", "write", "commands", "profile"];

/** `secure`: whether the pages come over https. */
export function gateOf(access: SyncAccess, secure: () => boolean): Gate {
  const single = access.mode === "single";
  if (access.mode !== undefined && !single) throw new Error(`access: mode "${(access as any).mode}": there is only "single"`);
  for (const k of Object.keys(access))
    if (![...RULES, single ? "days" : "room"].includes(k)) throw new Error(`access: "${k}" is not read here`);
  if (typeof access.shape !== "function") throw new Error("access: shape is needed: what the shared paths can hold");
  if (single) {
    if (access.authenticate && access.days !== undefined)
      throw new Error("access: days is not read with authenticate: there is no cookie of ours");
    return ownBrowser(access.authenticate?.bind(access), access.days, secure());
  }
  if (typeof access.authenticate !== "function") throw new Error("access: authenticate is needed: who a request is from");
  if (access.room !== false && typeof access.room !== "function")
    throw new Error("access: room is needed: which state a user comes to, or false for one that all share");
  const authenticate = access.authenticate.bind(access);
  return { authenticate, begin: authenticate, room: access.room && access.room.bind(access) };
}
/** What `authenticate` answered, or null for nobody. Anything else is a mistake in it, and lets nobody in. */
export function known<T extends SignedIn>(s: T | Nobody): T | null {
  if (s === null || s === undefined || s === false) return null;
  const id = s.user?.id;
  if (typeof id !== "string" && typeof id !== "number")
    throw new Error("access: authenticate gives { user: { id, … }, expires? }, or null");
  if (s.expires !== undefined && typeof s.expires !== "number") throw new Error("access: expires is a number: ms since 1970");
  return s.expires !== undefined && !(s.expires > Date.now()) ? null : s;
}
