import { describe, it, expect, afterEach, vi } from 'vitest';
import { Router } from '../src/components/Router';
import { ROUTES, addRouter, closePage, currentUrl, guarded, openPage, shown } from './navigationPage';

/**
 * Navigation API のあるブラウザでのルーター: navigate イベントを受けるか、止めるか、ブラウザに任せるか。
 * ページの上で本物の <wcs-router> を動かし、ブラウザが受け取るものとページに出るものだけを見る（navigationPage.ts）。
 * Navigation API の無いブラウザの経路は Router.test.ts と navigation.exhaustive.test.ts。
 */

afterEach(() => {
  closePage();
  document.head.querySelectorAll('base').forEach((base) => base.remove());
  delete (window as any).confirm;
  delete (globalThis as any).guardSaw;
  delete (globalThis as any).decide;
  vi.restoreAllMocks();
});

/** happy-dom に window.confirm は無いので入れる（返す値を順に。最後の値を繰り返す） */
function stubConfirm(...answers: boolean[]) {
  let i = 0;
  const fn = vi.fn(() => answers[Math.min(i++, answers.length - 1)]);
  (window as any).confirm = fn;
  return fn;
}

const PENDING = '() => new Promise(() => {})';
/** ガードの答えをテストが `decide(…)` で出す */
const DECIDED_LATER = '() => new Promise((resolve) => { globalThis.decide = resolve; })';
const decide = (answer: boolean): void => (globalThis as any).decide(answer);
const asked = () => vi.waitFor(() => expect((globalThis as any).decide).toBeTypeOf('function'));

/** `/admin` を開くと /login へ送られ、/login のガードがまだ答えないページ: router は聞いているが、何も表示していない */
const NOTHING_SHOWN_YET = guarded('/admin', '() => false') + guarded('/login', PENDING);

describe('navigate イベントを受ける（SPA の遷移にする）', () => {
  it('basename の内側へのナビゲーションを受けて、そのルートを表示する', async () => {
    const { router, navigation } = await openPage('/edit');
    const visit = navigation.follow('/products?page=2');
    await visit.finished;
    expect(visit.leavesPage).toBe(false);
    expect(shown(router)).toBe('/products');
    expect(router.path).toBe('/products');
    expect(router.searchParams).toEqual({ page: '2' });
  });

  it('ガードに、行き先と今のパスを渡す', async () => {
    const { router, navigation } = await openPage('/edit', {
      routes: ROUTES + guarded('/admin', '(to, from) => { globalThis.guardSaw = [to, from]; return true; }'),
    });
    await navigation.follow('/admin').finished;
    expect((globalThis as any).guardSaw).toEqual(['/admin', '/edit']);
    expect(shown(router)).toBe('/admin');
  });

  it('別のオリジンへのナビゲーションは受けない（受けると SecurityError）', async () => {
    const { navigation } = await openPage('/edit');
    const visit = navigation.follow('https://other.example/');
    expect(visit.intercepted).toBeNull();
    expect(visit.leavesPage).toBe(true);
  });

  it('ページ側が取り消した（defaultPrevented）ナビゲーションには intercept しない（呼ぶと InvalidStateError — docs/seam-apps.md、router-admin）', async () => {
    const { router, navigation } = await openPage('/edit', {
      beforeRouter: (nav) => nav.addEventListener('navigate', (event) => event.preventDefault()),
    });
    const visit = navigation.follow('/products');
    expect(visit.canceled).toBe(true);
    expect(visit.intercepted).toBeNull();
    expect(shown(router)).toBe('/edit');
  });

  it('basename 配下でない URL は受けない。前方一致するだけのパスも同じ', async () => {
    const { navigation } = await openPage('/app/edit', { basename: '/app' });
    for (const url of ['/other/page', '/application']) {
      const visit = navigation.follow(url);
      expect(visit.intercepted).toBeNull();
      expect(visit.leavesPage).toBe(true);
    }
  });

  it('basename と完全一致する URL を受けて、根のルートを表示する', async () => {
    const { router, navigation } = await openPage('/app/edit', { basename: '/app' });
    await navigation.follow('/app').finished;
    expect(shown(router)).toBe('/');
    expect(router.path).toBe('/');
  });

  it('ルートを当てられなかったら、console.error で知らせ、ナビゲーションも失敗にする', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { router, navigation } = await openPage('/edit', { routes: '<wcs-route path="/edit"><h1>/edit</h1></wcs-route>' });
    await expect(navigation.follow('/nowhere').finished).rejects.toThrow('No route matched for path: /nowhere');
    expect(error).toHaveBeenCalledWith('wcs-router applyRoute failed:', expect.any(Error));
    expect(shown(router)).toBe('/edit');
  });

  it('読み直し（navigationType "reload"）は受けず、文書の読み直しをブラウザに任せる', async () => {
    const { navigation } = await openPage('/products');
    const visit = navigation.reload();
    expect(visit.intercepted).toBeNull();
    expect(visit.leavesPage).toBe(true);
  });
});

