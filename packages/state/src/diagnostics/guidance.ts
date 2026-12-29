/**
 * diagnostics/guidance.ts — self-fix guidance for error messages, ported verbatim from
 * `@wcstack/state` (`errorGuidance.ts`). Only the diagnostics add-on uses it: the core's
 * messages state the fact, and the add-on appends this.
 *
 * The did-you-mean criteria (edit distance 2, ties go to the first candidate, case folded) are the
 * same as lint's suggestion, so the console, lint and the IDE never propose different names.
 */

/** Insert / delete / substitute edit distance. Returns max + 1 early when the lengths differ by more than max. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) {
    return max + 1;
  }
  const prev: number[] = new Array(b.length + 1);
  const curr: number[] = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) {
    prev[j] = j;
  }
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) {
      prev[j] = curr[j];
    }
  }
  return prev[b.length];
}

/**
 * The nearest candidate within edit distance 2 as ` Did you mean "<best>"?`, or `""` when there is
 * none (`max`: a shorter distance). An empty input (a trailing `a|` pipe) gets no suggestion.
 */
export function didYouMean(input: string, candidates: Iterable<string>, max = 2): string {
  if (input.length === 0) {
    return "";
  }
  // An expression, not a misspelt name: `!loading` was answered `Did you mean "loading"?`, and
  // `count + 1` only "does not exist" (docs/seam-apps.md, street-reports — JSX takes an expression there).
  if (/[\s!?=<>+('"`&]/.test(input)) {
    return " An expression is not a path: use a filter (|not, |eq(x), |gt(n)) or a getter.";
  }
  const folded = input.toLowerCase();
  let best: string | null = null;
  let bestDistance = max + 1;
  for (const candidate of candidates) {
    const distance = editDistance(folded, candidate.toLowerCase(), 2);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best !== null ? ` Did you mean "${best}"?` : "";
}

/**
 * The pointer to lint. Attach it **only where lint actually detects the case** — a hint that sends
 * the author to a lint run that comes back clean costs the loop its credibility.
 */
export const LINT_HINT = " Validate statically: npx @wcstack/lint <file>.";
