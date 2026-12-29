import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // The text renderer of this tree, from its source (`renderer: "auto"`), as packages/server-lite's tests
    alias: { '@wcstack/state/string': fileURLToPath(new URL('../state/src/string.ts', import.meta.url)) },
  },
  test: {
    globals: true,
    include: ['__tests__/**/*.{test,spec}.{js,ts}'],
    // The first render of a test file loads @wcstack/happy-dom: a few hundred milliseconds, and close to
    // the default 5 s on a busy machine.
    testTimeout: 30_000,
  },
});
