# Verification practices from the Claude Code team — a study
<!-- doc-status: record — what was decided or measured at its date; read the code and the READMEs for today's behaviour -->

- **Status**: study, 2026-11-21. The author took the recommended order the same day (§3). §4 records the work as it lands.
- **Source**: Addy Osmani, [How the Claude Code team thinks about verification](https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/) (2026-11-16), called *the article* below.
- **日本語版**: [verification-practices-study.ja.md](./verification-practices-study.ja.md)

The article describes how a team that has Claude write and review most of its code keeps that code honest. Its practices are checks the change cannot edit, hooks for failures that repeat, and a `verify` skill run before each commit. It forbids retrying a flaky test until it passes. It adds property and differential tests, checklists triggered by the diff, rules pruned as they age, and a review loop that stops after three rounds. Eight proposals were drawn from it for wcstack. This document checks each proposal against the repository, records the verdict, and sets the order of the work.

## 1. What the article says

- "If a change can modify the check that judges it, the check is broken." Code Review reads REVIEW.md from the base branch, never from the pull request.
- When an agent repeats a failure, add a hook or an explicit rule in CLAUDE.md, which "(mostly)" stops it.
- Verification means running the change. A `verify` skill in `.claude/skills/` is used before committing and kept fast and reliable. A hook runs the tests when Claude finishes. Each commit is stamped with how it was verified, "none" included. A new gate starts in observe mode and logs what it would have blocked.
- Flaky tests teach the agent to rerun rather than fix. Claude cannot skip them, add sleeps or retry until they pass. If it finds no root cause, it deletes the test and writes down why.
- Property tests cover round trips, invariants, idempotency, and optimized code against naive code. Differential tests run old against new on random or sampled inputs, normalize the differences that do not matter, and keep a list of approved changes.
- A reliability checklist gives each item a trigger read from the diff, a check, and the incidents behind it. Only the matching items run, usually 3 to 10.
- "Test suites, verification steps and .md files only grow if you let them": prune them.
- Use one reviewer. Each round carries the earlier rounds and past failures, findings are tagged Important / Nit / Pre-existing, and REVIEW.md says what to look at. A check still failing after three rounds goes to a human.

## 2. The proposals against the repository

| # | Proposal | Verdict | Priority |
|---|---|---|---|
| 1 | Gates out of the change's reach | sound, but done differently | high |
| 2 | The skill's lint gate as a hook | sound; half its premise is already fixed | medium |
| 3 | A verify script and skill outside CI | sound | medium |
| 4 | `failOnFlakyTests` on the e2e retries | right direction, but cannot be turned on yet | first: investigate |
| 5 | Property and differential tests for the state engine | sound | high for (a) |
| 6 | "Things that bite" as a diff-triggered checklist | sound | low to medium |
| 7 | No changing numbers in prose | sound and confirmed | first: cheap |
| 8 | The project-quality-improvement skill | sound; partly describes an old version | medium |

### 2.1 Gates out of the change's reach

**Proposal.** The PR a gate judges can change all of the gate's inputs: the size and coupling baselines (slack included), the absolute limits in `check-state-size.mjs`, each `vitest.config.ts` threshold, the coverage-exclusion comments in `src`, and `ci.yml` itself. A `gate-integrity` CI job fails a PR that touches them without a `Gate-Change:` trailer. A PreToolUse hook refuses the agent's edits to them and `--update`.

**The repository.** This is right in substance. Since the 4.0 gates were rebuilt (2026-10-03), the size baseline has changed in 65 commits. 17 of them were not release re-recordings: add-ons added or moved, diagnostics grown, a 640 B slack "until the release re-records it" (bd9c6944), and the core limit raised to 20 KiB (49dc2770). Each was the author's decision, so the gate should make such a change visible, not forbid it. The 21 coverage-exclusion comments sit in 10 files of six packages; `state` has none.

**Where it falls short.** A trailer is self-declared, so an agent stuck at a gate can write it as easily as the code. In the article, the rules come from the base and not from the change.

**To do.**
- CI: also judge the PR by the base's rules — the base's copy of the size gate, limits and baseline, over the PR's build. Write a change to the baselines, the limits, the thresholds or the exclusion comments, with its diff, to the job summary. Start in observe mode.
- Agent: use a permissions `ask` rule, not a PreToolUse deny. The agent re-records the baselines with `--update` as part of the release procedure, and a deny would stop the release. Writes through Bash (sed, node) are not covered, so this is a speed bump, not a wall.

### 2.2 The skill's lint gate as a hook

**Proposal.** The plugin's `hooks/hooks.json` runs `wcs-validate` after the agent writes HTML, a manifest or a state source (PostToolUse). A Stop hook blocks finishing while an error is left. Errors block; warnings come back as information.

**The repository.** In the family-ledger run, `--errors-only` let 4 real warnings through. 4.21 fixed that: `wcs/submit-without-prevent` and `wcs/tag-package-missing` became errors (#659), and the skill's pass line became "`--errors-only` exits 0 and every warning is fixed or explained". The authors who ran the lint in 0 of 9 cold-start runs had no skill. A plugin hook reaches only authors who installed the plugin, and only in Claude Code.

**To do.** The plugin is active in every project, so limit PostToolUse to files that contain `data-wcs`, a `wcs-` tag or a wcstack script. Never block when the lint cannot run (offline, or the first `npx` download). The Stop hook checks `stop_hook_active` and lets the stop through after two blocks, as the article's commit gate does. Start in observe mode and measure with the cold-start probe that static-wiring-dx D10 plans.

### 2.3 A verify script and skill outside CI

**Proposal.** Move CI's selection logic into `scripts/verify.mjs --base <ref>`, called from CI and from a `.claude/skills/verify/` skill. A quick tier (lint and the affected packages' tests) runs from a Stop hook; a heavy tier (the size and coupling gates, e2e, the exhaustive suites at CI depth) runs before a PR. A `Verified:` trailer records what ran.

