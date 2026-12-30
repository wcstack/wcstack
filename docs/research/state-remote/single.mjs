// Research prototype: `mode: "single"` of access.js: a state for each browser, or for each person when the app has its own `authenticate`.
// Nobody else is in it, so there is no room to name and no row that is another's. What comes in is as little trusted as ever.
import { createHash, randomBytes } from "node:crypto";

const KEYS = ["authenticate", "shape", "write", "commands", "receive", "profile"];
const ONE = ["mode", "days", "idle", "most"], MANY = ["connect", "rooms"];
const hash = (text) => createHash("sha256").update(text).digest("base64url");
const local = (req) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.get("host") ?? "");
// (`__Host-`: a cookie no other host of the domain can put here. A browser takes it over https only)
const nameOf = (req) => (local(req) ? "wcs_single" : "__Host-wcs_single");

/** The rules as serve.mjs asks them: `authenticate`, `connect`, and `begin` for a page: a browser that comes for the first time gets its cookie. */
export function readAccess(access) {
  const single = access.mode === "single";
  if (access.mode !== undefined && !single) throw new Error(`access: mode: "${access.mode}": only "single"`);
  // (a rule nobody reads is a rule that does not hold)
  for (const k of Object.keys(access)) if (![...KEYS, ...(single ? ONE : MANY)].includes(k)) throw new Error(`access: "${k}" is not read here`);
  if (!single) return access;
  const { days, idle = 1800, most = 10000 } = access;
  if (![days ?? 1, idle, most].every((n) => n > 0)) throw new Error("access: days, idle (seconds) and most are numbers");
  const own = access.authenticate;
  const keyIn = (req) => {
    const name = nameOf(req), got = (req.headers.get("cookie") ?? "").split(/;\s*/).filter((c) => c.startsWith(`${name}=`)).map((c) => c.slice(name.length + 1));
    return got.length === 1 && /^[\w-]{43}$/.test(got[0]) ? got[0] : null;
  };
  const userOf = (key) => ({ user: { id: hash(`browser:${key}`) } });
  const cookieOf = (req, key) => `${nameOf(req)}=${key}; Path=/; HttpOnly; SameSite=Lax${local(req) ? "" : "; Secure"}${days ? `; Max-Age=${Math.round(days * 86400)}` : ""}`;
  return {
    ...access, idle, most,
    connect: (user) => { if (user.id == null) throw new Error("access: authenticate gives a user with an id"); return hash(`${typeof user.id}:${user.id}`); },
    // The cookie is the key to the state, and stays between the browser and this function: what the page, the log and the disk have is made of it.
    authenticate: own ?? ((req) => { const key = keyIn(req); return key && userOf(key); }),
    // (a visit counts the days anew)
    begin: own ? null : (req) => { const key = keyIn(req) ?? randomBytes(32).toString("base64url"); return { ...userOf(key), cookie: cookieOf(req, key) }; },
  };
}
