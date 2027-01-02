// The functions of A2UI's Basic Catalog. None of them makes code from a string.
import { matches } from "./regex.js";

type Args = Record<string, any>;
interface IFunctionSpec {
  /** Its arguments; a `!` marks a required one. */
  readonly args: readonly string[];
  /** Only from a user's action, never while drawing. */
  readonly onAction?: boolean;
  run(args: Args, lang: string): unknown;
}

/** A value as the specification writes it in text. */
export const str = (v: unknown): string => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** The specification's coercion to a boolean: a validation result is its `valid`, a string only "true". */
export const toBool = (v: unknown): boolean =>
  typeof v === "string" ? v.toLowerCase() === "true"
  : v !== null && typeof v === "object" ? (v as { valid?: unknown }).valid === true
  : Boolean(v);

const two = (n: number): string => String(n).padStart(2, "0");

/** A date without a time is that day where the page is, not midnight in UTC. */
const toDate = (v: unknown): Date => new Date(typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) ? `${v}T00:00` : /^\d\d:\d\d/.test(str(v)) ? `1970-01-01T${str(v)}` : v as string);

function formatDate(value: unknown, format: string, lang: string): string {
  const d = toDate(value);
  if (value == null || Number.isNaN(d.getTime())) return "";
  const name = (o: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat(lang, o).format(d);
  const h = d.getHours(), h12 = h % 12 || 12;
  const tokens: Record<string, () => string | number> = {
    yyyy: () => d.getFullYear(), yy: () => two(d.getFullYear() % 100),
    MMMM: () => name({ month: "long" }), MMM: () => name({ month: "short" }),
    MM: () => two(d.getMonth() + 1), M: () => d.getMonth() + 1,
    EEEE: () => name({ weekday: "long" }), E: () => name({ weekday: "short" }),
    dd: () => two(d.getDate()), d: () => d.getDate(),
    HH: () => two(h), H: () => h, hh: () => two(h12), h: () => h12,
    mm: () => two(d.getMinutes()), ss: () => two(d.getSeconds()), a: () => new Intl.DateTimeFormat(lang, { hour: "numeric", hour12: true }).formatToParts(d).find((p) => p.type === "dayPeriod")!.value,
  };
  // (text in quotes is as written, and '' is a quote)
  return format.replace(/''|'((?:[^']|'')*)'|yyyy|yy|MMMM|MMM|MM|M|EEEE|E{1,3}|dd|d|HH|H|hh|h|mm|ss|a/g, (m, quoted?: string) =>
    m === "''" ? "'" : quoted !== undefined ? quoted.replace(/''/g, "'") : String((tokens[m] ?? tokens.E)()));
}

function formatNumber({ value, decimals, grouping = true }: Args, lang: string, more?: Intl.NumberFormatOptions): string {
  if (value == null || value === "" || Number.isNaN(Number(value))) return "";
  const digits = decimals == null ? {} : { minimumFractionDigits: Number(decimals), maximumFractionDigits: Number(decimals) };
  return new Intl.NumberFormat(lang, { useGrouping: toBool(grouping), ...digits, ...more }).format(Number(value));
}

const result = (valid: boolean) => ({ valid });
const size = (v: unknown): number => (typeof v === "string" || Array.isArray(v) ? v.length : 0);

export const FUNCTIONS: Readonly<Record<string, IFunctionSpec>> = {
  required: { args: ["value!"], run: ({ value }) => result(!(value == null || value === "" || (Array.isArray(value) && value.length === 0))) },
  regex: { args: ["value!", "pattern!"], run: ({ value, pattern }) => result(matches(str(pattern), str(value))) },
  length: { args: ["value!", "min", "max"], run: ({ value, min = 0, max = Infinity }) => result(size(value) >= min && size(value) <= max) },
  numeric: { args: ["value!", "min", "max"], run: ({ value, min = -Infinity, max = Infinity }) => result(value !== "" && value != null && Number(value) >= min && Number(value) <= max) },
  email: { args: ["value!"], run: ({ value }) => result(/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(str(value).slice(0, 321))) },
  formatString: { args: ["value!"], run: ({ value }) => str(value) },
  formatNumber: { args: ["value!", "decimals", "grouping"], run: (a, lang) => formatNumber(a, lang) },
  formatCurrency: { args: ["value!", "currency!", "decimals", "grouping"], run: (a, lang) => formatNumber(a, lang, { style: "currency", currency: str(a.currency) }) },
  formatDate: { args: ["value!", "format!"], run: (a, lang) => formatDate(a.value, str(a.format), lang) },
  pluralize: {
    args: ["value!", "zero", "one", "two", "few", "many", "other!"],
    run: (a, lang) => str((Number(a.value) === 0 ? a.zero : undefined) ?? a[new Intl.PluralRules(lang).select(Number(a.value) || 0)] ?? a.other),
  },
  openUrl: { args: ["url!"], onAction: true, run: ({ url }) => { if (/^https?:/i.test(str(url))) window.open(str(url), "_blank", "noopener"); return null; } },
  and: { args: ["values!"], run: ({ values }) => (values as unknown[]).every(toBool) },
  or: { args: ["values!"], run: ({ values }) => (values as unknown[]).some(toBool) },
  not: { args: ["value!"], run: ({ value }) => !toBool(value) },
};
