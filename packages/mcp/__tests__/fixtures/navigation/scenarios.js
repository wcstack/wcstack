/**
 * What a page can do to go somewhere, and what it hears of it. Each scenario runs in a page of its own at
 * /app/a, whose body is BODY, after `prelude()`: in a real browser (record.mjs, by hand) and in the host
 * (navigation.test.ts). `say(text)` records a line, `tick(ms)` waits, `mode` is what the page's
 * `navigate` listener does, `outcome()` records what a call's two promises came to.
 */
export const BODY = `
<a id="b" href="/app/b?x=1">b</a><a id="frag" href="#part"><span id="in">part</span></a><a id="same" href="/app/a">a</a>
<a id="out" href="https://example.com/z">out</a><a id="dl" href="/file.csv" download="f.csv">dl</a>
<a id="dl0" href="/file.csv" download>dl</a><a id="js" href="javascript:void 0">js</a><a id="bh" href="/app/b#two">bh</a>
<form id="g" action="/app/list?old=1"><input name="q" value="1 2"><input type="file" name="f"><button id="gs" name="go" value="y">s</button></form>
<form id="p" action="/app/save" method="post"><input name="q" value="1"><button id="ps">s</button></form>
<form id="n"><input name="q" value="1"><button id="ns">s</button></form>
<form id="h" action="#part"><button id="hs">s</button></form>
<input id="field"><p id="part">part</p><map><area id="area" href="/app/c"></map>`;

/** In the page before each scenario. */
export function prelude() {
  const where = (url) => { const u = new URL(url); return u.origin === location.origin ? u.pathname + u.search + u.hash : u.href; };
  globalThis.where = where;
  globalThis.tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
  globalThis.outcome = (name, result) => {
    for (const part of ["committed", "finished"]) result[part].then(
      (e) => say(`${name}.${part} ok ${e === undefined ? "undefined" : `${where(e.url)} current=${e === navigation.currentEntry}`}`),
      (e) => say(`${name}.${part} ${e?.name ?? e}`));
  };
  globalThis.mode = null; // "intercept" | "prevent" | a function
  navigation.addEventListener("navigate", (e) => {
    const d = e.destination;
    say(`navigate ${e.navigationType} to=${where(d.url)} same=${d.sameDocument} index=${d.index} key=${d.key !== ""} can=${e.canIntercept} cancelable=${e.cancelable} user=${e.userInitiated} hash=${e.hashChange} form=${e.formData === null ? null : [...e.formData].map(([k, v]) => `${k}=${typeof v === "string" ? v : "file"}`).join("&")} dl=${JSON.stringify(e.downloadRequest)} src=${e.sourceElement?.id ?? null} info=${JSON.stringify(e.info)} state=${JSON.stringify(d.getState())} at=${where(location.href)} tr=${navigation.transition?.navigationType ?? null}`);
    e.signal.addEventListener("abort", () => say(`abort ${e.navigationType} ${where(d.url)} ${e.signal.reason?.name}`));
    if (typeof mode === "function") return mode(e);
    if (mode === "prevent") e.preventDefault();
    if (mode === "intercept" && e.canIntercept) e.intercept({ handler: async () => { say(`handler at=${where(location.href)} tr=${navigation.transition?.navigationType} from=${where(navigation.transition.from.url)} focus=${document.activeElement.id || document.activeElement.localName}`); await tick(5); say("handled"); } });
  });
  navigation.addEventListener("navigatesuccess", () => say(`navigatesuccess tr=${navigation.transition?.navigationType ?? null}`));
  navigation.addEventListener("navigateerror", (e) => say(`navigateerror ${e.constructor.name} ${e.error?.name ?? e.error} tr=${navigation.transition?.navigationType ?? null}`));
  navigation.addEventListener("currententrychange", (e) => say(`currententrychange ${e.navigationType} from=${where(e.from.url)} at=${where(location.href)} n=${navigation.entries().length} i=${navigation.currentEntry.index}`));
  addEventListener("popstate", (e) => say(`popstate ${JSON.stringify(e.state)} at=${where(location.href)}`));
  addEventListener("hashchange", (e) => say(`hashchange ${where(e.oldURL)} ${where(e.newURL)}`));
}

