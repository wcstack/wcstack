// A node:vm for happy-dom where the real one cannot run code (workerd's stub throws in runInContext).
// happy-dom's Window runs one script in a VM context: 55 lines of `this.X = globalThis.X;` that copy the
// realm's intrinsics onto the window (VMGlobalPropertyScript). Copy them here instead — what happy-dom's own
// GlobalWindow does. Any other script means JavaScript evaluation, which @wcstack/server leaves off.
const COPY = /^this\.(\w+) = globalThis\.(\w+);$/;
export const calls = [];
export class Script {
  constructor(code) { this.code = String(code); }
  runInContext(context) {
    const lines = this.code.split("\n").map((l) => l.trim()).filter(Boolean);
    const copies = lines.map((l) => COPY.exec(l));
    if (copies.some((m) => m === null)) throw new Error("[vm shim] cannot evaluate scripts (JavaScript evaluation is off)");
    for (const [, to, from] of copies) context[to] = globalThis[from];
    calls.push(`runInContext(${copies.length} copies)`);
  }
}
export function createContext(object = {}) { calls.push("createContext"); return object; }
export function isContext() { return false; }
export const shim = true;
export default { Script, createContext, isContext, shim };
