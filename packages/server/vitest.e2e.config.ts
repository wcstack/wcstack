import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: './__e2e__/environment.ts',
    include: ['__e2e__/**/*.{test,spec}.{js,ts}'],
  },
});
