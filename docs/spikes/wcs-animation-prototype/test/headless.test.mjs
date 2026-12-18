// The element under happy-dom (SSR with @wcstack/server, unit tests), across the versions wcstack's packages
// have installed. Without a Web Animations API it must load, report `supported: false` and turn every command
// into an errorInfo instead of throwing. Where happy-dom brings one, this records how far it carries the element.
// Usage (after `npm ci` in packages/fullscreen, packages/state and packages/server):
//   node test/headless.test.mjs [--packages=<packages dir>]
// It reads happy-dom from those three packages' node_modules (20.10.6, 20.14.5 and 21.0.4 on 2026-12-06) and
// prints the version it found.
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const packages = path.resolve(args.packages ?? path.join(import.meta.dirname, "../../../../packages"));
const installs = ["fullscreen", "state", "server"].map((pkg) => {
  const dir = path.join(packages, pkg, "node_modules/happy-dom");
  return { pkg, version: JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).version, url: pathToFileURL(path.join(dir, "lib/index.js")).href };
});

let failures = 0;
function check(label, ok, detail) {
  if (ok) console.log(`  ok   ${label}`);
  else {
    failures++;
    console.log(`  FAIL ${label}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  }
}
const note = (label, value) => console.log(`  note ${label}: ${JSON.stringify(value)}`);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

let run = 0;
for (const { pkg, version, url } of installs) {
  const { Window } = await import(url);
  const window = new Window();
  // what a happy-dom test environment (vitest) or @wcstack/server exposes as globals
  for (const name of ["HTMLElement", "customElements", "CustomEvent", "Event", "document", "Animation", "KeyframeEffect"]) {
    if (window[name] === undefined) delete globalThis[name];
    else globalThis[name] = window[name];
  }
  globalThis.matchMedia = window.matchMedia.bind(window);
  await import(`../public/wcs-animation.js?run=${++run}`);
  const has = typeof globalThis.Animation === "function" && typeof globalThis.KeyframeEffect === "function";
  console.log(`\n=== happy-dom ${version} (packages/${pkg}): Web Animations API ${has ? "present" : "absent"}`);

  const el = window.document.createElement("wcs-animation");
  el.innerHTML = "<div>card</div>";
  const events = [];
  for (const type of ["play-state-changed", "finished", "canceled", "error-info-changed", "trigger-changed"]) {
    el.addEventListener(`wcs-animation:${type}`, (e) => events.push(`${type}=${JSON.stringify(e.detail?.code ?? e.detail)}`));
  }
  let thrown = null;
  try {
    el.keyframes = [{ opacity: 0 }, { opacity: 1 }];
    el.timing = { duration: 60 };
    window.document.body.append(el);
    for (const command of ["pause", "play", "pause", "reverse", "restart", "finish", "cancel", "sync"]) el[command]();
    el.restartOn = 1;
    el.restartOn = 2;
    el.trigger = true;
  } catch (error) {
    thrown = String(error?.stack ?? error);
  }
  check("inputs, a connect and every command throw nothing", thrown === null, thrown);
  check(`supported is ${has}`, el.supported === has);

  if (!has) {
    check("playState stays idle and no playState event is sent", el.playState === "idle" && !events.some((e) => e.startsWith("play-state-changed")), events);
    check("the failure is in errorInfo: capability-missing", el.errorInfo?.code === "capability-missing", el.errorInfo);
    check("trigger fell back to false at once (nothing ran)", el.trigger === false && events.includes("trigger-changed=false"), events);
  } else {
    await sleep(400); // far longer than the 60 ms the restarts above ask for
    note("events of the sequence above, and of the 400 ms after it", events);
    note("playState 400 ms after a 60 ms restart", el.playState);
    note("errorInfo", el.errorInfo);
  }
  try {
    el.remove();
  } catch (error) {
    thrown = String(error?.stack ?? error);
  }
  check("a disconnect throws nothing and leaves playState idle", thrown === null && el.playState === "idle", thrown ?? el.playState);

  if (has) {
    // D-14: the document @wcstack/server renders carries data-wcs-server
    window.document.documentElement.setAttribute("data-wcs-server", "orchestrated");
    const ssr = window.document.createElement("wcs-animation");
    ssr.innerHTML = "<div>card</div>";
    ssr.setAttribute("autoplay", "");
    const sent = [];
    for (const type of ["play-state-changed", "finished", "error-info-changed"]) ssr.addEventListener(`wcs-animation:${type}`, () => sent.push(type));
    ssr.keyframes = [{ opacity: 0 }, { opacity: 1 }];
    ssr.timing = { duration: 60 };
    window.document.body.append(ssr);
    ssr.restart();
    await sleep(200);
    check("D-14 in a server render, autoplay and commands start nothing and report no failure", ssr.playState === "idle" && sent.length === 0 && ssr.errorInfo === null, { playState: ssr.playState, sent });
    ssr.remove();
  }
  await window.happyDOM?.close?.();
}

console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
