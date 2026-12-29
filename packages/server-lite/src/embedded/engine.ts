/**
 * What an engine that is not Node or a browser (mini_racer, QuickJS, goja) lacks, as far as a render touches it. It is put
 * only where the engine has none. `URL` comes from core-js (./index.ts).
 */
/** What was told with `console.warn` and `console.error` since the render started: such an engine shows it to no one */
export const told: string[] = [];
/** The first thing this engine cannot do as a browser does. The render then fails, rather than differ without a word */
export const lacks: { reason: string | null } = { reason: null };

const say = (...args: unknown[]): void => {
  told.push(args.map((arg) => String(arg)).join(' '));
};
const silent = (): void => {};

function lack(what: string): never {
  lacks.reason ??= what;
  throw new Error(what);
}

/** Enough turns of the promises for what a hook left to run right after */
const TURNS = 50;

async function later(run: () => void): Promise<void> {
  for (let i = 0; i < TURNS; i++) await null;
  run();
}

/** The locales that write a number as `1,234,567.891` */
const COMMA = /^(?:(?:en|ja|zh|ko)|en-(?:US|GB|AU|CA)|ja-JP|zh-(?:CN|TW)|ko-KR)$/;

function numberToLocaleString(this: number, locale: string = 'en', options?: object): string {
  const n = Number(this);
  if (options !== undefined || !COMMA.test(locale) || !(Math.abs(n) < 1e15)) lack(`this JavaScript engine has no Intl: it cannot format ${n} for "${locale}"`);
  const [whole, fraction] = String(Math.round(Math.abs(n) * 1000) / 1000).split('.');
  return (n < 0 || Object.is(n, -0) ? '-' : '') + whole.replace(/\B(?=(?:\d{3})+$)/g, ',') + (fraction ? `.${fraction}` : '');
}

/** Puts it all in place. Called once, before the first render */
export function complete(g: Record<string, any> = globalThis): void {
  g.console = { log: silent, info: silent, debug: silent, warn: say, error: say };
  g.queueMicrotask ??= (run: () => void): void => { void Promise.resolve().then(run); };
  if (g.setTimeout === undefined) {
    g.setTimeout = (run: () => void, ms = 0): number => {
      if (ms > 0) lack('this JavaScript engine has no timers: the state waits with setTimeout()');
      void later(run);
      return 0;
    };
    g.clearTimeout = silent;
  }
  g.fetch ??= (): never => lack('this JavaScript engine has no network: pass what the state fetches as data');
  if (g.Intl === undefined) {
    const none = (what: string) => class { constructor() { lack(`this JavaScript engine has no Intl.${what}`); } };
    g.Intl = { getCanonicalLocales: (locale: string) => [locale], NumberFormat: none('NumberFormat'), DateTimeFormat: none('DateTimeFormat') };
    g.Number.prototype.toLocaleString = numberToLocaleString;
    for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
      g.Date.prototype[name] = () => lack('this JavaScript engine has no Intl: it cannot format a date');
    }
  }
}
