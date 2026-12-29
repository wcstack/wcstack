import { test, type Page } from "@playwright/test";

// A page that fails requests in a loop (a poller while offline) would otherwise fill the report.
const LISTED = 10;

// Collects uncaught exceptions and console.error output for the page. Smoke
// tests assert the array stays empty: a broken binding or a failed module load
// surfaces here before (or without) any visible symptom.
//
// It also attaches to the test each request of the page that failed. A test that waits for content which never
// comes says only "element(s) not found" and never reaches its expect(errors): when one of the page's scripts did
// not arrive, nothing named it. The list reporter prints attachments under a failure and nothing for a test that
// passes, so the requests a test fails on purpose show only if that test fails. It changes no result
// (docs/verification-practices-study.md §4.3).
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });
  attachFailedRequests(page);
  return errors;
}

// Only `requestfailed` (no answer at all: refused, reset, aborted, a socket the machine would not give). An answer
// of 400 or more would take a listener for every response of every page.
// Exported for the specs that watch the console their own way (the seam apps' keep their author's watcher).
export function attachFailedRequests(page: Page): void {
  let info: ReturnType<typeof test.info>;
  try {
    info = test.info();
  } catch {
    return; // not called from a test: nothing to attach to
  }
  let failed = 0;
  page.on("requestfailed", (request) => {
    failed++;
    if (failed > LISTED + 1) return;
    const body =
      failed > LISTED
        ? `more requests failed; only the first ${LISTED} are listed`
        : `${request.method()} ${request.url()} (${request.resourceType()}): ${request.failure()?.errorText ?? "failed"}`;
    // A request can fail after the test is over (a page shared by several tests): there is nothing to attach to then.
    info.attach("request failed", { body }).catch(() => {});
  });
}
