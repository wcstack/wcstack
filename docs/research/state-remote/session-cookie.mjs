// Research prototype: a signed session cookie (HMAC). A real app uses its own sign-in; only `authenticate(req)` matters here.
import { createHmac, timingSafeEqual } from "node:crypto";
const mac = (text) => createHmac("sha256", process.env.SESSION_KEY ?? (() => { throw new Error("the environment has no SESSION_KEY"); })()).update(text).digest();
/** `user` ({ id, name, … }) signed in until `expires` (ms). */
export const cookieFor = (user, expires) => { const body = Buffer.from(JSON.stringify({ user, expires })).toString("base64url"); return `wcs_session=${body}.${mac(body).toString("base64url")}`; };
export function fromCookie(req) {
  const [body, sign] = (/(?:^|;\s*)wcs_session=([\w-]+\.[\w-]+)/.exec(req.headers.get("cookie") ?? "")?.[1] ?? "").split(".");
  if (!sign) return null;
  const got = Buffer.from(sign, "base64url"), want = mac(body);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  const s = JSON.parse(Buffer.from(body, "base64url"));
  return s.expires > Date.now() ? s : null;
}
