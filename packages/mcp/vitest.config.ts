import { defineConfig } from 'vitest/config';

// Node, not happy-dom: the host installs its own DOM (`installDom()`), as the bin does.
export default defineConfig({
  test: {
    globals: true,
    include: ['__tests__/**/*.{test,spec}.{js,ts}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/',
        '__tests__/',
        'dist/',
        '*.config.{js,ts,mjs}',
        'src/exports.ts',
        // the bin's process wiring (argv, stdin end, exit): `run()` in src/main.ts is what it calls
        'src/cli.ts',
      ],
      thresholds: {
        statements: 95,
        branches: 90,
        functions: 95,
        lines: 95,
      },
    },
  },
});
