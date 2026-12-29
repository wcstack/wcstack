/**
 * nativeProperties.ts — the properties a native element has, and the type a boolean / number one takes (issue #954).
 *
 * The runtime writes `<name>: path` to a native element as `el[name] = value`, whatever the name: `valeu:` on an
 * `<input>` makes a property nobody reads, and `disabled:` given a string is on for any text but the empty one,
 * `"false"` included. The table is generated from TypeScript's `lib.dom.d.ts` (scripts/emit-dom-properties.mjs). It is
 * for native elements only: a custom element declares its own members.
 *
 * A name the table lacks is reported only with a near one: a page may keep data of its own on an element
 * (`record: .` on a row), and a browser may have a property the table does not know yet. The state's diagnostics
 * add-on uses the same distances (`features/diagnostics.ts`, `nearProperty`).
 *
 * pure (no DOM, no vscode).
 */

import { DOM_INTERFACES, DOM_TAGS } from './generated/domProperties.generated.js';
import { nearest } from './suggestion.js';

export interface NativeProperties {
  /** Every member name of the element (methods and read-only properties too). */
  readonly names: ReadonlySet<string>;
  readonly booleans: ReadonlySet<string>;
  readonly numbers: ReadonlySet<string>;
}

/** The names a binding of a native element gives a meaning of its own (state's parser and dom/plan.ts). */
const BINDING_NAMES: ReadonlySet<string> = new Set(['text', 'html', 'radio', 'checkbox', 'class', 'style', 'attr']);

const tags: ReadonlyMap<string, string> = new Map(
  Object.entries(DOM_TAGS).map(([tag, interfaces]) => [tag.toLowerCase(), interfaces]),
);
const cache = new Map<string, NativeProperties>();

/** The properties of `<tag>`, or null for a custom element or a tag the table does not know. */
export function nativePropertiesOf(tag: string | undefined): NativeProperties | null {
  if (tag === undefined) return null;
  const key = tag.toLowerCase();
  const own = tags.get(key);
  if (own === undefined) return null;
  const known = cache.get(key);
  if (known !== undefined) return known;
  const names = new Set<string>();
  const booleans = new Set<string>();
  const numbers = new Set<string>();
  const seen = new Set<string>();
  const add = (list: string, ...to: Set<string>[]): void => {
    for (const name of list.split(' ')) if (name !== '') for (const set of to) set.add(name);
  };
  const visit = (name: string): void => {
    if (name === '' || seen.has(name)) return;
    seen.add(name);
    const [bases, b, n, rest] = DOM_INTERFACES[name];
    add(b, names, booleans);
    add(n, names, numbers);
    add(rest, names);
    bases.split(' ').forEach(visit);
  };
  own.split(' ').forEach(visit);
  const result = { names, booleans, numbers };
  cache.set(key, result);
  return result;
}

/**
 * The property `name` is a misspelling of on this element, or null: the name is the element's, one a binding gives a
 * meaning of its own, a dotted one, or near none. A name of four letters or fewer has to be one edit away — two edits
 * make most short words of another (`data` and `lang` are three apart, `row` and `rel` two).
 */
export function misspeltProperty(name: string, properties: NativeProperties): string | null {
  if (!/^[A-Za-z_$][\w$]*$/.test(name) || properties.names.has(name) || BINDING_NAMES.has(name)) return null;
  return nearest(name, [...properties.names], name.length <= 4 ? 1 : 2);
}

/** A type hint without null / undefined, which a property takes as "no value"; empty when nothing is left. */
function valueTypes(type: string): string[] {
  return type.split('|').filter((part) => part !== 'null' && part !== 'undefined');
}

/** Whether every value of the type is always on, or on for any text: a string or a list given to a boolean property. */
export function wrongForBoolean(type: string): boolean {
  const types = valueTypes(type);
  return types.length > 0 && types.every((part) => part === 'string' || part === 'array');
}

/** Whether every value of the type is text (or a list): given to a number property it is NaN or 0 unless it reads as a number. */
export const wrongForNumber = wrongForBoolean;

const DATA_TYPES: ReadonlySet<string> = new Set(['string', 'number', 'boolean', 'array']);

/**
 * Whether a value of this type is certainly no function. An object is not judged by the hint alone (a JSDoc `Function`
 * or class type may read as one): `literal` says that it is written as an object literal.
 */
export function notCallable(type: string, literal: boolean): boolean {
  const types = valueTypes(type);
  return types.length > 0 && types.every((part) => DATA_TYPES.has(part) || (part === 'object' && literal));
}
