/** Pages whose elements run on the server (`<wcs-router>`, `<wcs-fetch>`, …), drawn by both renderers. */
import { vi } from 'vitest';
import { renderToString } from '../src/render';
import { compilePage, drawPage } from '../../state/src/string';
import { parse, parseContent } from '../../state/__tests__/string/pages';
import type { StringElements } from '../../state/src/string';
import { normalize } from './stringPages';

// (their own `bootstrap` imports the module that is evaluated here already, without a DOM; in the built packages it is
// another file. Here it is the one evaluated in the page's DOM)
export const elements: StringElements[] = [
  { ...(await import('../../fetch/src/server-lite')).fetchElements, bootstrap: async () => (await import('../../fetch/src/exports')).bootstrapFetch() },
  { ...(await import('../../router/src/server-lite')).routerElements, bootstrap: async () => (await import('../../router/src/exports')).bootstrapRouter() },
];
// (the DOM's elements are classes of their own: these extend no HTMLElement)
vi.resetModules();
const bootstraps = [
  async () => (await import('../../state/src/exports')).bootstrapState(),
  async () => (await import('../../router/src/exports')).bootstrapRouter(),
  async () => (await import('../../fetch/src/exports')).bootstrapFetch(),
];

export interface ElementsPage {
  /** The path of the request. */
  at: string;
  /** The state, as the code of an object. */
  state: string;
  /** Before and after the page's `<wcs-state>`. */
  html: string;
}

/** The requests of the drawing under way, as `method path body x-a`. */
let requests: string[] = [];

/** The API of the pages: `/api/<kind>/<n>`; `slow` takes a while, `bad` fails. */
export async function api(input: unknown, init: RequestInit = {}): Promise<Response> {
  const { pathname } = new URL(String(input), 'http://localhost');
  const headers = new Headers(init.headers);
  requests.push([init.method ?? 'GET', pathname, init.body ?? '', headers.get('x-a') ?? '', headers.get('content-type') ?? ''].join(' ').trim());
  const n = Number(pathname.split('/').pop());
  await new Promise((resolve) => setTimeout(resolve, pathname.includes('slow') ? 15 : 1));
  const body = { name: `n${n}`, next: n < 3 ? n + 1 : null, list: [{ t: `x<${n}`, h: `/users/${n}` }, { t: 'y', h: '/users/42' }] };
  return new Response(JSON.stringify(body), { status: pathname.startsWith('/api/bad') ? 500 : 200, headers: { 'content-type': 'application/json' } });
}

export const markup = ({ state, html }: ElementsPage): string => `<wcs-state enable-ssr><script type="module">export default ${state}</script></wcs-state>${html}`;

export async function drawText(page: ElementsPage, baseHref?: string): Promise<string> {
  const url = new URL(page.at, 'http://localhost');
  const root = parse(markup(page));
  const prepared = elements.map((e) => e.prepare?.(root, { url, baseHref: baseHref ?? null }));
  const compiled = compilePage(root, parseContent, elements.map((e, i) => ({ elements: e, reading: prepared[i]?.reading })));
  return drawPage(compiled, new Function(`return ${page.state}`)(), { url, base: url.origin, baseHref, requests: prepared.map((p) => p?.request) });
}

export interface Drawn {
  html: string;
  requests: string[];
}

async function drawn(draw: () => Promise<string>): Promise<Drawn> {
  requests = [];
  // (the placeholder of a route behind a guard has a new number each time)
  const html = normalize((await draw()).replace(/@@route:[\w-]{36}/g, '@@route:'));
  return { html, requests: requests.sort() };
}

export const both = async (page: ElementsPage, baseHref?: string): Promise<[text: Drawn, dom: Drawn]> => [
  await drawn(() => drawText(page, baseHref)),
  await drawn(() => renderToString(markup(page), { url: `http://localhost${page.at}`, baseHref, bootstraps })),
];
