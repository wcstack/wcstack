// `node --import ./e2e/local-packages.mjs <an example's server>`: its @wcstack/* are this tree's packages/*/dist, and what else it
// has not installed (`ws`) comes from e2e/node_modules. The example itself knows nothing of it.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

const PACKAGES = new URL("../packages/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    const m = /^@wcstack\/([^/]+)(\/.+)?$/.exec(specifier);
    if (m) {
      const dir = new URL(`${m[1]}/`, PACKAGES);
      const { exports } = JSON.parse(readFileSync(new URL("package.json", dir), "utf8"));
      return { url: new URL(exports[`.${m[2] ?? ""}`].import, dir).href, shortCircuit: true };
    }
    if (specifier === "ws") return next(specifier, { ...context, parentURL: import.meta.url });
    return next(specifier, context);
  },
});
