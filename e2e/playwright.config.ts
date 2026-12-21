import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.PORT || 4173);

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // The retries are for diagnosis: a test that passes only on a retry fails the run all the same (failOnFlakyTests),
  // and flaky-summary-reporter.ts lists it with its first failure, kept with the retry's trace. On since 2026-12-20,
  // after 23 runs in a row with no flaky test (the author's decision, docs/verification-practices-study.md §3.1, §4.5).
  retries: process.env.CI ? 2 : 0,
  failOnFlakyTests: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["./flaky-summary-reporter.ts"]] : "list",
  // CI runners are slow to first paint; the debounce/fetch chains need headroom.
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    // A failed attempt leaves its error-context.md (the error, the call log, an ARIA snapshot of the page) and a
    // screenshot taken after the failure; the retry records a trace. Nothing is recorded for an attempt that passes:
    // a trace of every test changed what some of them observe (docs/verification-practices-study.md §4.1). The
    // workflow keeps test-results/ when a test failed or was flaky.
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    // The headless shell has no getUserMedia: the field report's spec runs in full Chromium with a fake
    // camera and microphone (examples/state-field-report, docs/seam-apps.md).
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, testIgnore: /state-field-report\.spec\.ts/ },
    {
      name: "chromium-media",
      testMatch: /state-field-report\.spec\.ts/,
      // One worker for the file: a fake camera encoding in many browsers at once is slow. And the software video
      // encoder: where Chromium encodes VP8 in hardware (a Windows machine with an Intel GPU, since a 2026-12 update),
      // the encoder gives its first frame about 1.8 s after a recording starts, and a shorter take comes out as a
      // header-only WebM (110 B) however it is stopped — the field report's 1.2 s and 1.5 s takes failed every time
      // (docs/verification-practices-study.md §4.4). CI's Linux has no hardware encoder: it ran this way already.
      // (This note once put header-only takes down to the encoder starving in parallel; it may have been this.)
      fullyParallel: false,
      use: { ...devices["Desktop Chrome"], channel: "chromium", launchOptions: { args: ["--use-fake-device-for-media-stream", "--disable-accelerated-video-encode"] } },
    },
    // The production form differs between browsers where the CSP / SRI guides once said "Chromium only": import map
    // integrity and Trusted Types. prod-booking's checks tagged @browsers run in Firefox too (examples/prod-booking).
    // So do the router's fragment links, which read Firefox's NavigateEvent (router-fragment-links), and the
    // city-library seam app's skip link, pagination, login under view transitions, time zones and languages.
    // And @wcstack/audio's context waiting for the first gesture, whose warning Firefox printed on load (audio-gesture).
    // And @wcstack/signals' delegateEvents, which leans on composedPath() and an overridden currentTarget (signals-delegate).
    // And an I/O node in a row a reorder moves: Firefox's moveBefore() calls connectedMoveCallback too (io-move-row).
    // And the ekiden-entry seam app's guards, which redirect the page-load navigation after an import (ekiden-entry).
    // And <wcs-infinite-scroll>, whose sentinel reported before state had written the url — never a first page in Firefox
    // (fetch-infinite-scroll).
    // And the town-archive seam app: a $watch on a getter over the first width an element hands over, which did not
    // fire in Firefox either, the command that carries its url, and Back to the card (town-archive).
    // And the router's route paths: a static segment as written, the URL's segments percent-decoded (router-encoded-paths, #694).
    // And the screen and sensor nodes: Firefox reports a refused pointer lock as an event, with no rejected promise
    // (io-screen-sensors).
    // And the stamp-rally seam app: its device check as Firefox is (no Picture-in-Picture, eye dropper or saved
    // passwords; a forbidding frame told only by fullscreenEnabled), the orientation lock Firefox refuses while
    // fullscreen, the pointer lock, and saved passwords where the browser has no PasswordCredential (stamp-rally).
    // And <wcs-sse> when the page leaves: Firefox logged a stream open at a full navigation (sse-unload).
    // And the lending-desk seam app: its live updates with no listener of its own around <wcs-sse> (reloads, sign-out
    // in another tab, a restart), the counter screen, and its dates in three time zones (lending-desk).
    // And the garden-plots seam app: parts that arrive late (a DCC from its file, a class), a dialog's focus, the
    // pager's focus kept by key, the settings saved straight into a volume and read by another tab, a row moved
    // with a part open in it, and the previous / next links between plots (garden-plots).
    // And the street-reports seam app (a React team's app moved over): the board's move from a second context, the
    // leave dialog on a link and on Back, the lightbox's focus, the debounced search, the event streams not
    // leaking over three visits, and the theme in a second tab (street-reports).
    // And the router's leaveHold: a held Back is the browser's NavigateEvent, cancelled or not (router-leave-hold).
    // And the counter-assist seam app: an answer streamed in as Markdown, stopped (args returning null) and cut by a
    // new question, hostile HTML through the sanitizer, the CSP and Trusted Types, the conversation over a reload, a
    // Shift_JIS file read in a worker and its 中止, and the call display following the control page over SSE,
    // reconnecting after the server drops the streams (counter-assist).
    // And the org-planner seam app: a drag in the tree (through the nodes' nested shadow roots) and in the SVG chart,
    // pointer capture and <wcs-raf>, a move by the keyboard (cut and paste, undo and redo), search, a deep link to a
    // node, and a save that conflicts with another tab (org-planner).
    {
      name: "firefox",
      testMatch: /(prod-booking|router-fragment-links|city-library|audio-gesture|signals-delegate|io-move-row|ekiden-entry|fetch-infinite-scroll|town-archive|router-encoded-paths|io-screen-sensors|stamp-rally|sse-unload|lending-desk|garden-plots|street-reports|router-leave-hold|counter-assist|org-planner)\.spec\.ts/,
      grep: /@browsers/,
      use: { ...devices["Desktop Firefox"] },
    },
  ],
  webServer: {
    command: "node serve.mjs",
    port: PORT,
    // Never a server that is already listening. It may be the server of a run in another working tree: this run
    // would then be served that tree's files — passing or failing on another checkout's code, without a word —
    // and lose the server when that run ends (306 tests refused, 2026-12-13). With the port taken, the run stops
    // at once ("… is already used"): give it a port of its own (PORT=4180 npm test; 4174–4197 are free, from
    // 4199 up are the ports of the specs' own servers), or stop the other server (`npm run serve` is one).
    // Do not turn this back on, whatever that message suggests.
    reuseExistingServer: false,
  },
});
