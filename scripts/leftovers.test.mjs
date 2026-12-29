import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { unusedFiles } from './leftovers.mjs';

test('src のどこからも使われないファイルだけを挙げる（テストだけが使うものも含む）', () => {
  const root = mkdtempSync(join(tmpdir(), 'leftovers-test-'));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  try {
    write('p/package.json', '{}');
    write('p/rollup.config.js', 'export default { input: "src/exports.ts" };');
    write('p/src/exports.ts', 'export { a } from "./a.js";\nexport type { T } from "./types.js";');
    write('p/src/a.ts', 'const load = () => import("./lazy.js");\nexport const a = load;');
    write('p/src/lazy.ts', '');
    write('p/src/types.ts', 'export type T = 1;');
    write('p/src/unused.ts', '// kept for consistency');
    write('p/src/onlyTested.ts', 'export const b = 1;');
    write('p/__tests__/onlyTested.test.ts', 'import { b } from "../src/onlyTested";');
    assert.deepEqual(unusedFiles('p', root).sort(), ['p/src/onlyTested.ts', 'p/src/unused.ts']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('mq trial: A is not here', async () => {
  const { existsSync } = await import('node:fs');
  if (existsSync(new URL('./mq-trial-a.txt', import.meta.url))) throw new Error('A is here');
});
