// Research prototype: a signed session cookie (HMAC). A real app uses its own sign-in; only `authenticate(req)` matters here.
import { createHmac, timingSafeEqual } from "node:crypto";
/** (an empty or a short one is a key anybody finds) */
const key = () => { const k = process.env.SESSION_KEY ?? ""; if (k.length < 32) throw new Error("SESSION_KEY: 32 characters at least, made by chance (openssl rand -base64 32)"); return k; };
const mac = (text) => createHmac("sha256", key()).update(text).digest();
/** `user` ({ id, name, … }) signed in until `expires` (ms). */
export const cookieFor = (user, expires) => { const body = Buffer.from(JSON.stringify({ user, expires })).toString("base64url"); return `wcs_session=${body}.${mac(body).toString("base64url")}`; };
export function fromCookie(req) {
  key();
  const [body, sign] = (/(?:^|;\s*)wcs_session=([\w-]+\.[\w-]+)/.exec(req.headers.get("cookie") ?? "")?.[1] ?? "").split(".");
  if (!sign) return null;
  const got = Buffer.from(sign, "base64url"), want = mac(body);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  const s = JSON.parse(Buffer.from(body, "base64url"));
  return s.expires > Date.now() ? s : null;
}
