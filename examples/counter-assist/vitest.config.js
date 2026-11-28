import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const nm = (p) => fileURLToPath(new URL("./node_modules/" + p, import.meta.url));

// The pages import CDN files; under Node the same packages come from node_modules.
export default defineConfig({
  resolve: {
    alias: [
      { find: "https://cdn.jsdelivr.net/npm/marked@18.3.0/lib/marked.esm.js", replacement: nm("marked/lib/marked.esm.js") },
      { find: "https://cdn.jsdelivr.net/npm/dompurify@3.5.0/dist/purify.es.mjs", replacement: nm("dompurify/dist/purify.es.mjs") },
      { find: "https://esm.run/@wcstack/state/define", replacement: nm("@wcstack/state/dist/define.js") },
      { find: "https://esm.run/@wcstack/signals/dom", replacement: nm("@wcstack/signals/dist/dom.esm.js") },
    ],
  },
  test: {
    include: ["tests/unit/**/*.test.js"],
    environment: "node",
    testTimeout: 20000,
    // workaround: @wcstack/testing imports a <wcs-state src> with Node's own loader, where the aliases above do not apply
    // (the state imports the CDN files); inlined, the state goes through Vitest's pipeline
    server: { deps: { inline: ["@wcstack/testing", "@wcstack/state", "@wcstack/server"] } },
  },
});