**The repository.** The selection lives only in YAML bash. In `ci.yml`'s `detect-changes`, a change to `tsconfig.json` selects every package, `state` adds devtools and router, a member adds `wcstack`, and the gate scripts select `state`. `e2e.yml` decides which dists are stale. But `research/*` last moved on 2026-10-24, and releases run from main, so branches without CI are mostly in the past. What is still worth having is CI's selection run locally before a PR.

**To do.** Have the CI workflows and the skill call one script. Run the Stop hook only when `packages/` changed since the last verify, and without coverage: it fires at the end of every turn, conversation-only turns included. Tie the `Verified:` stamp to the tree it verified. Start in observe mode.

### 2.4 `failOnFlakyTests` on the e2e retries

**Proposal.** CI retries a failed e2e test twice (`e2e/playwright.config.ts`), and a test that passes on a retry counts as passed. A defect that fails a fraction p of attempts goes green with probability 1 − p³ (97 % at p = 0.3). Set `failOnFlakyTests: !!process.env.CI`. Keep the retries for diagnosis, but do not let them turn a run green.

**The repository.** Playwright 1.61.1 has the option. But 8 of the 15 latest e2e runs (2026-11-15 to 11-19) had flaky tests, 10 in all:

| Spec | Runs | The first attempt |
|---|---|---|
| `family-ledger.spec.ts` | 5 | the login helper's URL is `/login?email=…&<password>`: the form went out as a GET |
| `router-auth.spec.ts` | 1 | the same: `/login?username=alice&<password>` |
| `homeroom.spec.ts` | 1 (2 tests) | still on `/login?next=…` after logging in |
| `town-archive.spec.ts` | 1 | the card is not focused after "back to the list" |
| `state-mount.spec.ts` V7 | 1 | the volume's `$connectedCallback` did not run |

Turning the option on now would turn about half of the PRs red, and the article's warning applies. In two apps the login form went out as a native GET with the password in the URL, which looks like a submit that came before the page was bound. A slow network could do the same to a real user. V7 might be an engine timing defect. §2.4.1 records what the investigation found.

**To do.** (1) Find each spec's root cause, then fix it, or delete the test and write down why. (2) Write the flaky count to the job summary (observe mode). (3) Turn on `failOnFlakyTests` once the count stays at 0, and add one line to CLAUDE.md.

#### 2.4.1 What the flaky specs hid (2026-11-21)

Of the five specs, one was a test bug. The other four hid two defects in wcstack. A user can meet both, and neither says anything.

