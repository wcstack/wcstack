/** A request of `node:http` as the `Request` that `connect` and `visit` read: its address and its headers, no body. */
export function toRequest(req: { url?: string; headers: Record<string, string | string[] | undefined> }): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(name, String(value));
  // (`Host` is what the client says, and may be no name at all; an address that is not a path names another site)
  const path = req.url?.startsWith("/") ? req.url : "/";
  const at = `http://${headers.get("host") ?? "localhost"}`;
  return new Request(URL.canParse(at) ? new URL(at).origin + path : `http://localhost${path}`, { headers });
}
