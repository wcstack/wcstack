import 'core-js/web/url';
import 'core-js/web/url-search-params';
import { drawPage, UnsupportedPageError, type Reason, type VolumeState } from '@wcstack/state/string';
import { parseFragment } from 'parse5';
import { locationOf } from '../location';
import { isJson, prepare, type Source } from '../page';
import { VERSION } from '../version';
import { complete, lacks, told } from './engine';
import { files } from './node';

/** What `start()` takes, as JSON */
export interface EmbeddedOptions {
  /** The request's full URL */
  url: string;
  /** The files of the page's `<wcs-state src>`: the path in the URL → the text */
  files?: Record<string, string>;
  /**
   * What fills `%%name%%` in the page. A page is read once for all requests as long as its text is the same, so what
   * differs comes here. As all of a `<script>`'s text a value is written as JSON; anywhere else, as escaped text.
   */
  slots?: Record<string, unknown>;
}

/** `globalThis.WcsServerLite`: only strings and booleans, which every engine hands to its host */
const api = {
  version: VERSION,
  /** The render has ended. If it has not once the engine has no job left, the state waits for what never comes */
  done: false,
  /** The page. After an error: as it was given, slots filled, for the browser to draw (without `enable-ssr`) */
  html: '',
  error: '',
  /** What was reported while the page was drawn (a binding that failed), one per line */
  warnings: '',
  start,
};

/** The text of a slot while the page is drawn. No text of the page or its data can be one: it is not in the output */
const secret = `%%${[Math.random(), Math.random()].map((n) => n.toString(36).slice(2)).join('')}:`;

let renders = 0;

/** Draws `page`, what is in `<body>`. One at a time: the next starts once this one is done, or given up */
function start(page: string, options: string): void {
  const render = ++renders;
  Object.assign(api, { done: false, html: '', error: '', warnings: '' });
  told.length = 0;
  lacks.reason = null;
  const end = (html: string, error: string): void => {
    if (render === renders) Object.assign(api, { done: true, html, error, warnings: told.join('\n') });
  };
  const given = JSON.parse(options) as EmbeddedOptions;
  const slots = new Slots(given.slots ?? {});
  files.of = given.files ?? {};
  const marked = slots.mark(page);
  const fail = (reason: string): void => end(slots.fill(withoutSsr(marked)), reason);
  draw(marked, given.url, slots).then(
    (html) => (lacks.reason === null ? end(slots.fill(html), '') : fail(lacks.reason)),
    (error: unknown) => fail(lacks.reason ?? describe(error)),
  );
}

class Slots {
  constructor(private readonly values: Record<string, unknown>) {}

  mark(page: string): string {
    return page.replace(/%%(\w+)%%/g, (text, name: string) => (Object.hasOwn(this.values, name) ? `${secret}${name}%%` : text));
  }

  /** Each slot in `text`, as `write` gives its value */
  replace(text: string, write: (value: unknown, before: string, after: string) => string): string {
    const [first, ...rest] = text.split(secret);
    let out = first;
    for (const part of rest) {
      const at = part.indexOf('%%');
      const after = part.slice(at + 2);
      out += write(this.values[part.slice(0, at)], out, after) + after;
    }
    return out;
  }

  fill(html: string): string {
    return this.replace(html, (value, before, after) =>
      /<script[^<>]*>\s*$/i.test(before.slice(-300)) && /^\s*<\/script/i.test(after) ? json(value).replace(/</g, '\\u003c') : escape(value));
  }

  /** The JSON of a state */
  json(text: string): string {
    return this.replace(text, json);
  }
}

const json = (value: unknown): string => JSON.stringify(value);
const escape = (value: unknown): string =>
  (typeof value === 'object' ? json(value) : String(value)).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function draw(page: string, url: string, slots: Slots): Promise<string> {
  const prepared = await prepare(page, { url, resolveModule: ({ pathname }) => decodeURIComponent(pathname) });
  const { root, volumes } = prepared;
  const reasons = [...prepared.reasons, ...[root, ...volumes].flatMap(unreadable)];
  if (reasons.length > 0) throw new UnsupportedPageError(reasons);
  const load = async ({ from, src, code }: Source): Promise<Record<string, any>> => {
    if (from.json !== null) return JSON.parse(slots.json(from.json));
    if (code === null) return JSON.parse(files.of[decodeURIComponent(src!.pathname)]);
    return code.module!.evaluate(locationOf(url));
  };
  const [state, ...loaded] = await Promise.all([
    load(root),
    ...volumes.map((v): Promise<VolumeState> => load(v).then((state) => ({ state }), (error: unknown) => ({ error }))),
  ]);
  return drawPage(prepared.page, state, { url: new URL(url), requests: prepared.requests, volumes: loaded });
}

/** Why a state cannot be loaded here, where there is nothing to import from */
function unreadable({ from, src, code }: Source): Reason[] {
  const reason = (message: string): Reason[] => [{ message, line: from.at?.line ?? null, column: from.at?.column ?? null }];
  const name = from.src === null ? "the state's inline module" : `<wcs-state src="${from.src}">`;
  if (code !== null) {
    if (code.reading.specifiers.length > 0) return reason(`${name} imports "${code.reading.specifiers[0]}", and there is no import here: bundle it into one file`);
    // (a syntax error is a reason already)
    return code.module === null && code.reading.error === null ? reason(`${name} has no \`export default\` that can be evaluated for each render`) : [];
  }
  if (src === null) return [];
  const path = decodeURIComponent(src.pathname);
  if (!Object.hasOwn(files.of, path)) return reason(`${name}: "files" has no ${path}`);
  return isJson(src) ? [] : reason(`${name}: a state is a .js, .mjs or .json file here`);
}

/** The page for the browser to draw: with `enable-ssr` it would take the state as started by the server */
function withoutSsr(page: string): string {
  const at: { startOffset: number; endOffset: number }[] = [];
  (function walk(node: any): void {
    const found = node.tagName === 'wcs-state' && node.sourceCodeLocation?.attrs?.['enable-ssr'];
    if (found) at.push(found);
    for (const child of node.childNodes ?? []) walk(child);
  })(parseFragment(page, { sourceCodeLocationInfo: true }));
  return at.reverse().reduce((html, { startOffset, endOffset }) => html.slice(0, startOffset - 1) + html.slice(endOffset), page);
}

function describe(error: unknown): string {
  if (error instanceof UnsupportedPageError) {
    return error.reasons.map(({ message, line, column }) => (line === null ? message : `${message} (${line}:${column})`)).join('\n');
  }
  return error instanceof Error ? error.message : String(error);
}

complete();
(globalThis as Record<string, unknown>).WcsServerLite = api;
