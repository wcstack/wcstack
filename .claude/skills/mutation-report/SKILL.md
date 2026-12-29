---
name: mutation-report
description: Analyse what the mutation job (mutation.yml) found in the pull requests merged to main since the last report, and report it as a GitHub issue — which undetected mutants point at a defect or a real gap in the tests, in what order to fix them, and what was never measured. Use once a week, or when asked to analyse or report the mutation testing results.
---

# mutation-report

The job says which small breaks no test noticed. It does not say which of them matter: most lead nowhere, and some change nothing anyone could see. This is the step that decides, by running the code. The first report (2026-12-29) began at a surviving mutant in `storage` and ended at a real defect beside it: an error lost when a save fails inside a notification.

It reports. It does not change `src` or the tests: the fixes are pull requests of their own, after the author has seen the order.

## 1. Collect

The period starts where the last report ended: the end time in the title of the newest issue called `Mutation report: …`, open or closed (the first one starts at 2026-12-29T00:00Z).

```bash
gh api 'repos/wcstack/wcstack/issues?state=all&per_page=100' -q '.[] | select(.title | startswith("Mutation report: ")) | .title' | head -1
node scripts/mutation-report.mjs --since <end of the last one> --until <now> > /tmp/mutation.md   # --json for the same as data
```

If no pull request in the period had a mutation job, stop and say so; open no issue.

Read the first lines before the gaps. **A job that stopped before any mutant, or was cut by the time budget, found nothing because it tried nothing.** Say what was not measured, and why (the log names the failing test). If one package stops again and again, that comes before any gap: until it runs, its changes are not checked.

## 2. Choose

Do not go through the list from the top. Look first at what a user would lose if the code really broke there:

1. an operation's result told wrong: an error lost, a failure shown as success, an older operation that wins (REVIEW.md, "What failure looks like here");
2. data or input mixed up, lost or sent to the wrong place; anything at a trust boundary (docs/SECURITY.md);
3. behaviour a README promises and no test checks;
4. cleanup and limits: a timer or listener left behind, a boundary value, a loop that does not end.

Leave for last: message texts, development tools' display, tag names in `config.ts`, and mutants that no input can tell apart. Ten gaps understood are worth more than a hundred classified. The number of gaps in a package is not a priority. `packages/server/src/lite/` is a generated copy of `packages/server-lite/src/`: judge a gap that is in both once, at the source.

## 3. Establish

Read the code around each chosen gap, not only the mutated expression, and compare it with the README and the design document. Then put it in one of these, by running it at today's main, never from the look of it:

- **Defect**: the unmutated code does the wrong thing. Give the shortest sequence that shows it, with the expected result and where that is written.
- **Test gap**: the code is right and a break would go unseen. Give the smallest input for which the original and the mutant differ, and both results. A test for it must pass on the original and fail on the mutant.
- **Needless code**: a guard no caller needs. Name the callers you checked. It is removed, not tested.
- **Equivalent**: nothing public can tell the two apart. Say why.
- **Open**: not established. Say what is missing. This is a valid result; a guess is not.

To try a mutant, make the change by hand and run the package's test, or run the job's tool in a scratch worktree (Node 24, the versions in `mutation.yml`): `node_modules/.bin/mutator --only <key>`. Put everything back afterwards.

## 4. Report

One issue, in Japanese, titled `Mutation report: <since> – <until>` with the script's two times (the next report reads the second). In this order:

1. **The one thing to do first**, in two or three sentences, and why.
2. **修正順**: a table — priority, target, the grounds, when it is done. Defects first (P1), then test gaps by what a user would lose, then what is held back.
3. **Each defect and test gap**: the steps, the original against the mutant, the test to add, the pull request it came from, the key and `file:line`.
4. **判断した結果、直さないもの**: equivalent and open ones, each with its reason.
5. **計測できなかった範囲**: the stopped and cut jobs, with links.
6. **件数**: the script's totals, and how many gaps were looked at out of how many. Survivors are not a count of defects, and the totals are not a score of the code; say neither.

A defect that crosses a trust boundary does not go in the issue: the repository is public. Tell the author, and use a private advisory (docs/SECURITY.md).

Then tell the author, with the link: the first thing to do, and what they have to decide.

## 5. After the author's answer

- A defect or a test gap becomes a pull request that names the issue. If the run shows the mutant is now `Killed`, it is done.
- An equivalent mutant the author agrees with goes in `packages/<pkg>/mutator.accepted.json`, in the same pull request (`mutator accept <key> --reason "…"` writes it). From then on neither the job nor the next report names it. Do not accept a mutant to make the list shorter: an open one stays open.
- Close the issue when every item is merged, accepted or declined.