export const SCENARIOS = {
  async pushState() { history.pushState({ a: 1 }, "", "/app/b"); say(`after ${where(location.href)} ${JSON.stringify(history.state)} ${history.length - start}`); await tick(); },
  async pushStateHash() { history.pushState(null, "", "#x"); say("after"); await tick(); history.pushState(null, "", "/app/b#y"); await tick(); history.replaceState(null, "", "/app/b"); await tick(); },
  async pushStateIntercepted() { mode = "intercept"; history.pushState({ a: 1 }, "", "/app/b"); say(`after ${where(location.href)} ${JSON.stringify(history.state)}`); await tick(); },
  async pushStatePrevented() { mode = "prevent"; history.pushState({ a: 1 }, "", "/app/b"); say(`after ${where(location.href)} ${JSON.stringify(history.state)}`); await tick(); },
  async replaceStateNoUrl() { history.replaceState({ a: 1 }, ""); say(`after ${JSON.stringify(history.state)}`); await tick(); },
  async link() { mode = "intercept"; document.querySelector("#field").focus(); document.querySelector("#b").click(); say(`after ${where(location.href)}`); await tick(); say(`focus=${document.activeElement.localName} state=${JSON.stringify(history.state)}`); },
  async linkFocusManual() { mode = (e) => e.intercept({ focusReset: "manual", scroll: "manual" }); document.querySelector("#field").focus(); document.querySelector("#b").click(); await tick(); say(`focus=${document.activeElement.localName}`); },
  async linkFocusMoved() { mode = (e) => e.intercept({ handler: async () => { document.querySelector("#field").focus(); } }); document.querySelector("#b").click(); await tick(); say(`focus=${document.activeElement.localName}`); },
  async linkPrevented() { mode = "prevent"; document.querySelector("#b").click(); say(`after ${where(location.href)}`); await tick(); },
  async linkClickPrevented() { mode = "intercept"; document.querySelector("#b").addEventListener("click", (e) => e.preventDefault()); document.querySelector("#b").click(); await tick(); },
  async linkFragment() { document.querySelector("#in").click(); say(`after ${where(location.href)}`); await tick(); document.querySelector("#in").click(); await tick(); },
  async linkFragmentIntercepted() { mode = "intercept"; document.querySelector("#in").click(); await tick(); },
  async linkSame() { mode = "intercept"; document.querySelector("#same").click(); await tick(); say(`n=${navigation.entries().length}`); },
  async linkArea() { mode = "intercept"; document.querySelector("#area").click(); await tick(); },
  async linkOut() { mode = (e) => { say(`defaultPrevented=${e.defaultPrevented}`); try { e.intercept(); } catch (x) { say(`intercept ${x.name}`); } e.preventDefault(); }; document.querySelector("#out").click(); await tick(); },
  async linkDownload() { mode = "prevent"; document.querySelector("#dl").click(); await tick(); document.querySelector("#dl0").click(); await tick(); },
  async linkJs() { document.querySelector("#js").click(); await tick(); },
  async linkPathAndHash() { mode = "intercept"; document.querySelector("#bh").click(); await tick(); history.back(); await tick(); },
  async formGet() { mode = "intercept"; document.querySelector("#gs").click(); say("after"); await tick(); },
  async formGetSubmit() { mode = "intercept"; document.querySelector("#g").submit(); await tick(); },
  async formGetRequestSubmit() { mode = "intercept"; document.querySelector("#g").requestSubmit(); await tick(); },
  async formPost() { mode = "prevent"; document.querySelector("#ps").click(); await tick(); },
  async formPostIntercepted() { mode = "intercept"; document.querySelector("#ps").click(); await tick(); },
  async formNoAction() { mode = "intercept"; document.querySelector("#ns").click(); await tick(); },
  async formFragment() { mode = "prevent"; document.querySelector("#hs").click(); await tick(); },
  async locationHref() { mode = "intercept"; location.href = "/app/b"; say(`after ${where(location.href)}`); await tick(); location.href = "/app/b"; await tick(); location.assign("/app/c"); await tick(); location.replace("/app/d"); await tick(); location.search = "?k=1"; await tick(); location.pathname = "/app/e"; await tick(); say(`n=${navigation.entries().length}`); },
  async locationHash() { location.hash = "x"; say(`after ${where(location.href)} ${JSON.stringify(history.state)}`); await tick(); location.hash = "x"; await tick(); location.hash = ""; await tick(); location.href = "#x"; await tick(); location.replace("#y"); await tick(); location.href = "#y"; await tick(); },
  async locationReload() { mode = "intercept"; location.reload(); await tick(); history.go(0); await tick(); outcome("reload", navigation.reload({ info: 1, state: { s: 1 } })); await tick(); say(JSON.stringify(navigation.currentEntry.getState())); },
  async locationBad() { for (const set of [() => { location.href = "http://["; }, () => location.assign("http://["), () => history.pushState(null, "", "http://["), () => history.pushState(null, "", "https://example.com/"), () => window.open("http://[", "_self")]) { try { set(); say("no error"); } catch (e) { say(`${e.constructor.name} ${e.name}`); } } await tick(); },
  async back() { history.pushState({ n: 1 }, "", "/app/b"); history.pushState({ n: 2 }, "", "/app/c"); history.back(); say(`after ${where(location.href)}`); await tick(); say(`now ${where(location.href)} ${JSON.stringify(history.state)}`); history.go(-1); await tick(); history.forward(); await tick(); history.go(5); await tick(); say(where(location.href)); },
  async backIntercepted() { history.pushState({ n: 1 }, "", "/app/b"); mode = "intercept"; history.back(); await tick(); },
  async backPrevented() { history.pushState({ n: 1 }, "", "/app/b"); mode = "prevent"; history.back(); await tick(); say(where(location.href)); outcome("back", navigation.back()); await tick(); },
  async backTwice() { history.pushState(1, "", "/app/b"); history.pushState(2, "", "/app/c"); history.back(); history.back(); await tick(); say(where(location.href)); },
  async backThenPush() { history.pushState(1, "", "/app/b"); history.back(); history.pushState(2, "", "/app/c"); say(`after ${where(location.href)}`); await tick(); say(`${where(location.href)} n=${navigation.entries().length}`); },
  async backHash() { location.hash = "x"; await tick(); history.pushState(null, "", "/app/b#y"); await tick(); history.back(); await tick(); history.back(); await tick(); },
  async backHashIntercepted() { location.hash = "x"; await tick(); mode = "intercept"; history.back(); await tick(); },
  async navigate() { mode = "intercept"; outcome("nav", navigation.navigate("/app/b", { state: { s: 1 }, info: "i" })); say(`after ${where(location.href)}`); await tick(); say(`${JSON.stringify(navigation.currentEntry.getState())} ${JSON.stringify(history.state)}`); },
  async navigateSame() { mode = "intercept"; outcome("nav", navigation.navigate("/app/a")); await tick(); outcome("nav2", navigation.navigate("/app/a", { history: "push" })); await tick(); outcome("nav3", navigation.navigate("/app/b", { history: "replace" })); await tick(); say(`n=${navigation.entries().length}`); },
  async navigateHash() { outcome("nav", navigation.navigate("#x", { state: 5 })); await tick(); say(`${JSON.stringify(navigation.currentEntry.getState())}`); },
  async navigatePrevented() { mode = "prevent"; outcome("nav", navigation.navigate("/app/b")); await tick(); },
  async navigateTwice() { mode = "intercept"; outcome("one", navigation.navigate("/app/b")); outcome("two", navigation.navigate("/app/c")); await tick(); },
  async navigateInHandler() { mode = (e) => e.intercept({ handler: async () => { say("in"); if (e.destination.url.endsWith("/b")) { mode = "intercept"; navigation.navigate("/app/c", { history: "replace" }).finished.then(() => say("inner done")); } } }); outcome("one", navigation.navigate("/app/b")); await tick(); say(`n=${navigation.entries().length}`); },
  async navigateBad() { outcome("nav", navigation.navigate("http://[")); await tick(); },
  async handlerThrows() { mode = (e) => e.intercept({ handler: async () => { throw new TypeError("x"); } }); outcome("nav", navigation.navigate("/app/b")); await tick(); say(where(location.href)); },
  async listenerThrows() { mode = () => { throw new TypeError("x"); }; addEventListener("error", (e) => { say(`error ${e.error.name}`); e.preventDefault(); }); document.querySelector("#frag").click(); await tick(); },
  async backAtStart() { outcome("fwd", navigation.forward()); outcome("to", navigation.traverseTo("nope")); say(`${navigation.canGoForward}`); await tick(); },
  async traverseTo() { const { key, id } = navigation.currentEntry; history.pushState(1, "", "/app/b"); await tick(); outcome("self", navigation.traverseTo(navigation.currentEntry.key)); await tick(); mode = "intercept"; outcome("to", navigation.traverseTo(key, { info: 3 })); say(`after ${where(location.href)}`); await tick(); say(`${navigation.currentEntry.key === key} ${navigation.currentEntry.id === id} ${navigation.canGoForward}`); outcome("fwd", navigation.forward()); await tick(); },
  async updateCurrentEntry() { navigation.updateCurrentEntry({ state: { s: 1 } }); say(JSON.stringify(navigation.currentEntry.getState())); await tick(); },
  async replaceKeys() { const a = navigation.currentEntry; history.replaceState(null, "", "/app/b"); const b = navigation.currentEntry; say(`${a === b} ${a.key === b.key} ${a.id === b.id} ${a.index} ${a.url} ${b.index}`); a.addEventListener("dispose", () => say("never")); await tick(); },
  async dispose() { history.pushState(1, "", "/app/b"); const b = navigation.currentEntry; b.addEventListener("dispose", () => say(`dispose i=${b.index} at=${where(location.href)} cur=${where(navigation.currentEntry.url)}`)); history.back(); await tick(); history.pushState(2, "", "/app/c"); await tick(); say(`n=${navigation.entries().length} ${b.index}`); },
  async interceptTwice() { mode = (e) => { e.intercept({ handler: async () => say("h1") }); e.intercept({ handler: async () => say("h2") }); }; navigation.navigate("/app/b"); await tick(); },
  async interceptLate() { mode = (e) => { setTimeout(() => { try { e.intercept(); } catch (x) { say(`late ${x.name}`); } }); }; history.pushState(1, "", "/app/b"); await tick(); },
  async interceptThenPrevent() { mode = (e) => { e.intercept({ handler: async () => say("h1") }); e.preventDefault(); }; outcome("nav", navigation.navigate("/app/b")); await tick(); say(where(location.href)); },
  async preventThenIntercept() { mode = (e) => { e.preventDefault(); try { e.intercept({ handler: async () => say("h1") }); } catch (x) { say(x.name); } }; outcome("nav", navigation.navigate("/app/b")); await tick(); },
  async handlerKeepsThenBack() { history.pushState(1, "", "/app/b"); mode = (e) => { if (e.navigationType === "push") e.intercept({ handler: () => new Promise((r) => setTimeout(r, 40)) }); }; outcome("nav", navigation.navigate("/app/c")); await tick(10); history.back(); await tick(80); say(where(location.href)); },
  async synthetic() { mode = "intercept"; document.querySelector("#b").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); await tick(); document.querySelector("#b").dispatchEvent(new Event("click", { bubbles: true, cancelable: true })); await tick(); },
  async onnavigate() { navigation.onnavigate = (e) => { say(`on ${e.navigationType}`); e.preventDefault(); }; navigation.oncurrententrychange = () => say("on change"); document.querySelector("#b").click(); await tick(); navigation.onnavigate = null; location.hash = "q"; await tick(); },
  async stateKept() { navigation.updateCurrentEntry({ state: 1 }); history.replaceState({ h: 1 }, ""); say(JSON.stringify(navigation.currentEntry.getState())); await tick(); mode = "intercept"; navigation.updateCurrentEntry({ state: 2 }); location.reload(); await tick(); say(JSON.stringify(navigation.currentEntry.getState()) + JSON.stringify(history.state)); navigation.reload(); await tick(); say(JSON.stringify(navigation.currentEntry.getState())); history.pushState({ h: 2 }, "", "/app/b"); say(JSON.stringify(navigation.currentEntry.getState())); await tick(); },
  async cloneError() { try { history.pushState({ f() {} }, "", "/app/b"); } catch (e) { say(e.name); } const s = { a: 1 }; history.pushState(s, "", "/app/b"); s.a = 2; say(JSON.stringify(history.state)); outcome("nav", navigation.navigate("/app/c", { state: () => 1 })); await tick(); try { navigation.updateCurrentEntry(); } catch (e) { say(e.name); } },
  async autofocus() { const i = document.createElement("input"); i.autofocus = true; i.id = "auto"; document.body.append(i); mode = "intercept"; document.querySelector("#b").click(); await tick(); say(document.activeElement.id); },
  async delegated() { mode = "intercept"; document.addEventListener("click", (e) => { say("doc"); e.preventDefault(); }); document.querySelector("#in").click(); await tick(); },
  async stopped() { mode = "intercept"; document.querySelector("#in").addEventListener("click", (e) => e.stopImmediatePropagation()); document.querySelector("#in").click(); await tick(); },
  async detachedLink() { mode = "prevent"; const a = document.createElement("a"); a.href = "/app/z"; a.click(); await tick(); a.download = "q.txt"; a.click(); await tick(); },
  async buttonInLink() { mode = "prevent"; const b = document.createElement("button"); b.type = "button"; document.querySelector("#b").append(b); b.click(); await tick(); },
  async detachedForm() { mode = "prevent"; const f = document.createElement("form"); f.action = "/app/z"; f.submit(); await tick(); document.body.append(f); f.submit(); f.remove(); await tick(); },
  async openSelf() { mode = "intercept"; const w = window.open("/app/b", "_self"); say(String(w === window)); await tick(); window.open("", "_self"); await tick(); },
  async hrefHashThenPush() { mode = "intercept"; location.hash = "#two"; say(location.href.split("/").pop()); await tick(); location.hash = ""; say(location.href.split("/").pop()); await tick(); },
  async navigateInNavigate() { let once = true; mode = (e) => { if (once) { once = false; outcome("two", navigation.navigate("/app/c")); } else e.intercept(); }; outcome("one", navigation.navigate("/app/b")); await tick(); say(where(location.href)); },
  async hashPopOrder() { addEventListener("popstate", () => { say("pop sees " + JSON.stringify(history.state)); }); history.replaceState({ z: 1 }, ""); location.hash = "x"; await tick(); history.back(); await tick(); },
  async sameHashLinkState() { history.pushState({ z: 1 }, "", "#x"); await tick(); location.href = "#x"; say(JSON.stringify(history.state)); await tick(); },
  async transitionRejects() { mode = (e) => e.intercept({ handler: async () => { throw new TypeError("x"); } }); navigation.navigate("/app/b"); navigation.transition.finished.then(() => say("tf ok"), (e) => say("tf " + e.name)); say("has " + Object.getOwnPropertyNames(NavigationTransition.prototype).sort().join()); await tick(); },
  async reloadPrevented() { mode = "prevent"; location.reload(); await tick(); outcome("r", navigation.reload()); await tick(); },
  async interceptEmpty() { mode = (e) => e.intercept(); history.pushState({ a: 1 }, "", "/app/b"); say("after"); await tick(); history.back(); await tick(); },
};
