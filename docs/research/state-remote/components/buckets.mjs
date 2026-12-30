// Research prototype: object storage by its own HTTP interface: Amazon S3 (and what speaks like it), Google Cloud Storage, Azure Blob
// Storage, and R2 as a binding. Who asks is the server's own identity where the cloud gives it one, so no key has to be kept anywhere.
import { createHash, createHmac } from "node:crypto";
import { NAME } from "./base.mjs";

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), env = (n) => process.env[n];
const part = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`), path = (key) => key.split("/").map(part).join("/");
/** What nobody should ever see as a page, even where a bucket was made public by mistake. */
const PLAIN = "application/octet-stream";
/** A key or a token that ends: asked for again some minutes before. */
function renewed(ask) {
  let now = null, coming = null;
  return async () => {
    if (now && now.ends - Date.now() > 120_000) return now;
    coming ??= ask().then((v) => (now = v)).finally(() => { coming = null; });
    // (while the old one still holds, a service that does not answer is no trouble)
    try { return await coming; } catch (e) { if (now && now.ends > Date.now()) return now; throw e; }
  };
}
async function answer(what, url, init, timeout) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(new Error("no answer")), timeout);
  // (the time is for the answer to begin: what is read may take longer. An address may have a secret in it: it is in no message)
  try { return await fetch(url, { ...init, signal: stop.signal, redirect: "error" }); } catch (e) { throw new Error(`${what}: ${e.cause?.code ?? e.cause?.message ?? e.message}`.replaceAll(String(url), "…")); } finally { clearTimeout(timer); }
}
async function identity(what, url, headers) {
  const r = await answer(what, url, { headers }, 5000);
  if (!r.ok) throw new Error(`${what}: ${r.status}`);
  return r.json();
}
/** `call(method, key, body)` → what to send; again when the storage says that it is busy, or nothing at all. */
function store(kind, call) {
  const ask = async (method, key, body, fine) => {
    for (let n = 0; ; n++) {
      let r, why;
      try {
        const { url, headers } = await call(method, key, body);
        r = await answer(kind, url, { method: method === "PUT" && kind === "Cloud Storage" ? "POST" : method, headers, ...(body ? { body } : {}) }, 20_000);
        if (r.ok || fine?.includes(r.status)) return r;
        why = new Error(`${kind}: ${method} ${r.status}${/<Code>([\w.]+)<\/Code>/.exec((await r.text()).slice(0, 2000))?.[1].replace(/^/, " ") ?? ""}`);
      } catch (e) { why = e; }
      if (n === 2 || (r && r.status < 500 && r.status !== 429 && r.status !== 408)) throw why;
      await wait(200 * 3 ** n * (0.5 + Math.random()));
    }
  };
  return {
    async put(key, body) { await (await ask("PUT", key, body)).arrayBuffer(); },
    /** `{ size, body }`, or null. */
    async get(key) { const r = await ask("GET", key, undefined, [404]); if (r.status === 404) { await r.body?.cancel(); return null; } return { size: +(r.headers.get("content-length") ?? NaN), body: r.body }; },
    async del(key) { await (await ask("DELETE", key, undefined, [404])).body?.cancel(); },
  };
}
const hash = (v) => createHash("sha256").update(v).digest("hex"), sign = (key, v) => createHmac("sha256", key).update(v).digest();

/** `s3://bucket/prefix?region=…&endpoint=https://…` (R2, MinIO and others have an endpoint). */
function s3(at, no) {
  const bucket = at.hostname, region = at.searchParams.get("region") ?? env("AWS_REGION") ?? env("AWS_DEFAULT_REGION"), other = at.searchParams.get("endpoint");
  if (!region) no("region= (or AWS_REGION)");
  // (a name with a dot has no certificate of its own)
  const base = other ? `${secure(other, no).origin}/${bucket}` : bucket.includes(".") ? `https://s3.${region}.amazonaws.com/${bucket}` : `https://${bucket}.s3.${region}.amazonaws.com`;
  const keys = renewed(async () => {
    if (env("AWS_ACCESS_KEY_ID")) return { id: env("AWS_ACCESS_KEY_ID"), secret: env("AWS_SECRET_ACCESS_KEY"), token: env("AWS_SESSION_TOKEN"), ends: Infinity };
    // the role of the task (ECS), or of what else has such a service on this computer
    const near = env("AWS_CONTAINER_CREDENTIALS_RELATIVE_URI"), full = env("AWS_CONTAINER_CREDENTIALS_FULL_URI"), pass = env("AWS_CONTAINER_AUTHORIZATION_TOKEN");
    if (!near && !full) throw new Error("S3: no AWS_ACCESS_KEY_ID, and no role of an ECS task");
    const k = await identity("the task's role", near ? new URL(near, "http://169.254.170.2") : secure(full, no), pass ? { authorization: pass } : {});
    return { id: k.AccessKeyId, secret: k.SecretAccessKey, token: k.Token, ends: Date.parse(k.Expiration) };
  });
  return store("S3", async (method, key, body) => {
    const k = await keys(), url = new URL(`${base}/${path(key)}`), time = new Date().toISOString().replace(/[-:]|\.\d+/g, ""), day = time.slice(0, 8), sum = hash(body ?? "");
    const headers = { host: url.host, "x-amz-content-sha256": sum, "x-amz-date": time, ...(k.token ? { "x-amz-security-token": k.token } : {}), ...(body ? { "content-type": PLAIN } : {}) };
    const names = Object.keys(headers).sort(), scope = `${day}/${region}/s3/aws4_request`;
    const text = [method, url.pathname, "", ...names.map((n) => `${n}:${headers[n]}`), "", names.join(";"), sum].join("\n");
    const mac = sign(["s3", "aws4_request"].reduce(sign, sign(sign(`AWS4${k.secret}`, day), region)), `AWS4-HMAC-SHA256\n${time}\n${scope}\n${hash(text)}`).toString("hex");
    delete headers.host;
    return { url, headers: { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${k.id}/${scope}, SignedHeaders=${names.join(";")}, Signature=${mac}` } };
  });
}
/** `gs://bucket/prefix`, as the service account of Cloud Run. */
function gcs(at, no) {
  const host = env("STORAGE_EMULATOR_HOST"), base = host ? secure(host.includes("://") ? host : `http://${host}`, no).origin : "https://storage.googleapis.com", bucket = part(at.hostname);
  const token = renewed(async () => { const t = await identity("the service account", `http://${env("GCE_METADATA_HOST") ?? "metadata.google.internal"}/computeMetadata/v1/instance/service-accounts/default/token`, { "metadata-flavor": "Google" }); return { is: t.access_token, ends: Date.now() + t.expires_in * 1000 }; });
  return store("Cloud Storage", async (method, key, body) => ({
    url: body ? `${base}/upload/storage/v1/b/${bucket}/o?uploadType=media&name=${part(key)}` : `${base}/storage/v1/b/${bucket}/o/${part(key)}${method === "GET" ? "?alt=media" : ""}`,
    // (as it is: not unpacked on the way)
    headers: { authorization: `Bearer ${(await token()).is}`, "accept-encoding": "gzip", ...(body ? { "content-type": PLAIN } : {}) },
  }));
}
/** `https://account.blob.core.windows.net/container/prefix`, as the app's managed identity (AZURE_CLIENT_ID: which one); or with a SAS in the address. */
function azure(at) {
  const [container, base] = [at.container, at.origin], sas = at.search;
  const token = renewed(async () => {
    if (!env("IDENTITY_ENDPOINT")) throw new Error("Blob Storage: this app has no managed identity");
    const u = new URL(env("IDENTITY_ENDPOINT"));
    for (const [k, v] of [["resource", "https://storage.azure.com/"], ["api-version", "2019-08-01"], ...(env("AZURE_CLIENT_ID") ? [["client_id", env("AZURE_CLIENT_ID")]] : [])]) u.searchParams.set(k, v);
    const t = await identity("the managed identity", u, { "x-identity-header": env("IDENTITY_HEADER") ?? "" });
    return { is: t.access_token, ends: /^\d+$/.test(t.expires_on) ? t.expires_on * 1000 : Date.parse(t.expires_on) };
  });
  return store("Blob Storage", async (_method, key, body) => ({
    url: `${base}${container}/${path(key)}${sas}`,
    headers: { "x-ms-version": "2023-11-03", ...(sas ? {} : { authorization: `Bearer ${(await token()).is}` }), ...(body ? { "x-ms-blob-type": "BlockBlob", "content-type": PLAIN } : {}) },
  }));
}
const r2 = (b) => ({ async put(key, body) { await b.put(key, body, { httpMetadata: { contentType: PLAIN } }); }, get: (key) => b.get(key), del: (key) => b.delete(key) });

/** (a key or a token goes there: not in the clear, unless it is this very computer) */
function secure(text, no) {
  let u;
  try { u = new URL(text); } catch { return no("is not an address"); }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname))) no("https:// only");
  return u;
}
/**
 * The bucket that the variable `name` says: an address, or on Cloudflare a binding. `{ put(key, body), get(key), del(key) }`. What it says
 * is never repeated in a message: there may be a key in it.
 */
export function bucketOf(tag, name, bindings) {
  const no = (why) => { throw new Error(`<${tag}>: ${name}: ${why}`); };
  if (!name || !NAME.test(name)) throw new Error(`<${tag}>: bucket-env= names the variable that has the bucket's address`);
  const bound = bindings?.[name], text = typeof bound === "object" ? null : bound ?? process.env[name];
  if (text === undefined || text === "") no("the environment has none");
  if (text === null) return { ...r2(bound), prefix: "" };
  let at;
  try { at = new URL(text); } catch { no("s3://bucket, gs://bucket or https://account.blob.core.windows.net/container"); }
  const clean = (p) => { const x = decodeURIComponent(p).replace(/^\/+|\/+$/g, ""); if (!/^[\w./-]*$/.test(x) || x.split("/").includes("..")) no("a prefix of letters, digits, . _ - and /"); return x ? `${x}/` : ""; };
  if (at.protocol === "s3:" || at.protocol === "gs:") { if (!at.hostname) no("without a bucket"); return { ...(at.protocol === "s3:" ? s3 : gcs)(at, no), prefix: clean(at.pathname) }; }
  secure(text, no);
  // (the emulator has the account in the path)
  const names = at.pathname.split("/").filter(Boolean), own = at.protocol === "http:" ? 2 : 1;
  if (names.length < own || (own === 1 && !/\.blob\.(core|storage)\./.test(at.hostname))) no("s3://bucket, gs://bucket or https://account.blob.core.windows.net/container");
  return { ...azure({ origin: at.origin, search: at.search, container: `/${names.slice(0, own).join("/")}` }), prefix: clean(names.slice(own).join("/")) };
}
