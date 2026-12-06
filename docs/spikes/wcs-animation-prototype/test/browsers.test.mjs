// The prototype in real browsers. Each check names the decision (D-n) it is evidence for; the README maps
// them to the open points of docs/animation-tag-design.md.
// Usage (after `npm ci` and `npx playwright install` in e2e/):
//   node test/browsers.test.mjs [--browser=chromium|firefox|webkit] [--e2e=<e2e dir>]
import { createRequire } from "node:module";
import path from "node:path";
import { start } from "../server.mjs";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
// @playwright/test is read from the repository's e2e/ (or the directory --e2e names)
const e2eDir = path.resolve(args.e2e ?? path.join(import.meta.dirname, "../../../../e2e"));
const pw = createRequire(path.join(e2eDir, "package.json"))("@playwright/test");
const browsers = ["chromium", "firefox", "webkit"].filter((name) => !args.browser || args.browser === name);

const server = await start();
const base = `http://127.0.0.1:${server.address().port}`;

/** label → browser → { ok, detail } (checks) or { value } (notes: recorded, never failing) */
const checks = new Map();
const notes = new Map();
let current = "";
let failures = 0;

function check(label, ok, detail) {
  if (!checks.has(label)) checks.set(label, {});
  checks.get(label)[current] = { ok: !!ok, detail };
  if (ok) console.log(`  ok   ${label}`);
  else {
    failures++;
    console.log(`  FAIL ${label}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
  }
}

function note(label, value) {
  if (!notes.has(label)) notes.set(label, {});
  notes.get(label)[current] = value;
  console.log(`  note ${label}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
}

const text = (page, selector) => page.textContent(selector);
const until = (page, fn, arg, timeout = 4000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);
const untilText = (page, selector, value, timeout) =>
  until(page, ([s, v]) => document.querySelector(s)?.textContent === v, [selector, value], timeout);
const frames = (page, count) =>
  page.evaluate((n) => new Promise((done) => {
    const step = () => (n-- > 0 ? requestAnimationFrame(step) : done());
    step();
  }), count);
const opacity = (page, selector) => page.evaluate((s) => Number(getComputedStyle(document.querySelector(s)).opacity), selector);
/** Reads the element's computed opacity in every animation frame, from now until stopSampling(). */
const startSampling = (page, selector) =>
  page.evaluate((s) => {
    const box = document.querySelector(s);
    // each run owns its samples: a run that has not seen its stop yet must not write into the next one
    const run = { samples: [], on: true };
    window.__run = run;
    const tick = () => {
      run.samples.push(Number(getComputedStyle(box).opacity));
      if (run.on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, selector);
/** `snapBackFrames`: frames that showed the start value (1) again after the animation had begun to fade. */
const stopSampling = async (page) => {
  const samples = await page.evaluate(() => { window.__run.on = false; return window.__run.samples; });
  const started = samples.findIndex((v) => v < 0.95);
  return {
    frames: samples.length,
    moved: samples.some((v) => v > 0.25 && v < 0.95),
    snapBackFrames: started < 0 ? -1 : samples.slice(started).filter((v) => v > 0.95).length,
    last: samples.at(-1),
  };
};
const near = (a, b, eps = 0.02) => Math.abs(a - b) <= eps;
/** What the element's own Animation says (the prototype keeps it on `_core._animation`). */
const probe = (page, selector) =>
  page.evaluate((s) => {
    const a = document.querySelector(s)._core._animation;
    return a && { playState: a.playState, currentTime: a.currentTime, playbackRate: a.playbackRate, replaceState: a.replaceState, duration: a.effect.getTiming().duration };
  }, selector);

async function open(browser, path, options = {}) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.problems = [];
  page.warnings = [];
  page.on("pageerror", (e) => page.problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") page.problems.push(`console.error: ${m.text()}`);
    if (m.type() === "warning") page.warnings.push(m.text());
  });
  // every playState change any <wcs-animation> announces, in order
  await page.addInitScript(() => {
    window.__log = [];
    document.addEventListener("wcs-animation:play-state-changed", (e) => {
      window.__log.push({ key: e.target.id || `${e.target.dataset.kind}:${e.target.dataset.id}`, state: e.detail });
    });
  });
  await page.goto(`${base}/${path}`);
  await page.evaluate(() => document.querySelector("wcs-state").connectedCallbackPromise);
  return page;
}

// --- basic.html: commands, playState, occurrences, input changes, failures ---

async function basic(browser) {
  console.log("\n-- basic");
  const page = await open(browser, "basic.html");

  // D-12
  await page.click("#pause");
  check("D-12 pause() before the first play does nothing", (await text(page, "#play-state")) === "idle" && (await probe(page, "#pulse")) === null);

  // D-1: playState follows commands and the finish event
  await page.click("#play");
  check("D-1 play → state reads running", await untilText(page, "#play-state", "running"));
  await page.click("#pause");
  const pausedReached = await untilText(page, "#play-state", "paused");
  // pause() is pending for a frame (P2): `paused` is read at once, the position stops a frame later
  await until(page, () => document.querySelector("#pulse")._core._animation.pending === false);
  const t1 = (await probe(page, "#pulse")).currentTime;
  await page.waitForTimeout(120);
  const t2 = (await probe(page, "#pulse")).currentTime;
  check("D-1 pause → state reads paused, and it holds its position", pausedReached && t1 === t2 && t1 > 0, { t1, t2 });
  await page.click("#play");
  await untilText(page, "#play-state", "running");
  check("D-1 it ends → state reads finished", await untilText(page, "#play-state", "finished"));

  // D-9 / D-11: the occurrence reaches $on through the event token
  await untilText(page, "#finish-count", "1");
  check("D-9 finished → $on through eventToken.finished", (await text(page, "#finish-count")) === "1" && (await text(page, "#last-finish")) === '{"direction":"normal","skipped":false}', await text(page, "#last-finish"));

  // D-1: an input change that turns finished back into running is read again (P7)
  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => { s.pulseTiming = { duration: 5000, easing: "linear" }; }));
  check("D-1 a longer duration from state → finished goes back to running in state", await untilText(page, "#play-state", "running"));
  await page.click("#cancel");
  await untilText(page, "#cancel-count", "1");
  check("D-9 cancel → idle, and canceled reaches $on", (await text(page, "#play-state")) === "idle" && (await text(page, "#cancel-count")) === "1");

  // D-13: what a write under the bound path does
  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => { s.pulseTiming = { duration: 600, easing: "linear" }; }));
  await frames(page, 2);
  check("D-13 replacing the timing object reaches the effect", (await probe(page, "#pulse")).duration === 600, await probe(page, "#pulse"));
  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => { s["pulseTiming.duration"] = 300; }));
  await frames(page, 2);
  check("D-13 (trap) a write to the sub-path pulseTiming.duration does not reach the element: assign the object", (await probe(page, "#pulse")).duration === 600, await probe(page, "#pulse"));
  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => { s.pulseTiming = { duration: 600, easing: "linear" }; }));
  await frames(page, 2);

  // D-2: play after reverse keeps the WAAPI meaning; restart is forward from the start
  await page.click("#play");
  await untilText(page, "#finish-count", "2");
  await page.click("#reverse");
  await untilText(page, "#finish-count", "3");
  check("D-2 reverse → finished with direction reverse", (await text(page, "#last-finish")) === '{"direction":"reverse","skipped":false}', await text(page, "#last-finish"));
  await page.click("#play");
  await page.waitForTimeout(150);
  const backward = await probe(page, "#pulse");
  check("D-2 play after reverse runs backward (WAAPI, kept)", backward.playbackRate === -1 && backward.currentTime < 600 && backward.currentTime > 200, backward);
  const cancelsBefore = await text(page, "#cancel-count");
  await page.click("#restart");
  await page.waitForTimeout(150);
  const forward = await probe(page, "#pulse");
  check("D-2 restart runs forward from the start", forward.playbackRate === 1 && forward.currentTime > 0 && forward.currentTime < 400 && forward.playState === "running", forward);
  await page.waitForTimeout(100);
  const midway = (await probe(page, "#pulse")).currentTime;
  await page.click("#restart");
  const afterRestart = (await probe(page, "#pulse")).currentTime;
  check("D-2 restart while running goes back to the start", afterRestart < midway && afterRestart < 100, { midway, afterRestart });
  await untilText(page, "#finish-count", "4");
  check("D-2 restart emits no canceled", (await text(page, "#cancel-count")) === cancelsBefore && (await text(page, "#finish-count")) === "4");

  // D-1: what the element cannot see, and sync()
  await page.click("#restart");
  await untilText(page, "#play-state", "running");
  await page.evaluate(() => document.querySelector("#pulse")._core._animation.pause()); // as DevTools would
  await page.waitForTimeout(150);
  const stale = await text(page, "#play-state");
  await page.click("#sync");
  check("D-1 an outside pause is not seen (state stays running) until sync()", stale === "running" && (await untilText(page, "#play-state", "paused")), { stale });
  await page.click("#cancel");
  await untilText(page, "#play-state", "idle");

  // a command emitted by state code
  await page.click("#feedback");
  check("D-9 a command emitted from a state method plays", await untilText(page, "#play-state", "running"));
  await untilText(page, "#finish-count", "5");

  // D-9: failures land in errorInfo, nothing is thrown
  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => { s.pulseFrames = [{ opacity: 1, offset: 1 }, { opacity: 0, offset: 0 }]; }));
  check("D-9 keyframes the browser refuses → errorInfo.code invalid-argument", await untilText(page, "#error-code", "invalid-argument"));
  await page.click("#restart");
  await page.waitForTimeout(100);
  check("D-13 refused keyframes leave the previous effect playing", (await page.evaluate(() => getComputedStyle(document.querySelector("#card")).transform)) !== "none" && (await text(page, "#play-state")) === "running");
  await page.click("#cancel");
  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => {
    s.pulseFrames = [{ transform: "translateX(0px)" }, { transform: "translateX(200px)" }];
    s.pulseTiming = { duration: 200, iterations: Infinity };
  }));
  check("D-9 valid keyframes clear errorInfo", await untilText(page, "#error-code", ""));
  await page.click("#play");
  await untilText(page, "#play-state", "running");
  await page.click("#finish");
  check("D-9 finish() on an endless animation → errorInfo.code invalid-state", await untilText(page, "#error-code", "invalid-state"));
  await page.click("#cancel");
  check("D-9 the next command that succeeds clears errorInfo", await untilText(page, "#error-code", ""));

  check("basic: nothing thrown, no console.error", page.problems.length === 0, page.problems);
  if (page.warnings.length) note("basic: console warnings", page.warnings);
  await page.context().close();
}

