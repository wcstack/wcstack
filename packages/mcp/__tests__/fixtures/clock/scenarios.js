/**
 * Timers and dates: what a page sees of them. Each scenario is the code of a page, which runs for `LASTS` ms —
 * in a real browser they pass (record.mjs, by hand), in the host they are let pass at once (clock.test.ts).
 * `log()` takes down what the page sees, and `at()` when, in steps of 50 ms: the timers here are due at such times.
 */
export const LASTS = 700;

export const HELPERS = `window.logged = []; window.log = (...what) => { logged.push(what); };
  { const began = performance.now(); window.at = () => Math.floor((performance.now() - began + 3) / 50) * 50; }`;

export const SCENARIOS = {
  order: `
    for (const [name, ms] of [["b100", 100], ["a50", 50], ["c100", 100], ["none"], ["zero", 0], ["below", -5], ["text", "50"], ["nan", "soon"], ["long", 2 ** 31], ["longer", 2 ** 32 + 100], ["half", 100.9]])
      setTimeout(() => log(name, at()), ms);
    log("first");`,
  arguments: `
    setTimeout(function (...args) { log(this === window, args); }, 50, 1, "two");
    const id = setTimeout(() => {}, 0), other = setInterval(() => {}, 1000);
    log(typeof id, typeof other, other > id, clearTimeout(other), clearInterval(undefined), clearTimeout(12345));
    const cleared = [setTimeout(() => log("not this"), 50), setInterval(() => log("nor this"), 50)];
    clearInterval(cleared[0]); clearTimeout(cleared[1]);`,
  interval: `
    let n = 0;
    const id = setInterval((word) => { log(word, ++n, at()); if (n === 4) clearInterval(id); }, 100, "tick");
    setTimeout(() => log("between", at()), 250);`,
  clearedByAnother: `
    setTimeout(() => { log("one"); clearTimeout(two); }, 100);
    const two = setTimeout(() => log("two"), 100);
    setTimeout(() => log("three"), 100);`,
  promisesBetween: `
    setTimeout(() => { log("a"); Promise.resolve().then(() => log("a, after")).then(() => log("a, after that")); }, 100);
    setTimeout(() => log("b"), 100);
    const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
    (async () => { for (let i = 0; i < 3; i++) { await sleep(150); log("slept", at()); } })();`,
  nested: `
    let n = 0; const start = performance.now();
    const again = () => { if (++n < 30) setTimeout(again, 0); else log("30 in a row take", performance.now() - start >= 90 ? "their time" : "none"); };
    setTimeout(again, 0);
    (async () => { const from = performance.now(); for (let i = 0; i < 30; i++) await new Promise((done) => setTimeout(done, 0)); log("30 awaited take", performance.now() - from >= 90 ? "their time" : "none"); })();`,
  thrown: `
    addEventListener("error", (e) => { log("heard", e.message, e.error?.message, at()); });
    let n = 0;
    const id = setInterval(() => { if (++n === 3) clearInterval(id); throw new Error("tick " + n); }, 100);
    setTimeout(() => log("goes on", at()), 150);`,
  heldUp: `
    let n = 0;
    const id = setInterval(() => {
      log(++n, at());
      if (n === 1) { const from = Date.now(); while (Date.now() - from < 210); log("held up", at()); }
      if (n === 4) clearInterval(id);
    }, 100);`,
  dates: `
    const now = new Date();
    class Day extends Date { next() { return new Day(this.getTime() + 86400000); } }
    log(now instanceof Date, now.constructor === Date, Object.prototype.toString.call(now), typeof Date(), Date() === new Date().toString());
    log(Date.name, Date.length, new Date(0).toISOString(), Date.UTC(2026, 0, 2), new Date("2026-01-02").getTime(), new Date(2026, 0, 2).getDate());
    log(new Day(0).next().toISOString(), new Day(0) instanceof Day, new Day() instanceof Date, Math.abs(new Day().getTime() - Date.now()) < 50);
    log(Math.abs(performance.timeOrigin + performance.now() - Date.now()) < 50);
    const from = Date.now(), tick = performance.now();
    setTimeout(() => log(Math.round((Date.now() - from) / 50), Math.round((performance.now() - tick) / 50), Math.round((new Date() - now) / 50)), 500);`,
};