// docs/router-state-contract-design.md §4.4 / D6b、docs/a11y-design.md §3-5
describe('スクロールとフォーカスをどちらが動かすか（intercept() に渡す設定）', () => {
  it('別のルートへの遷移は、どちらもブラウザの既定（after-transition）', async () => {
    const { navigation } = await openPage('/products');
    const { intercepted } = navigation.follow('/orders');
    expect(intercepted).toMatchObject({ scroll: 'after-transition', focusReset: 'after-transition' });
  });

  it('同じルートへの push / replace（クエリだけ）は、どちらも動かさない', async () => {
    const { navigation } = await openPage('/products');
    for (const navigationType of ['push', 'replace'] as const) {
      const { intercepted } = navigation.follow('/products?page=2', { navigationType });
      expect(intercepted).toMatchObject({ scroll: 'manual', focusReset: 'manual' });
    }
  });

  it('同じルートの中の戻る / 進むは、スクロール位置をブラウザが戻す（D6b）。フォーカスは動かさない', async () => {
    const { navigation } = await openPage('/products?page=1');
    await navigation.follow('/products?page=2').finished;
    expect(navigation.back().intercepted).toMatchObject({ scroll: 'after-transition', focusReset: 'manual' });
  });

  it('focus="heading" なら、フォーカスはルーターが動かす（ブラウザの既定と二重にしない）。スクロールは変わらない', async () => {
    const { router, navigation } = await openPage('/edit', { attributes: 'focus="heading"' });
    const visit = navigation.follow('/products');
    expect(visit.intercepted).toMatchObject({ scroll: 'after-transition', focusReset: 'manual' });
    await visit.finished;
    expect(document.activeElement).toBe(router.nextElementSibling!.querySelector('h1'));
  });

  it.each(['', 'headding'])('focus="%s"（空・未知の値）は指定なしと同じ（manual だけ渡して何もしない状態を作らない）', async (value) => {
    const { router, navigation } = await openPage('/edit', { attributes: `focus="${value}"` });
    expect(navigation.follow('/products').intercepted!.focusReset).toBe('after-transition');
    expect(router.focusPolicy).toBeNull();
  });
});

