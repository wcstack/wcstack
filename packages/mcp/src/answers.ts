/**
 * How the server writes down a state, and what changed in one. An agent reads every character of an
 * answer, and pays for it: a page's hundred keys, each with its "key", "kind", "type" and "value", were
 * two thirds of what a trial read. Here a name stands before its value and nothing is said twice.
 */
import type { StateChange, StateKey } from "./host.js";
import { placeOf } from "./json.js";

/** A state, by what its keys are. A part that would be empty is left out. */
export interface StateAnswer {
  /** Data and lists, with the value each has now. */
  readonly data?: Readonly<Record<string, unknown>>;
  /** Getters, with the value each has now. */
  readonly getters?: Readonly<Record<string, unknown>>;
  /** Getters with a value per row (`"items.*.subtotal"`): `state_read` gives one, with its indexes. */
  readonly rowGetters?: readonly string[];
  /** The getters that can be written. */
  readonly settable?: readonly string[];
  /** Methods, as their heads are written. */
  readonly methods?: readonly string[];
  /** What a value is that is too long to show, or `undefined`: `"array(12)"`, `"getter, undefined"`. */
  readonly notShown?: Readonly<Record<string, string>>;
  /** What a getter threw. */
  readonly errors?: Readonly<Record<string, string>>;
}

/** The same of a page opened again: only what is not as an earlier answer gave it. */
export interface StateAnswerSince extends StateAnswer {
  /** The keys there are no more. */
  readonly gone?: readonly string[];
  /** Says how many keys are left out, and where they are. */
  readonly asBefore: string;
}

/** What changed in a state, by path; a row's path with its indexes: `"todos.*.done [1]"`. */
export interface ChangesAnswer {
  /** Paths something wrote, with the value each has now. */
  readonly written?: Readonly<Record<string, unknown>>;
  /** Keys whose value is not what it was, though nothing wrote them. */
  readonly unwritten?: Readonly<Record<string, unknown>>;
  /** What a value is that is too long to show, or `undefined`: `"array(12)"`, `"unwritten, array(12)"`. */
  readonly notShown?: Readonly<Record<string, string>>;
  readonly errors?: Readonly<Record<string, string>>;
}

type Entries = (readonly [string, unknown])[];

/** The parts that hold something. */
function partsOf(parts: Readonly<Record<string, Entries | readonly string[]>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(parts)
    .filter(([, part]) => part.length > 0)
    .map(([name, part]) => [name, Array.isArray(part[0]) ? Object.fromEntries(part as Entries) : part]));
}

export function stateAnswer(keys: readonly StateKey[]): StateAnswer {
  const data: Entries = [];
  const getters: Entries = [];
  const rowGetters: string[] = [];
  const settable: string[] = [];
  const methods: string[] = [];
  const notShown: Entries = [];
  const errors: Entries = [];
  for (const { key, kind, type, value, error, signature, settable: canSet } of keys) {
    const isGetter = kind === "getter";
    if (canSet === true) settable.push(key);
    if (kind === "method") methods.push(signature ?? `${key}()`);
    else if (error !== undefined) errors.push([key, error]);
    else if (type === undefined) rowGetters.push(key);
    else if (value === undefined) notShown.push([key, isGetter ? `getter, ${type}` : type]);
    else (isGetter ? getters : data).push([key, value]);
  }
  return partsOf({ data, getters, rowGetters, settable, methods, notShown, errors });
}

/**
 * What differs from `before`, the keys an earlier answer gave — or the whole state, when that is no
 * longer. (A value too long to show was not given then either: one that is another now is in "notShown".)
 */
export function stateAnswerSince(before: readonly StateKey[], keys: readonly StateKey[]): StateAnswer | StateAnswerSince {
  const was = new Map(before.map((key) => [key.key, JSON.stringify(key)]));
  const differs = keys.filter((key) => was.get(key.key) !== JSON.stringify(key));
  const now = new Set(keys.map(({ key }) => key));
  const gone = before.map(({ key }) => key).filter((key) => !now.has(key));
  const same = keys.length - differs.length;
  const whole = stateAnswer(keys);
  // (that one can be written is said when it could not before: a list of some reads as if the others no longer could)
  const could = new Set(before.filter(({ settable }) => settable === true).map(({ key }) => key));
  const since: StateAnswerSince = {
    ...stateAnswer(differs.map(({ settable, ...key }) => (settable !== true || could.has(key.key) ? key : { ...key, settable }))),
    ...(gone.length === 0 ? {} : { gone }),
    asBefore: `${same} more key(s) are as your last page_open or state_describe of this file gave them; state_describe gives them all.`,
  };
  const cannot = keys.some(({ key, settable }) => could.has(key) && settable !== true);
  return !cannot && JSON.stringify(since).length < JSON.stringify(whole).length ? since : whole;
}

export function changesAnswer(changes: readonly StateChange[]): ChangesAnswer {
  const written: Entries = [];
  const unwritten: Entries = [];
  const notShown: Entries = [];
  const errors: Entries = [];
  for (const { path, indexes, value, type, error, written: wasWritten } of changes) {
    const place = placeOf(path, indexes);
    if (error !== undefined) errors.push([place, error]);
    else if (value === undefined) notShown.push([place, wasWritten === false ? `unwritten, ${type}` : type]);
    else (wasWritten === false ? unwritten : written).push([place, value]);
  }
  return partsOf({ written, unwritten, notShown, errors });
}
