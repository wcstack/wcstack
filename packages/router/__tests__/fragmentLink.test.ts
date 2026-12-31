import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Router } from '../src/components/Router';
import {
  findIndicatedElement,
  focusFragmentTarget,
  fragmentHref,
  isCurrentPage,
  navigateEventHasSource,
  navigateToFragment,
  opensInThisWindow,
} from '../src/fragmentLink';
import { addRouter, closePage, currentUrl, openPage, shown } from './navigationPage';
import './setup';

/**
 * 素のフラグメントへのリンク（`<a href="#main">` — スキップリンク）はページの中の移動
 * （docs/seam-apps.md、city-library）。`<base href="/">` の下では `#main` が `/#main` へ解決され、
 * `/search?q=a` で押すとホームのルートへ移っていた。navigate イベントの経路は navigateEvent.test.ts。
 */

let originalLocation: Location;
let assign: ReturnType<typeof vi.fn>;

/** 今のページを `href` にする（location は差し替え、assign は記録だけ） */
function at(href: string): void {
  const url = new URL(href);
  assign = vi.fn();
  (window as any).location = {
    href: url.href,
    pathname: url.pathname,
    search: url.search,
    hash: url.hash,
    origin: url.origin,
    assign,
  };
}

beforeEach(() => {
  document.body.innerHTML = '';
  originalLocation = window.location;
  delete (window as any).location;
  at('http://localhost/search?q=a');
});

afterEach(() => {
  (window as any).location = originalLocation;
  closePage();
  document.head.querySelectorAll('base').forEach((base) => base.remove());
  vi.restoreAllMocks();
});

function element(html: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.appendChild(host);
  return host.firstElementChild as HTMLElement;
}

describe('fragmentHref', () => {
  it('a / area の書いたままの href がフラグメントだけならその値（# 単独・前後の空白も）', () => {
    expect(fragmentHref(element('<a href="#main">skip</a>'))).toBe('#main');
    expect(fragmentHref(element('<a href="#">top</a>'))).toBe('#');
    expect(fragmentHref(element('<a href="  #main ">skip</a>'))).toBe('#main');
    const area = document.createElement('area');
    area.setAttribute('href', '#map-part');
    expect(fragmentHref(area)).toBe('#map-part');
  });

  it('別のページへのリンク・href の無いリンク・リンクでない要素は null', () => {
    expect(fragmentHref(element('<a href="/faq#x">faq</a>'))).toBeNull();
    expect(fragmentHref(element('<a href="?q=b#x">q</a>'))).toBeNull();
    expect(fragmentHref(element('<a href="faq#x">faq</a>'))).toBeNull();
    expect(fragmentHref(element('<a name="x">anchor</a>'))).toBeNull();
    expect(fragmentHref(element('<button href="#x">b</button>'))).toBeNull();
    expect(fragmentHref(null)).toBeNull();
    expect(fragmentHref(undefined)).toBeNull();
  });
});

describe('findIndicatedElement', () => {
  it('id の要素、無ければ name を持つ <a>（a 以外の name は数えない）', () => {
    element('<input name="field">');
    const named = element('<a name="old-anchor">old</a>');
    const main = element('<main id="main"></main>');
    expect(findIndicatedElement('main')).toBe(main);
    expect(findIndicatedElement('old-anchor')).toBe(named);
    expect(findIndicatedElement('field')).toBeNull();
    expect(findIndicatedElement('missing')).toBeNull();
    expect(findIndicatedElement('')).toBeNull();
  });

  it('書いたままの値で見つからなければパーセントデコードして探す。壊れたエンコードは null', () => {
    const target = element('<section id="本の一覧"></section>');
    expect(findIndicatedElement(encodeURIComponent('本の一覧'))).toBe(target);
    const literal = element('<section id="a%20b"></section>');
    expect(findIndicatedElement('a%20b')).toBe(literal);
    expect(findIndicatedElement('%E0%A4%A')).toBeNull();
  });
});

describe('focusFragmentTarget', () => {
  it('フォーカスできない要素には tabindex="-1" を足してフォーカスする', () => {
    const main = element('<main id="main"></main>');
    const focus = vi.spyOn(main, 'focus');
    focusFragmentTarget('main');
    expect(main.getAttribute('tabindex')).toBe('-1');
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(main);
  });

  it('自分でフォーカスを受ける要素・tabindex のある要素には tabindex を足さない', () => {
    const input = element('<input id="q">');
    focusFragmentTarget('q');
    expect(input.hasAttribute('tabindex')).toBe(false);
    expect(document.activeElement).toBe(input);
    const card = element('<div id="card" tabindex="0"></div>');
    focusFragmentTarget('card');
    expect(card.getAttribute('tabindex')).toBe('0');
    expect(document.activeElement).toBe(card);
  });

  it('指す要素が無い（# 単独・#top）ならフォーカスを動かさない', () => {
    const button = element('<button>here</button>');
    button.focus();
    focusFragmentTarget('');
    focusFragmentTarget('top');
    expect(document.activeElement).toBe(button);
  });
});

