/**
 * noBasename.test.ts — basename の属性も <base href> も無いページ（5.0）。basename は空で、どの URL で開いても、
 * ルートはオリジンの根から当てる（docs/migration-v5.md#base-href）。
 *
 * 4.34 まで: 開いた URL のパスが basename になった — /products/3 を直接開くと根のルートが表示され、リンクも
 * /products/3/… を指した。/index.html で開くと、それだけでエラーだった。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Router } from '../src/components/Router';
import type { Link } from '../src/components/Link';
import './setup';

const ROUTES = `
  <wcs-route path="/"><h1>Home</h1></wcs-route>
  <wcs-route path="/products/:id(int)" name="product"><h1>Product</h1></wcs-route>`;

/** url で開いたページに router を置く（初期化の前）。 */
function open(url: string, routes = ROUTES): Router {
  history.replaceState(null, '', url);
  const router = document.createElement('wcs-router') as Router;
  router.innerHTML = `<template>${routes}</template>`;
  document.body.appendChild(router);
  return router;
}
const shown = (): string | null => document.querySelector('wcs-outlet h1')?.textContent ?? null;

beforeEach(() => {
  document.head.querySelectorAll('base').forEach((base) => base.remove());
  document.body.innerHTML = '';
  history.replaceState(null, '', '/');
});

afterEach(() => {
  vi.restoreAllMocks();
  document.head.querySelectorAll('base').forEach((base) => base.remove());
  document.body.innerHTML = '';
  history.replaceState(null, '', '/');
});

describe('basename の属性も <base href> も無いページ（5.0）', () => {
  it('ディープリンクで開いたページは、その URL のルートを表示する', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const router = open('/products/3');
    await router.connectedCallbackPromise;
    expect(router.basename).toBe('');
    expect(router.path).toBe('/products/3');
    expect(router.routeName).toBe('product');
    expect(router.typedParams).toEqual({ id: 3 });
    expect(shown()).toBe('Product');
    expect(warn).not.toHaveBeenCalled();
  });

  it('ディープリンクで開いたページのリンクは、根からの路を指す', async () => {
    const router = open('/products/3');
    await router.connectedCallbackPromise;
    const link = document.createElement('wcs-link') as Link;
    link.setAttribute('to', '/products/9');
    link.textContent = 'next';
    document.body.appendChild(link);
    await Promise.resolve();
    expect(document.querySelector('a')!.getAttribute('href')).toBe('/products/9');
  });

  it('/index.html は根（4.x はエラーだった）', async () => {
    const router = open('/index.html');
    await router.connectedCallbackPromise;
    expect(router.path).toBe('/');
    expect(shown()).toBe('Home');
  });

  it('名指さずにサブフォルダで配ったアプリ: 最初の URL に合うルートが無いエラーが、basename が空であることを言う', async () => {
    const router = open('/shop/');
    await expect(router.connectedCallbackPromise).rejects.toThrow(
      'No route matched for path: /shop — the basename is empty, as this page has no <base href> and <wcs-router> no basename: ' +
      'an app served from a folder names it (<base href="/folder/">, or basename="/folder"). 5.0 derives none (docs/migration-v5.md#base-href)',
    );
  });

  it('fallback のルートがあれば、それを表示して何も言わない', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const router = open('/shop/', `${ROUTES}<wcs-route fallback><h1>Not found</h1></wcs-route>`);
    await router.connectedCallbackPromise;
    expect(shown()).toBe('Not found');
    expect(warn).not.toHaveBeenCalled();
  });

  it('最初の URL の後のナビゲーションのエラーには、何も足さない', async () => {
    const router = open('/');
    await router.connectedCallbackPromise;
    await expect(router.navigate('/nowhere')).rejects.toThrow(/No route matched for path: \/nowhere$/);
  });
});

describe('名指したページは、4.x と同じ', () => {
  it('<base href="/shop/"> があれば、それが basename', async () => {
    const base = document.createElement('base');
    base.setAttribute('href', '/shop/');
    document.head.appendChild(base);
    const router = open('/shop/products/3');
    await router.connectedCallbackPromise;
    expect(router.basename).toBe('/shop');
    expect(router.path).toBe('/products/3');
    expect(shown()).toBe('Product');
  });

  it('basename の属性があれば、それが basename', async () => {
    history.replaceState(null, '', '/shop/products/3');
    const router = document.createElement('wcs-router') as Router;
    router.setAttribute('basename', '/shop');
    router.innerHTML = `<template>${ROUTES}</template>`;
    document.body.appendChild(router);
    await router.connectedCallbackPromise;
    expect(router.basename).toBe('/shop');
    expect(shown()).toBe('Product');
  });

  it('<base href="/"> の下の、どのルートにも合わない最初の URL のエラーには、何も足さない', async () => {
    const base = document.createElement('base');
    base.setAttribute('href', '/');
    document.head.appendChild(base);
    const router = open('/nowhere');
    await expect(router.connectedCallbackPromise).rejects.toThrow(/No route matched for path: \/nowhere$/);
  });
});
