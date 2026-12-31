/**
 * `mode: "single"`: nobody else is in the state, so there is no room to name and no row that is another's. What comes in is as
 * little trusted as ever.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Gate, SignedIn, User } from "./access";

const hash = (text: string): string => createHash("sha256").update(text).digest("base64url");
/** The cookie is the key to the state, and stays between the browser and these two: the page, the log and the store have what is made of it. */
function keyIn(req: Request, name: string): string | null {
  const start = `${name}=`;
  const got = (req.headers.get("cookie") ?? "").split(/;\s*/).filter((c) => c.startsWith(start));
  return got.length === 1 && /^[\w-]{43}$/.test(got[0].slice(start.length)) ? got[0].slice(start.length) : null;
}
const userOf = (key: string): SignedIn => ({ user: { id: hash(`browser:${key}`) } });

export function ownBrowser(own: Gate["authenticate"] | undefined, days: number | undefined, secure: boolean): Gate {
  // (`__Host-`: no other host of the domain can put one here. A browser takes it over https only. What a request says of its host
  // decides nothing: a proxy may have written it)
  const name = secure ? "__Host-wcs_single" : "wcs_single";
  if (days !== undefined && !(days > 0)) throw new Error("access: days is a number of days");
  const age = days === undefined ? "" : `; Max-Age=${Math.round(days * 86400)}`;
  const authenticate: Gate["authenticate"] =
    own ??
    ((req) => {
      const key = keyIn(req, name);
      return key === null ? null : userOf(key);
    });
  return {
    authenticate,
    // (a visit counts the days anew)
    begin:
      own ??
      ((req) => {
        const key = keyIn(req, name) ?? randomBytes(32).toString("base64url");
        return { ...userOf(key), cookie: `${name}=${key}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}${age}` };
      }),
    room: (user: User) => hash(`${typeof user.id}:${user.id}`),
  };
}
