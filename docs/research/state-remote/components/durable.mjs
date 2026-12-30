// Research prototype: a file of the app where there is no disk: what is only read comes with the program, what is written is a row of the
// room's own database.
import { Component, declare, refused } from "./base.mjs";

export class StoredFile extends Component {
  static attributes = ["path", "type", "max", "readonly"];
  static wcBindable = declare(["value"], ["value"]);
  static stores = { value: "save" };
  static check({ path, type, max = "1048576", readonly }, { room, bundle }) {
    const no = (why) => { throw new Error(`<wcs-server-file path="${path}">: ${why}`); };
    if (!path) no("path=");
    if (path.includes("{room}") && !room) no("this app has no rooms");
    const kind = type ?? (path.endsWith(".json") ? "json" : "text");
    if (kind !== "json" && kind !== "text") no("type: json or text");
    if (!(+max > 0)) no("max is a number");
    if (readonly !== undefined && !bundle.has(path)) no("it is not in the program (build-worker.mjs)");
    return { path, max: +max, json: kind === "json", readonly: readonly !== undefined };
  }
  #o; #text; #sql;
  constructor(attrs, where) {
    super();
    const o = (this.#o = StoredFile.check(attrs, where));
    if (o.readonly) this.#text = where.bundle.get(o.path);
    else {
      this.#sql = where.sql.open();
      this.#sql.exec("CREATE TABLE IF NOT EXISTS file (path text PRIMARY KEY, text text NOT NULL)");
      this.#text = this.#sql.prepare("SELECT text FROM file WHERE path = ?").get(o.path)?.text ?? where.bundle.get(o.path);
    }
    void this.value;
  }
  get value() { return this.#text === undefined ? undefined : this.#o.json ? JSON.parse(this.#text) : this.#text; }
  save(v) {
    const { path, max, json, readonly } = this.#o, text = v === undefined ? undefined : json ? JSON.stringify(v) : v;
    if (text === this.#text || (json && text === JSON.stringify(this.value))) return;
    if (readonly) throw refused("read-only");
    if (text !== undefined && typeof text !== "string") throw refused("not a text");
    if (text !== undefined && new TextEncoder().encode(text).length > max) throw refused("too large");
    if (text === undefined) this.#sql.prepare("DELETE FROM file WHERE path = ?").run(path);
    else this.#sql.prepare("INSERT INTO file VALUES (?, ?) ON CONFLICT DO UPDATE SET text = excluded.text").run(path, text);
    this.#text = text;
  }
}
