---
name: docs-reader
description: Have somebody who has read only the public documents build a small app with a feature, run it, and report where they had to guess. Use before opening a pull request that adds a public feature or changes what a README tells people to write (first of all `$remote`, `@wcstack/state/hub` and `@wcstack/sync`), and when asked to check the documents by using them.
---

# docs-reader

The author of a feature knows what the README forgot to say, so neither their tests nor their review finds it. Here an agent with an empty context builds something from the documents and the built packages alone. Where it stops, guesses or ends with something wrong, the document or the feature is at fault. It is the small form of a seam app ([docs/seam-apps.md](../../../docs/seam-apps.md)): one feature, one sitting, nothing kept in `examples/`. It is a look, not a gate.

**Not needed** for a change no reader can see (a refactor, a fix that makes the code do what the README says already): say so in one line of the pull request.

## Steps

1. **Make the room**: a folder outside the repository with what a user would have, the working tree's version of it. Build the packages first when their dist is behind (`node scripts/verify.mjs --stale-dists`); put the dists back afterwards (`git checkout -- packages/<pkg>/dist && git clean -fdq packages/<pkg>/dist`).
   ```bash
   ROOM=$(mktemp -d) && cp README.md AGENTS.md "$ROOM" && (cd "$ROOM" && npm init -y && npm pkg set type=module)
   for p in state sync; do (cd packages/$p && npm pack --silent --pack-destination "$ROOM"); done
   (cd "$ROOM" && npm install ./*.tgz ws && find node_modules/@wcstack \( -name '*.map' -o -name CHANGELOG.md \) -delete)
   ```
   The READMEs are in `node_modules/@wcstack/*/`. The maps go because they carry the sources.
2. **Write the brief: a person and their situation, not the feature.** "Two nurses fill in one hand-over sheet on the ward's own network; nobody may lose what they typed" — not "use `guard`". Whether the reader finds the feature is part of the question. Name at least one circumstance that the README's example does not have: plain http on a LAN, another kind of value, a slow database, a second list. Say what has to be true at the end, in words that can be checked.
3. **Give it to a new agent** (not a fork: it must not know this conversation) with the brief, the room's path, and these rules:
   - read only the room; not the repository, the sources, the tests, the web's copies of them, nor the code in `dist/` beyond the `.d.ts`;
   - run what you write, in a browser and with two people;
   - when the documents do not answer, guess as a user would and go on. Write it down at once: what you looked for and where, what you guessed, what happened;
   - do not improve the packages or the documents;
   - hand back the app, the log, and what you could not get to work.
4. **Operate the app yourself** against the end stated in the brief, and do what a hostile or careless user does. What the reader believes to work and does not is the best finding there is: nothing told them.
5. **Reproduce every entry of the log** before believing it. A first-time reader's diagnosis is often wrong; that they stopped there is not. Sort them as seam apps do: a defect, a gap of the lint, a gap of the documents, a question of design.
6. **Act.** A gap of the documents that belongs to the change is fixed in the same pull request, both languages. A defect gets its test in its package. The rest is named in the pull request. An example in a README that turned out wrong is added to what `e2e/tests/remote-readme.spec.ts` runs, when it is about `$remote`.
7. **Say it in the pull request**, in a few lines: the brief, what the reader built, each finding with what became of it. No findings is a result too.

Once per feature is enough. Do not go round until the reader is silent: after the fixes, check those places yourself.
