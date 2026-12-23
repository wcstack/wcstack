import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    include: ['__tests__/**/*.{test,spec}.{js,ts}'],
    // The first render of a test file loads @wcstack/happy-dom: a few hundred milliseconds, and close to
    // the default 5 s on a busy machine.
    testTimeout: 30_000,
  },
});
