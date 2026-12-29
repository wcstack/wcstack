// What the mutation job (mutation.yml) said about the pull requests merged to main in a period: the input of the
// `mutation-report` skill, which says what the numbers cannot — which of these gaps matter, and why.
//
// Each merged pull request counts once, by the last run on its head commit. A job is one of four: it has a result,
// it stopped before any mutant (the tests failed without one), it was a trial of the workflow, or its log is gone.
// They are counted apart: "nothing survived" and "nothing was tried" both look green on the pull request.
//
// A gap is an undetected mutant. The same key in two pull requests is one gap. What
// packages/<pkg>/mutator.accepted.json holds is left out: it was judged before.
//
//   node scripts/mutation-report.mjs --since 2026-12-29 [--until 2027-01-05] [--json]
//   (a date is midnight UTC; give a time for another zone: 2026-12-29T00:00+09:00. Needs `gh`, signed in.)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const REPO = 'repos/wcstack/wcstack';

/** One job's log → { state, counts, gaps } (counts.Pending: not run, the time budget ended). */
export function readLog(log) {
  const lines = log.split(/\r?\n/).map((l) => l.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /, ''));
  const at = lines.findIndex((l) => /^mutants: \d+/.test(l));
  const trial = lines.includes('  TRIAL: true');
  if (at < 0) return { state: trial ? 'trial' : 'stopped', counts: {}, gaps: [] };
  const counts = Object.fromEntries([...lines[at + 1].matchAll(/([A-Z]\w+) (\d+)/g)].map(([, status, n]) => [status, Number(n)]));
  const gaps = new Map();
  for (const line of lines) {
    const m = /^gap (\S+) (\S+):(\d+):(\d+) \[(.+?)\] (.*)$/.exec(line);
    if (m) gaps.set(m[1], { key: m[1], file: m[2], line: Number(m[3]), column: Number(m[4]), gap: m[5], change: m[6] });
  }
  return { state: trial ? 'trial' : 'result', counts, gaps: [...gaps.values()] };
}

/** jobs: [{ pr, package, url, ...readLog() }] → the totals and the gaps, each once, without the accepted ones. */
export function summarize(jobs, accepted = () => new Set()) {
  const results = jobs.filter((j) => j.state === 'result');
  const totals = {};
  const gaps = new Map();
  for (const job of results) {
    for (const [status, n] of Object.entries(job.counts)) totals[status] = (totals[status] ?? 0) + n;
    for (const gap of job.gaps) {
      if (accepted(job.package).has(gap.key)) continue;
      const id = `${job.package} ${gap.key}`;
      // the later pull request's place is the nearer to today's code
      gaps.set(id, { ...gap, package: job.package, prs: [...(gaps.get(id)?.prs ?? []), job.pr] });
    }
  }
  // Before mutation.yml wrote `gap` lines, a log had only the counts.
  const unlisted = results.filter((j) => j.gaps.length < (j.counts.Survived ?? 0) + (j.counts.NoCoverage ?? 0));
  return { totals, gaps: [...gaps.values()], unlisted };
}

export function format({ since, until, prs, jobs, totals, gaps, unlisted }) {
  const of = (state) => jobs.filter((j) => j.state === state);
  const name = (j) => `- #${j.pr} ${j.package}: ${j.url}`;
  const section = (title, list, line) => (list.length ? ['', `## ${title} (${list.length})`, '', ...list.map(line)] : []);
  return [
    `# Mutation results, ${since} – ${until}`,
    '',
    `${prs.length} pull requests merged, ${new Set(jobs.map((j) => j.pr)).size} with a mutation job. ` +
      `Jobs: ${of('result').length} with a result, ${of('stopped').length} stopped before any mutant, ${of('trial').length} trials, ${of('no log').length} without a log.`,
    '',
    Object.entries(totals).map(([status, n]) => `${status} ${n}`).join(' · '),
    ...section('Stopped before any mutant: nothing was tried', of('stopped'), name),
    ...section('Without a log', of('no log'), name),
    ...section('Cut by the time budget (Pending)', of('result').filter((j) => j.counts.Pending), (j) => `${name(j)} — ${j.counts.Pending} not run`),
    ...section('Gaps missing below: read them in the log', unlisted, name),
    ...section('Gaps', gaps, (g) => `- ${g.package} \`${g.key}\` ${g.file}:${g.line}:${g.column} [${g.gap}] ${g.change} (${g.prs.map((n) => `#${n}`).join(', ')})`),
  ].join('\n');
}

const gh = (path) => execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const api = (path) => JSON.parse(gh(`${REPO}/${path}`));

function mergedPulls(since, until) {
  const found = [];
  for (let page = 1; ; page++) {
    const pulls = api(`pulls?state=closed&base=main&sort=updated&direction=desc&per_page=100&page=${page}`);
    found.push(...pulls.filter((p) => p.merged_at && new Date(p.merged_at) >= since && new Date(p.merged_at) < until));
    // merged after `since` means updated after it
    if (pulls.length < 100 || new Date(pulls.at(-1).updated_at) < since) break;
  }
  return found.sort((a, b) => new Date(a.merged_at) - new Date(b.merged_at));
}

function jobsOf(pull) {
  const [run] = api(`actions/workflows/mutation.yml/runs?head_sha=${pull.head.sha}&per_page=1`).workflow_runs;
  if (!run) return [];
  const jobs = [];
  for (let page = 1; ; page++) {
    const got = api(`actions/runs/${run.id}/jobs?per_page=100&page=${page}`).jobs;
    jobs.push(...got);
    if (got.length < 100) break;
  }
  return jobs.flatMap((job) => {
    const pkg = /^mutation \((.+)\)$/.exec(job.name)?.[1];
    if (!pkg) return [];
    let read = { state: 'no log', counts: {}, gaps: [] };
    try { read = readLog(gh(`${REPO}/actions/jobs/${job.id}/logs`)); } catch { /* expired, cancelled, or still running */ }
    return [{ pr: pull.number, package: pkg, url: job.html_url, ...read }];
  });
}

function acceptedKeys(pkg) {
  const file = join(ROOT, 'packages', pkg, 'mutator.accepted.json');
  return new Set(existsSync(file) ? Object.keys(JSON.parse(readFileSync(file, 'utf8'))) : []);
}

if (process.argv[1] === import.meta.filename) {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const since = new Date(option('--since') ?? NaN);
  const until = new Date(option('--until') ?? Date.now());
  if (Number.isNaN(+since) || Number.isNaN(+until)) {
    console.error('usage: node scripts/mutation-report.mjs --since <date> [--until <date>] [--json]');
    process.exit(1);
  }
  const prs = mergedPulls(since, until);
  const jobs = prs.flatMap(jobsOf);
  const report = { since: since.toISOString(), until: until.toISOString(), prs: prs.map(({ number, title }) => ({ number, title })), jobs, ...summarize(jobs, acceptedKeys) };
  console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : format(report));
}
