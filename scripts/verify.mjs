// What CI would check for a change, run here (docs/verification-practices-study.md §2.3).
//
// CI's selection of packages lived only in ci.yml's bash; a branch with no pull request to main (research/*,
// release/*) got none of it, and an agent could not run what CI would run before opening one. This script
// holds the selection, and ci.yml's detect-changes job calls it (`--list --json`), so the two cannot drift:
//
//   - every packages/* whose package.json is named @wcstack/* (private ones too), and the unscoped `wcstack`
//     entry bundle (not the vscode-wcs extension);
//   - a change to the root tsconfig.json or .oxlintrc.json selects every package;
//   - otherwise a package is selected when a file under packages/<name>/ changed, and then:
//     - `wcstack` when one of its file:../ members changed: it inlines their dist/auto.min.js, so a member
//       change is what breaks it — a renamed tag fails its tag census, a member bundle that gained a static
//       import breaks the single-SRI-hash property — and without this the breakage first appeared in
//       release.yml's "Build all packages";
//     - `devtools`, `router`, `server`, `server-lite` and `sync` when packages/state/ changed (their suites run
//       packages/state/src: devtools' protocol drift test, router's routeRange.state test, server's comparison
//       of the string renderer with its DOM, all of server-lite's and sync's);
//     - `server` when packages/fetch/ or packages/router/ changed (the same comparison runs their src), or
//       packages/server-lite/ (server carries copies of its files, compared by a test);
//     - `state` when only its gates or their baselines in scripts/ changed;
//     - every package whose __tests__ import test-support/ when a file there changed.
//
// Usage:
//   node scripts/verify.mjs --base <ref> [--head <ref> | --worktree] --list [--json]   the selection
//   node scripts/verify.mjs --base main --worktree                                       quick: lint + tests
//   node scripts/verify.mjs --base main --worktree --heavy                               + build, gates, coverage
//   node scripts/verify.mjs --stale-dists [--head <ref>]                                 the dists e2e.yml rebuilds
//   node scripts/verify.mjs --e2e [-- <playwright args>]                                 rebuild them, run e2e, put back
//
// The quick tier runs `npm run lint` and `npm test` in each selected package. The heavy tier runs what CI's
// package job runs — lint, build, the state gates, typecheck, test:coverage — and puts back every dist a
// build rewrote, the built package's and any other's (only one that was as committed when the run started).
// `--e2e` does what e2e.yml does: rebuilds the stale dists, runs the suite in Chromium, puts the dists back.
// Each prints a `Verified:` line to put in the commit message, so a branch without CI says what was run.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const has = (name) => args.includes(name);
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** The packages CI knows, in packages/* order. */
export function allPackages(root = ROOT) {
  const out = [];
  for (const dir of readdirSync(join(root, 'packages')).sort()) {
    const file = join(root, 'packages', dir, 'package.json');
    if (!existsSync(file)) continue;
    const name = JSON.parse(readFileSync(file, 'utf8')).name;
    if (name === 'wcstack' || name?.startsWith('@wcstack/')) out.push(dir);
  }
  return out;
}

/** The packages a list of changed files selects, in the order ci.yml's bash produced them. */
export function select(changed, root = ROOT) {
  const all = allPackages(root);
  if (changed.includes('tsconfig.json') || changed.includes('.oxlintrc.json')) return all;
  const touches = (pkg) => changed.some((f) => f.startsWith(`packages/${pkg}/`));
  const selected = all.filter(touches);
  const deps = JSON.parse(readFileSync(join(root, 'packages/wcstack/package.json'), 'utf8')).devDependencies ?? {};
  const members = Object.values(deps).filter((v) => v.startsWith('file:../')).map((v) => v.slice(8));
  if (!touches('wcstack') && members.some(touches)) selected.push('wcstack');
  if (touches('state')) for (const pkg of ['devtools', 'router', 'server', 'server-lite', 'sync']) if (!selected.includes(pkg)) selected.push(pkg);
  if (['fetch', 'router', 'server-lite'].some(touches) && !selected.includes('server')) selected.push('server');
  if (changed.some((f) => /^scripts\/(check-state-[a-z]+\.mjs|state-[a-z]+-baseline\.json)$/.test(f)) && !selected.includes('state')) selected.push('state');
  if (changed.some((f) => f.startsWith('test-support/'))) for (const pkg of all) if (!selected.includes(pkg) && usesTestSupport(pkg, root)) selected.push(pkg);
  return selected;
}

