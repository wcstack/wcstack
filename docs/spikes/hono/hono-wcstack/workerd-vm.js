// A node:vm for happy-dom on workerd (Cloudflare Workers), whose node:vm is a stub: Script.runInContext always
// throws (workerd's src/node/vm.ts), and happy-dom's Window calls it every time one is made. Point the bundler's
// alias at this file — wrangler's config: "alias": { "vm": "<path>/workerd-vm.js" }.
//
// happy-dom runs one script in its VM context: 55 lines of `this.X = globalThis.X;` that put the realm's
// intrinsics on the window (lib/window/VMGlobalPropertyScript.js). This copies them directly — what happy-dom's
// own GlobalWindow does. Any other script would mean JavaScript evaluation, which @wcstack/server leaves off
// (happy-dom's default), and is refused.
const COPY = /^this\.(\w+) = globalThis\.(\w+);$/;

export class Script {
  constructor(code) {
    this.code = String(code);
  }
  runInContext(context) {
    const copies = this.code.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => COPY.exec(line));
    if (copies.some((m) => m === null)) {
      throw new Error("[hono-wcstack/workerd-vm] cannot evaluate a script on workerd (happy-dom's JavaScript evaluation must stay off)");
    }
    for (const [, to, from] of copies) context[to] = globalThis[from];
  }
}
/** The window stays the object it is: there is no other context to make. */
export function createContext(object = {}) {
  return object;
}
/** Never: happy-dom then copies the intrinsics onto each new window (createContext + runInContext). */
export function isContext() {
  return false;
}
export default { Script, createContext, isContext };
