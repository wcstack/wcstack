// Research prototype: what every server component is made of. Runs anywhere: nothing here asks for Node.js.
export const declare = (properties, inputs = []) => ({ protocol: "wc-bindable", version: 1, properties: properties.map((name) => ({ name, event: `wcs-server:${name}` })), inputs: inputs.map((name) => ({ name })) });
export class Component extends EventTarget { tell(name, detail) { this.dispatchEvent(new CustomEvent(`wcs-server:${name}`, { detail })); } }
export const NAME = /^[A-Za-z_]\w*$/;
export const refused = (reason, message = reason) => Object.assign(new Error(message), { reason });
/** `v` with what `first` has and it has not (a state file that got a field since). A list is as it was. */
export const filled = (first, v) => {
  if ([first, v].some((x) => x === null || typeof x !== "object" || Array.isArray(x))) return v === undefined ? first : v;
  return Object.fromEntries([...new Set([...Object.keys(first), ...Object.keys(v)])].map((k) => [k, Object.hasOwn(v, k) ? filled(first[k], v[k]) : first[k]]));
};

/** Whether a database keeps these as they are: a NUL ends a text in one of them, and half a character is no text to another. (What a page sends is looked at before; this is for the server's own.) */
export const textual = (row, names) => names.every((n) => typeof row[n] !== "string" || (!row[n].includes("\0") && row[n].isWellFormed()));
/** `columns=`: a name, a type, and what SQL says of it. */
export const columnsOf = (text) => text.split(/,(?![^(]*\))/).map((c) => { const [name, type, ...rest] = c.trim().split(/\s+/); return { name, type, rest: rest.join(" "), bool: type === "boolean" }; });
/** `index="name; kind, name"`. */
export const indexesOf = (text) => text.split(";").filter((x) => x.trim()).map((x) => x.split(",").map((n) => n.trim()));
/** `fn` once, `ms` from now, however long that is (a timer of its own is at once when it is more than 24 days). Gives what stops it. */
export function sleep(ms, fn) {
  let timer;
  const wait = (left) => { timer = setTimeout(() => (left > 2 ** 31 - 1 ? wait(left - (2 ** 31 - 1)) : fn()), Math.min(left, 2 ** 31 - 1)); };
  wait(ms);
  return () => clearTimeout(timer);
}
/**
 * The columns a table that is there already still needs. What it has is never changed, nor thrown away: where that would be needed the server
 * does not start. `has`: `{ name, type, must }` of each it has (`must`: a new row has to give it a value); `ours`: of it, those that are not in `columns=`.
 * `some()`: whether there are rows (asked of a new column without a value only); `empty(name)`: whether the pages may see a row without it.
 */
export function missing(no, has, cols, ours, some, empty = () => true) {
  const by = new Map(has.map((h) => [h.name, h])), kind = (t) => { t = t.toLowerCase(); return /int/.test(t) ? "integer" : /char|clob|text/.test(t) ? "text" : /real|floa|doub/.test(t) ? "real" : t; };
  for (const { name, type } of cols) { const h = by.get(name); if (h && kind(h.type) !== kind(type)) no(`its column "${name}" is ${h.type}, and columns= says ${type}: give the new one another name, and copy what is in it`); }
  for (const h of has) if (h.must && !ours.includes(h.name) && !cols.some((c) => c.name === h.name)) no(`its column "${h.name}" is not in columns=, and no row can be without it: drop it, or let it be empty`);
  const fresh = cols.filter((c) => !by.has(c.name)), bare = fresh.find((c) => !c.bool && !/\bdefault\b/i.test(c.rest) && !empty(c.name));
  if (bare && some()) no(`"${bare.name}" is new, and the rows there are have none: "${bare.name} ${bare.type} DEFAULT …", or t.maybe(…) in access.js`);
  return fresh;
}
/** What a session kept, as the state of today has it; undefined: it is not of the shape any more. */
export function kept(text, first, fits, name) {
  const v = filled(first, JSON.parse(text));
  if (fits(v)) return v;
  console.error(`<wcs-server-session>: what was kept at "${name}" is not as access.shape says any more: it starts anew`);
  return undefined;
}
