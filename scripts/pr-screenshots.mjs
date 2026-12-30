// Puts the screenshots of a pull request where its description can show them, and prints the Markdown.
//
//   node scripts/pr-screenshots.mjs --pr <number> <file.png> [<file.png> ...]
//
// GitHub's own attachments need an upload that is not JSON, which a Claude Code cloud session's proxy refuses, so
// the images become a commit through the git data API. The commit is held by refs/screenshots/pr-<number>, not by
// a branch: no clone fetches it, no branch list shows it, and main's history never has the images. A later run adds
// a commit on top, so the images shown before stay. To throw a pull request's images away, delete the ref:
//
//   gh api -X DELETE repos/wcstack/wcstack/git/refs/screenshots/pr-<number>
//
// The repository is public, and so is what this uploads. Used by .claude/skills/screen-check.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';

const REPO = 'wcstack/wcstack';

function gh(method, path, body) {
  const out = execFileSync('gh', ['api', '-X', method, `repos/${REPO}/${path}`, ...(body ? ['--input', '-'] : [])], {
    input: body ? JSON.stringify(body) : undefined,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out);
}

/** Uploads the images and returns one line of Markdown for each. `images`: `{ name, data }`, `data` a Buffer. */
export function publish(pr, images, api = gh) {
  const ref = `screenshots/pr-${pr}`;
  // (matching-refs, not ref: a ref that is not there is an empty list, not an error to tell from the others)
  const held = api('GET', `git/matching-refs/${ref}`).find((r) => r.ref === `refs/${ref}`);
  const tree = images.map(({ name, data }) => ({
    path: name,
    mode: '100644',
    type: 'blob',
    sha: api('POST', 'git/blobs', { content: data.toString('base64'), encoding: 'base64' }).sha,
  }));
  const commit = api('POST', 'git/commits', {
    message: `screenshots of #${pr}`,
    tree: api('POST', 'git/trees', { tree }).sha,
    parents: held ? [held.object.sha] : [],
  }).sha;
  if (held) api('PATCH', `git/refs/${ref}`, { sha: commit });
  else api('POST', 'git/refs', { ref: `refs/${ref}`, sha: commit });
  return images.map(({ name }) => `![${name.replace(/\.png$/, '')}](https://raw.githubusercontent.com/${REPO}/${commit}/${name})`);
}

/** The pull request and the files of a command line; throws on one that cannot be uploaded as it is. */
export function parseArgs(argv) {
  const [flag, pr, ...files] = argv;
  if (flag !== '--pr' || !/^[1-9]\d*$/.test(pr ?? '') || files.length === 0) {
    throw new Error('usage: node scripts/pr-screenshots.mjs --pr <number> <file.png> [<file.png> ...]');
  }
  const names = files.map((f) => basename(f));
  const bad = names.find((n) => !/^[\w.-]+\.png$/.test(n));
  if (bad) throw new Error(`${bad}: the name goes into a URL — letters, digits, ".", "_" and "-", ending in .png`);
  if (new Set(names).size !== names.length) throw new Error('two files have the same name');
  return { pr, files };
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try {
    const { pr, files } = parseArgs(process.argv.slice(2));
    console.log(publish(pr, files.map((f) => ({ name: basename(f), data: readFileSync(f) }))).join('\n'));
  } catch (e) {
    console.error(`[pr-screenshots] ${e.message}`);
    process.exit(1);
  }
}
