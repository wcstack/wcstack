// Research prototype: the environment, the clock and the outside. Runs anywhere.
import { timingSafeEqual } from "node:crypto";
import { NotSaved, receiver } from "../dist/server.mjs";
import { Component, declare, NAME } from "./base.mjs";

/**
 * `<wcs-server-env name type default public>`: `value` is that one variable, read once. It is the server's own: bound to a path the pages
 * share, the server does not start, unless `public` says that it may be seen. A key or a password has no tag: a component takes its name (`token-env`).
 */
export class Env extends Component {
  static attributes = ["name", "type", "default", "public"];
  static wcBindable = declare(["value"]);
  static check(attrs, _where, bind) { bind(new Env(attrs))(); }
  #value;
  constructor({ name, type = "text", default: other, public: shown }) {
    super();
    if (!NAME.test(name ?? "")) throw new Error("<wcs-server-env>: name=");
    const text = process.env[name] ?? other;
    if (text === undefined) throw new Error(`<wcs-server-env>: the environment has no ${name}, and there is no default=`);
    // (the message names the variable, not what is in it)
    const no = () => { throw new Error(`<wcs-server-env>: ${name} is not a ${type}`); };
    this.#value = type === "text" ? text : type === "number" ? (text.trim() !== "" && Number.isFinite(+text) ? +text : no()) : type === "flag" ? ({ true: true, 1: true, false: false, 0: false, "": false }[text] ?? no()) : no();
    this.serverOnly = shown === undefined;
  }
  get value() { return this.#value; }
}

/** `<wcs-server-schedule every="ms">` / `at="HH:MM"` (the server's local time): `fired`. */
export class Schedule extends Component {
  static attributes = ["every", "at"];
  static wcBindable = declare(["fired"]);
  /** Several servers over one database would each do it. */
  static alone = "a webhook called by the cloud's scheduler";
  #timer; #next;
  constructor({ every, at }, { timer } = {}) {
    super();
    this.#next = () => {
      let ms = +every;
      if (at) { const [h, m] = at.split(":").map(Number), d = new Date(); d.setHours(h, m, 0, 0); if (d <= new Date()) d.setDate(d.getDate() + 1); ms = d - new Date(); }
      if (!(ms > 0)) throw new Error("<wcs-server-schedule>: every= or at=");
      return ms;
    };
    const fire = () => { this.tell("fired", { at: Date.now() }); };
    // (a host that sleeps wakes itself)
    if (timer) return void timer(`schedule ${every ?? at}`, this.#next, fire);
    const wait = () => { this.#timer = setTimeout(() => { wait(); fire(); }, this.#next()); };
    wait();
  }
  close() { clearTimeout(this.#timer); }
}

/** `<wcs-server-webhook url token-env shape>`: `received` with the body, built by `receive.<shape>` of access.js. No token or no shape: it does not start. */
export class Webhook extends Component {
  static attributes = ["url", "token-env", "shape"];
  static wcBindable = declare(["received"]);
  constructor({ url, "token-env": env, shape }, { routes, room, access }) {
    super();
    if (room) throw new Error("<wcs-server-webhook>: not with rooms yet");
    const token = process.env[env];
    if (!token) throw new Error(`<wcs-server-webhook>: the environment has no ${env}`);
    const of = new Map(Object.entries(access.receive ?? {})).get(shape);
    if (!of) throw new Error(`<wcs-server-webhook>: access.js has no receive.${shape}`);
    const receive = receiver(of);
    routes.set(url, async (req) => {
      const got = Buffer.from(req.headers.get("authorization") ?? ""), want = Buffer.from(`Bearer ${token}`), say = (status) => new Response(null, { status });
      if (req.method !== "POST") return say(405);
      if (got.length !== want.length || !timingSafeEqual(got, want)) return say(401);
      let text = "";
      const utf8 = new TextDecoder();
      for await (const c of req.body ?? []) if ((text += utf8.decode(c, { stream: true })).length > 65536) return say(413);
      let body;
      try { body = receive(text); } catch { return say(400); }
      // the sender hears whether it is kept, and sends again what is not
      const waits = [];
      this.dispatchEvent(Object.assign(new CustomEvent("wcs-server:received", { detail: { body } }), { waitUntil: (p) => waits.push(p) }));
      try { await Promise.all(waits); } catch (e) {
        if (!(e instanceof NotSaved)) console.error(e);
        return say(["constraint", "taken"].includes(e?.code) ? 422 : 503);
      }
      return say(204);
    });
  }
}
