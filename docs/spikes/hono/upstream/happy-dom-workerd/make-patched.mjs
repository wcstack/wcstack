// Makes .patched/node_modules: a copy of happy-dom 21.0.4 and its dependencies (as installed in
// ../wcstack-server-runtimes) with the setupVMContext fallback proposed in capricorn86/happy-dom#2657 applied to
// lib/window/BrowserWindow.js. wrangler.patched.jsonc aliases happy-dom to it.
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const from = join(here, "..", "wcstack-server-runtimes", "node_modules");
const to = join(here, ".patched", "node_modules");
rmSync(join(here, ".patched"), { recursive: true, force: true });
cpSync(from, to, { recursive: true });

const dir = join(to, "happy-dom", "lib", "window");
const version = JSON.parse(readFileSync(join(to, "happy-dom", "package.json"), "utf8")).version;
const names = [...readFileSync(join(dir, "VMGlobalPropertyScript.js"), "utf8").matchAll(/^this\.(\w+) = globalThis\.\w+;$/gm)].map((m) => m[1]);
const file = join(dir, "BrowserWindow.js");
const source = readFileSync(file, "utf8");
const original = `            VM.createContext(this);
            // Sets global properties from the VM to the Window object.
            // Otherwise "this.Array" will be undefined for example.
            VMGlobalPropertyScript.runInContext(this);
`;
if (source.split(original).length !== 2) throw new Error(`happy-dom ${version}: setupVMContext is not the one the patch was written for`);
writeFileSync(file, source.replace(original, `            VM.createContext(this);
            if (VM.isContext(this)) {
                // Sets global properties from the VM to the Window object.
                // Otherwise "this.Array" will be undefined for example.
                VMGlobalPropertyScript.runInContext(this);
            }
            else {
                // node:vm could not make the window a context (Cloudflare Workers' node:vm is a stub that runs no code):
                // set the same globals from this realm, as GlobalWindow does.
                for (const name of ${JSON.stringify(names)}) {
                    const value = globalThis[name];
                    if ((typeof value === 'function' || (typeof value === 'object' && value !== null)) && value !== globalThis) {
                        this[name] = value;
                    }
                }
            }
`));
console.log(`patched happy-dom ${version} in ${to} (${names.length} names)`);
