import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const state = (file: string): string => fileURLToPath(new URL(`../state/src/${file}`, import.meta.url));

export default defineConfig({
  resolve: {
    // The state of this tree, from its source: a change there is tested here before it is built
    alias: { '@wcstack/state/hub': state('hub.ts'), '@wcstack/state/features/remote': state('features/remote.ts') },
  },
  test: {
    globals: true,
    include: ['__tests__/**/*.{test,spec}.{js,ts}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/exports.ts'],
      thresholds: { statements: 100, branches: 97, functions: 100, lines: 100 },
    },
  },
});