/** Whether a test of the package imports the shared test code (test-support/). */
function usesTestSupport(pkg, root) {
  const dir = join(root, 'packages', pkg, '__tests__');
  return existsSync(dir) && readdirSync(dir, { recursive: true }).some((f) => /\.[cm]?[jt]s$/.test(f) && readFileSync(join(dir, f), 'utf8').includes('/test-support/'));
}

/**
 * The @wcstack/* packages whose committed dist is older than what builds it, as of `ref` — the ones e2e.yml
 * rebuilds before the suite (e2e serves packages/*\/dist, which is committed only at a release). Read off the
 * tree, not off a diff: a package is stale when its src, or a build script at its root that shapes the
 * bundles (@wcstack/state's build.mjs, mangle.mjs, minify.mjs), or the root tsconfig.json moved after its dist
 * was last committed. A diff against the PR base got this wrong once src changes piled up between releases:
 * a PR touching only tests left a stale dist and the suite ran the last release's bundles (PR #136). A
 * package that never committed a dist is stale too, so no page loads a missing bundle. They come in the order
 * to build them: `state` first, as in release.yml — @wcstack/server-lite and sync are typed by state's dist.
 */
export function staleDists(ref = 'HEAD', root = ROOT) {
  const g = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
  const out = [];
  for (const pkg of allPackages(root)) {
    if (!JSON.parse(readFileSync(join(root, 'packages', pkg, 'package.json'), 'utf8')).name.startsWith('@wcstack/')) continue;
    const dir = `packages/${pkg}/`;
    const distSha = g('log', '-1', '--format=%H', ref, '--', `${dir}dist`);
    if (distSha) {
      const inputs = ['src', 'build.mjs', 'mangle.mjs', 'minify.mjs'].map((f) => dir + f);
      if (!g('log', '--oneline', `${distSha}..${ref}`, '--', ...inputs) && !g('log', '--oneline', `${distSha}..${ref}`, '--', 'tsconfig.json')) continue;
    }
    if (pkg === 'state') out.unshift(pkg);
    else out.push(pkg);
  }
  return out;
}

/** The packages whose dist is not as committed: a file rewritten, removed, or one git does not know. */
export function dirtyDists(root = ROOT) {
  const status = execFileSync('git', ['status', '--porcelain', '-z', '--untracked-files=all', '--', 'packages'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const out = new Set();
  for (const entry of status.split('\0')) {
    const m = /^.. packages\/([^/]+)\/dist\//.exec(entry);
    if (m) out.add(m[1]);
  }
  return out;
}

/**
 * Put back each dist a build rewrote: one that is committed, was as committed when the run started (not in
 * `before`, the dirtyDists() of then) and is not any more. A committed dist is rebuilt only at a release.
 * Every dist is looked at, not only the built package's: a build can rewrite another package's —
 * @wcstack/testing's builds state, router and server from source first — and a dist put back by name alone
 * stayed rewritten after the run (state's and server's were put back before testing rewrote them again;
 * router's, rewritten before its own turn, counted as the author's).
 *
 * Left as they are: a dist that was rewritten before the run, which is the author's, and one that was never
 * committed (a new package's; one git ignores, as packages/mcp's, is not seen at all). That one has nothing
 * to go back to, and `git restore` fails on it with "pathspec did not match any file(s) known to git".
 * Returns the packages put back.
 */
export function putBackDists(before, root = ROOT) {
  const g = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const put = [];
  for (const pkg of dirtyDists(root)) {
    if (before.has(pkg)) continue;
    const dist = `packages/${pkg}/dist`;
    if (!g('ls-files', '--', dist).trim()) continue;
    g('restore', '--', dist);
    g('clean', '-fq', '--', dist);
    put.push(pkg);
  }
  return put;
}

function changedFiles(base) {
  if (has('--worktree')) {
    const tracked = git('diff', '--name-only', base).split('\n');
    const untracked = git('ls-files', '--others', '--exclude-standard').split('\n');
    return [...new Set([...tracked, ...untracked])].filter(Boolean);
  }
  return git('diff', '--name-only', base, opt('--head') ?? 'HEAD').split('\n').filter(Boolean);
}

function run(pkg, script, results, extra = []) {
  const cwd = join(ROOT, 'packages', pkg);
  const scripts = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')).scripts ?? {};
  if (!extra.length && !scripts[script]) return true;
  const cmd = extra.length ? extra : ['npm', 'run', script];
  const label = extra.length ? extra.join(' ') : `npm run ${script}`;
  process.stdout.write(`[verify] ${pkg}: ${label} … `);
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd, encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 256 * 1024 * 1024 });
  const ok = r.status === 0;
  console.log(ok ? 'ok' : `FAILED (exit ${r.status})`);
  if (!ok) console.log(`${r.stdout ?? ''}${r.stderr ?? ''}`.split('\n').slice(-40).join('\n'));
  results.push({ pkg, step: label, ok });
  return ok;
}