// --- basic.html under prefers-reduced-motion: reduce ---

async function reduced(browser) {
  console.log("\n-- reduced motion");
  const page = await open(browser, "basic.html", { reducedMotion: "reduce" });
  check("D-8 the page sees prefers-reduced-motion: reduce", await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches));

  await page.click("#play");
  await untilText(page, "#finish-count", "1");
  const log = await page.evaluate(() => window.__log.map((e) => e.state));
  check("D-8 play skips to the end: playState goes idle → finished, never running", JSON.stringify(log) === '["finished"]', log);
  check("D-8 finished still arrives, marked skipped", (await text(page, "#last-finish")) === '{"direction":"normal","skipped":true}', await text(page, "#last-finish"));

  await page.click("#reverse");
  await untilText(page, "#finish-count", "2");
  check("D-8 reverse skips to the start", (await text(page, "#last-finish")) === '{"direction":"reverse","skipped":true}' && (await probe(page, "#pulse")).currentTime === 0, await probe(page, "#pulse"));

  await page.click("#cancel");
  await untilText(page, "#play-state", "idle");
  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => { s.pulseTiming = { duration: 200, iterations: Infinity }; }));
  await frames(page, 2);
  await page.click("#restart");
  await page.waitForTimeout(150);
  check("D-8 an endless animation is not started, and that is not a failure", (await text(page, "#play-state")) === "idle" && (await text(page, "#error-code")) === "");

  await page.evaluate(() => {
    document.querySelector("#pulse").setAttribute("reduced-motion", "run");
    document.querySelector("wcs-state").createState("writable", (s) => { s.pulseTiming = { duration: 600, easing: "linear" }; });
  });
  await frames(page, 2);
  await page.click("#restart");
  check('D-8 reduced-motion="run" plays anyway', await untilText(page, "#play-state", "running"));

  check("reduced: nothing thrown, no console.error", page.problems.length === 0, page.problems);
  await page.context().close();
}