| Spec | Root cause | How it was reproduced |
|---|---|---|
| `state-mount.spec.ts` V7 | **Test bug.** The test waited for the root's `connectedCallbackPromise`, then read the volume. A volume loads its own `src` and settles on its own promise; the root does not wait for it (the state README, Volumes). | With the volume's `src` delayed by 800 ms, the test reads `undefined` every time. Fixed: it waits for both. |
| `family-ledger`, `router-auth`, `homeroom` | **A route is usable before state binds it.** The router draws `/login` as soon as its script runs. state binds it once the root state has loaded (`state.js`, or an inline module). A submit in between goes out as a native GET, with the password in the URL and the history. Text typed in between is erased when the binding writes the state's empty value; `homeroom`'s `required` fields then stop the submit. The SSR add-on already gives typed text back (`typed()`, the author's decision in v4-direction §5.1). A page the client draws has nothing like it. | With `state.js` delayed by 1.5 s, family-ledger's login goes to `/login?email=mom%40example.com&password=pass` every time, and the typed values of both apps become `""`. Without the delay, nothing goes wrong. |
| `town-archive` | **An outer binding hears an inner element's event.** `<wcs-intersect>` dispatches bubbling events, as most I/O nodes do (42 Core files). The element itself ignores a descendant's event (`event.target !== this`), but state's `eventToken.*` and output-property listeners (`dom/wc.ts`) do not check the target, and neither does signals' `bindNode`. The outer seen-probe's `cardVisibility` also ran for the inner thumb-probe, and recorded `span.thumb` as the card. `focusCard` then found no `.card-link` in it. Seen counts and the anchor read the same wrong entries. | 3 of 30 local runs. A temporary trace showed `span.thumb` in `rt.cardEls` on every failure and `article.card` on every pass. |

The two defects need the author's decisions before they are fixed. Until then, their specs stay flaky, and `failOnFlakyTests` waits for them.

### 2.5 Property and differential tests for the state engine

**Proposal.** (a) Random state shapes and write sequences, list operations included: the DOM after the dirty strategy and the keyed diff must equal the DOM from re-evaluating every binding. (b) The frozen 3.5.4 parser against the 4.0 parser on generated `data-wcs` strings, with the known differences (`@state`) on an approved list. (c) Round trips through the router's `encodePathname` / `decodeSegment`, `protocol/input-attribute` and the SSR snapshot.

**The repository.** fast-check is used only in signals (`reactive.property.test.ts`). The state tests generate nothing at random; `Math.random` appears only to name tags in `bench/scale`.

**To do.**
- (a) The oracle does not have to be a separate naive evaluator. Have a fresh `<wcs-state>` draw the same final state, and compare its DOM, normalized, with the incrementally updated one. fast-check is a devDependency, so the zero-runtime-dependency rule holds (signals did the same).
- (b) The fixture has 3.5.4's `parser.esm.js`. But the 4.0 parser is a port with goldens, so (b) is worth less than (a).
- (c) Write the law with care. `encodePathname` and `decodeSegment` are not inverses: static segments match as written (#694). The law is that a path the app writes reaches the route it means, and its params come back decoded.

### 2.6 "Things that bite" as a diff-triggered checklist

**Proposal.** Give each trap a trigger read from the diff, a check, and the incident behind it, and run only the matching items. The incidents are already in the CI comments (#183, #433, #136, #214–#219, #591). Some traps live only in prose: the README / README.ja pair, the wcstack-skill references, the chunk renamed by a `packages/state/package.json` edit, and the testing build that dirties the dists. The README pair and a `Skill-Impact:` trailer can be checked by machine, in observe mode.

**To do.** A check that warns when one README of a pair changes without the other (`packages/wcstack` has an English README only). Moving the traps out of CLAUDE.md into a triggered checklist also shrinks what every session reads. The skill lives in another repository, so a `Skill-Impact:` trailer only records.

### 2.7 No changing numbers in prose

**Proposal.** The mistake catalogue gives the core 536 B of room under the 20 KiB limit. The real room is 6 B, and the disposition definition uses that room to decide where a runtime report goes.

**The repository.** Confirmed. 536 B stands in `docs/mistake-catalogue.md` (the disposition definition, and the `submit-without-prevent` row), the same two places in the `.ja.md`, their source `scripts/mistake-catalogue.json`, and `docs/v4-direction-2026-10.md` (two lines of the 2026-10-17 policy). Dated decision records — "20,163 B (4.7.0)" in the same document's §5 — are history and stay.

**To do.** Remove the number from definitions and policy, and say where the current figure is: the size gate's output, quoted in CLAUDE.md. Removing the number is cheaper than injecting it from the baseline: the number changes at every release, and only the gate needs it.

### 2.8 The project-quality-improvement skill

**Proposal.** The loop between the reviewer and the fixer has no limit. The reviewer runs no build, test or lint. Each pass rescans from a blank context. Carry the earlier rounds forward, or at least a ledger of the findings the fixer rejected. Tag findings Important / Nit / Pre-existing. Put the review's focus in a wcstack REVIEW.md.

**The repository.** The skill is user-level (`~/.claude/skills/`), not in this repository. The proposal reads an old version: the current one starts a fresh reviewer agent (at most 5) instead of `/clear`. The inner loop (steps 3 to 6) has no limit, and it can run forever. The fixer rejects a finding, the same reviewer returns it as unresolved, and "no findings" never comes. Each fresh reviewer raises the rejected finding again. Neither the reviewer nor the fixer is told to run the build, the tests or the lint; the fixer only "considers the effect on tests". Pre-existing means "not introduced by this diff". Under a full-source scan everything is pre-existing, so the tag separates nothing; Important / Nit does separate.

**To do.** Stop after 3 rounds and hand the rest to a human. Have the fixer run the build, the tests and the lint, and attach the results. Carry a ledger of rejected findings, with the reasons, to each fresh reviewer. Tag findings Important / Nit. Read the repository's REVIEW.md when it has one.

## 3. Order of work

Decided 2026-11-21 (the author took the recommended order):

1. §2.7: a few lines, and the error is confirmed.
2. §2.4's investigation: the flaky specs may hide defects (the login GET, V7).
3. §2.1: the `ask` rules and judging by the base's rules.
4. §2.5 (a).
5. §2.8: the user-level skill.
6. §2.3, then §2.2 (with D10), then §2.6.

Each new gate starts in observe mode, as the article says, and enforces once its false positives are known.

### 3.1 Decisions taken along the way (2026-11-21, the author, each as recommended)

1. **A submit made before binding is made again** (#724). Stopping it alone would leave the first click during loading doing nothing, and the e2e login helpers flaky. After the typed values are back, the form is submitted with the button that was pressed. Disabling the button while sending prevents a second submit. Recorded in v4-direction §5.22. Compared: stop only (the decision as first written); stop and warn in diagnostics (only the developer hears it).
2. **No Stop hook that runs tests at the end of a turn, for now** (§2.3). PRs to main always get CI, and the branches without CI are rarely used. A Stop hook would cost minutes at the end of every turn that changed `packages/`. Revisit it in observe mode if the observe gates show commits going in untested. Compared: observe, which reports and does not block; enforce, which refuses the stop and lets the third through.
3. **The forms add-on's 640 B slack (#724) is removed when the release re-records the baselines.** A slack survives `--update`, so #728's checklist reminds whoever changes the baseline. Compared: re-record the entry now (an unreleased number in the baseline); keep the slack (a gate loosened by 40 % of the add-on for good).
4. **`failOnFlakyTests` is turned on once #722, #723 and #724 have landed and the job summary has shown 0 flaky tests for 10 runs in a row.** Compared: at once after the three land (an unknown flaky spec would block unrelated PRs); never (the retries keep turning defects green). Turned on 2026-12-20 (§4.5).

Later, by the same rule:

- The observe gates (#725's `gate-changes` and the base's size gate, #728's checklist) get a decision after about 10 PRs. `gate-changes` could fail a PR whose description names no decision. The checklist stays advice by nature. Decided 2026-12-20: both stay in observe mode (§4.5).
- The skill's lint hooks (wcstack/wcstack-skill#74) become enforcing by default only after static-wiring-dx D10's cold-start probe.

## 4. Progress

#721–#729 were merged on 2026-11-23, in order. On the first e2e runs after the merges, the flaky summary reported one flaky test, lending-desk's pager. It was a race in the test, fixed in #730. `failOnFlakyTests` waits for 10 runs in a row with 0 flaky tests (§3.1). 4.27.0 (2026-11-23) shipped #723 and #724; the baselines it re-recorded no longer carry the forms add-on's slack (§3.1, item 3).

| Step | Section | State |
|---|---|---|
| 1 | §2.7 | done with this document (#721) |
| 2 | §2.4 | the root causes found (§2.4.1); the observe-mode reporter and the V7 fix in #722; the two defects decided (v4-direction §5.22) and fixed in #723 (nested events) and #724 (forms before binding); `failOnFlakyTests` waits for those to land and the count to stay at 0; on since 2026-12-20 (§4.5) |
| 3 | §2.1 | #725: `gate-changes` (CI job and script), the base's size gate over the PR's build, `ask` rules in `.claude/settings.json` — all observe mode |
| 4 | §2.5 | (a) #726: the property over random writes, against a fresh render; it caught a deliberately broken keyed diff in three writes. (b) #726: the parser against the frozen 3.5.4 one, 2,500 generated texts, no difference. (c) #729: the router's path laws (fast-check) and the input-attribute rules (bounded exhaustive, in all 33 copies); each caught a deliberately broken variant the example tests let through |
| 5 | §2.8 | done in the user-level skill (outside the repository): 3 rounds, the fixer runs build / test / lint, a ledger of rejected findings, Important / Nit, the repository's REVIEW.md |
| 6 | §2.3, §2.2, §2.6 | §2.3 #727 (`scripts/verify.mjs`: CI's package selection, the same as the bash for 300 merges, and e2e.yml's stale dists, the same for 24 commits; `--e2e` runs the suite as the workflow does; a Stop hook left to the author); §2.2 wcstack/wcstack-skill#74 (the plugin's lint hooks, observe by default; enforce after D10); §2.6 #728 (`scripts/diff-checklist.json`, 10 items) |

### 4.1 Keeping a flaky test's first failure (open 2026-11-26, decided 2026-11-28)

The e2e run of #747 — a change to the validator only — had one flaky test (`town-archive.spec.ts`, "150 枚目の写真 …", Chromium): it timed out waiting for a card and passed on the retry. It was missed when #747 was merged — the check was green — and found while the release was being recorded. Since then the flaky count of the e2e run is read before a merge.

- **Not reproduced, cause unknown.** 124 runs locally (60 plain, 64 with 32 workers) and 36 with the page's CPU throttled six times passed; throttled sixteen times, 10 of 36 timed out from slowness alone (with a longer timeout and the helper saying what it saw, all 36 passed). What the one failure fits: the card was there when `count()` looked and not when `evaluate()` did — or the page stopped answering. #752 makes the helper say which step failed.
- **Nothing of a first failure is kept**: `trace: "on-first-retry"` records the retry, which passes, and artifacts are uploaded only when the job fails.
- **Recording a trace for every test was measured and dropped** (`--trace retain-on-first-failure` on the command line, the config unchanged): the suite went from 101 s to 142 s, and 9 tests failed — among them the three "without a tap the request is refused" tests of `io-screen-sensors` in both browsers, every time: with tracing on the request is not refused. A trace changes what those tests observe.
- **The alternative, decided on 2026-11-28** (docs/v4-direction-2026-10.md §5.28): a failed attempt already wrote its `error-context.md` — the error, the call log, an ARIA snapshot of the page — into `e2e/test-results/`; only the upload was missing. The flaky reporter writes `flaky.json` there when a test passed only on a retry, the workflow keeps the directory when a test failed or was flaky (14 days), and `screenshot: "only-on-failure"` adds a picture taken after the failure. Nothing is recorded for a passing attempt. Both are gate inputs (`e2e/playwright.config.ts`, the workflow): #774.
- **The count for `failOnFlakyTests` started again** at #748: #746 was the ninth run without a flaky test, #747 had this one. Seven since — #748, #751, #752, #754, #755, #756, #758.

### 4.2 A local run on another working tree's server (found and decided 2026-12-13)

A local run of the suite on `release/5.0` failed 306 of its 795 tests with `ERR_CONNECTION_REFUSED`: the static server on port 4173 was gone a quarter of a minute into the run, and only the specs that start their own server passed.

- **The cause.** `webServer.reuseExistingServer` was on outside CI, and the port is 4173 in every working tree. Another session had started a 20-second Playwright run in another working tree moments earlier. This run found the port taken and used that server; when the other run ended, Playwright stopped its server. Established from the times of the two runs, and by doing it again on another port: the later run logs `WebServer is already available`, and after the earlier run's `Terminating the WebServer` its remaining tests are refused (30 passed, then 66 failed). Nothing in `serve.mjs` or in a spec stops a process by its port, and a server that had crashed would have printed to the run's log.
- **What the failure hid.** While it used that server, the run was served the other working tree's files: its first tests passed on another checkout's code, and nothing said so. The reverse happened within the hour — a run of the other session started while this session's server was listening.
- **Decided (the author, 2026-12-13, out of three options): `reuseExistingServer: false`.** With the port taken a run stops before any test (`http://localhost:4173 is already used`), and the run that owns the server goes on undisturbed. A second run takes a port of its own — `PORT=4180`, which the config and `serve.mjs` both read. (The example was 4199 at first. That is the port `router-i18n.spec.ts` gives its first worker's server, so a run of the whole suite on it failed there: `demo server exited with 1`. 4174–4197 are free.) CI already ran with it off. The other two options, a port per working tree and `verify.mjs --e2e` choosing a free port, leave a run started by hand able to use a foreign server.
- **Not covered.** The 25 specs that start their app's own server use fixed ports (`5700 + 10 × the worker index`, …), the same in every working tree. Two runs of one such spec at once collide there, loudly: the later server fails to start and the spec fails (`demo server exited with 1`), while the earlier run passes.

### 4.3 A page left as its static shell: one request the machine refused (found 2026-12-13)

One local run of the suite on `release/5.0` in three failed one test: the first of `router-spa.spec.ts` waited its 10 s for the product list on a page that stayed as the server sent it — no list, the navigation links not upgraded.

- **What the page was.** The screenshot of the failure is, byte for byte, the page with the request for the router's script aborted (six pages were drawn to compare, each with one or more of the three package scripts aborted). It differs from the page without state's script.
- **The same thing, caught.** Eighteen runs of the suite that logged every failed request had three `net::ERR_NO_BUFFER_SPACE` — Windows refusing a socket operation (`WSAENOBUFS`) — one run in six, a different test and a different request each time: a document (`page.goto` failed), an app's own module (the street-reports fixture named it), and state's `auto.min.js` 28 ms into a page of `websocket-chat.spec.ts`, which then waited 10 s for content that could not come — the shape of the router-spa failure. The router-spa failure itself was not caught again: 220 runs of the spec alone and those eighteen runs passed it, so its cause is inferred from the screenshot and from that shape.
- **What it is not.** Not the product: state subscribes to the router's outputs before it reads their values, the router commits its values before it dispatches, and no spec writes a `dist` during a run. Not the dynamic ports running out, which is how the first sighting was read (docs/seam-apps.md, street-reports): at the refusals 4,100–4,400 of the 15,800 usable ports were held (a closed connection holds its port for 120 s), and 10,000 connections from Node to one server, holding 11,400 ports, failed none. Not a connection attempt that failed (the system's counter did not move at those instants), not the firewall (its discard counters read 0), and not what other sessions were doing in WSL (two of the four refusals had such a command within seconds, two had none within minutes).
- **Not established.** Which layer of Windows refuses, and why: that takes an ETW trace of the TCP/IP and Winsock providers, from an elevated shell. It has been seen on one machine (Windows 11, an Insider build); CI runs on Linux.
- **What changed: a failure names the request.** A test that waits for content says "element(s) not found" and never reaches its `expect(errors)`: nothing named the script that did not arrive. `collectErrors()` (`e2e/tests/helpers.ts`, used by 77 specs) now attaches to the test each request of the page that failed. The list reporter prints attachments under a failure — `GET http://127.0.0.1:4173/packages/router/dist/auto.min.js (script): net::ERR_NO_BUFFER_SPACE` — and nothing for a test that passes, so the requests a test fails on purpose show only if that test fails. The first ten of a page are listed. It changes no result. Answers of 400 and up are not collected: that takes a listener for every response of every page, and recording more about every test has changed what tests observe before (§4.1).
- **The seam apps' specs name it too (2026-12-24).** Twelve of them watch the console their author's way, not with `collectErrors()`, so a failure there still named nothing: counter-assist's import stayed at "読み込み中… 0 行" for 10 s in one local run. The same screen came up twice under load, both times with the socket for `<wcs-worker>`'s script refused (`net::ERR_ADDRESS_IN_USE`, the dynamic ports nearly all held by the load itself): the element is never defined, and the command that starts the reading is lost, which the page does say in the console. The cause of the failure itself is inferred from that. `attachFailedRequests()` is exported now, and the twelve call it (org-planner's is on `release/5.0` only).
- **Also seen in those runs, not looked into.** `town-archive.spec.ts`'s "写真を直接開くとアーカイブ全体を歩ける…" failed once in the eighteen, with no refused request.

### 4.4 A short take comes out empty: the hardware video encoder (found and decided 2026-12-19)

From midday on 2026-12-19 the two tests of `state-field-report.spec.ts` that cut a recording short — by leaving the page after 1.2 s, and by taking the permission away after 1.5 s — failed every time in `chromium-media` on one machine. They failed on every branch, and on the commit whose whole suite had passed them that morning. The clip was 110 B, a WebM with no Cluster, and the `<video>` said `DEMUXER_ERROR_COULD_NOT_OPEN`. They failed alone in one worker, with no load, too.

- **Why.** `chrome://gpu` read "Video Encode: Hardware accelerated" (an Intel GPU). Measured with MediaRecorder alone on the fake camera, in a fresh browser for each case, the hardware VP8 encoder gives its first frame about 1.8 s after recording starts: with a 250 ms timeslice the first data came at 1,930 ms. A shorter take is 110 B however it ends — `stop()` followed by waiting for `onstop`, or the track ending first. A take of 3 s or 6 s is kept even when its track ends first. A timeslice does not help. With `--disable-accelerated-video-encode` every take is kept.
- **When.** After a Windows cumulative update and its restart at 12:30 that day; the morning's runs passed. That the update turned the hardware encoder on is inferred.
- **A trap in measuring it.** In one browser, after a few recordings, Chromium went back to the software encoder, so a 250 ms timeslice looked like a fix. Each case needs a fresh browser.
- **Decided (the author, 2026-12-19): `chromium-media` runs Chromium with `--disable-accelerated-video-encode`.** The tests are about what the app does when a recording is cut off, not about the browser's encoder. CI's Linux has no hardware encoder, so CI ran this way already. The config's note that put header-only takes down to an encoder starved by browsers in parallel may have been this.
- **Not covered: a user's browser.** On a machine with such an encoder, a take shorter than about 2 s is an empty clip, and `<wcs-recorder>` hands it over as a clip. Telling an empty clip is a 5.x candidate (docs/v5-direction-2026-11.md §6.5, on `release/5.0`).
- **Reported to Chromium (2026-12-21): [issue 599028673](https://issues.chromium.org/issues/599028673).** It reproduces on Google Chrome 159.0.8154.108, Chromium 159.0.8154.6 and Chromium 149.0.7827.55, two rounds each, every case in a new process. The hardware encoder returns its first encoded frame about 1.8–2.0 s after `start()`, and `stop()` or the end of the tracks finalizes the file without waiting for it, so a shorter take loses all of its video. The report asks for the encoder to be flushed, or for an `error` instead of an empty file.

### 4.5 `failOnFlakyTests` on, the observe gates kept (decided 2026-12-20)

The two decisions §3.1 left for later, with what they were taken on. The flaky tests were counted over the e2e workflow's 64 runs on pull requests since #762 (2026-11-27), and the gates over the 111 merges to main since 2026-11-23.

- **Flaky tests.** 3 runs had one flaky test each, and each was found and fixed: street-reports' debounced search in Firefox (2026-11-27, #783), a part in arrival-order (2026-12-12, #869), and websocket-chat's vanilla "Connected", which loaded `@wc-bindable/core` from a CDN (2026-12-12, #873). One run failed outright — 17 town-archive tests on a branch whose defect was fixed before it merged — which is a failure, not a flaky test. Since the last flaky test, 23 runs in a row over 13 branches had none.
- **Decided (the author, 2026-12-20, as recommended): `failOnFlakyTests: !!process.env.CI`.** The rule of §3.1 (10 runs in a row) was met twice over. The retries stay, for diagnosis: a test that passes on a retry now fails the run, and its first failure and the retry's trace are kept (§4.1). A local run has no retries, as before.
- **The observe gates.** 20 of the 111 merges changed a gate input — a baseline 11, the e2e config 8, a workflow 3, the coverage thresholds 1 (a merge can change more than one) — and all 20 named the decision in their description. The checklist, as it is now, run over each merge's diff lists at least one item for 69 of them: most often `e2e-flaky` (31), `skill-references` (26), `router-suite-reads-state` and `siblings-read-state-dist` (11 each).
- **Decided (the author, 2026-12-20, as recommended): both stay in observe mode.** `gate-changes` could fail a pull request whose description names no decision, but none has needed it yet: revisit it when one does. The checklist is advice by nature: an item listed for 62 % of the merges is a reminder, not a verdict.

### 4.6 A second article: what it added (decided 2026-12-24)

Boris Cherny's [thread on how he uses Claude Code](https://x.com/bcherny/status/2135821783450460597) (2026-12-24) and the article it links to, [on code review](https://claude.dev/blog/solving-code-review-at-anthropic/), were compared with the repository. Most of it was already here from this study: the `verify` skill, the visible gate changes, `failOnFlakyTests`, the size limits. The author took five additions, each in its own pull request but the first two:

1. **[REVIEW.md](../REVIEW.md).** §2.8 has the review skill read it, and the file did not exist.
2. **[SECURITY.md](./SECURITY.md)**, a threat model. What wcstack trusts and what it leaves to the page was spread over the package READMEs and csp.md.
3. **A weekly deep run** of the exhaustive and property tests, which a pull request runs shallow and only for the packages it selects.
4. **CI on pull requests to `release/*`**, which had none.
5. **The e2e suite in parallel jobs.**

Not taken: approving pull requests automatically. A release ships from main, and main has no branch protection.

### 4.7 Mutation testing on the lines a pull request changes (#958, added 2026-12-25)

The coverage thresholds are close to 100 %, but coverage only says that a test ran the line. Breaking the code a little and looking whether a test fails showed that in debounce no test notices 86 of 669 changes: with the `event.preventDefault()` its README describes removed, every test still passes.

`mutation.yml` runs [mizchi/mutator](https://github.com/mizchi/mutator) over the lines a pull request to main changes, and says the changes no test noticed as warnings on the diff and in the job summary.

- **Observe mode.** What it finds never fails the pull request: some of the changes alter no behaviour. Whether to keep it is decided after about ten pull requests.
- **The changed lines only.** `state` alone has 16,742 mutants, and running them all would take about a day.
- **Not on pull requests to `release/**`.** One that merges main would go over the lines main's own pull requests already did.
- **Left out:** the generated copies (`src/protocol/`, `operationLane.ts`, `platformCapability.ts`), and `mcp` (its baseline alone takes over a minute, and none of its mutants has been tried yet).
- **At most ten warnings a step.** That is GitHub's limit; the job summary has them all (since the `gap` lines below: mutator's own list stops at 20 a group).

This job alone uses Node 24. It installs mutator and Vitest 4.1 without saving them: three lockfiles have a Vitest older than 4.1, which cannot run single tests by id.

**Updated 2026-12-29: mutator 0.5.15 on Vitest 4.1, four sessions.** mutator 0.5.10 needed Vitest 5, and on it the tests of `state` (46 failures, since `string/page.test.ts` came with its snapshots) and `server` (2) failed before any mutant ran: from #1053 on, a change to `state` got no result, only a warning that mutator did not finish. mutator now also supports Vitest 4, so the job runs the tests as CI does, and `testing` is no longer left out.

The update alone does not make a run faster: over #1047's change to `state`, 192 mutants (0.5.10) and 194 (0.5.15) were done in the same 300 s. The sessions do. On the four CPUs of this measurement the first 191 of the 219 mutants took 3 min 9 s with four sessions against 4 min 42 s with two, both with the dry run (about 80 s); of the 28 slow ones left, 280 s did 11 against 7; `router` over #1065 took 141 s against 161 s. The verdicts were the same.

**The results are analysed and reported (the author, 2026-12-29).** The author analysed the results of the first 29 pull requests with a job (126 jobs, 830 survivors, 9 jobs that had stopped before any mutant) and found, beside one survivor in `storage`, a defect: an error lost when a save fails inside a notification. The list alone did not say it, and nobody was reading the list. So the author made the analysis a step of its own. Its form was chosen by Claude, for the author to change:

- **When: once a week, over the pull requests merged since the last report.** Not on each pull request: the job is in observe mode and holds nothing back, and a gap is judged better with the ones around it.
- **Who: Claude, with the `mutation-report` skill** (`.claude/skills/mutation-report/`). CI cannot do it: telling a defect from a gap in the tests, or from a change nothing can see, means running the code.
- **Where: one issue per report**, with the order of fixes, the evidence for each, and what was not measured. The fixes are pull requests of their own.
- **From what: `scripts/mutation-report.mjs`**, which reads the jobs' logs. It counts the jobs that tried nothing apart from those that found nothing. The job now writes a `gap` line for each undetected mutant, with its key and its place. Over the author's period it gives the author's numbers.
- **What is judged once stays judged:** a mutant the author agrees is equivalent goes in the package's `mutator.accepted.json`, with the reason.

### 4.8 The e2e browsers, and a weekly run on the latest ones (decided 2026-12-25)

Playwright was pinned to 1.61.1 (Chromium 149, Firefox 151) from June 2026. In 149 a row's clone took the shadow root's registry; in 151 it no longer did, so #956 was in every Chrome from then on, and the suite stayed green until someone met the empty rows in Chrome 158. The Playwright with Chromium 151 had been out since July.

- **Decided (the author, 2026-12-25, as recommended): Playwright 1.66.1 (Chromium 161, Firefox 162), and a weekly run on the latest one.** `e2e.yml` runs on main every Sunday with `@playwright/test@latest` in place of the lockfile's, and a failure opens an issue. Playwright's Chromium is ahead of Chrome's stable channel (161 with 159 stable, on 2026-12-24), so the run tells before most readers' browsers change. A pull request keeps the pinned browsers: a browser's change must not fail an unrelated change. When the weekly run is green, raising the pin is a lockfile change; when it is not, the fix goes with it.
- **Not taken: Chrome stable on every pull request.** It would stop unrelated pull requests, and it leaves Firefox out.
- **What the new browsers changed, in three specs.** Chromium has `DeviceOrientationEvent.requestPermission()` (in 153, not in 151), so stamp-rally waits for a tap there as on an iPhone; Firefox has Picture-in-Picture, and words its warning about an unknown policy name differently; London's winter time is `GMT` or `GMT+0`, by the version (158 and 159 differ).
- **A defect in the app, found on the way.** With the question answered and the sensors then turned off in Chrome's site settings, stamp-rally's device check stayed at "checking": it took the browser for an iPhone, which has no such settings. The settings go first now.
- **A dropped reading.** Chromium 161 now and then fires no `deviceorientationabsolute` for a single emulated reading given just after the sensor started (1 of 15 runs, seen with a listener of the test's own). A phone keeps giving readings, so the spec gives the reading again while it waits.
- **Back within milliseconds of Back.** Coming back to town-archive's list, Firefox 162 sometimes scrolls to the top by itself about 10 ms after the page put the list in place, though `history.scrollRestoration` is `"manual"` and no script scrolls (6 of 38 rounds; Firefox 151: none of 32). It needs the Backs a few milliseconds apart: with 50 ms between them, none of 62. The spec now goes back once the page before has been painted (none of 186), as a person does; the app is unchanged. No page smaller than the app reproduces it yet, so it is not reported to Mozilla.
- **What is given up:** nothing runs in Chromium 149 any more. #984 was the last change checked there.

### 4.9 A merge queue on main (decided 2026-12-30)

`main` had no protection, and nothing ran on it after a merge. Of the 78 pull requests merged from 2026-12-24 to 12-29, 24 had another one merged after their CI had started, so what reached `main` had not been tested as it stood. No broken `main` was found. A pull request was also merged with its e2e red (#1047, a flaky test, fixed in #1049).

- **Decided (the author, 2026-12-30): no push to `main` without a pull request, and a merge queue.** The queue tests each pull request merged with `main` and with what is ahead of it, up to two at once, and takes out the one that fails. `ci-gate` and `e2e-gate` are the required checks: one job each, because the jobs behind them run or not by what a change touches, and a required check that never reports holds the queue.
- **Only the release pushes past it.** `release.yml` pushes the version bump after the npm publish, and the workflow's own token cannot be put on a ruleset's bypass list. Deploy keys are disabled in the organization, so the author chose a GitHub App (`wcstack-release`, contents write, this repository only). The run checks before it publishes that the App may push.
- **A release and the queue keep apart.** The release refuses to start while the queue holds anything. In the queue, `ci-gate` waits for a running release to end.
- **Tried first on a branch of its own** (`mq-trial`, 2026-12-30, #1086 – #1088). The first pull request was in after 6 min 48 s. The second, which failed only once merged with the first, was taken out; the third was rebuilt without it and went in. A plain merge and the workflow token's push were refused, and the App's push went through; the queue then rebuilt what it held on the moved base.
- **Its cost:** CI runs once more per merge, and when a pull request is taken out, the ones behind it start over (the third took about 15 minutes). The superseded runs are not cancelled.
- **Not tried:** a whole `release.yml` run with the App, and the queue waiting for a real release. The next release is the first of both.

### 4.10 A property test of the SSR hydration (decided 2026-12-30)

The author had an article on the verification of agents' work ([Ben Holmes, Warp](https://www.warp.dev/blog/fix-your-agent-verification-loop), 2026-12-29) compared with the repository. Most of it was in place. One gap: the property tests covered the client's updates (§2.5 (a)) and the two server renderers against each other, but not the page between them, where the client adopts the server's DOM.

- **What was added:** `e2e/tests/ssr-hydration.property.spec.ts`. It draws a random page with the renderer of `@wcstack/server-lite`, has the browser adopt it, and compares it with the same page drawn by the client alone, then again after each of up to six random writes. Three laws: the two look the same, no element of the server's is thrown away, and nothing is reported.
- **Why the second law.** A page that does not adopt a branch draws it again, and it looks the same. Of four defects put into `ssr.ts` by hand, the comparison of what is shown found one, and this law the other three, all within the 200 pages (the last at the 92nd). The first prototype had only the comparison and missed one of them in 400 pages.
- **Why a browser.** The happy-dom of the state tests breaks a `<template>` inside a table inside a `<template>` while parsing, so the client's page cannot be drawn there.
- **How much:** 200 pages in the e2e suite (about 4 s), the same ones every time, so that a random find does not fail an unrelated pull request; new ones for ten minutes a week in `deep.yml`. The first 9,800 pages, prototype included, showed no defect.
- **Not covered:** custom elements, volumes, `<wcs-router>`, and what a reader typed before the hydration.

### 4.11 A look at the changed screen (on trial since 2026-12-30)

From Ben Holmes, [Fix your agent verification loop](https://www.warp.dev/blog/fix-your-agent-verification-loop): an agent operates the built page and leaves screenshots. The specs hold what someone thought to assert; a reviewer of a layout change saw only the diff.

- **What:** the `screen-check` skill (`.claude/skills/screen-check/`). The agent operates the page as a person does, at two widths, looks at each screenshot, and writes in the description what it did, what it saw and what it did not check.
- **Where:** pull requests that change an example or the devtools overlay only. `scripts/diff-checklist.json` says when. Its paths match 8 of the last 60 merged pull requests.
- **Not a gate.** CI does not wait for it, and it replaces no spec. A defect it finds gets a spec when an assertion can hold it.
- **The images** go on the pull request's own branch in one commit and come off in the next, and the description links them by the first commit (the author, 2026-12-31). The diff never has them; main's history keeps them, about 200 KB for two, so they are few and small. From a cloud session no place outside the branch took them: the attachment upload was refused by its proxy (`415`, JSON only), and a ref outside the branches by the git data API and by `git push` (`403`). Attaching them only in the project thread was the other choice.
- **The first look** (the devtools playground and the color palette, 1280 and 375 wide) found one defect, with every spec green: docked to the right on a 375 px screen, the overlay is 420 px wide and its left 45 px, the start of the State pane, is off the screen.
- **To decide after about ten such pull requests:** keep it, widen it, or drop it.

### 4.12 Tests of what `$remote` means, and of who waits (decided 2027-01-01)

Thirteen defects of `$remote`, the hub and `@wcstack/sync` were found after 5.5.0, most of them by somebody other than the author. The random test there asks whether everybody ends equal, with one configuration and a store that always answers, and measures no time.

- **The model test** (`packages/sync/__tests__/model.test.ts`). Two pages and the real hub go one message and one answer of a store at a time. Cuts, a store that never answers, another program's write and a restart are steps too. The laws are about what was meant: a value is only where it was written, what was not saved is told, nothing unseen is written over (`guard`). #1109 ends with everybody equal, on the wrong row.
- **The waiting test** (`packages/sync/__tests__/waiting.test.ts`) counts on a virtual clock how long one person's work keeps another waiting, each with a limit of about twice what was measured.
- **On the versions before their fixes**, the prototypes of the two showed 11 of the 13. Of 10 defects put into `remote.ts` by hand, the unit tests noticed 8, the model 4 and the old random test 2: it adds to the unit tests, and does not replace them.
- **What it found while it was added:** `sync.error` that went away too soon, and a server that stayed on a value its database did not have.
- **How much:** 1,500 plays for each of six settings with a fixed seed in a pull request (about 20 s); new seeds for ten minutes a week in `deep.yml`.
- **The rule:** a new feature of `$remote` first adds its step and its law to the model.
- **Not covered:** `windows`, a third person, several rooms or servers, messages that overtake each other, the WebSocket itself, and a rule whose meaning is wrong (#1110).

### 4.13 The README's `$remote` in a browser, and a reader of the public documents only (decided 2027-01-02)

- **The browser test** (`e2e/tests/remote-readme.spec.ts`) takes the code out of the READMEs of `@wcstack/sync` and `@wcstack/state` and runs it as written. Only what the reader has to write is added. The page is opened over plain http under a name that is not localhost, so it is no secure context. A README that no longer fits fails the test. In another test, somebody who is signed in sends the two servers about thirty things they should not; neither may stop, and nobody else's page may change.
- **The reader** (`.claude/skills/docs-reader`). An agent with an empty context gets the READMEs, the built packages and a situation, not the name of the feature, and builds a small app. It writes down each place where it had to guess. Once per new public feature, before the pull request; not a gate.
- **What the two found while they were added:** the README's own server for `createStateHub` stopped at one empty message of somebody signed in, and its `guard` example did not close after "Keep theirs" (both corrected). `guard` keeps the last refused value of a place only, so somebody who types on while another types too lost the first part of it (corrected after: the page holds the text until the person chooses, [remote-state-design.md](remote-state-design.md) §3). The model test and the unit tests could not see any of them: the code did what its author meant.
- **Not covered:** other browsers than Chromium, a proxy that ends TLS, a peer that floods the server.
