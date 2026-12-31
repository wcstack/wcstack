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
/** What a session kept, as the state of today has it; undefined: it is not of the shape any more. */
export function kept(text, first, fits, name) {
  const v = filled(first, JSON.parse(text));
  if (fits(v)) return v;
  console.error(`<wcs-server-session>: what was kept at "${name}" is not as access.shape says any more: it starts anew`);
  return undefined;
}
