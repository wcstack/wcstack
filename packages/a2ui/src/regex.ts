// A bound on what matching an agent's pattern can cost, worked out from the pattern before it runs.

/** About a tenth of a second of backtracking. */
const BUDGET = 2e7;
const MAX_PATTERN = 256;
const MAX_VALUE = 4096;

/**
 * An upper bound of the ways `pattern` can be tried on a value of `length` characters, or `Infinity`: every quantifier
 * and every alternation counts as if it could backtrack over the whole value, whether or not it can. So a pattern the
 * specification's check would let through may be refused on a long value, and never the other way round.
 */
function cost(pattern: string, length: number): number {
  let i = 0;
  const refuse = (what: string): never => { throw new Error(`The pattern uses ${what}.`); };
  const atom = (): number => {
    const c = pattern[i++];
    if (c === "\\") {
      const e = pattern[i++];
      if (/[1-9kpPc]/.test(e)) refuse(`\\${e}`);
      return 1;
    }
    if (c === "[") {
      while (i < pattern.length && pattern[i] !== "]") i += pattern[i] === "\\" ? 2 : 1;
      i++;
      return 1;
    }
    if (c !== "(") return 1;
    if (pattern[i] === "?") {
      if (pattern[i + 1] === "<") refuse("a lookbehind or a named group");
      i += 2;
    }
    const inner = alternation();
    i++;   // ")"
    return inner;
  };
  const sequence = (): number => {
    let total = 1;
    while (i < pattern.length && pattern[i] !== "|" && pattern[i] !== ")") {
      const inner = atom();
      const q = /^(?:([*+?])|\{(\d+)(,?)(\d*)\})\??/.exec(pattern.slice(i));
      if (!q) { total *= inner; continue; }
      i += q[0].length;
      const min = q[1] ? (q[1] === "+" ? 1 : 0) : Number(q[2]);
      const max = q[1] ? (q[1] === "?" ? 1 : Infinity) : q[3] ? (q[4] ? Number(q[4]) : Infinity) : min;
      // a repeated choice multiplies by itself each time round
      total *= (inner > 1 ? inner ** max : 1) * Math.min(max - min + 1, length + 1);
    }
    return total;
  };
  const alternation = (): number => {
    let total = sequence();
    while (pattern[i] === "|") { i++; total += sequence(); }
    return total;
  };
  const ways = alternation();
  return ways * (pattern.startsWith("^") ? 1 : length);
}

/** Whether `value` matches. Throws on a pattern that does not parse, is not allowed, or could take too long on it. */
export function matches(pattern: string, value: string): boolean {
  if (pattern.length > MAX_PATTERN) throw new Error(`The pattern is longer than ${MAX_PATTERN} characters.`);
  const re = new RegExp(pattern, "u");
  if (value.length > MAX_VALUE) return false;
  if (!(cost(pattern, value.length) * Math.max(value.length, 1) <= BUDGET)) throw new Error("The pattern could take too long to match.");
  return re.test(value);
}