// --- targets.html ---

async function targets(browser) {
  console.log("\n-- targets");
  const page = await open(browser, "targets.html");
  const display = await page.evaluate(() => ["#by-wrap", "#by-selector", "#by-self"].map((s) => getComputedStyle(document.querySelector(s)).display));
  check("D-5 display follows the mode (contents / none / block)", JSON.stringify(display) === '["contents","none","block"]', display);

  for (const [button, animation, target] of [["#play-wrap", "#by-wrap", "#wrapped"], ["#play-far", "#by-selector", "#far"], ["#play-self", "#by-self", "#by-self"]]) {
    await page.click(button);
    await until(page, (s) => document.querySelector(s).playState === "finished", animation);
    check(`D-5 ${animation} animates ${target}`, near(await opacity(page, target), 0.2), await opacity(page, target));
  }

  await page.click("#play-bad");
  check("D-5 a selector that matches nothing → errorInfo.code invalid-argument", await untilText(page, "#bad-code", "invalid-argument"));
  // the same failure on an element whose data-wcs reads no errorInfo: the diagnostics add-on names it
  await page.waitForTimeout(200);
  const unread = page.warnings.find((w) => w.includes("[wcs/io-error-unobserved]"));
  check("D-9 a failure nothing reads is named by the engine: [wcs/io-error-unobserved] <wcs-animation> (invalid-argument)", !!unread && unread.includes("<wcs-animation>") && unread.includes("(invalid-argument)"), page.warnings);

  await page.click("#play-moving");
  await until(page, () => document.querySelector("#by-state").playState === "finished");
  const before = [await opacity(page, "#one"), await opacity(page, "#two")];
  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => { s.movingTarget = "#two"; }));
  await frames(page, 3);
  const after = [await opacity(page, "#one"), await opacity(page, "#two")];
  check("D-13 a target written from state moves the effect to the new element", near(before[0], 0.2) && near(before[1], 1) && near(after[0], 1) && near(after[1], 0.2), { before, after });

  check("targets: nothing thrown, no console.error", page.problems.length === 0, page.problems);
  await page.context().close();
}

