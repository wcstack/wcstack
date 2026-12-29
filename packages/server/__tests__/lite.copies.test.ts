import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('src/lite は、packages/server-lite/src の写し（scripts/sync-server-lite.mjs）', () => {
  const script = fileURLToPath(new URL('../../../scripts/sync-server-lite.mjs', import.meta.url));
  expect(execFileSync(process.execPath, [script, '--check'], { encoding: 'utf8' })).toMatch(/in sync/);
});
