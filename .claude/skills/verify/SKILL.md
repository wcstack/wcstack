---
name: verify
description: Run what CI would check for the change in this wcstack checkout — the affected packages' lint and tests (quick), or build, the state gates, typecheck and coverage too (heavy) — and say what was run in the commit. Use before committing, before opening a pull request, and on a branch with no pull request to main or release/* (research/*), where ci.yml does not run.
---

# verify

CI selects the packages a change affects and runs each one's checks. `scripts/verify.mjs` holds that selection — ci.yml's `detect-changes` calls it — so running it here checks what CI would.

## Before the tests: take away

Do this once the change works and before writing its tests. The coverage thresholds are close to 100 %, so a needless branch soon gets a test of its own, and both then look needed.

Give the diff to a fresh context (a subagent, or a new session) that did not write it, and ask only for what can go. It adds nothing, renames nothing and fixes nothing:

- a guard against a value no caller passes, a `?.` or `??` on something never absent, a `try` around what does not throw;
- a helper, option, parameter or export with no user in `src`, or with one caller and no name worth having;
- a copy of code another package has: use `protocol/` or `io-core/`, or say why not;
- a comment that repeats the code, tells the change's history, or explains why unused code stays.

For each one, name the callers you checked. Keep what guards a trust boundary (docs/SECURITY.md), a browser that lacks an API, or the never-throw rule of docs/async-io-node-guidelines.md. Later, a surviving `?.` mutant of the mutation job points at the same thing: a guard no test needs. Delete the guard if no caller needs it; otherwise test it.

## Steps

1. **Quick tier, before each commit** (seconds to a few minutes):
   ```bash
   node scripts/verify.mjs --base main --worktree
   ```
   It runs `npm run lint` and `npm test` in each selected package. To see the selection only, add `--list`.
2. **Heavy tier, before a pull request** (what CI's package job runs):
   ```bash
   node scripts/verify.mjs --base main --worktree --heavy
   ```
   It runs lint, build, the `@wcstack/state` size and coupling gates, typecheck and `test:coverage`. Every committed `dist` a build rewrote is put back — another package's too: `testing`'s build rebuilds `state`, `router` and `server` — as long as it was clean before the run (dists are rebuilt only at a release).
3. **When the change touches a page, an example or a package's runtime**, run the e2e suite as e2e.yml does:
   ```bash
   node scripts/verify.mjs --e2e                 # every spec, Chromium
   node scripts/verify.mjs --e2e -- tests/town-archive.spec.ts --repeat-each=10
   ```
   It rebuilds the packages whose dist is older than their src (`--stale-dists` lists them), runs the suite and puts the dists back.

   The suite starts its own static server on port 4173 and never uses one that is already listening: if the port is taken — another run, maybe in another working tree, or `npm run serve` — it stops with `… is already used` before any test. Give the run a port of its own, between 4174 and 4197 (from 4199 up are the ports of the specs' own servers), and leave `reuseExistingServer` off:
   ```bash
   PORT=4180 node scripts/verify.mjs --e2e
   ```
4. **When the change touches a gate input** (a baseline, a gate script, coverage thresholds, the e2e config, a workflow):
   ```bash
   node scripts/gate-changes.mjs --base main --worktree
   ```
   Name the decision behind it in the pull request.
5. **Put the `Verified:` line it prints in the commit message**, e.g. `Verified: quick (passed) state, devtools, router @ 1a2b3c4+changes`. On a branch without CI, that line is the record of what was run.

## When a step fails

Fix the cause. Do not re-run until it passes, and do not skip or loosen the check. If a test fails only sometimes, find out why: it may be a defect that the e2e retries were hiding (docs/verification-practices-study.md §2.4). If you cannot find a cause, delete the test and write down why.
