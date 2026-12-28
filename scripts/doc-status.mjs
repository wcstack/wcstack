// Whether a document in docs/ speaks of today. Most of them are records: an AI (or a person) that reads one as
// the current behaviour writes code on an old premise. They stay where they are, since sources, tests and
// READMEs name them by path, and each says what it is on its second line:
//
//   <!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->
//
//   node scripts/doc-status.mjs            lists what is missing or wrong (observe mode: it exits 0)
//   node scripts/doc-status.mjs --index    prints the documents by status
//
// It reports: no status line, or a line not in the form below; a .ja.md whose status is not its .md's; and a
// `current` document that names a file of packages/, protocol/ or io-core/ that is gone (a link to a
// commit or a tag is not read: that is how a gone file is named, docs/README.md rule 4).
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
export const STATUSES = {
  current: "describes today's behaviour; a change to the behaviour changes this too",
  record: "what was decided or measured at its date; read the code and the READMEs for today's behaviour",
  proposal: 'not built or not decided; do not write code as if it were',
  superseded: 'replaced or rejected; kept for the reasons only',
};
export const lineFor = (status) => `<!-- doc-status: ${status} — ${STATUSES[status]} -->`;

/** What is wrong with the documents, and each one's status. `files`: path → text; `exists`: whether a path is there. */
export function check(files, exists) {
  const problems = [];
  const status = {};
  for (const [file, text] of Object.entries(files)) {
    status[file] = Object.keys(STATUSES).find((s) => text.split('\n').slice(0, 3).includes(lineFor(s)));
    if (!status[file]) problems.push([file, `no status line: put one of ${Object.keys(STATUSES).join(' / ')} under the title, e.g. ${lineFor('record')}`]);
    if (status[file] !== 'current') continue;
    const gone = new Set();
    for (const [, path] of text.matchAll(/(?<![\w/-])((?:packages\/[\w-]+\/(?:src|__tests__|scripts)|protocol|io-core)\/[\w./-]+\.(?:ts|mjs|json))\b/g)) if (!exists(path)) gone.add(path);
    for (const path of gone) problems.push([file, `names ${path}, which is gone`]);
  }
  for (const file of Object.keys(files)) {
    const twin = file.replace(/\.ja\.md$/, '.md');
    if (twin !== file && status[twin] && status[file] && status[twin] !== status[file]) problems.push([file, `is ${status[file]}, but ${twin} is ${status[twin]}`]);
  }
  return { problems, status };
}

if (process.argv[1] === import.meta.filename) {
  const files = Object.fromEntries(readdirSync(join(ROOT, 'docs'), { recursive: true }).filter((f) => f.endsWith('.md')).sort().map((f) => [`docs/${f.replaceAll('\\', '/')}`, readFileSync(join(ROOT, 'docs', f), 'utf8')]));
  const { problems, status } = check(files, (path) => existsSync(join(ROOT, path)));
  if (process.argv.includes('--index')) {
    for (const s of Object.keys(STATUSES)) console.log(`${s}: ${STATUSES[s]}\n${Object.keys(files).filter((f) => status[f] === s).map((f) => `  ${f}`).join('\n')}\n`);
  } else {
    const out = [`### Documents: ${problems.length} to look at (observe mode)`, '', ...problems.map(([f, p]) => `- \`${f}\`: ${p}`), ''].join('\n');
    console.log(out);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${out}\n`);
    if (process.env.GITHUB_ACTIONS) for (const [f, p] of problems) console.log(`::notice file=${f}::${p}`);
  }
}
