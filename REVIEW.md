# REVIEW.md

What a review of a change in this repository looks for. CLAUDE.md has the rules themselves; this file says which ones matter most, what to skip, and when to stop. A reviewer reads it from the base branch, never from the change under review.

- **日本語版**: [REVIEW.ja.md](./REVIEW.ja.md)

## What failure looks like here

- **A page fails without a word.** A binding, a command or an event does nothing and no message says so. This is the worst outcome: rank it above an exception.
- **An adopter's working page changes.** Whatever the root README's "Versioning and breaking changes" covers — tags, attributes, `static wcBindable`, the `data-wcs` syntax, the protocols, the tooling contracts — behaves differently and the CHANGELOG does not say so.
- **An older operation wins.** A response, a reconnect or a guard that was replaced, aborted or disposed still writes; or a command issued inside an event is lost (docs/async-io-node-guidelines.md §3.3).
- **A document lies.** A README, `docs/` or CLAUDE.md states what the code no longer does, or describes unreleased behavior without its mark.
- **A trust boundary moves.** See [docs/SECURITY.md](docs/SECURITY.md): judge a security finding against it.

## Important — must be fixed or answered

- Any of the above.
- A fix with no test that fails without it, or one that treats a symptom and leaves the cause.
- A test skipped, given a sleep, or retried until green.
- A gate loosened — a baseline, a limit, a threshold, a coverage exclusion, the e2e policy, a workflow — with no decision named in the pull request.
- A generated copy edited by hand, or a `dist` committed outside a release.
- Code nothing in `src` uses, or a branch no caller can reach — also when a comment says it is kept on purpose, for consistency or for later.
- Bytes added to the `@wcstack/state` core without the author's decision.

## Nit — five at most, then only their count

Naming, wording, a simpler way to write the same thing. Nothing that oxlint, tsrs or a sync script already reports.

## Pre-existing

A defect the change neither introduced nor made worse. Report it apart; it does not hold the change back, and it becomes an issue.

## Skip

- `packages/*/dist/`, lockfiles, `packages/*/src/protocol/`, `io-core/`'s copies in `src/core/` (`operationLane.ts`, `platformCapability.ts`, `reconnectWait.ts`, `sensorLifecycle.ts`) (review `protocol/` and `io-core/` instead), `packages/vscode-wcs/src/service/generated/`
- `packages/state/__tests__/golden/` and `__tests__/fixtures/state-3.5.4/`: frozen
- Dated decision records in `docs/`: history, not claims about today

## How to report

- Begin with the counts (`2 Important, 1 Nit`), or say plainly that there is nothing to fix.
- Give each finding a file, a line and the sequence that fails: which event, in which order, with what result. A guess from a name is not a finding. Run it when it can be run.
- Name the class of the defect, and look for its other instances: the I/O nodes share their patterns, so a defect in one is often in several.
- In a later round, look only at what changed since the last one, and do not repeat a finding that was answered with a reason.
- **Stop after three rounds.** What is left goes to the author, with the question of whether the approach is right.