// --- fill.html ---

async function fill(browser) {
  console.log("\n-- fill");
  const page = await open(browser, "fill.html");

  // A: the trap, reproduced through the engine
  await page.click("#play-a");
  await until(page, () => document.querySelector("#a").playState === "finished");
  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => { s.opacityA = "0.5"; }));
  await frames(page, 3);
  const a = await page.evaluate(() => ({ inline: document.querySelector("#box-a").style.opacity, computed: getComputedStyle(document.querySelector("#box-a")).opacity }));
  check("D-3 (trap) with fill: forwards, style.opacity from state is written but not shown", a.inline === "0.5" && near(Number(a.computed), 0.2), a);

  // B: no fill; the end value is written by state on `finished`. Sample every frame for a snap back.
  await startSampling(page, "#box-b");
  await page.click("#play-b");
  await until(page, () => document.querySelector("#box-b").style.opacity === "0.2");
  await frames(page, 8);
  const b = await stopSampling(page);
  check("D-3 without fill, state writing the end value on finished shows no frame at the old value", b.moved && b.snapBackFrames === 0 && near(b.last, 0.2), b);
  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => { s.opacityB = "0.7"; }));
  await frames(page, 3);
  check("D-3 and the next style.opacity from state is shown", near(await opacity(page, "#box-b"), 0.7), await opacity(page, "#box-b"));

  // C: commitStyles() + cancel() on finish
  await page.evaluate(() => { window.__log.length = 0; });
  await page.click("#play-c");
  await until(page, () => document.querySelector("#box-c").style.opacity !== "1");
  await frames(page, 3);
  const c = await page.evaluate(() => {
    let held;
    document.querySelector("wcs-state").createState("readonly", (s) => { held = s.opacityC; });
    return {
      inline: document.querySelector("#box-c").style.opacity,
      state: held,
      playStates: window.__log.filter((e) => e.key === "c").map((e) => e.state),
    };
  });
  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => { s.opacityC = "1"; }));
  await frames(page, 3);
  const shown = await opacity(page, "#box-c");
  check("D-3c (rejected) commit leaves state and the style attribute apart, and state's own value no longer shows", c.inline === "0.2" && c.state === "1" && near(shown, 0.2), { ...c, shownAfterStateWrites1: shown });
  check("D-3c (rejected) a run that ended normally reads running → idle, never finished", JSON.stringify(c.playStates) === '["running","idle"]', c.playStates);

  check("fill: nothing thrown, no console.error", page.problems.length === 0, page.problems);
  await page.context().close();
}

