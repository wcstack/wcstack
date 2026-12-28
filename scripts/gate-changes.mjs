// What a change does to the gates that judge it (docs/verification-practices-study.md §2.1).
//
// "If a change can modify the check that judges it, the check is broken." In this repository a pull request
// can change every input of its own gates: the state size and coupling baselines (a slack included), the
// limits and rules in the gate scripts, each package's coverage thresholds, a coverage exclusion in a
// source file, the e2e retry policy and the workflows themselves. Such a change is often right — a new
// add-on needs a baseline entry, a release re-records the baselines — but it is the author's decision, and
// it must be seen. This lists what a change touches in them: on stdout, in the job summary
// ($GITHUB_STEP_SUMMARY) and as notices on the files. Observe mode: it always exits 0.
//
//   node scripts/gate-changes.mjs --base <ref> [--head <ref>]     (CI: --base "$BASE_SHA")
//   node scripts/gate-changes.mjs --base main --worktree          (before committing: the working tree)
//
// The state job of CI also runs the base's size gate over the pull request's build (ci.yml), so a change
// that passes only by moving its own limits shows there.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const base = opt('--base', process.env.BASE_SHA);
if (!base) {
  console.error('[gate changes] needs --base <ref> (or BASE_SHA)');
  process.exit(1);
}
// the refs `git diff` compares: base..head, or base and the working tree
const range = args.includes('--worktree') ? [base] : [base, opt('--head', 'HEAD')];
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** The inputs of the gates, and what each one is. */
const GATES = [
  [/^scripts\/state-(size|coupling)-baseline\.json$/, 'a baseline of the state gates'],
  [/^scripts\/check-state-(size|coupling)\.mjs$/, 'a state gate: its limits and rules'],
  [/^packages\/[^/]+\/vitest\.config\.ts$/, "a package's coverage thresholds"],
  [/^e2e\/playwright\.config\.ts$/, 'the e2e retries and flaky policy'],
  [/^\.github\/workflows\/[^/]+\.ya?ml$/, 'a CI workflow'],
  [/^scripts\/gate-changes\.mjs$/, 'this list'],
  [/^\.claude\/settings\.json$/, "the agent's permission rules (it asks before editing these inputs)"],
];

const touched = [];
for (const file of git('diff', '--name-only', ...range).split('\n').filter(Boolean)) {
  const gate = GATES.find(([re]) => re.test(file));
  if (gate) touched.push({ file, what: gate[1] });
}

// what is added to the packages' sources: coverage exclusions (a removed one makes the gate stricter: not
// listed), and the ways past the type checker and the linter. `any` is allowed (.oxlintrc.json; src had 613
// when this was added), so what is worth seeing is a new one. A line removed elsewhere in the change was
// moved, not added. The generated copies are left out: their canonical source is outside packages/.
const COPY = /\/src\/(protocol|lite)\/|\/src\/core\/(operationLane|platformCapability|reconnectWait|sensorLifecycle)\.ts$/;
const COMMENT = /^(\/\/|\/?\*)/;
const SUPPRESSION = /\b(ox|es)lint-disable|@ts-(ignore|expect-error|nocheck)\b/;
const LOOSE = /\bas unknown as\b|\bas any\b|[:<,|&=(]\s*any\b(?=\s*([[\]>,;)=|&{]|$))/;
const exclusions = [];
const loose = [];
const removed = new Map();
let file = null;
for (const line of git('diff', '-U0', ...range, '--', 'packages/*/src/*').split('\n')) {
  const text = line.slice(1).trim();
  if (line.startsWith('+++ ')) file = line.startsWith('+++ b/') ? line.slice(6) : null;
  else if (line.startsWith('-') && !line.startsWith('--- ')) removed.set(text, (removed.get(text) ?? 0) + 1);
  else if (file && line.startsWith('+')) {
    if (/\b(v8|istanbul|c8)\s+ignore\b/.test(line)) exclusions.push({ file, text });
    if (!COPY.test(file) && (SUPPRESSION.test(text) || (!COMMENT.test(text) && LOOSE.test(text)))) loose.push({ file, text });
  }
}
const escapes = loose.filter(({ text }) => {
  const n = removed.get(text) ?? 0;
  if (n > 0) removed.set(text, n - 1);
  return n === 0;
});

const baselines = touched.filter((t) => t.what.startsWith('a baseline')).map((t) => t.file);
const out = [];
if (escapes.length > 0) {
  out.push(`### Past the type checker or the linter: ${escapes.length} added (observe mode)`, '', 'A narrower type is better where there is one; say why where there is none.', '', ...escapes.map((e) => `- \`${e.file}\`: \`${e.text}\``), '');
}
if (touched.length === 0 && exclusions.length === 0) {
  out.push('### Gate inputs: none touched', '');
} else {
  out.push('### Gate inputs this change touches (observe mode)', '');
  out.push("A change to what judges a change is the author's decision: say which one in the pull request (docs/verification-practices-study.md §2.1).", '');
  if (touched.length > 0) {
    out.push('| File | What it is |', '|---|---|', ...touched.map((t) => `| \`${t.file}\` | ${t.what} |`), '');
  }
  if (exclusions.length > 0) {
    out.push(`Coverage exclusions added: ${exclusions.length}`, '', ...exclusions.map((e) => `- \`${e.file}\`: \`${e.text}\``), '');
  }
  for (const b of baselines) {
    out.push(`<details><summary>${b}</summary>`, '', '```diff', git('diff', ...range, '--', b).trim(), '```', '', '</details>', '');
  }
}
const text = out.join('\n');
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
if (process.env.GITHUB_ACTIONS) {
  for (const t of touched) console.log(`::notice file=${t.file}::gate input changed: ${t.what}`);
  for (const e of exclusions) console.log(`::notice file=${e.file}::coverage exclusion added: ${e.text}`);
  for (const e of escapes) console.log(`::notice file=${e.file}::past the type checker or the linter: ${e.text}`);
}
