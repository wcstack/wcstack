// Research prototype: the environment, the clock and the outside. Runs anywhere.
import { timingSafeEqual } from "node:crypto";
import { NotSaved, receiver } from "../dist/server.mjs";
import { Component, declare, NAME, sleep } from "./base.mjs";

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
  static check(attrs) { Schedule.next(attrs)(); }
  /** One clock for all rooms (app.mjs): its name, and how long until it is due. */
  static clock(attrs, bound) { return { key: `schedule ${attrs.every ?? attrs.at} ${JSON.stringify(bound)}`, next: Schedule.next(attrs) }; }
  static next({ every, at }) {
    const no = () => { throw new Error('<wcs-server-schedule>: every="60000" (ms) or at="03:00"'); };
    if ((every === undefined) === (at === undefined)) no();
    if (every !== undefined) return () => (+every >= 1 ? +every : no());
    const [h, m] = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(at)?.slice(1).map(Number) ?? no();
    // (a timer may be a millisecond early: that is this time, not the next)
    return () => { const now = new Date(), d = new Date(now); d.setHours(h, m, 0, 0); if (d - now < 1000) d.setDate(d.getDate() + 1); return d - now; };
  }
  #stop;
  constructor(attrs, { timer, bound } = {}) {
    super();
    const { key, next } = Schedule.clock(attrs, bound);
    // (done once what its handlers wrote is saved, or refused)
    const fire = () => { const waits = []; this.dispatchEvent(Object.assign(new CustomEvent("wcs-server:fired", { detail: { at: Date.now() } }), { waitUntil: (p) => waits.push(p) })); return Promise.allSettled(waits); };
    // (a host that sleeps wakes itself, and with rooms the clock is the app's: a room nobody is in has its turn, too)
    if (timer) return void timer(key, next, fire);
    const wait = () => { this.#stop = sleep(next(), () => { wait(); fire(); }); };
    wait();
  }
  close() { this.#stop?.(); }
}

/** `<wcs-server-webhook url token-env shape>`: `received` with the body, built by `receive.<shape>` of access.js. No token or no shape: it does not start. */
export class Webhook extends Component {
  static attributes = ["url", "token-env", "shape"];
  static wcBindable = declare(["received"]);
  static check({ url, "token-env": env, shape }, { room, access }) {
    const no = (why) => { throw new Error(`<wcs-server-webhook>: ${why}`); };
    if (room) no("not with rooms yet");
    if (!/^\/[\w/-]+$/.test(url ?? "") || url === "/wcs-state" || url === "/wcs-health") no("url= is an address of its own, like /hooks/orders");
    const token = process.env[env];
    if (!token) no(`the environment has no ${env}`);
    const of = new Map(Object.entries(access.receive ?? {})).get(shape);
    if (!of) no(`access.js has no receive.${shape}`);
    return { url, token, of };
  }
  constructor(attrs, where) {
    super();
    const { url, token, of } = Webhook.check(attrs, where), receive = receiver(of), { routes } = where;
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
        return say(e?.code === "constraint" ? 422 : 503);
      }
      return say(204);
    });
  }
}