// --- fill-vt.html: the same pattern when <wcs-view-transition> lands a structural update a frame later ---

async function fillVt(browser) {
  console.log("\n-- fill + view-transition");
  const page = await open(browser, "fill-vt.html");
  // the tag animates only once the page has painted (view-transition README, "契約")
  await frames(page, 3);
  await page.waitForTimeout(400);
  note("D-3 view-transition: the browser has document.startViewTransition", await page.evaluate(() => typeof document.startViewTransition === "function"));

  await startSampling(page, "#box-b");
  await page.click("#play-b");
  await until(page, () => !!document.querySelector("#done-b") && document.querySelector("#box-b").style.opacity === "0.2");
  await frames(page, 8);
  const b = await stopSampling(page);
  note("D-3 view-transition: frames back at the old value, no fill + end value written with an if: change", b.snapBackFrames);

  await startSampling(page, "#box-d");
  await page.click("#play-d");
  await until(page, () => !!document.querySelector("#done-d") && document.querySelector("#d").playState === "idle");
  await frames(page, 8);
  const d = await stopSampling(page);
  check("D-3 fill: forwards + cancel from $renderedCallback shows no frame at the old value, with or without a transition", d.moved && d.snapBackFrames === 0 && near(d.last, 0.2), d);
  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => { s.opacityD = "0.7"; }));
  await frames(page, 3);
  check("D-3 and after the cancel, style.opacity from state is shown", near(await opacity(page, "#box-d"), 0.7), await opacity(page, "#box-d"));

  check("fill + view-transition: nothing thrown, no console.error", page.problems.length === 0, page.problems);
  if (page.warnings.length) note("fill + view-transition: console warnings", page.warnings);
  await page.context().close();
}

// --- replace.html ---

async function replace(browser) {
  console.log("\n-- replace");
  const page = await open(browser, "replace.html");
  const run = async (n) => {
    await page.click(`#a${n}-go`);
    await until(page, (s) => document.querySelector(s).playState === "finished", `#a${n}`);
    await page.click(`#b${n}-go`);
    await until(page, (s) => document.querySelector(s).playState === "finished", `#b${n}`);
    await frames(page, 4);
    const replaceState = (await probe(page, `#a${n}`)).replaceState;
    await page.click(`#b${n}-cancel`);
    await frames(page, 3);
    const afterCancel = await opacity(page, `#box${n}`);
    await page.click(`#a${n}-go`);
    await until(page, (s) => document.querySelector(s).playState === "finished", `#a${n}`);
    await frames(page, 2);
    return { replaceState, afterCancel, afterReplay: await opacity(page, `#box${n}`), playState: await text(page, `#a${n}-state`) };
  };
  const kept = await run(1);
  check("D-4 with persist(), the earlier animation is kept and its replay shows", kept.replaceState === "persisted" && near(kept.afterCancel, 0.3) && near(kept.afterReplay, 0.3) && kept.playState === "finished", kept);
  const dropped = await run(2);
  check("D-4 (without) it is removed, and its replay shows nothing", dropped.replaceState === "removed" && near(dropped.afterCancel, 1) && near(dropped.afterReplay, 1), dropped);
  // WebKit sends no `finish` for a removed animation (test/probe-removed-finish.mjs): state stays at running
  note("D-4 (without) what state holds for playState after that replay has ended", dropped.playState);
  check("replace: nothing thrown, no console.error", page.problems.length === 0, page.problems);
  await page.context().close();
}

