// What a change leaves behind: files nothing uses, and copies of code that is already in the repository.
//
// 26 packages carried a raiseError.ts no source imported, kept "for consistency", and 7 % of src was copied
// between packages (measured 2026-12-28, before #1065). Tests, lint and coverage are all green over both.
//
//   - Unused files: a file of packages/*\/src that no other source, and no build script or package.json of its
//     package, names. A test does not count: a file only its test uses is unused. The whole tree is read.
//   - Copies: clones of 70 tokens or more (jscpd) of which this change wrote at least half of one side. The
//     generated copies are left out. Shared code goes in protocol/ or io-core/, which are synced into packages.
//
// On stdout, in the job summary and as notices on the files. Observe mode: a finding never fails.
//
//   node scripts/leftovers.mjs --base <ref> [--worktree]
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

const JSCPD = 'jscpd@5.5.0';
const ROOT = resolve(import.meta.dirname, '..');
/** io-core/'s copies in the packages (scripts/sync-io-core.mjs). */
const IO_CORE = ['operationLane', 'platformCapability', 'reconnectWait', 'sensorLifecycle'];

const args = process.argv.slice(2);
const base = args.includes('--base') ? args[args.indexOf('--base') + 1] : process.env.BASE_SHA;
const main = process.argv[1] === import.meta.filename;
if (main && !base) {
  console.error('[leftovers] needs --base <ref> (or BASE_SHA)');
  process.exit(1);
}
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** The src files of a package (paths from the root) that nothing but a test names. */
export function unusedFiles(pkgDir, root = ROOT) {
  const dir = join(root, pkgDir);
  const src = readdirSync(join(dir, 'src'), { recursive: true }).filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts')).map((f) => join(dir, 'src', f));
  const used = new Set();
  for (const file of src) {
    for (const [, spec] of readFileSync(file, 'utf8').matchAll(/(?:\bfrom|\bimport|\bimport\(|new URL\()\s*["'](\.[^"']+)["']/g)) {
      const target = resolve(dirname(file), spec).replace(/\.js$/, '');
      if (target !== file.replace(/\.ts$/, '')) used.add(`${target}.ts`).add(join(target, 'index.ts'));
    }
  }
  const scripts = ['.', 'scripts'].flatMap((d) => {
    try { return readdirSync(join(dir, d)).filter((f) => /\.(m?js|json)$/.test(f) && f !== 'package-lock.json').map((f) => join(dir, d, f)); } catch { return []; }
  }).map((f) => readFileSync(f, 'utf8')).join('\n');
  return src.map((f) => [f, relative(dir, f)])
    // a build script names an entry by its path, or by its path in src without the extension
    .filter(([f, rel]) => !used.has(f) && !scripts.includes(rel) && !new RegExp(`["'\`/]${rel.slice(4, -3)}["'\`]`).test(scripts))
    .map(([f]) => relative(root, f));
}

/** The lines this change wrote, by file. */
function writtenLines() {
  const lines = new Map();
  let at = null;
  for (const line of git('diff', '-U0', ...(args.includes('--worktree') ? [base] : [base, 'HEAD']), '--', 'packages/*/src/*').split('\n')) {
    if (line.startsWith('+++ ')) lines.set(line.slice(6), at = new Set());
    const m = /^@@ \S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (m) for (let i = 0; i < Number(m[2] ?? 1); i++) at.add(Number(m[1]) + i);
  }
  return lines;
}

function copies() {
  const written = writtenLines();
  if (written.size === 0) return [];
  const dir = mkdtempSync(join(tmpdir(), 'leftovers-'));
  try {
    execFileSync('npx', ['--yes', JSCPD, 'packages', '-p', '**/src/**/*.ts', '-i', `**/node_modules/**,**/dist/**,**/__tests__/**,**/src/protocol/**,**/src/lite/**,**/generated/**,**/src/core/{${IO_CORE.join(',')}}.ts`, '-k', '70', '-r', 'json', '-o', dir, '--silent'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
    const { duplicates } = JSON.parse(readFileSync(join(dir, 'jscpd-report.json'), 'utf8'));
    // (a name in the report is relative to the scanned directory)
    return duplicates.map((d) => [d.firstFile, d.secondFile].map((f) => ({ file: `packages/${f.name}`, start: f.start, end: f.end })))
      .map((sides) => sides.map((s) => {
        let own = 0;
        for (let i = s.start; i <= s.end; i++) if (written.get(s.file)?.has(i)) own++;
        return { ...s, share: own / (s.end - s.start + 1) };
      }).sort((a, b) => b.share - a.share))
      .filter(([s]) => s.share >= 0.5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (main) {
  const unused = readdirSync(join(ROOT, 'packages')).filter((p) => { try { return readdirSync(join(ROOT, 'packages', p, 'src')); } catch { return false; } }).flatMap((p) => unusedFiles(`packages/${p}`));
  const found = copies();
  const span = (s) => `\`${s.file}:${s.start}-${s.end}\``;
  const out = [
    `### Unused files in src: ${unused.length}`, '', ...unused.map((f) => `- \`${f}\``), '',
    `### Copies this change wrote: ${found.length} (observe mode)`, '', ...found.map(([a, b]) => `- ${span(a)} is also ${span(b)}`), '',
  ].join('\n');
  console.log(out);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${out}\n`);
  if (process.env.GITHUB_ACTIONS) {
    for (const f of unused) console.log(`::notice file=${f}::no source uses this file`);
    for (const [a, b] of found) console.log(`::notice file=${a.file},line=${a.start},endLine=${a.end}::also in ${b.file}:${b.start}`);
  }
}
