---
name: screen-check
description: Operate the built page in a browser the way a person would, look at it, and put the screenshots and what was done and seen in the pull request. Use before opening a pull request that changes what an example app or the devtools overlay shows (examples/**, packages/*/examples/**, packages/devtools/src/**), and when asked to check a screen.
---

# screen-check

The e2e specs assert what someone thought of. This is for the rest: a label cut off, a panel wider than the phone, a focus ring gone, a button under another. It is a look, not a gate: nothing in CI waits for it, and it replaces no spec.

**Scope, while it is on trial:** the examples and devtools only. A change there that no one can see (a comment, a refactor with the same markup and styles, a server route) needs none: say so in one line of the pull request.

## Steps

1. **Serve the page from the working tree.** `node scripts/verify.mjs --stale-dists` lists the packages whose dist is older than their committed src; build those the page loads (`npm ci && npm run build` in the package), and the ones you changed. Put the dists back afterwards (`git restore packages/<pkg>/dist`).
   ```bash
   PORT=4180 node e2e/serve.mjs      # http://127.0.0.1:4180/examples/<name>/
   ```
   An example that needs its own server (examples/README.md): run its `server.js` with `WCS_LOCAL=1`, which serves the local dists too.
2. **Take the "before" when the change alters a screen that was there**: the same steps on the base, from `git fetch origin main && git worktree add --detach <scratch dir> FETCH_HEAD`, served on another port. A new screen has none.
3. **Operate it** with a throwaway Playwright script kept outside the repository. Click, type and press keys as a person does (`getByRole`, not `evaluate`), and print `pageerror` and console errors and warnings. Go through:
   - what the change is for, from start to end, and once more after a reload when something is stored;
   - what it could have broken beside it;
   - a width of 1280 and of 375, a long text, an empty list, and the keyboard alone, where the screen has them.
4. **Open every screenshot and look at it.** A screenshot nobody looked at shows nothing. Compare it with the "before", not with what the code says. What looks wrong is fixed, or, when it was there before, reported apart (REVIEW.md, Pre-existing).
5. **Keep the few that show the change**: usually one or two, before and after, at most six, at `deviceScaleFactor: 1`: they stay in main's history for good. The repository is public: only the example's own data, no local path, account or token.
6. **Put them on the branch, and take them off again in the next commit.** The pull request's diff then never has them, and the first commit still serves them, before and after the merge:
   ```bash
   mkdir screen-check && cp <scratch dir>/{before,after}.png screen-check/
   git add screen-check && git commit -m "chore: screenshots for the pull request (removed in the next commit)"
   git rev-parse HEAD                # the <sha> of the links
   git rm -rq screen-check && git commit -m "chore: remove the screenshots, kept in the previous commit"
   git push
   ```
   Do not rebase or squash the two away: the links need the first one.
7. **Write it in the pull request**, in the description's language, keeping the rest as it is:
   ```markdown
   ## Screen check

   | Before | After |
   |---|---|
   | ![before](https://raw.githubusercontent.com/wcstack/wcstack/<sha>/screen-check/before.png) | ![after](https://raw.githubusercontent.com/wcstack/wcstack/<sha>/screen-check/after.png) |

   - Operated: <page, widths, the steps>
   - Saw: <what changed from before to after; the console>
   - Not checked: <a browser, a device, a state you did not try>
   ```
   Open each link once: it answers `200`. "Not checked" is never empty: a headless Chromium is not Safari, and not a phone.
8. **When a later commit changes the screen again**, take new shots the same way and rewrite the section. An old picture lies.

A defect found here gets a spec in `e2e/` when an assertion can hold it.