// --- rows.html ---

async function rows(browser, keyed) {
  const tag = keyed ? "rows + $listKeys" : "rows";
  console.log(`\n-- ${tag}`);
  const page = await open(browser, keyed ? "rows.html?keys" : "rows.html");
  /** Keys of the rows that started playing since the log was last cleared. */
  const played = () => page.evaluate(() => {
    const keys = [...new Set(window.__log.filter((e) => e.state === "running").map((e) => e.key))].sort();
    window.__log.length = 0;
    return keys;
  });
  const settle = async () => {
    await until(page, () => [...document.querySelectorAll("wcs-animation")].every((el) => el.playState !== "running"));
    await frames(page, 2);
  };

  await frames(page, 3);
  check(`D-6 ${tag}: drawing the rows plays nothing`, JSON.stringify(await played()) === "[]");

  await page.click("#by-restart-on li:nth-of-type(2) button");
  await until(page, () => window.__log.some((e) => e.state === "running"));
  const afterBump = await played();
  check(`D-6 ${tag}: restartOn plays only the row whose value changed`, JSON.stringify(afterBump) === '["restartOn:2"]', afterBump);

  // a reorder while that row is still playing
  await page.click("#sort");
  await frames(page, 2);
  const order = await page.evaluate(() => [...document.querySelectorAll("#by-restart-on wcs-animation")].map((el) => el.dataset.id).join(","));
  const moving = await page.evaluate(() => document.querySelector('#by-restart-on wcs-animation[data-id="2"]').playState);
  const afterSort = await played();
  check(`D-6 ${tag}: a reorder plays nothing`, order === "3,2,1" && JSON.stringify(afterSort) === "[]", { order, afterSort });
  note(`D-10 ${tag}: playState of the playing row right after the reorder`, moving);
  await settle();
  await played();

  await page.click("#refetch");
  await frames(page, 3);
  await page.waitForTimeout(100);
  const afterRefetch = await played();
  const stock = await page.evaluate(() => document.querySelector('#by-restart-on wcs-animation[data-id="2"] b').textContent);
  if (keyed) check("D-6 rows + $listKeys: a refetch (all new objects) plays only the row whose value changed", JSON.stringify(afterRefetch) === '["restartOn:2"]' && stock === "26", { afterRefetch, stock });
  else note("D-6 rows: rows that play after a refetch of all new objects, without $listKeys (id 2 changed)", afterRefetch);
  await settle();
  await played();

  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => { s.items = s.items.concat({ id: 4, name: "ピン", stock: 5, flash: false }); }));
  await frames(page, 3);
  const afterAppend = await played();
  check(`D-6 ${tag}: an appended row does not play`, (await page.locator("#by-restart-on li").count()) === 4 && JSON.stringify(afterAppend) === "[]", afterAppend);

  // trigger: state writes true, the element writes false back
  await page.click("#by-trigger li:nth-of-type(1) button");
  await until(page, () => window.__log.some((e) => e.state === "running"));
  const flagDuring = await text(page, "#by-trigger li:nth-of-type(1) .flag");
  const firstId = await page.evaluate(() => document.querySelector("#by-trigger li:nth-of-type(1) wcs-animation").dataset.id);
  const afterFlag = await played();
  await settle();
  const flagAfter = await untilText(page, "#by-trigger li:nth-of-type(1) .flag", "false");
  check(`D-6 ${tag}: trigger plays its row and falls back to false in state`, JSON.stringify(afterFlag) === `["trigger:${firstId}"]` && flagDuring === "true" && flagAfter, { afterFlag, flagDuring });

  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => { s.items = s.items.concat({ id: 5, name: "リベット", stock: 1, flash: true }); }));
  await until(page, () => window.__log.some((e) => e.state === "running"), null, 1500);
  const afterPreset = await played();
  await settle();
  const presetFlag = await untilText(page, "#by-trigger li:nth-of-type(5) .flag", "false", 1500);
  check(`D-6 ${tag}: a row appended with trigger already true plays once it is inserted, then falls back`, JSON.stringify(afterPreset) === '["trigger:5"]' && presetFlag, { afterPreset, presetFlag });

  // D-10: the row goes away in the same update that raised its trigger, and while it plays
  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => {
    s["items.0.flash"] = true;
    s.items = s.items.toSpliced(0, 1);
  }));
  await frames(page, 3);
  await page.click("#by-trigger li:nth-of-type(1) button");
  await until(page, () => window.__log.some((e) => e.state === "running"));
  await page.evaluate(() => document.querySelector("wcs-state").createState("writable", (s) => { s.items = s.items.toSpliced(0, 1); }));
  await page.waitForTimeout(600);
  const left = await page.evaluate(() => {
    let flags;
    document.querySelector("wcs-state").createState("readonly", (s) => { flags = s.items.map((item) => item.flash); });
    return { rows: document.querySelectorAll("#by-trigger li").length, flags };
  });
  check(`D-10 ${tag}: removing a row whose trigger is raised or playing leaves nothing behind`, left.rows === 3 && left.flags.every((f) => f === false), left);

  check(`${tag}: nothing thrown, no console.error`, page.problems.length === 0, page.problems);
  if (page.warnings.length) note(`${tag}: console warnings`, page.warnings);
  await page.context().close();
}