describe('leaveConfirm（離脱の確認 — docs/seam-apps.md、router-admin）', () => {
  it('入力として宣言し、属性 leave-confirm へ反映する（null は外す）', () => {
    expect(Router.wcBindable.inputs!.find((i) => i.name === 'leaveConfirm')?.attribute).toBe('leave-confirm');
    const router = document.createElement('wcs-router') as Router;
    expect(router.leaveConfirm).toBeNull();
    router.leaveConfirm = 'Discard?';
    expect(router.getAttribute('leave-confirm')).toBe('Discard?');
    router.leaveConfirm = null;
    expect(router.hasAttribute('leave-confirm')).toBe(false);
  });

  it('真偽値: true は既定の文言で聞き、false は聞かない（"false" という文言にしない — family-ledger）', async () => {
    const { router, navigation } = await openPage('/edit');
    const confirm = stubConfirm(false);
    router.leaveConfirm = true;
    expect(router.leaveConfirm).toBe('Leave this page? Changes you made may not be saved.');
    expect(navigation.follow('/products').canceled).toBe(true);
    expect(confirm).toHaveBeenCalledWith('Leave this page? Changes you made may not be saved.');

    router.leaveConfirm = false;
    expect(router.hasAttribute('leave-confirm')).toBe(false);
    expect(router.leaveConfirm).toBeNull();
    await navigation.follow('/products').finished;
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(shown(router)).toBe('/products');
  });

  it('別のルートへ出るナビゲーションで confirm を出し、断られたら取り消して、URL も画面もそのまま', async () => {
    const { router, navigation } = await openPage('/edit');
    router.leaveConfirm = 'Discard your changes?';
    const confirm = stubConfirm(false);
    const visit = navigation.follow('/products');
    expect(confirm).toHaveBeenCalledWith('Discard your changes?');
    expect(visit.canceled).toBe(true);
    expect(visit.intercepted).toBeNull();
    expect(currentUrl()).toBe('/edit');
    expect(shown(router)).toBe('/edit');
  });

  it('受け入れたら遷移する。その続き（guard のリダイレクト）では聞き直さず、表示が済んだら次はまた聞く', async () => {
    const { router, navigation } = await openPage('/edit', { routes: ROUTES + guarded('/admin', '() => false') });
    router.leaveConfirm = 'Discard?';
    const confirm = stubConfirm(true);
    navigation.follow('/admin');
    await vi.waitFor(() => expect(shown(router)).toBe('/login'));
    expect(confirm).toHaveBeenCalledTimes(1);
    navigation.follow('/products');
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('同じルート（クエリだけ）・leaveConfirm なし・取り消せないナビゲーションは、聞かずに遷移する', async () => {
    const confirm = stubConfirm(false);
    const { router, navigation } = await openPage('/edit');
    router.leaveConfirm = 'Discard?';
    await navigation.follow('/edit?tab=2').finished;
    expect(router.searchParams).toEqual({ tab: '2' });
    await navigation.follow('/products', { cancelable: false }).finished;
    expect(shown(router)).toBe('/products');
    router.leaveConfirm = null;
    await navigation.follow('/orders').finished;
    expect(shown(router)).toBe('/orders');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('最初の表示の前は聞かない（開いたページのガードのリダイレクト）', async () => {
    const confirm = stubConfirm(false);
    const { router } = await openPage('/admin', {
      attributes: 'leave-confirm="Discard?"',
      routes: ROUTES + guarded('/admin', '() => false'),
    });
    await vi.waitFor(() => expect(shown(router)).toBe('/login'));
    expect(confirm).not.toHaveBeenCalled();
  });

  it('navigate() は確かめてからナビゲーションを始め、navigate イベントで二度聞かない。断られたら始めない', async () => {
    const { router, navigation } = await openPage('/edit');
    router.leaveConfirm = 'Discard?';
    const confirm = stubConfirm(false, true);
    await router.navigate('/products');
    expect(navigation.visits).toEqual([]);
    await router.navigate('/products');
    expect(shown(router)).toBe('/products');
    expect(confirm).toHaveBeenCalledTimes(2);
    // (その場だけ: 次のリンクではまた聞く)
    navigation.follow('/orders');
    expect(confirm).toHaveBeenCalledTimes(3);
  });

  it('navigate() と同じ流れで leaveConfirm が外れたら聞かない（保存のハンドラが両方を書く形）', async () => {
    const { router } = await openPage('/edit');
    router.leaveConfirm = 'Discard?';
    const confirm = stubConfirm(false);
    const done = router.navigate('/products');
    router.leaveConfirm = null; // the binding that clears it applied after navigateUrl's
    await done;
    expect(confirm).not.toHaveBeenCalled();
    expect(shown(router)).toBe('/products');
  });

  it('ページを離れる取り消せるナビゲーション（basename の外・別オリジン）でも文言で聞き、断られたら取り消す', async () => {
    const { router, navigation } = await openPage('/en/edit', { basename: '/en' });
    router.leaveConfirm = 'Discard your changes?';
    const confirm = stubConfirm(false);
    for (const url of ['/ja/products/3/edit', 'https://other.example/']) {
      confirm.mockClear();
      const visit = navigation.follow(url);
      expect(confirm).toHaveBeenCalledExactlyOnceWith('Discard your changes?');
      expect(visit.canceled).toBe(true);
      expect(visit.intercepted).toBeNull();
    }
  });

  it('受け入れたら、そのナビゲーションの beforeunload では聞かない（次のタスクで元に戻る）', async () => {
    const { router, navigation } = await openPage('/en/edit', { basename: '/en' });
    router.leaveConfirm = 'Discard?';
    const confirm = stubConfirm(true);
    vi.useFakeTimers();
    try {
      expect(navigation.follow('/ja/')).toMatchObject({ canceled: false, leavesPage: true, browserAsks: false });
      expect(confirm).toHaveBeenCalledTimes(1);
      // the same navigation reaching the router again does not ask twice
      navigation.follow('/ja/');
      expect(confirm).toHaveBeenCalledTimes(1);
      vi.runAllTimers();
      expect(navigation.reload().browserAsks).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ページを離れるナビゲーションでも、取り消せないもの・leaveConfirm なし・別の router が受ける URL では聞かない', async () => {
    const confirm = stubConfirm(false);
    const { router, navigation } = await openPage('/en/edit', { basename: '/en' });
    router.leaveConfirm = 'Discard?';
    // (聞けないので、ブラウザ自身の確認に任せる)
    expect(navigation.follow('/ja/', { cancelable: false })).toMatchObject({ leavesPage: true, browserAsks: true });
    expect(confirm).not.toHaveBeenCalled();
    // (control: without the other router, /ja/ leaves the page)
    navigation.follow('/ja/');
    expect(confirm).toHaveBeenCalledTimes(1);
    confirm.mockClear();
    const other = await addRouter({ basename: '/ja' });
    await navigation.follow('/ja/products').finished;
    expect(shown(other)).toBe('/products');
    router.leaveConfirm = null;
    expect(navigation.follow('/fr/').leavesPage).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('最初の表示の前は、ページを離れるナビゲーションでも聞かない（ブラウザ自身の確認に任せる）', async () => {
    const confirm = stubConfirm(false);
    const { router, navigation } = await openPage('/en/admin', {
      basename: '/en', attributes: 'leave-confirm="Discard?"', routes: NOTHING_SHOWN_YET,
    });
    await vi.waitFor(() => expect(currentUrl()).toBe('/en/login'));
    expect(shown(router)).toBeNull();
    expect(navigation.follow('/fr/')).toMatchObject({ canceled: false, leavesPage: true, browserAsks: true });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('beforeunload は leaveConfirm がある間だけ聞き、その間は取り消す', () => {
    const router = document.createElement('wcs-router') as Router;
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    router.leaveConfirm = 'Discard?'; // not connected yet: nothing
    expect(add).not.toHaveBeenCalledWith('beforeunload', expect.anything());
    document.body.appendChild(router);
    expect(add).toHaveBeenCalledWith('beforeunload', expect.any(Function));
    const handler = add.mock.calls.find((c) => c[0] === 'beforeunload')![1] as (e: Event) => void;
    const ev = new Event('beforeunload', { cancelable: true });
    handler(ev);
    expect(ev.defaultPrevented).toBe(true);
    router.leaveConfirm = null;
    expect(remove).toHaveBeenCalledWith('beforeunload', handler);
    const ev2 = new Event('beforeunload', { cancelable: true });
    handler(ev2);
    expect(ev2.defaultPrevented).toBe(false);
    router.leaveConfirm = 'Again';
    router.remove();
    expect(remove).toHaveBeenCalledTimes(2);
  });
});

// #829: Navigation API のあるブラウザで、basename の内側への POST のフォームを router が受けて、本文が
// サーバーへ送られなかった（URL だけが action に変わり、そのパスのルートが描かれた）
describe('POST のフォーム送信（navigate イベントの formData）はページを離れる — basename の内側でも受けない', () => {
  const posted = (): FormData => {
    const data = new FormData();
    data.set('title', 'hello');
    return data;
  };

  it('formData を持つナビゲーションは受けず、取り消しもしない（ブラウザがサーバーへ送る）', async () => {
    const { navigation } = await openPage('/edit');
    const confirm = stubConfirm(false);
    // 同じ URL への送信（action の無いフォーム）も同じ
    for (const url of ['/save', '/edit']) {
      const visit = navigation.follow(url, { formData: posted() });
      expect(visit).toMatchObject({ canceled: false, intercepted: null, leavesPage: true });
    }
    // (no leaveConfirm: nothing is asked)
    expect(confirm).not.toHaveBeenCalled();
  });

  it('GET のフォーム（formData が null）は、SPA の遷移として受ける', async () => {
    const { router, navigation } = await openPage('/edit');
    await navigation.follow('/search?q=a', { formData: null }).finished;
    expect(shown(router)).toBe('/search');
    expect(router.searchParams).toEqual({ q: 'a' });
  });

  it('leaveConfirm があれば文言で聞き、断られたら取り消す。受け入れたら送り、その beforeunload では聞き直さない', async () => {
    const { router, navigation } = await openPage('/edit');
    router.leaveConfirm = 'Discard your changes?';
    const confirm = stubConfirm(false, true);
    const declined = navigation.follow('/save', { formData: posted() });
    expect(confirm).toHaveBeenCalledWith('Discard your changes?');
    expect(declined).toMatchObject({ canceled: true, intercepted: null });
    const accepted = navigation.follow('/save', { formData: posted() });
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(accepted).toMatchObject({ canceled: false, intercepted: null, leavesPage: true, browserAsks: false });
  });

  it('取り消せない送信・ページが取り消した送信では聞かない', async () => {
    const confirm = stubConfirm(false);
    let pageCancels = false;
    const { router, navigation } = await openPage('/edit', {
      beforeRouter: (nav) => nav.addEventListener('navigate', (event) => { if (pageCancels) event.preventDefault(); }),
    });
    router.leaveConfirm = 'Discard?';
    expect(navigation.follow('/save', { formData: posted(), cancelable: false })).toMatchObject({ intercepted: null, leavesPage: true });
    pageCancels = true;
    expect(navigation.follow('/save', { formData: posted() }).intercepted).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('最初の表示の前の送信では聞かない', async () => {
    const confirm = stubConfirm(false);
    const { navigation } = await openPage('/admin', { attributes: 'leave-confirm="Discard?"', routes: NOTHING_SHOWN_YET });
    await vi.waitFor(() => expect(currentUrl()).toBe('/login'));
    expect(navigation.follow('/save', { formData: posted() })).toMatchObject({ canceled: false, intercepted: null, leavesPage: true });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('マルチ Router: 別の router の basename の内側への送信も、どの router も受けない。聞くのは leaveConfirm を持つ router だけ（basename の外へのリンクと同じ）', async () => {
    const { router, navigation } = await openPage('/en/edit', { basename: '/en' });
    const other = await addRouter({ basename: '/ja' });
    router.leaveConfirm = 'Discard?';
    const confirm = stubConfirm(true);
    // (control: a link to /ja/list is the other router's route change — this router does not ask)
    await navigation.follow('/ja/list').finished;
    expect(shown(other)).toBe('/list');
    expect(confirm).not.toHaveBeenCalled();
    // the same URL as a POST leaves the page for both
    const post = navigation.follow('/ja/list', { formData: posted() });
    expect(confirm).toHaveBeenCalledExactlyOnceWith('Discard?');
    expect(post).toMatchObject({ canceled: false, intercepted: null, leavesPage: true });
  });
});

describe('leaveHold（ページが答える「留まる」— docs/seam-apps.md の street-reports、v4-direction §5.28）', () => {
  /** /edit を開き、leaveHold を立てる。`leaving` は leaving-changed の記録 */
  async function holdingPage(init: Parameters<typeof openPage>[1] = {}, url = '/edit') {
    const opened = await openPage(url, init);
    opened.router.leaveHold = true;
    return { ...opened, leaving: recordLeaving(opened.router) };
  }
  /** /list から /edit へ進み、leaveHold を立てる（戻るの行き先は /list） */
  async function holdingPageWithHistory() {
    const opened = await openPage('/list');
    await opened.navigation.follow('/edit').finished;
    opened.router.leaveHold = true;
    return opened;
  }
  function recordLeaving(router: Router): (string | null)[] {
    const leaving: (string | null)[] = [];
    router.addEventListener('wcs-router:leaving-changed', (e) => leaving.push((e as CustomEvent).detail));
    return leaving;
  }

  it('表面: 入力 leaveHold（属性 leave-hold、真偽値）・出力 leaving・コマンド proceed / stay', () => {
    expect(Router.wcBindable.inputs!.find((i) => i.name === 'leaveHold')?.attribute).toBe('leave-hold');
    expect(Router.wcBindable.properties.find((p) => p.name === 'leaving')?.event).toBe('wcs-router:leaving-changed');
    const router = document.createElement('wcs-router') as Router;
    expect(router.leaveHold).toBe(false);
    expect(router.leaving).toBeNull();
    router.leaveHold = true;
    expect(router.getAttribute('leave-hold')).toBe('');
    router.leaveHold = false;
    expect(router.hasAttribute('leave-hold')).toBe(false);
  });

  it('別のルートへのナビゲーションを止め（取り消し、受けない）、行き先を leaving に出す', async () => {
    const { router, navigation, leaving } = await holdingPage();
    const visit = navigation.follow('/products?page=2#top');
    expect(visit).toMatchObject({ canceled: true, intercepted: null });
    expect(router.leaving).toBe('/products?page=2#top');
    expect(leaving).toEqual(['/products?page=2#top']);
    expect(currentUrl()).toBe('/edit');
    expect(shown(router)).toBe('/edit');
  });

  it('leaveConfirm より先: 両方あっても confirm() は出さない', async () => {
    const { router, navigation } = await holdingPage();
    router.leaveConfirm = 'Discard?';
    const confirm = stubConfirm(true);
    navigation.follow('/products');
    expect(confirm).not.toHaveBeenCalled();
    expect(router.leaving).toBe('/products');
  });

  it('同じルート（クエリだけ）・leaveHold なしは止めない', async () => {
    const { router, navigation, leaving } = await holdingPage();
    await navigation.follow('/edit?tab=2').finished;
    expect(router.searchParams).toEqual({ tab: '2' });
    router.leaveHold = false;
    await navigation.follow('/products').finished;
    expect(shown(router)).toBe('/products');
    expect(leaving).toEqual([]);
  });

  it('最初の表示の前は止めない', async () => {
    const { router, navigation } = await openPage('/admin', {
      attributes: 'leave-hold', routes: NOTHING_SHOWN_YET + '<wcs-route path="/products"><h1>/products</h1></wcs-route>',
    });
    await vi.waitFor(() => expect(currentUrl()).toBe('/login'));
    await navigation.follow('/products').finished;
    expect(shown(router)).toBe('/products');
    expect(router.leaving).toBeNull();
  });

  it('今の URL と同じパスへのもの（前のナビゲーションの guard を待つ間のクエリ）は、ルートが前のままでも止めない', async () => {
    const { router, navigation } = await openPage('/edit', { routes: ROUTES + guarded('/admin', PENDING) });
    navigation.follow('/admin');
    expect(currentUrl()).toBe('/admin');
    expect(router.path).toBe('/edit');
    router.leaveHold = true;
    expect(navigation.follow('/admin?q=1').intercepted).not.toBeNull();
    expect(router.leaving).toBeNull();
  });

  it('止めている間の次のナビゲーションは行き先を置き換える。同じ行き先なら知らせない', async () => {
    const { router, navigation, leaving } = await holdingPage();
    navigation.follow('/products');
    navigation.follow('/products');
    navigation.follow('/orders');
    expect(router.leaving).toBe('/orders');
    expect(leaving).toEqual(['/products', '/orders']);
  });

  it('stay() は捨てる（URL も画面もそのまま）。止めていなければ proceed() も stay() も何もしない', async () => {
    const { router, navigation, leaving } = await holdingPage();
    router.stay();
    await router.proceed();
    expect(leaving).toEqual([]);
    navigation.follow('/products');
    router.stay();
    expect(router.leaving).toBeNull();
    expect(leaving).toEqual(['/products', null]);
    await router.proceed();
    expect(currentUrl()).toBe('/edit');
    expect(shown(router)).toBe('/edit');
  });

  it('navigate() / replace() も止める。proceed() は同じ種類（push / replace）で行い、その遷移は止めない', async () => {
    const { router, navigation } = await holdingPage();
    await router.navigate('/products');
    expect(navigation.visits).toEqual([]);
    expect(router.leaving).toBe('/products');
    await router.proceed();
    expect(navigation.visits.at(-1)!.navigationType).toBe('push');
    expect(shown(router)).toBe('/products');
    expect(router.leaving).toBeNull();
    // replace: proceed() is a replace too
    await router.replace('/orders');
    expect(router.leaving).toBe('/orders');
    await router.proceed();
    expect(navigation.visits.at(-1)!.navigationType).toBe('replace');
    expect(shown(router)).toBe('/orders');
  });

  it('proceed() の遷移は、表示が済むまで止めない（その guard のリダイレクトも）。済んだらまた止める', async () => {
    const { router, navigation, leaving } = await holdingPage({ routes: ROUTES + guarded('/admin', '() => false') });
    navigation.follow('/admin');
    await router.proceed();
    await vi.waitFor(() => expect(shown(router)).toBe('/login'));
    expect(leaving).toEqual(['/admin', null]);
    expect(navigation.follow('/products').canceled).toBe(true);
    expect(router.leaving).toBe('/products');
  });

  it('proceed() の遷移の途中の、ページからのナビゲーションも止めない', async () => {
    const { router, navigation } = await holdingPage({ routes: ROUTES + guarded('/admin', PENDING) });
    navigation.follow('/admin');
    void router.proceed();
    expect(router.leaving).toBeNull(); // (answered: the page's dialog closes at once, not when the guard has answered)
    await vi.waitFor(() => expect(currentUrl()).toBe('/admin'));
    await navigation.follow('/products').finished;
    expect(shown(router)).toBe('/products');
  });

  it('guard のリダイレクトは止めない: 通したナビゲーションの続き。ページの replace() は止める', async () => {
    const { router, navigation } = await openPage('/edit', { routes: ROUTES + guarded('/admin', DECIDED_LATER) });
    navigation.follow('/admin');
    await asked();
    router.leaveHold = true; // the reader began to edit while the guard was being waited for
    decide(false);
    await vi.waitFor(() => expect(shown(router)).toBe('/login'));
    expect(currentUrl()).toBe('/login');
    expect(navigation.visits.at(-1)!.navigationType).toBe('replace');
    expect(router.leaving).toBeNull();
    await router.replace('/orders');
    expect(router.leaving).toBe('/orders');
  });

  it('navigate() と同じ流れで leaveHold が外れたら止めない（保存のハンドラが両方を書く形）', async () => {
    const { router, leaving } = await holdingPage();
    const done = router.navigate('/products');
    router.leaveHold = false;
    await done;
    expect(leaving).toEqual([]);
    expect(shown(router)).toBe('/products');
  });

  it('replace のナビゲーション（ルーターの外からの replace）を止めたら、proceed() も replace で行う', async () => {
    const { router, navigation } = await holdingPage();
    navigation.follow('/orders', { navigationType: 'replace' });
    await router.proceed();
    expect(navigation.visits.at(-1)!.navigationType).toBe('replace');
    expect(shown(router)).toBe('/orders');
  });

  it('basename の下: leaving は basename を除いた形で、proceed() は basename を付けて行う', async () => {
    const { router, navigation } = await holdingPage({ basename: '/app' }, '/app/edit');
    navigation.follow('/app/products?x=1');
    expect(router.leaving).toBe('/products?x=1');
    await router.proceed();
    expect(currentUrl()).toBe('/app/products?x=1');
    expect(shown(router)).toBe('/products');
  });

  it('戻る（取り消せる）: 止め、proceed() はその項目へ辿り直す（その遷移は止めない）', async () => {
    const { router, navigation } = await holdingPageWithHistory();
    const back = navigation.back();
    expect(back).toMatchObject({ canceled: true, intercepted: null });
    expect(router.leaving).toBe('/list');
    await router.proceed();
    expect(navigation.visits.at(-1)).toMatchObject({ navigationType: 'traverse', canceled: false });
    expect(currentUrl()).toBe('/list');
    expect(shown(router)).toBe('/list');
  });

  it('戻る（取り消せない）: 描かずに受け、止めた項目へ戻る。その戻る遷移も描かない', async () => {
    const { router, navigation } = await holdingPageWithHistory();
    const drawn = router.nextElementSibling!.querySelector('h1');
    const paths: string[] = [];
    router.addEventListener('wcs-router:path-changed', (e) => paths.push((e as CustomEvent).detail));
    const back = navigation.back({ cancelable: false });
    expect(back.intercepted).toMatchObject({ scroll: 'manual', focusReset: 'manual' });
    expect(router.leaving).toBe('/list');
    expect(currentUrl()).toBe('/list'); // (the browser has moved the URL already)
    await vi.waitFor(() => expect(currentUrl()).toBe('/edit'));
    const returned = navigation.visits.at(-1)!;
    expect(returned.intercepted).toMatchObject({ scroll: 'manual', focusReset: 'manual' });
    await returned.finished;
    expect(router.leaving).toBe('/list');
    expect(router.nextElementSibling!.querySelector('h1')).toBe(drawn);
    expect(paths).toEqual([]);

    // the return is over: a later Back to the same entry is held like any other
    router.leaveHold = false;
    await navigation.follow('/orders').finished;
    router.leaveHold = true;
    expect(navigation.back().canceled).toBe(true);
    expect(router.leaving).toBe('/edit');
  });

  it('止めた項目へ戻る遷移が取り消されても、未処理の拒否にしない', async () => {
    const { router, navigation } = await holdingPageWithHistory();
    navigation.back({ cancelable: false });
    navigation.addEventListener('navigate', (event) => event.preventDefault());
    await vi.waitFor(() => expect(navigation.visits.at(-1)!.canceled).toBe(true));
    await new Promise((resolve) => setTimeout(resolve)); // (Vitest fails the run on an unhandled rejection)
    expect(router.leaving).toBe('/list');
  });

  it('取り消せない戻るで、戻る先が分からない（currentEntry の無い）ときは止めずに通す', async () => {
    const { router, navigation } = await holdingPageWithHistory();
    vi.spyOn(navigation, 'currentEntry', 'get').mockReturnValue(null);
    const back = navigation.back({ cancelable: false });
    expect(back.intercepted!.scroll).toBe('after-transition');
    await back.finished;
    expect(router.leaving).toBeNull();
    expect(shown(router)).toBe('/list');
  });

  it('別のルートを表示したら、止めていた行き先は捨てる（クエリだけの遷移では残す）', async () => {
    const { router, navigation, leaving } = await holdingPage();
    navigation.follow('/products');
    await navigation.follow('/edit?tab=2').finished;
    expect(router.leaving).toBe('/products');
    router.leaveHold = false;
    await navigation.follow('/list').finished;
    expect(router.leaving).toBeNull();
    expect(leaving).toEqual(['/products', null]);
  });

  it('traverseTo の無いブラウザでは、止めた戻るの proceed() は navigate で行う', async () => {
    const { router, navigation } = await holdingPageWithHistory();
    navigation.back();
    (navigation as any).traverseTo = undefined;
    await router.proceed();
    expect(navigation.visits.at(-1)!.navigationType).toBe('push');
    expect(shown(router)).toBe('/list');
  });
});

// 素のフラグメントへのリンク（`<a href="#main">` — スキップリンク）はページの中の移動（docs/seam-apps.md、
// city-library）。click の経路（sourceElement の無いブラウザ）は fragmentLink.test.ts
describe('フラグメントのナビゲーションはページの中の移動', () => {
  /** /search?q=a を開き、スキップリンクと <main> を置く。`base` は <base href> */
  async function searchPage({ base, url = '/search?q=a', link = '<a href="#main">skip</a>', ...init }:
    { base?: string; url?: string; link?: string } & Parameters<typeof openPage>[1] = {}) {
    if (base !== undefined) {
      const element = document.createElement('base');
      element.setAttribute('href', base);
      document.head.appendChild(element);
    }
    const opened = await openPage(url, init);
    const body = document.createElement('div');
    body.innerHTML = `${link}<main></main>`;
    document.body.appendChild(body);
    const [skip, main] = [...body.children] as HTMLElement[];
    main.id = 'main';
    return { ...opened, skip, main };
  }

  it('<base> が別のページへ解決したスキップリンク: 取り消して今のページのフラグメントへ移り、ルートは動かない', async () => {
    const { router, navigation, skip, main } = await searchPage({ base: '/' });
    const drawn = router.nextElementSibling!.querySelector('h1');
    const visit = navigation.followLink(skip);
    expect(new URL(navigation.visits.at(-1)!.url).pathname).toBe('/'); // (<base> resolved it to the home page)
    expect(visit).toMatchObject({ canceled: true, intercepted: null });
    expect(currentUrl()).toBe('/search?q=a#main');
    expect(router.path).toBe('/search');
    expect(router.nextElementSibling!.querySelector('h1')).toBe(drawn);
    expect(main.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(main);
  });

  it('ブラウザが今のページのフラグメントへ移すもの（hashChange）はそのまま通し、フォーカスだけ移す', async () => {
    const { navigation, skip, main } = await searchPage();
    expect(navigation.followLink(skip)).toMatchObject({ canceled: false, intercepted: null, leavesPage: false });
    expect(navigation.visits).toHaveLength(1); // (the router starts no navigation of its own)
    expect(document.activeElement).toBe(main);
  });

  it('今の URL と同じフラグメントへもう一度（hashChange は false で来る）: そのまま通し、フォーカスを移す', async () => {
    const { navigation, skip, main } = await searchPage({ url: '/search?q=a#main' });
    expect(navigation.followLink(skip)).toMatchObject({ canceled: false, intercepted: null });
    expect(navigation.visits).toHaveLength(1);
    expect(document.activeElement).toBe(main);
  });

  it('リンクの無い、今の URL のフラグメントへのナビゲーション（移し直した 2 度目）も受けない — 受けるとブラウザがスクロールしない', async () => {
    const { navigation } = await searchPage({ url: '/search?q=a#main' });
    expect(navigation.follow('/search?q=a#main', { navigationType: 'replace' }).intercepted).toBeNull();
  });

  it('フラグメントの無い今の URL へのナビゲーションは受ける（同じルート）', async () => {
    const { navigation } = await searchPage();
    expect(navigation.follow('/search?q=a', { navigationType: 'replace' }).intercepted).not.toBeNull();
  });

  it('leaveConfirm があっても聞かない（ページを離れない）', async () => {
    const { navigation, skip } = await searchPage({ base: '/', attributes: 'leave-confirm="Discard?"' });
    const confirm = stubConfirm(false);
    navigation.followLink(skip);
    expect(confirm).not.toHaveBeenCalled();
    expect(currentUrl()).toBe('/search?q=a#main');
  });

  it('今のページを受け持たない router（basename の外）は何もしない — 受け持つ router が動く', async () => {
    const { navigation, skip, main } = await searchPage({ base: '/', basename: '/admin' });
    expect(navigation.followLink(skip)).toMatchObject({ canceled: false, intercepted: null });
    expect(navigation.visits).toHaveLength(1);
    expect(document.activeElement).not.toBe(main);
  });

  it('別のページのフラグメントへのリンク（/list#x）はルートの遷移のまま', async () => {
    const { router, navigation, skip } = await searchPage({ link: '<a href="/list#x">list</a>' });
    await navigation.followLink(skip).finished;
    expect(shown(router)).toBe('/list');
    expect(currentUrl()).toBe('/list#x');
  });

  it('別の文書のリンク・リンクでない sourceElement（フォームの送信ボタン）は数えない', async () => {
    const { router, navigation } = await searchPage();
    const foreign = document.implementation.createHTMLDocument('other').createElement('a');
    foreign.setAttribute('href', '#main');
    await navigation.follow('/', { sourceElement: foreign }).finished;
    expect(shown(router)).toBe('/');
    await navigation.follow('/list', { sourceElement: document.createElement('button') }).finished;
    expect(shown(router)).toBe('/list');
  });

  it('リンクの無いフラグメントのナビゲーション（location.hash・戻る / 進む）はブラウザのまま', async () => {
    const { navigation } = await searchPage();
    expect(navigation.follow('#main')).toMatchObject({ canceled: false, intercepted: null });
    expect(navigation.back()).toMatchObject({ canceled: false, intercepted: null, leavesPage: false });
    expect(currentUrl()).toBe('/search?q=a');
    expect(navigation.visits).toHaveLength(2);
  });

  it('download のリンクには触らない', async () => {
    const { navigation, skip } = await searchPage({ base: '/', link: '<a href="#main" download>skip</a>' });
    expect(navigation.followLink(skip)).toMatchObject({ canceled: false, intercepted: null });
    expect(navigation.visits).toHaveLength(1);
  });

  it('ページが取り消したスキップリンクには触らない', async () => {
    const { navigation, skip, main } = await searchPage({
      base: '/', beforeRouter: (nav) => nav.addEventListener('navigate', (event) => event.preventDefault()),
    });
    navigation.followLink(skip);
    expect(navigation.visits).toHaveLength(1);
    expect(document.activeElement).not.toBe(main);
  });
});
