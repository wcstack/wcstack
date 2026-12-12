// The server's values for a page, written the way wcstack's islands guide passes them (docs/islands.md, "Passing the
// server's values"): a JSON data block, and a volume that mounts it on the page's root state —
//
//   <script type="application/json" id="wcs-seed-user">{"name":"Alice","roles":["admin","editor"]}</script>
//   <wcs-state mount="user" state="wcs-seed-user"></wcs-state>
//
// Hono has no helper for a JSON script (Django's json_script, Jinja's |tojson). Its html helper and JSX escape a value
// as HTML text, which a <script> does not decode — JSON.parse meets &quot; — and raw() lets a "</script>" in a value
// end the block. seedJson() writes < > & U+2028 U+2029 as \u escapes instead, as @wcstack/state writes its own SSR
// snapshot, and JSON.parse reads them back. What seedScript() and seedVolume() return is marked as HTML already, in the
// shape of Hono's HtmlEscapedString (a String with isEscaped: true; hono is not imported), so html`…` and JSX put it in
// as it is; a template literal reads it as a plain string.
//
// Write them before the root <wcs-state>: the volume reads its script when it starts, and a root bound before the volume
// has grafted reads undefined there. The root must not declare the mount's key: a root that has it refuses the volume.

/** Markup that Hono puts in as it is: its HtmlEscapedString, typed as Hono types it (a string; a String object at run time). */
export type Html = string & { isEscaped: true };

/** A page's values by mount path, each the data of a volume: `{ user: { name: "Alice" } }` is mounted at "user". */
export type Seeds = Record<string, object>;

const markup = (html: string): Html => Object.assign(new String(html), { isEscaped: true as const }) as unknown as Html;

const attribute = (value: string): string => value.replace(/[&"'<>]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The id of the data block that seedVolume() writes for a mount path. */
export const seedId = (mount: string): string => `wcs-seed-${mount}`;

// < > & and the two line separators (written with fromCharCode: in source, U+2028 and U+2029 end a line)
const UNSAFE = new RegExp(`[<>&${String.fromCharCode(0x2028, 0x2029)}]`, "g");

/** `value` as JSON that a <script type="application/json"> holds safely: an object, a volume's data. */
export function seedJson(value: object): string {
  const json = JSON.stringify(value);
  if (typeof json !== "string" || !json.startsWith("{")) throw new TypeError("a seed is an object: the data of a volume");
  return json.replace(UNSAFE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** `<script type="application/json" id="…">…</script>` */
export function seedScript(id: string, value: object): Html {
  if (!/^\S+$/.test(id)) throw new TypeError(`an id is one word: ${JSON.stringify(id)}`);
  return markup(`<script type="application/json" id="${attribute(id)}">${seedJson(value)}</script>`);
}

/** The data block, then the volume that mounts it at `mount`. */
export function seedVolume(mount: string, value: object, id: string = seedId(mount)): Html {
  // the volume refuses a mount path that is not static
  if (!/^[^\s*$#@]+$/.test(mount)) throw new TypeError(`a mount path is static (no *, $, #, @ or whitespace): ${JSON.stringify(mount)}`);
  return markup(`${seedScript(id, value)}\n<wcs-state mount="${attribute(mount)}" state="${attribute(id)}"></wcs-state>`);
}

/** seedVolume() for each mount path of `seeds`, in their order. */
export function seedVolumes(seeds: Seeds): Html {
  return markup(Object.entries(seeds).map(([mount, value]) => String(seedVolume(mount, value))).join("\n"));
}