// --- rows-counter.html: what `trigger` did, written without it ---

async function rowsCounter(browser) {
  console.log("\n-- rows-counter");
  const page = await open(browser, "rows-counter.html");
  const played = () => page.evaluate(() => {
    const keys = [...new Set(window.__log.filter((e) => e.state === "running").map((e) => e.key))].sort();
    window.__log.length = 0;
    return keys;
  });
  const settle = async () => {
    await until(page, () => [...document.querySelectorAll("wcs-animation")].every((el) => el.playState !== "running"));
    await frames(page, 2);
  };

  await until(page, () => window.__log.some((e) => e.state === "running"));
  await frames(page, 3);
  const firstDraw = await played();
  check("D-6 counter: drawing the rows plays no restartOn row, and every autoplay row", JSON.stringify(firstDraw) === '["autoplay:1","autoplay:2","autoplay:3"]', firstDraw);
  await settle();
  await played();

  await page.click("#by-counter li:nth-of-type(2) button");
  await until(page, () => window.__log.some((e) => e.state === "running"));
  const afterFlash = await played();
  check("D-6 counter: state bumps a row's counter → only that row plays", JSON.stringify(afterFlash) === '["counter:2"]' && (await text(page, "#by-counter li:nth-of-type(2) .count")) === "1", afterFlash);
  await settle();
  await played();

  await page.click("#add-with-count");
  await frames(page, 4);
  await page.waitForTimeout(100);
  const sameUpdate = await played();
  check("D-6 counter (trap): a row appended with its counter already raised does not play its restartOn", (await page.locator("#by-counter li").count()) === 4 && !sameUpdate.includes("counter:4"), sameUpdate);
  note("D-6 counter: rows that play when one row is appended (autoplay list)", sameUpdate.filter((k) => k.startsWith("autoplay:")));
  await settle();
  await played();

  await page.click("#add-and-flash");
  await until(page, () => window.__log.some((e) => e.key === "counter:5" && e.state === "running"), null, 1500);
  await frames(page, 3);
  const afterAdd = await played();
  check("D-6 counter: a row appended, then bumped from $renderedCallback → only the new row plays", JSON.stringify(afterAdd.filter((k) => k.startsWith("counter:"))) === '["counter:5"]' && (await text(page, "#by-counter li:nth-of-type(5) .count")) === "1", afterAdd);
  check("D-7 autoplay in a for: row plays the appended row only", JSON.stringify(afterAdd.filter((k) => k.startsWith("autoplay:"))) === '["autoplay:5"]', afterAdd);
  note("D-6 counter: paths $renderedCallback got for the append", await text(page, "#rendered-paths"));

  check("rows-counter: nothing thrown, no console.error", page.problems.length === 0, page.problems);
  if (page.warnings.length) note("rows-counter: console warnings", page.warnings);
  await page.context().close();
}

