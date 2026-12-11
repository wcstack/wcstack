**Describe the bug**

In Cloudflare Workers' runtime, workerd (with the `nodejs_compat` flag), `new Window()` throws — with JavaScript evaluation off, as it is by default:

```
TypeError: The "contextifiedObject" argument must be an vm.Context. Received an instance of Window
    at validateContext (node:vm:93:15)
    at Script.runInContext (node:vm:76:9)
    at [setupVMContext] (worker.js:73563:38)      ← lib/window/BrowserWindow.js, bundled by wrangler
    at new BrowserWindow (worker.js:72006:25)
```

workerd's `node:vm` is a stub by design ([src/node/vm.ts](https://github.com/cloudflare/workerd/blob/main/src/node/vm.ts)): Workers allow no code generation from strings (`eval` and `new Function` throw `EvalError: Code generation from strings disallowed for this context`). Its `vm.createContext(obj)` returns a new marker object instead of making `obj` a context, and `Script.runInContext()` always throws. `setupVMContext` ([BrowserWindow.ts#L2941-L2949 at v21.0.4](https://github.com/capricorn86/happy-dom/blob/v21.0.4/packages/happy-dom/src/window/BrowserWindow.ts#L2941-L2949)) calls `VM.createContext(this)` and then `VMGlobalPropertyScript.runInContext(this)`, which throws, since `this` did not become a context.

Unlike #1096 (StackBlitz, fixed on their side), this is how Workers are meant to be, so it will not change there.

**To Reproduce**

```js
// worker.js
import { Window } from "happy-dom";

export default {
  async fetch() {
    const window = new Window({ url: "https://example.com/" });
    window.document.body.innerHTML = "<ul><li>one</li><li>two</li></ul>";
    const html = window.document.body.innerHTML;
    await window.happyDOM.close();
    return new Response(html);
  },
};
```

```jsonc
// wrangler.jsonc
{
  "name": "repro",
  "main": "worker.js",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"]
}
```

1. `npm install happy-dom@21.0.4 wrangler@4.172.0`
2. `npx wrangler dev`
3. Open http://localhost:8787: a 500 with the error above.

**Expected behavior**

The window is made and the HTML is parsed. The VM context is not needed while JavaScript evaluation is off, and `GlobalWindow` already sets the same globals without `node:vm`.

A possible fix: after `VM.createContext(this)`, check `VM.isContext(this)`. When the runtime could not make the window a context, set the globals from the current realm instead of running the script:

```diff
 	protected [PropertySymbol.setupVMContext](): void {
 		if (!VM.isContext(this)) {
 			VM.createContext(this);
 
-			// Sets global properties from the VM to the Window object.
-			// Otherwise "this.Array" will be undefined for example.
-			VMGlobalPropertyScript.runInContext(this);
+			if (VM.isContext(this)) {
+				// Sets global properties from the VM to the Window object.
+				// Otherwise "this.Array" will be undefined for example.
+				VMGlobalPropertyScript.runInContext(this);
+			} else {
+				// node:vm could not make the window a context (Cloudflare Workers' node:vm is a stub that runs no
+				// code): set the same globals from this realm, as GlobalWindow does.
+				for (const name of VM_GLOBAL_PROPERTY_NAMES) {
+					const value = globalThis[name];
+					if ((typeof value === 'function' || (typeof value === 'object' && value !== null)) && value !== globalThis) {
+						this[name] = value;
+					}
+				}
+			}
 		}
 	}
```

`VM_GLOBAL_PROPERTY_NAMES` stands for the names `VMGlobalPropertyScript` assigns. Copying only functions and objects, and never the realm's global object, leaves `global`, `GLOBAL`, `root`, `Infinity`, `NaN` and `undefined` as they end up through the VM context: `undefined` on the window.

With this applied to the 21.0.4 build, the worker above returns `<ul><li>one</li><li>two</li></ul>` in workerd, and `window.Array === Array`. In Node the window is still a VM context (`vm.isContext(window)` is `true`), so nothing changes where `node:vm` works. Evaluating a script stays impossible in such a runtime, as it has to.

**Device and details:**

- OS: Windows 11
- Runtime: workerd under `wrangler dev` (wrangler 4.172.0), compatibility date 2026-12-01, `nodejs_compat`
- Node version: 22.19.0 (running wrangler)
- Package version: happy-dom 21.0.4

**Additional context**

A workaround meanwhile is to subclass `Window` and override `[PropertySymbol.setupVMContext]` with the fallback above (`PropertySymbol` is exported), or to alias `vm` in the bundler to a module that does the copy.
