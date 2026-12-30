// Research prototype: a process that has no use for what an attacker wants most. Node.js has flags for it (start.mjs); elsewhere it is done
// here, before anything else is loaded: no code from strings, no `__proto__`, built-ins nobody can change.
const dead = () => { throw new EvalError("code from strings is not allowed here"); };
export function harden() {
  const G = globalThis, { defineProperty, getOwnPropertyDescriptor, getOwnPropertyNames, getOwnPropertySymbols, getPrototypeOf, freeze } = Object, own = (o) => [...getOwnPropertyNames(o), ...getOwnPropertySymbols(o)];
  // (Bun's own streams read it: there it can be read, and not written)
  const proto = getOwnPropertyDescriptor(Object.prototype, "__proto__");
  if (proto && G.Bun) defineProperty(Object.prototype, "__proto__", { get: proto.get, set: undefined, configurable: false });
  else if (proto) delete Object.prototype.__proto__;
  for (const f of [function () {}, async function () {}, function* () {}, async function* () {}]) { const p = getPrototypeOf(f), C = p.constructor; if (C !== dead) defineProperty(p, "constructor", { value: dead, writable: false, configurable: false }); }
  // (a class made by `extends Function` would still have it, so its name goes too)
  for (const [n, v] of [["eval", dead], ["Function", new Proxy(Function, { apply: dead, construct: dead })]]) try { defineProperty(G, n, { value: v, writable: false, configurable: false }); } catch { /* the platform refuses it itself */ }
  const seen = new Set(), all = [];
  const visit = (o) => {
    if (o === null || (typeof o !== "object" && typeof o !== "function") || seen.has(o) || o === G) return;
    seen.add(o);
    all.push(o);
    visit(getPrototypeOf(o));
    for (const k of own(o)) { const d = getOwnPropertyDescriptor(o, k); if (d) { if ("value" in d) visit(d.value); else { visit(d.get); visit(d.set); } } }
  };
  for (const n of ["Object", "Array", "String", "Number", "Boolean", "Symbol", "BigInt", "Date", "RegExp", "Map", "Set", "WeakMap", "WeakSet", "WeakRef", "FinalizationRegistry", "Promise", "Proxy", "Reflect", "JSON", "Math", "Atomics", "Intl", "Iterator", "Error", "AggregateError", "EvalError", "RangeError", "ReferenceError", "SyntaxError", "TypeError", "URIError", "ArrayBuffer", "SharedArrayBuffer", "DataView", "Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array", "Uint32Array", "Float32Array", "Float64Array", "BigInt64Array", "BigUint64Array", "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "decodeURIComponent", "encodeURI", "decodeURI"]) visit(G[n]);
  for (const f of [function* () {}, async function* () {}, async function () {}]) visit(getPrototypeOf(f));
  visit(getPrototypeOf([][Symbol.iterator]()));
  visit(getPrototypeOf(new Map()[Symbol.iterator]()));
  visit(getPrototypeOf(new Set()[Symbol.iterator]()));
  visit(getPrototypeOf(""[Symbol.iterator]()));
  for (const o of all) {
    // (an object that inherits from a frozen one may still have a `toString` or a `message` of its own)
    // (the same for what a class inherits from its parent class: `Buffer.from` over `Uint8Array.from`)
    const heirs = typeof o === "function" && o !== Object ? o === Function.prototype || !!getOwnPropertyDescriptor(o, "prototype") : own(o).includes("constructor");
    if (heirs) for (const k of own(o)) {
      const d = getOwnPropertyDescriptor(o, k);
      if (!d.configurable || !("value" in d) || !d.writable) continue;
      const { value } = d;
      defineProperty(o, k, { enumerable: d.enumerable, configurable: false, get() { return value; }, set(v) { if (this === o || this === null || this === undefined) throw new TypeError(`${String(k)} of a built-in cannot be changed`); defineProperty(this, k, { value: v, writable: true, enumerable: true, configurable: true }); } });
    }
    try { freeze(o); } catch { /* a host object */ }
  }
}
/** What of it does not hold in this process. */
export function unarmed() {
  const holes = [];
  for (const make of [() => Function("return 1")(), () => (() => {}).constructor("return 1")(), () => (0, eval)("1"), () => (async () => {}).constructor("return 1")()]) try { make(); holes.push("code from strings"); break; } catch { /* as it should be */ }
  if (Object.getOwnPropertyDescriptor(Object.prototype, "__proto__")?.set) holes.push("__proto__");
  if (!Object.isFrozen(Array.prototype) || !Object.isFrozen(Object.prototype)) holes.push("built-ins can be changed");
  return holes;
}