// --- branch.html ---

async function branch(browser) {
  console.log("\n-- branch");
  const page = await open(browser, "branch.html");

  // the element connects before state binds it: autoplay waits for its keyframes
  check("D-7 autoplay at the top of the page plays once, when the keyframes arrive from state", (await untilText(page, "#top-state", "finished")) && (await untilText(page, "#top-finish-count", "1")), { state: await text(page, "#top-state"), finished: await text(page, "#top-finish-count") });

  await page.click("#open-lost");
  await page.waitForSelector("#lost");
  await page.waitForTimeout(500);
  check("D-7 (trap) a command emitted with the write that shows the branch is lost", (await text(page, "#lost-state")) === "idle" && (await page.evaluate(() => document.querySelector("#lost").playState)) === "idle");
  note("D-7 the engine says so: [wcs/command-token-unbound]", page.warnings.some((w) => w.includes("[wcs/command-token-unbound]")));

  await page.click("#open-rendered");
  check("D-7 emitted from $renderedCallback, it plays", await untilText(page, "#rendered-state", "running"));
  await untilText(page, "#rendered-state", "finished");

  await page.click("#open-auto");
  check("D-7 autoplay plays the entrance with no command", await untilText(page, "#auto-state", "running"));
  check("D-7 and it ends", (await untilText(page, "#auto-state", "finished")) && (await untilText(page, "#auto-finish-count", "1")));

  // D-10: the branch goes away while its animation runs
  await page.click("#close-auto");
  await until(page, () => !document.querySelector("#auto"));
  await page.click("#open-auto");
  await untilText(page, "#auto-state", "running");
  await page.evaluate(() => { window.__auto = document.querySelector("#auto"); });
  await page.click("#close-auto");
  await until(page, () => !document.querySelector("#auto"));
  await page.waitForTimeout(600); // longer than the animation: a finish would have arrived by now
  const gone = await page.evaluate(() => ({ playState: window.__auto.playState, animation: window.__auto._core._animation }));
  check("D-10 a disconnect cancels the animation", gone.playState === "idle" && gone.animation === null, gone);
  check("D-10 and emits neither canceled nor a late finished", (await text(page, "#auto-cancel-count")) === "0" && (await text(page, "#auto-finish-count")) === "1", { canceled: await text(page, "#auto-cancel-count"), finished: await text(page, "#auto-finish-count") });
  note("D-10 what state holds for playState after an if: branch left while running", await text(page, "#auto-state"));

  await page.click("#open-auto");
  check("D-10 shown again, it plays again and ends", (await untilText(page, "#auto-state", "running")) && (await untilText(page, "#auto-finish-count", "2")));
  check("D-7 the autoplay at the top of the page played only that once", (await text(page, "#top-finish-count")) === "1" && (await text(page, "#top-state")) === "finished");

  check("branch: nothing thrown, no console.error", page.problems.length === 0, page.problems);
  await page.context().close();
}

for (const name of browsers) {
  current = name;
  const browser = await pw[name].launch();
  console.log(`\n=== ${name} ${browser.version()}`);
  for (const scenario of [basic, reduced, targets, fill, fillVt, replace, (b) => rows(b, false), (b) => rows(b, true), rowsCounter, branch]) {
    try {
      await scenario(browser);
    } catch (error) {
      failures++;
      console.log(`  FAIL (scenario threw) ${error.message.split("\n")[0]}`);
    }
  }
  await browser.close();
}
server.close();

console.log(`\n=== summary (${browsers.join(" / ")})`);
for (const [label, by] of checks) {
  console.log(`${browsers.map((b) => (by[b] ? (by[b].ok ? "ok  " : "FAIL") : "-   ")).join(" ")}  ${label}`);
}
console.log("\n=== notes");
for (const [label, by] of notes) {
  const values = browsers.map((b) => JSON.stringify(by[b]));
  console.log(`${label}\n    ${values.every((v) => v === values[0]) ? `${values[0]} (all)` : browsers.map((b, i) => `${b}: ${values[i]}`).join("\n    ")}`);
}
console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