describe('isCurrentPage', () => {
  it('フラグメントを除いて今の URL と同じなら true', () => {
    at('http://localhost/search?q=a#old');
    expect(isCurrentPage('http://localhost/search?q=a#main')).toBe(true);
    expect(isCurrentPage('http://localhost/search?q=a')).toBe(true);
    expect(isCurrentPage('http://localhost/search?q=a#')).toBe(true);
    expect(isCurrentPage('http://localhost/#main')).toBe(false);
    expect(isCurrentPage('http://localhost/search?q=b#main')).toBe(false);
    expect(isCurrentPage('http://other.example/search?q=a#main')).toBe(false);
  });
});

describe('opensInThisWindow', () => {
  it('target も <base target> も無い、または _self ならこのウィンドウ', () => {
    expect(opensInThisWindow(element('<a href="#x">x</a>'))).toBe(true);
    expect(opensInThisWindow(element('<a href="#x" target="_SELF">x</a>'))).toBe(true);
    expect(opensInThisWindow(element('<a href="#x" target="_blank">x</a>'))).toBe(false);
  });

  it('<base target> が別のウィンドウなら、リンクの target が勝つ', () => {
    const base = document.createElement('base');
    base.setAttribute('target', '_blank');
    document.head.appendChild(base);
    expect(opensInThisWindow(element('<a href="#x">x</a>'))).toBe(false);
    expect(opensInThisWindow(element('<a href="#x" target="_self">x</a>'))).toBe(true);
  });
});

describe('navigateEventHasSource', () => {
  it('NavigateEvent が sourceElement を持つときだけ true', () => {
    expect(navigateEventHasSource()).toBe(false);
    (globalThis as any).NavigateEvent = class {};
    expect(navigateEventHasSource()).toBe(false);
    (globalThis as any).NavigateEvent = class { get sourceElement() { return null; } };
    expect(navigateEventHasSource()).toBe(true);
  });
});

describe('navigateToFragment', () => {
  it('今のパスとクエリ＋そのハッシュへフラグメントのナビゲーションをして、指す要素へフォーカスする', () => {
    const main = element('<main id="main"></main>');
    navigateToFragment('#main');
    expect(assign).toHaveBeenCalledWith('http://localhost/search?q=a#main');
    expect(document.activeElement).toBe(main);
  });

  it('今のハッシュは置き換える。# 単独は空のフラグメント（先頭へ）で、フォーカスは動かさない', () => {
    at('http://localhost/search?q=a#old');
    const button = element('<button>here</button>');
    button.focus();
    navigateToFragment('#');
    expect(assign).toHaveBeenCalledWith('http://localhost/search?q=a#');
    expect(document.activeElement).toBe(button);
  });
});

/**
 * Navigation API の無いブラウザで /search?q=a を開く（本物の location の上で）。`assign` は、リンクの代わりに
 * router が始めるフラグメントのナビゲーション（happy-dom の location.assign は文書を読み直しに行く）。
 */
async function openSearch(basename?: string): Promise<Router> {
  (window as any).location = originalLocation;
  history.replaceState(null, '', basename ?? '/search?q=a');
  const router = await addRouter({ basename });
  history.replaceState(null, '', '/search?q=a');
  assign = vi.fn((url: string) => history.pushState(null, '', url));
  vi.spyOn(window.location, 'assign').mockImplementation(assign as any);
  return router;
}

/** 押す。router が受けた（取り消した）かを返し、受けなければブラウザの代わりに何もしない */
function press(target: Element, init: MouseEventInit = {}): boolean {
  let taken = false;
  window.addEventListener('click', (event) => {
    taken = event.defaultPrevented;
    event.preventDefault();
  }, { once: true });
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, button: 0, ...init }));
  return taken;
}

const SEARCH_MAIN = new URL('/search?q=a#main', window.location.href).href;