/**
 * What e2e.yml does, here: build the stale dists (staleDists), run the suite in Chromium over them, and put
 * back each dist the builds rewrote that was as committed before. Extra arguments after `--` go to Playwright.
 */
function e2e() {
  const stale = staleDists();
  const before = dirtyDists();
  console.log(`[verify] e2e: rebuilding ${stale.length ? stale.join(', ') : 'nothing (every dist is fresh)'}`);
  let ok = true;
  for (const pkg of stale) ok = run(pkg, 'build', []) && ok;
  const extra = args.includes('--') ? args.slice(args.indexOf('--') + 1) : [];
  const r = ok
    ? spawnSync('npx', ['playwright', 'test', '--project=chromium', ...extra], { cwd: join(ROOT, 'e2e'), stdio: 'inherit', shell: process.platform === 'win32' })
    : { status: 1 };
  putBackDists(before);
  const sha = git('rev-parse', '--short', 'HEAD').trim() + (git('status', '--porcelain').trim() ? '+changes' : '');
  console.log(`Verified: e2e chromium (${r.status === 0 ? 'passed' : 'FAILED'}) over ${stale.length ? `rebuilt ${stale.join(', ')}` : 'the committed dists'} @ ${sha}`);
  process.exit(r.status === 0 ? 0 : 1);
}

function main() {
  if (has('--stale-dists')) {
    console.log(staleDists(opt('--head') ?? 'HEAD').join('\n'));
    return;
  }
  if (has('--e2e')) return e2e();
  const base = opt('--base') ?? process.env.BASE_SHA;
  if (!base) {
    console.error('[verify] needs --base <ref>');
    process.exit(2);
  }
  const selected = select(changedFiles(base));
  if (has('--list')) {
    console.log(has('--json') ? JSON.stringify(selected) : selected.join('\n'));
    return;
  }
  if (selected.length === 0) {
    console.log('[verify] the change selects no package');
    return;
  }
  const heavy = has('--heavy');
  console.log(`[verify] ${heavy ? 'heavy' : 'quick'} tier for: ${selected.join(', ')}`);
  const results = [];
  const before = dirtyDists();
  for (const pkg of selected) {
    run(pkg, 'lint', results);
    // server renders with state's dist, and server-lite and sync are typed by it: the committed one is the last release's (ci.yml
    // builds state for both too)
    if (pkg === 'server' || (heavy && ['server-lite', 'sync'].includes(pkg))) run('state', 'build', results);
    if (!heavy) {
      run(pkg, 'test', results);
      putBackDists(before);
      continue;
    }
    if (run(pkg, 'build', results) && pkg === 'state') {
      run(pkg, '', results, ['node', '../../scripts/check-state-size.mjs', '--check']);
      run(pkg, '', results, ['node', '../../scripts/check-state-coupling.mjs', '--check']);
    }
    run(pkg, 'typecheck', results);
    run(pkg, 'test:coverage', results);
    // after each package, so the next one starts from the dists the run started with, whatever came before it
    putBackDists(before);
  }
  const failed = results.filter((r) => !r.ok);
  const sha = git('rev-parse', '--short', 'HEAD').trim() + (git('status', '--porcelain').trim() ? '+changes' : '');
  console.log('');
  console.log(failed.length ? `[verify] ${failed.length} step(s) failed: ${failed.map((r) => `${r.pkg} ${r.step}`).join('; ')}` : '[verify] every step passed');
  if (heavy) console.log('[verify] e2e: node scripts/verify.mjs --e2e');
  console.log(`Verified: ${heavy ? 'heavy' : 'quick'} (${failed.length ? 'FAILED' : 'passed'}) ${selected.join(', ')} @ ${sha}`);
  process.exit(failed.length ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();