describe('Router: click の経路（Navigation API が無い・sourceElement が無い）', () => {
  it('スキップリンクのクリック: 取り消して今のページのフラグメントへ移る（リンクの中の要素を押しても）', async () => {
    await openSearch();
    const main = element('<main id="main"></main>');
    const skip = element('<a href="#main"><span>skip</span></a>');

    expect(press(skip.querySelector('span')!)).toBe(true);

    expect(assign.mock.calls).toEqual([[SEARCH_MAIN]]);
    expect(document.activeElement).toBe(main);
  });

  it('open な shadow root の中のリンクも、<area> も拾う', async () => {
    await openSearch();
    const root = element('<div></div>').attachShadow({ mode: 'open' });
    root.innerHTML = '<a href="#main">skip</a>';
    expect(press(root.querySelector('a')!)).toBe(true);
    expect(press(element('<map><area href="#main"></map>').querySelector('area')!)).toBe(true);
    expect(assign.mock.calls).toEqual([[SEARCH_MAIN], [SEARCH_MAIN]]);
  });

  it('修飾キー・中ボタン・target・download・別のページへのリンクはブラウザに任せる', async () => {
    await openSearch();
    const skip = element('<a href="#main">skip</a>');
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      expect(press(skip, init), JSON.stringify(init)).toBe(false);
    }
    for (const html of [
      '<a href="#main" target="_blank">new tab</a>',
      '<a href="#main" download>file</a>',
      '<a href="/faq#x">faq</a>',
      '<a href="?q=b#x">other query</a>',
      '<p>not a link</p>',
    ]) {
      expect(press(element(html)), html).toBe(false);
    }
    expect(assign).not.toHaveBeenCalled();
  });

  it('ページが取り消したクリックでは動かない', async () => {
    await openSearch();
    const skip = element('<a href="#main">skip</a>');
    skip.addEventListener('click', (event) => event.preventDefault());
    press(skip);
    expect(assign).not.toHaveBeenCalled();
  });

  it('今のページを受け持たない router は何もしない', async () => {
    await openSearch('/admin');
    expect(press(element('<a href="#main">skip</a>'))).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it('つないである間だけ、1 回のクリックに 1 度だけ動く', async () => {
    const router = await openSearch();
    const host = router.parentElement!;
    const skip = element('<a href="#main">skip</a>');
    router.remove();
    expect(press(skip)).toBe(false);
    host.prepend(router);
    expect(press(skip)).toBe(true);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it('Navigation API があれば、NavigateEvent に sourceElement が無いときだけ click で拾う', async () => {
    (window as any).location = originalLocation;
    const { router } = await openPage('/search?q=a');
    const host = router.parentElement!;
    const skip = element('<a href="#main">skip</a>');
    expect(press(skip)).toBe(false);

    router.remove();
    (globalThis as any).NavigateEvent = class {};
    host.prepend(router);
    expect(press(skip)).toBe(true);
  });
});

describe('Router: ページの上で（<base href="/"> の下、クリックから）', () => {
  it('/search?q=a でスキップリンクを押すと、ルートは /search のまま URL が #main になり、<main> にフォーカスが移る', async () => {
    (window as any).location = originalLocation;
    history.replaceState(null, '', '/search?q=a');
    const base = document.createElement('base');
    base.setAttribute('href', '/');
    document.head.appendChild(base);
    document.body.innerHTML = `
      <a id="skip" href="#main">Skip to content</a>
      <wcs-router>
        <template>
          <wcs-route path="/"><main id="main"><h1>Home</h1></main></wcs-route>
          <wcs-route path="/search"><main id="main"><h1>Search</h1></main></wcs-route>
        </template>
      </wcs-router>
      <wcs-outlet></wcs-outlet>
    `;
    const router = document.querySelector('wcs-router') as Router;
    await router.connectedCallbackPromise;
    expect(document.querySelector('wcs-outlet h1')?.textContent).toBe('Search');

    // ブラウザのフラグメントのナビゲーションの代わり（happy-dom の location.assign は非同期に読み込み直す）
    const assignSpy = vi.spyOn(window.location, 'assign').mockImplementation((url) => {
      history.pushState(null, '', String(url));
    });
    // ブラウザなら <base> で /#main へ解決される（happy-dom はリンクの解決に <base> を使わないので、ここは押すことだけ）
    const skip = document.getElementById('skip')!;
    skip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));

    expect(assignSpy).toHaveBeenCalledWith(new URL('/search?q=a#main', window.location.href).href);
    expect(currentUrl()).toBe('/search?q=a#main');
    expect(document.querySelector('wcs-outlet h1')?.textContent).toBe('Search');
    const main = document.querySelector('wcs-outlet main') as HTMLElement;
    expect(document.activeElement).toBe(main);
    expect(main.getAttribute('tabindex')).toBe('-1');
    router.remove();
  });
});
