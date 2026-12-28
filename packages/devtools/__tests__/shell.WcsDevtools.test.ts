import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WcsDevtools } from '../src/shell/WcsDevtools';
import { getOrCreateHookRegistry } from '../src/protocol/registry';
import {
  DEVTOOLS_HOOK_GLOBAL,
  DevtoolsEventLike,
  IAbsoluteAddressLike,
  IBindingLike,
  IDevtoolsSourceLike,
  IStateElementSummaryLike,
} from '../src/protocol/types';

if (!customElements.get('wcs-devtools')) {
  customElements.define('wcs-devtools', WcsDevtools);
}

function summaryOf(_name: string, rootNode: Node): IStateElementSummaryLike {
  return {
    rootNode,
    element: {},
    paths: {
      list: new Set<string>(),
      element: new Set<string>(),
      getter: new Set<string>(),
      setter: new Set<string>(),
    },
    commandTokenNames: new Set<string>(),
    eventTokenNames: new Set<string>(),
    staticDependency: new Map(),
    dynamicDependency: new Map(),
  };
}

interface IFakeSource extends IDevtoolsSourceLike {
  sink: ((event: DevtoolsEventLike) => void) | null;
  data: Record<string, unknown>;
  emit(event: DevtoolsEventLike): void;
}

/** `items.*.name` + indexes 型の単純リゾルバ */
function resolvePath(data: Record<string, unknown>, path: string, indexes: number[] = []): unknown {
  const segments = path.split('.');
  let current: unknown = data;
  let indexCursor = 0;
  for (const segment of segments) {
    if (current === null || typeof current !== 'object') {
      return undefined;
    }
    if (segment === '*') {
      current = (current as unknown[])[indexes[indexCursor++]];
    } else {
      current = (current as Record<string, unknown>)[segment];
    }
  }
  return current;
}

function createFakeSource(
  id: string,
  summaries: IStateElementSummaryLike[],
  data: Record<string, unknown>,
  options?: { keys?: string[] | null; throwOn?: string }
): IFakeSource {
  const source: IFakeSource = {
    id,
    kind: 'state',
    packageVersion: '0.0.0',
    sink: null,
    data,
    getStateElements: () => summaries,
    keys: options?.keys === null ? (undefined as never) : () => options?.keys ?? Object.keys(data),
    read: vi.fn((_rootNode: Node, path: string, indexes?: number[]) => {
      if (options?.throwOn === path) {
        throw new Error('unreadable');
      }
      return resolvePath(source.data, path, indexes);
    }) as never,
    write: vi.fn(),
    _setSink(sink) {
      source.sink = sink;
    },
    emit(event) {
      source.sink!(event);
    },
  };
  return source;
}

function addressOf(stateName: string, path: string): IAbsoluteAddressLike {
  return { absolutePathInfo: { stateElement: stateName, pathInfo: { path } }, listIndex: null };
}

function bindingOf(_stateName: string, path: string, node: Node): IBindingLike {
  return {
    propName: 'textContent',
    statePathName: path,
    bindingType: 'text',
    node,
    replaceNode: node,
  };
}

function shadowOf(devtools: WcsDevtools): ShadowRoot {
  return devtools.shadowRoot!;
}

function paneBody(devtools: WcsDevtools, pane: string): HTMLElement {
  return shadowOf(devtools).querySelector(`.pane-${pane} .pane-body`)!;
}

function headerButton(devtools: WcsDevtools, role: string): HTMLButtonElement {
  return shadowOf(devtools).querySelector(`button[data-role="${role}"]`)!;
}

describe('WcsDevtools shell', () => {
  let devtools: WcsDevtools;
  let source: IFakeSource;

  function mount(options?: {
    attrs?: Record<string, string>;
    summaries?: IStateElementSummaryLike[];
    data?: Record<string, unknown>;
    sourceOptions?: { keys?: string[] | null; throwOn?: string };
  }): void {
    const data = options?.data ?? {
      count: 5, msg: 'hello', items: [10, 20], user: { name: 'ann' },
      bare: Object.create(null) as Record<string, unknown>,
    };
    const summaries = options?.summaries ?? [summaryOf('main', document)];
    const registry = getOrCreateHookRegistry();
    source = createFakeSource('state:shelltest', summaries, data, options?.sourceOptions);
    registry.register(source);
    devtools = document.createElement('wcs-devtools') as WcsDevtools;
    for (const [name, value] of Object.entries(options?.attrs ?? {})) {
      devtools.setAttribute(name, value);
    }
    document.body.append(devtools);
    devtools.__flushRenderForTest();
  }

  beforeEach(() => {
    delete (globalThis as Record<string, unknown>)[DEVTOOLS_HOOK_GLOBAL];
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('data-wcs-server');
  });

  afterEach(() => {
    devtools?.remove();
    document.body.innerHTML = '';
    delete (globalThis as Record<string, unknown>)[DEVTOOLS_HOOK_GLOBAL];
  });

  describe('起動と開閉', () => {
    it('SSRでは何も構築しないこと', () => {
      document.documentElement.setAttribute('data-wcs-server', '');
      devtools = document.createElement('wcs-devtools') as WcsDevtools;
      document.body.append(devtools);
      expect(devtools.shadowRoot).toBeNull();
      expect(devtools.core).toBeNull();
      devtools.remove(); // core null でも disconnect が安全なこと
    });

    it('接続でCoreがhookに繋がり、バッジ表示・パネル非表示で始まること', () => {
      mount();
      expect(devtools.core!.connected).toBe(true);
      const panel = shadowOf(devtools).querySelector<HTMLElement>('.panel')!;
      const badge = shadowOf(devtools).querySelector<HTMLElement>('.badge')!;
      expect(panel.hidden).toBe(true);
      expect(badge.hidden).toBe(false);
      expect(devtools.open).toBe(false);
    });

    it('バッジクリックで開き、closeボタンで閉じること', () => {
      mount();
      shadowOf(devtools).querySelector<HTMLElement>('.badge')!.click();
      expect(devtools.open).toBe(true);
      expect(shadowOf(devtools).querySelector<HTMLElement>('.panel')!.hidden).toBe(false);
      headerButton(devtools, 'close').click();
      expect(devtools.open).toBe(false);
    });

    it('open属性つきで接続すると最初から開いていること', () => {
      mount({ attrs: { open: '' } });
      expect(shadowOf(devtools).querySelector<HTMLElement>('.panel')!.hidden).toBe(false);
    });

    it('切断・再接続に耐えること（shadowは再構築しない）', () => {
      mount();
      const shadow = devtools.shadowRoot;
      devtools.remove();
      expect(devtools.core).toBeNull();
      document.body.append(devtools);
      expect(devtools.shadowRoot).toBe(shadow);
      expect(devtools.core!.connected).toBe(true);
    });

    it('shadowRootはopenで、ページのスクリプト（テスト）から読めること（ledger-repair V3: README の closed world を閉じた shadow と読まれた）', () => {
      mount();
      const found = document.querySelector('wcs-devtools')!;
      expect(found.shadowRoot).not.toBeNull();
      expect(found.shadowRoot!.mode).toBe('open');
      expect(found.shadowRoot!.querySelector('button[data-role="failures"]')!.textContent).toBe('0 failures');
      // ページの DOM には何も足さない（自分の要素だけ）
      expect(document.body.children).toHaveLength(1);
    });

    it('rAF経由でも描画されること', async () => {
      mount();
      devtools.setAttribute('open', '');
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      expect(paneBody(devtools, 'state').textContent).toContain('count');
    });
  });

  describe('ホットキーとドック', () => {
    it('既定のAlt+Shift+Dで開閉すること', () => {
      mount();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'D', altKey: true, shiftKey: true }));
      expect(devtools.open).toBe(true);
      // 修飾キー不一致では反応しない
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'D', altKey: true }));
      expect(devtools.open).toBe(true);
    });

    it('hotkey属性の変更・無効化が効くこと', () => {
      mount({ attrs: { hotkey: 'Ctrl+K' } });
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
      expect(devtools.open).toBe(true);
      devtools.setAttribute('hotkey', 'none');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
      expect(devtools.open).toBe(true); // 変化しない（closeされない）
      devtools.setAttribute('hotkey', 'Meta+J');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true }));
      expect(devtools.open).toBe(false);
    });

    it('dockボタンでbottom/rightが切り替わること', () => {
      mount();
      const panel = shadowOf(devtools).querySelector<HTMLElement>('.panel')!;
      expect(panel.classList.contains('dock-bottom')).toBe(true);
      headerButton(devtools, 'dock').click();
      expect(devtools.getAttribute('dock')).toBe('right');
      expect(panel.classList.contains('dock-right')).toBe(true);
      headerButton(devtools, 'dock').click();
      expect(panel.classList.contains('dock-bottom')).toBe(true);
    });

    it('接続前の属性変更は無視されること', () => {
      devtools = document.createElement('wcs-devtools') as WcsDevtools;
      expect(() => devtools.setAttribute('dock', 'right')).not.toThrow();
      expect(() => devtools.__flushRenderForTest()).not.toThrow();
    });
  });

  describe('Stateペイン', () => {
    it('トップレベルキーと値を描画すること', () => {
      mount();
      devtools.setAttribute('open', '');
      devtools.__flushRenderForTest();
      const text = paneBody(devtools, 'state').textContent!;
      expect(text).toContain('count:');
      expect(text).toContain('5');
      expect(text).toContain('msg:');
      expect(text).toContain('"hello"');
    });

    it('roster空・keys空のメッセージを出すこと', () => {
      mount({ summaries: [] });
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'state').textContent).toContain('no <wcs-state> elements');

      devtools.remove();
      delete (globalThis as Record<string, unknown>)[DEVTOOLS_HOOK_GLOBAL];
      mount({ sourceOptions: { keys: [] } });
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'state').textContent).toContain('no readable keys');
    });

    it('配列・オブジェクトを展開・折りたたみできること', () => {
      mount();
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'state');
      const rowOf = (label: string): HTMLElement =>
        [...body.querySelectorAll<HTMLElement>('.tree-row')].find(
          (row) => row.querySelector('.key')!.textContent === `${label}:`
        )!;

      rowOf('items').querySelector<HTMLElement>('.toggle')!.click();
      devtools.__flushRenderForTest();
      expect(body.textContent).toContain('[0]:');
      expect(body.textContent).toContain('[1]:');

      rowOf('user').querySelector<HTMLElement>('.toggle')!.click();
      devtools.__flushRenderForTest();
      expect(body.textContent).toContain('name:');

      // 折りたたみ
      rowOf('items').querySelector<HTMLElement>('.toggle')!.click();
      devtools.__flushRenderForTest();
      expect(body.textContent).not.toContain('[0]:');
    });

    it('巨大リストは20件+件数表示で打ち切ること', () => {
      const big = Array.from({ length: 25 }, (_, index) => index);
      mount({ data: { big } });
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'state');
      body.querySelector<HTMLElement>('.tree-row .toggle')!.click();
      devtools.__flushRenderForTest();
      expect(body.textContent).toContain('[19]:');
      expect(body.textContent).not.toContain('[20]:');
      expect(body.textContent).toContain('…(25 items)');
    });

    it('読めないgetterを表示だけ行うこと', () => {
      mount({ data: { broken: 1, ok: 2 }, sourceOptions: { throwOn: 'broken' } });
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'state').textContent).toContain('(unreadable getter)');
    });

    it('primitive編集がwriteに流れること（JSON/string/Escape）', () => {
      mount();
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'state');
      const valueSpanOf = (label: string): HTMLElement =>
        [...body.querySelectorAll<HTMLElement>('.tree-row')]
          .find((row) => row.querySelector('.key')!.textContent === `${label}:`)!
          .querySelector<HTMLElement>('.value')!;

      // number → JSON.parse で数値
      valueSpanOf('count').click();
      let input = body.querySelector<HTMLInputElement>('input')!;
      input.value = '9';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(source.write).toHaveBeenCalledWith(document, 'count', 9, []);

      // JSON にならない文字列はそのまま
      devtools.__flushRenderForTest();
      valueSpanOf('msg').click();
      input = body.querySelector<HTMLInputElement>('input')!;
      input.value = 'world';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(source.write).toHaveBeenCalledWith(document, 'msg', 'world', []);

      // Escape は書き込まない
      devtools.__flushRenderForTest();
      const callCount = (source.write as ReturnType<typeof vi.fn>).mock.calls.length;
      valueSpanOf('count').click();
      input = body.querySelector<HTMLInputElement>('input')!;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect((source.write as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callCount);
    });

    it('overlays対応ランタイムではマウント記録セクションを描画すること（protocol v2 — D20 の可視化）', () => {
      mount();
      // mount が source を作り直すため、v2 API は mount 後に付ける（canonical と同じ流儀）
      (source as any).overlays = vi.fn(() => [{
        marker: '#m1',
        componentTag: 'user-card',
        stateProp: 'user',
        mountTable: [{ inner: '', outer: 'users.*' }, { inner: 'address', outer: 'addresses.*' }],
        delta: 1,
        privateKeys: ['draft'],
        exports: ['users.*.display'],
        getterKeys: ['fullName'],
      }]);
      source.emit({ type: 'state:element-registered', rootNode: document, element: {} });
      devtools.__flushRenderForTest();
      const text = paneBody(devtools, 'state').textContent!;
      expect(text).toContain('Overlays (1 mount)');
      expect(text).toContain('#m1');
      expect(text).toContain('<user-card>');
      expect(text).toContain('user');
      // マウント表はルートエントリを (root) と読ませ、私有面・getter・Δ も本文に出す
      expect(text).toContain('(root) → users.*');
      expect(text).toContain('address → addresses.*');
      expect(text).toContain('Δ1');
      expect(text).toContain('private: draft');
      // 公開 getter の公開パス（オーバーレイ export）。私有面と並べて出す
      expect(text).toContain('exports: users.*.display');
      expect(text).toContain('getters: fullName');
      expect((source as any).overlays).toHaveBeenCalledWith(document);
    });

    it('exports を持たない v2 ランタイムのマウント記録でも throw せず exports 行を出さないこと（後方互換）', () => {
      mount();
      // オーバーレイ export より前の v2 state = summary に exports フィールドが無い
      (source as any).overlays = vi.fn(() => [{
        marker: '#m1',
        componentTag: 'user-card',
        stateProp: 'user',
        mountTable: [{ inner: '', outer: 'users.*' }],
        delta: 0,
        privateKeys: [],
        getterKeys: [],
      }]);
      source.emit({ type: 'state:element-registered', rootNode: document, element: {} });
      devtools.__flushRenderForTest();
      const text = paneBody(devtools, 'state').textContent!;
      expect(text).toContain('Overlays (1 mount)');
      expect(text).not.toContain('exports:');
    });

    it('overlays未提供のランタイム（旧state）ではセクションごと出さないこと（後方互換）', () => {
      mount(); // createFakeSource は overlays を持たない = v2 より前のランタイム相当
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'state').textContent).not.toContain('Overlays');
    });

    it('マウントが無いツリー（空配列）でも見出しを残さないこと', () => {
      mount();
      (source as any).overlays = vi.fn(() => []);
      source.emit({ type: 'state:element-registered', rootNode: document, element: {} });
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'state').textContent).not.toContain('Overlays');
    });

    it('keyedSubscriptions対応ランタイムでは鍵付き購読セクションを描画すること（protocol v2 追補 — 要件 D17）', () => {
      mount();
      (source as any).keyedSubscriptions = vi.fn(() => [
        { path: 'mode', tracked: false, rows: 3, keys: 2, lists: 0, lastValue: 'x' },
        { path: 'selectedIndex', tracked: false, rows: 0, keys: 0, lists: 1, lastValue: 0 },
        { path: 'current.id', tracked: true, rows: 0, keys: 0, lists: 0, lastValue: undefined },
      ]);
      source.emit({ type: 'state:element-registered', rootNode: document, element: {} });
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'state');
      expect(body.textContent).toContain('Keyed selection (3 paths)');
      const rows = [...body.querySelectorAll<HTMLElement>('.keyed-row')];
      expect(rows.map((row) => row.textContent)).toEqual([
        'mode rows 3 · keys 2 · last "x"',
        'selectedIndex list watchers 1 · last 0',
        'current.id tracked',
      ]);
      // 追跡付きへの落ちは warn バッジで、理由は title に置く
      const badge = rows[2].querySelector<HTMLElement>('.badge-tag.warn')!;
      expect(badge.title).toContain('re-evaluates');
      expect((source as any).keyedSubscriptions).toHaveBeenCalledWith(document);
    });

    it('鍵付き購読が 1 path なら見出しを単数で出すこと', () => {
      mount();
      (source as any).keyedSubscriptions = vi.fn(() => [
        { path: 'selectedIndex', tracked: false, rows: 1, keys: 1, lists: 0, lastValue: null },
      ]);
      source.emit({ type: 'state:element-registered', rootNode: document, element: {} });
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'state').textContent).toContain('Keyed selection (1 path)');
    });

    it('keyedSubscriptions未提供のランタイム・購読の無いツリーではセクションを出さないこと（後方互換）', () => {
      mount(); // createFakeSource は keyedSubscriptions を持たない = 3.0 より前の state 相当
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'state').textContent).not.toContain('Keyed selection');
      (source as any).keyedSubscriptions = vi.fn(() => []);
      source.emit({ type: 'state:element-registered', rootNode: document, element: {} });
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'state').textContent).not.toContain('Keyed selection');
    });

    it('ツリー切替でoverlaysセクションが選択ツリーの記録に追随すること', () => {
      const rootA = document.createElement('div');
      const rootB = document.createElement('div');
      mount({
        summaries: [summaryOf('alpha', rootA), summaryOf('beta', rootB)],
        data: { count: 1 },
      });
      const recordOf = (marker: string, tag: string) => ({
        marker,
        componentTag: tag,
        stateProp: 'item',
        mountTable: [],
        delta: 0,
        privateKeys: [],
        getterKeys: [],
      });
      (source as any).overlays = vi.fn((rootNode: Node) =>
        rootNode === rootA ? [recordOf('#mA', 'card-a')] : [recordOf('#mB', 'card-b')]);
      source.emit({ type: 'state:element-registered', rootNode: rootA, element: {} });
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'state').textContent).toContain('#mA');
      expect(paneBody(devtools, 'state').textContent).not.toContain('#mB');

      const select = shadowOf(devtools).querySelector<HTMLSelectElement>('select')!;
      select.value = 'state:shelltest:div#2';
      select.dispatchEvent(new Event('change'));
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'state').textContent).toContain('#mB');
      expect(paneBody(devtools, 'state').textContent).not.toContain('#mA');
    });

    it('state選択の切り替えができること', () => {
      const rootA = document.createElement('div');
      const rootB = document.createElement('div');
      mount({
        summaries: [summaryOf('alpha', rootA), summaryOf('beta', rootB)],
        data: { count: 1 },
      });
      devtools.__flushRenderForTest();
      const select = shadowOf(devtools).querySelector<HTMLSelectElement>('select')!;
      expect(select.options.length).toBe(2);
      select.value = 'state:shelltest:div#2';
      select.dispatchEvent(new Event('change'));
      devtools.__flushRenderForTest();
      expect(select.value).toBe('state:shelltest:div#2');

      // 空値の change は「未選択」扱いで先頭にフォールバックする
      select.value = '';
      select.dispatchEvent(new Event('change'));
      devtools.__flushRenderForTest();
      expect(select.value).toBe('state:shelltest:div');
    });
  });

  // devtools-tag-design.md §10 G-U1: 値が変わったら State ペインを丸ごと読み直す。
  // 以前は timeline の変化で timeline ペインしか描き直さず、開いたままのパネルの値が
  // ページの書き込みに追従しなかった。
  describe('Stateペインの追従', () => {
    const batchOf = (path: string): DevtoolsEventLike =>
      ({ type: 'state:update-batch', addresses: new Set([addressOf('main', path)]) });
    const rowOf = (label: string): HTMLElement =>
      [...paneBody(devtools, 'state').querySelectorAll<HTMLElement>('.tree-row')].find(
        (row) => row.querySelector('.key')!.textContent === `${label}:`
      )!;
    const valueOf = (label: string): string => rowOf(label).querySelector('.value')!.textContent!;

    it('開いている間は更新バッチごとに読み直し、展開した枝はそのまま残ること', () => {
      mount({ attrs: { open: '' } });
      rowOf('items').querySelector<HTMLElement>('.toggle')!.click();
      devtools.__flushRenderForTest();
      expect(valueOf('count')).toBe('5');
      expect(valueOf('[1]')).toBe('20');

      source.data.count = 6;
      (source.data.items as number[])[1] = 21;
      source.emit(batchOf('count'));
      devtools.__flushRenderForTest();
      expect(valueOf('count')).toBe('6');
      expect(valueOf('[1]')).toBe('21');
    });

    it('timelineの一時停止中も読み直すこと（止めるのは記録だけ）', () => {
      mount({ attrs: { open: '' } });
      headerButton(devtools, 'pause').click();
      source.data.count = 7;
      source.emit(batchOf('count'));
      devtools.__flushRenderForTest();
      expect(valueOf('count')).toBe('7');
      expect(paneBody(devtools, 'timeline').textContent).not.toContain('1 address');
    });

    it('閉じている間は読まず、開いたときに最新の値を描くこと', () => {
      mount();
      const read = source.read as ReturnType<typeof vi.fn>;
      const before = read.mock.calls.length;
      source.data.count = 8;
      source.emit(batchOf('count'));
      devtools.__flushRenderForTest();
      expect(read.mock.calls.length).toBe(before);

      devtools.setAttribute('open', '');
      devtools.__flushRenderForTest();
      expect(valueOf('count')).toBe('8');
    });

    it('インライン編集の入力欄にフォーカスがある間は描き直しを待ち、Enterで確定してから描くこと', () => {
      mount({ attrs: { open: '' } });
      rowOf('count').querySelector<HTMLElement>('.value')!.click();
      const input = paneBody(devtools, 'state').querySelector<HTMLInputElement>('input')!;
      expect(shadowOf(devtools).activeElement).toBe(input);
      input.value = '42';

      // 編集中にページ側で値が変わっても、打ちかけの入力欄は消えない
      source.data.msg = 'changed';
      source.emit(batchOf('msg'));
      devtools.__flushRenderForTest();
      expect(input.isConnected).toBe(true);
      expect(input.value).toBe('42');
      expect(valueOf('msg')).toBe('"hello"');

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(source.write).toHaveBeenCalledWith(document, 'count', 42, []);
      source.data.count = 42;
      devtools.__flushRenderForTest();
      expect(input.isConnected).toBe(false);
      expect(valueOf('count')).toBe('42');
      expect(valueOf('msg')).toBe('"changed"');
    });

    it('Escapeで取り消すと待たせていた描き直しを流すこと', () => {
      mount({ attrs: { open: '' } });
      rowOf('count').querySelector<HTMLElement>('.value')!.click();
      const input = paneBody(devtools, 'state').querySelector<HTMLInputElement>('input')!;
      source.data.msg = 'changed';
      source.emit(batchOf('msg'));
      devtools.__flushRenderForTest();
      expect(input.isConnected).toBe(true);

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      devtools.__flushRenderForTest();
      expect(input.isConnected).toBe(false);
      expect(valueOf('msg')).toBe('"changed"');
      expect(source.write).not.toHaveBeenCalled();
    });

    it('フォーカスが外れたら待たせていた描き直しを流し、待たせていなければ入力欄を残すこと', async () => {
      mount({ attrs: { open: '' } });
      // 保留が無いときの blur: 入力欄は残る（従来どおり）
      rowOf('count').querySelector<HTMLElement>('.value')!.click();
      let input = paneBody(devtools, 'state').querySelector<HTMLInputElement>('input')!;
      input.blur();
      devtools.__flushRenderForTest();
      expect(input.isConnected).toBe(true);
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      devtools.__flushRenderForTest();
      expect(input.isConnected).toBe(false);

      // 保留があるときの blur: rAF で描き直し、入力欄は消える（取り消し）
      rowOf('msg').querySelector<HTMLElement>('.value')!.click();
      input = paneBody(devtools, 'state').querySelector<HTMLInputElement>('input')!;
      source.data.count = 9;
      source.emit(batchOf('count'));
      devtools.__flushRenderForTest();
      expect(input.isConnected).toBe(true);
      input.blur();
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      expect(input.isConnected).toBe(false);
      expect(valueOf('count')).toBe('9');
      expect(source.write).not.toHaveBeenCalled();
    });

    it('フォーカスを失った入力欄は描き直しを止めないこと（blur の来ない抜け方でも待ち続けない）', () => {
      mount({ attrs: { open: '' } });
      rowOf('count').querySelector<HTMLElement>('.value')!.click();
      const input = paneBody(devtools, 'state').querySelector<HTMLInputElement>('input')!;
      // blur リスナーを通さずにフォーカスだけを外す（パネルを閉じたときなど）
      const outside = document.createElement('button');
      document.body.append(outside);
      input.addEventListener('blur', (event) => event.stopImmediatePropagation(), { capture: true, once: true });
      outside.focus();
      source.data.count = 10;
      source.emit(batchOf('count'));
      devtools.__flushRenderForTest();
      expect(input.isConnected).toBe(false);
      expect(valueOf('count')).toBe('10');
    });

    it('Stateペインでポインタを押している間は描き直しを待ち、離す（またはキャンセルする）と描くこと', () => {
      mount({ attrs: { open: '' } });
      const pane = paneBody(devtools, 'state').parentElement!;
      for (const releaseType of ['pointerup', 'pointercancel']) {
        const pressedRow = rowOf('count');
        pane.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        source.data.count = (source.data.count as number) + 1;
        source.emit(batchOf('count'));
        devtools.__flushRenderForTest();
        // 押した行は残る（ここで差し替えるとクリックが成立しない）
        expect(pressedRow.isConnected).toBe(true);

        // 離した場所はペインの外でもよい
        window.dispatchEvent(new Event(releaseType));
        devtools.__flushRenderForTest();
        expect(pressedRow.isConnected).toBe(false);
        expect(valueOf('count')).toBe(String(source.data.count));
      }

      // 保留が無ければ離しても描き直さない
      const row = rowOf('count');
      pane.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      window.dispatchEvent(new Event('pointerup'));
      devtools.__flushRenderForTest();
      expect(row.isConnected).toBe(true);
    });

    it('描き直しの途中でスクロールが詰められても、前の位置に戻すこと', () => {
      mount({ attrs: { open: '' } });
      const scroller = paneBody(devtools, 'state').parentElement!;
      scroller.scrollTop = 40;
      // 値の読み出し（ページの getter）がレイアウトを走らせ、空のペインでスクロールが 0 に詰まる
      const read = source.read as ReturnType<typeof vi.fn>;
      const original = read.getMockImplementation()!;
      read.mockImplementation((...args: unknown[]) => {
        scroller.scrollTop = 0;
        return (original as (...a: unknown[]) => unknown)(...args);
      });
      source.emit(batchOf('count'));
      devtools.__flushRenderForTest();
      expect(scroller.scrollTop).toBe(40);
    });
  });

  // 右ドック（幅 420px）でヘッダーの中身が幅を超え、× がパネルの外へ押し出されていた。
  // レイアウトは happy-dom では測れないので、ここでは構造と、縮む／縮まないの指定を固定する
  // （実ブラウザの幅は e2e/tests/state-devtools-playground.spec.ts）。
  describe('ヘッダーの幅', () => {
    it('中間の操作はtoolsにまとまって縮み、失敗の数・dock・×はその外で縮まないこと', () => {
      mount();
      const header = shadowOf(devtools).querySelector<HTMLElement>('header')!;
      const tools = header.querySelector<HTMLElement>(':scope > .tools')!;
      expect([...tools.children].map((el) => (el as HTMLElement).dataset['role'] ?? el.localName))
        .toEqual(['select', 'pick', 'pause', 'clear']);
      // 失敗の数は右ドック（420px）でも見えているよう tools の外に置く
      expect([...header.children].map((el) => (el as HTMLElement).dataset['role'] ?? el.className))
        .toEqual(['title', 'failures', 'tools', 'dock', 'close']);

      const style = (el: Element) => getComputedStyle(el);
      // title と tools は 0 まで縮める。tools は足りなければ横にスクロールする
      expect(style(header.querySelector('.title')!).minWidth).toMatch(/^0(px)?$/);
      expect(style(tools).minWidth).toMatch(/^0(px)?$/);
      expect(style(tools).overflowX).toBe('auto');
      // 失敗の数・dock・× は縮まず、折り返さない
      for (const role of ['failures', 'dock', 'close']) {
        expect(style(headerButton(devtools, role)).flexShrink).toBe('0');
        expect(style(headerButton(devtools, role)).whiteSpace).toBe('nowrap');
      }
    });
  });

  describe('Wiringペイン', () => {
    it('ライブ配線が無ければdeclaredスキャンへフォールバックすること', () => {
      document.body.innerHTML = '<span data-wcs="textContent: count"></span>';
      mount();
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'wiring');
      expect(body.textContent).toContain('declared');
      expect(body.textContent).toContain('count');
      // declared 行クリックでハイライト（要素は接続済み）
      const reloadSpy = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
      body.querySelector<HTMLElement>('.notice button')!.click();
      expect(reloadSpy).toHaveBeenCalled();
      reloadSpy.mockRestore();
      body.querySelector<HTMLElement>('.wiring-row')!.click();
      expect(shadowOf(devtools).querySelectorAll('.hl-box').length).toBeGreaterThan(0);
    });

    it('declaredも無い場合は空メッセージになること', () => {
      mount();
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'wiring').textContent).toContain('no bindings observed');
    });

    it('runtimeがgetDeclaredBindingsを実装していれば正本の宣言集合を使うこと（canonicalバッジ + filters表示）', () => {
      mount();
      // mount が source を作り直すため、追補 API は mount 後に付ける
      (source as any).getDeclaredBindings = vi.fn(() => [{
        node: document.body,
        propName: 'textContent',
        statePathName: 'user.name',
        bindingType: 'prop',
        inFilters: [],
        outFilters: [{ filterName: 'uc', args: [] }],
        origin: 'attribute',
        raw: 'textContent: user.name | uc',
      }]);
      // 追補 API を後付けしたので roster イベントで Wiring ペインの再描画を誘発する
      source.emit({ type: 'state:element-registered', rootNode: document, element: {} });
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'wiring');
      expect(body.textContent).toContain('declared (canonical)');
      expect(body.textContent).toContain('user.name | uc()');
      expect((source as any).getDeclaredBindings).toHaveBeenCalled();
      // node 付き行はクリックでハイライトされる
      body.querySelector<HTMLElement>('.wiring-row')!.click();
      expect(shadowOf(devtools).querySelectorAll('.hl-box').length).toBeGreaterThan(0);
    });

    it('canonical宣言でnodeがnullの行（fragment由来）はクリックハンドラを持たないこと', () => {
      mount();
      (source as any).getDeclaredBindings = vi.fn(() => [{
        node: null,
        propName: 'textContent',
        statePathName: 'row.label',
        bindingType: 'prop',
        inFilters: [],
        outFilters: [],
        origin: 'fragment',
        raw: '',
      }]);
      source.emit({ type: 'state:element-registered', rootNode: document, element: {} });
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'wiring');
      expect(body.textContent).toContain('row.label');
      body.querySelector<HTMLElement>('.wiring-row')!.click();
      expect(shadowOf(devtools).querySelectorAll('.hl-box').length).toBe(0);
    });

    it('coverageタブが宣言×実測の突合と観測開始時刻を描画すること', () => {
      mount({
        summaries: [{
          ...summaryOf('main', document),
          watchPaths: new Set(['count', 'items.*.price']),
        } as never],
      });
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'wiring');
      // タブ切り替え
      const coverageTab = Array.from(body.querySelectorAll<HTMLElement>('.wiring-tabs button'))
        .find((b) => b.textContent === 'coverage')!;
      coverageTab.click();
      source.emit({ type: 'state:watch-fired', path: 'count' });
      devtools.__flushRenderForTest();
      const after = paneBody(devtools, 'wiring');
      expect(after.textContent).toContain('observing since');
      expect(after.textContent).toContain('count');
      expect(after.textContent).toContain('fired');
      // 前提未成立（items が for 未バインド）は warn でなく declared 系の淡色。
      // 理由 note はツールチップでなく本文に常時表示される
      const badges = Array.from(after.querySelectorAll<HTMLElement>('.badge-tag'));
      expect(badges.some((b) => b.textContent === 'prerequisite-missing' && b.classList.contains('declared'))).toBe(true);
      expect(after.textContent).toContain('no for binding observed');

      // 2 回目の発火で ×N 表示になる
      source.emit({ type: 'state:watch-fired', path: 'count' });
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'wiring').textContent).toContain('fired ×2');
    });

    it('coverageタブは選択ツリーでスコープされ、ツリー切替に追随すること（protocol v2 追補）', () => {
      const rootA = document.createElement('div');
      const rootB = document.createElement('div');
      const elementA = {};
      const elementB = {};
      mount({
        summaries: [
          { ...summaryOf('alpha', rootA), element: elementA, watchPaths: new Set(['count']) } as never,
          { ...summaryOf('beta', rootB), element: elementB, watchPaths: new Set(['count']) } as never,
        ],
        data: { count: 1 },
      });
      devtools.__flushRenderForTest();
      Array.from(paneBody(devtools, 'wiring').querySelectorAll<HTMLElement>('.wiring-tabs button'))
        .find((b) => b.textContent === 'coverage')!.click();
      // ツリー A だけが発火（payload にツリー識別が載る）
      source.emit({ type: 'state:watch-fired', path: 'count', stateElement: elementA });
      devtools.__flushRenderForTest();
      const bodyA = paneBody(devtools, 'wiring');
      // 選択ツリー（既定 = 先頭 A）の行だけが出て、B の never 行は混ざらない
      expect(bodyA.textContent).toContain('fired');
      const watchRowsA = Array.from(bodyA.querySelectorAll<HTMLElement>('.badge-tag'))
        .filter((b) => b.textContent === 'watch');
      expect(watchRowsA).toHaveLength(1);

      // ツリー B へ切替 → 同名パスでも B の実測（未発火）で描画される
      const select = shadowOf(devtools).querySelector<HTMLSelectElement>('select')!;
      select.value = 'state:shelltest:div#2';
      select.dispatchEvent(new Event('change'));
      devtools.__flushRenderForTest();
      const bodyB = paneBody(devtools, 'wiring');
      expect(bodyB.textContent).toContain('never');
      expect(bodyB.textContent).not.toContain('fired');
    });

    it('coverageタブ: 全emitが空撃ちのtokenはemitted-unheardのwarn表示になること', () => {
      mount({
        summaries: [{
          ...summaryOf('main', document),
          commandTokenNames: new Set(['play']),
        } as never],
      });
      devtools.__flushRenderForTest();
      Array.from(paneBody(devtools, 'wiring').querySelectorAll<HTMLElement>('.wiring-tabs button'))
        .find((b) => b.textContent === 'coverage')!.click();
      source.emit({ type: 'state:token-emit', kind: 'command', tokenName: 'play', args: [], subscriberCount: 0 });
      devtools.__flushRenderForTest();
      const after = paneBody(devtools, 'wiring');
      const badge = Array.from(after.querySelectorAll<HTMLElement>('.badge-tag'))
        .find((b) => b.textContent === 'emitted-unheard')!;
      expect(badge.classList.contains('warn')).toBe(true);
      expect(after.textContent).toContain('all 1 emit(s) had 0 subscribers');
    });

    it('coverageタブ: bindingのnote（template interior）が表示されること', () => {
      mount();
      (source as any).getDeclaredBindings = vi.fn(() => [{
        node: null,
        propName: 'textContent',
        statePathName: 'row.label',
        bindingType: 'prop',
        inFilters: [],
        outFilters: [],
        origin: 'fragment',
        raw: '',
      }]);
      source.emit({ type: 'state:element-registered', rootNode: document, element: {} });
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'wiring');
      Array.from(body.querySelectorAll<HTMLElement>('.wiring-tabs button'))
        .find((b) => b.textContent === 'coverage')!.click();
      devtools.__flushRenderForTest();
      const after = paneBody(devtools, 'wiring');
      expect(after.textContent).toContain('never-attached');
      expect(after.textContent).toContain('template interior');
    });

    it('coverageタブ: 宣言が何も無ければその旨を表示すること', () => {
      mount({ summaries: [] });
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'wiring');
      Array.from(body.querySelectorAll<HTMLElement>('.wiring-tabs button'))
        .find((b) => b.textContent === 'coverage')!.click();
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'wiring').textContent).toContain('nothing declared to cover');
    });

    it('ライブ配線を描画し、行クリックでハイライトされること', () => {
      const bound = document.createElement('span');
      document.body.append(bound);
      mount();
      source.emit({ type: 'state:binding-added', absoluteAddress: addressOf('main', 'count'), binding: bindingOf('main', 'count', bound) });
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'wiring');
      expect(body.textContent).toContain('1 live binding');
      expect(body.textContent).toContain('count');
      body.querySelector<HTMLElement>('.wiring-row')!.click();
      expect(shadowOf(devtools).querySelectorAll('.hl-box')).toHaveLength(1);
    });

    it('stateペインのパスクリックでパス文脈+ハイライトになること', () => {
      const bound = document.createElement('span');
      document.body.append(bound);
      mount();
      source.emit({ type: 'state:binding-added', absoluteAddress: addressOf('main', 'count'), binding: bindingOf('main', 'count', bound) });
      devtools.__flushRenderForTest();
      const stateBody = paneBody(devtools, 'state');
      const countKey = [...stateBody.querySelectorAll<HTMLElement>('.key')]
        .find((key) => key.textContent === 'count:')!;
      countKey.click();
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'wiring').textContent).toContain('context: count');
      expect(shadowOf(devtools).querySelectorAll('.hl-box')).toHaveLength(1);
    });

    it('pickモードでページ要素を選択できること', () => {
      const target = document.createElement('button');
      document.body.append(target);
      const bound = document.createElement('span');
      target.append(bound);
      mount();
      source.emit({ type: 'state:binding-added', absoluteAddress: addressOf('main', 'count'), binding: bindingOf('main', 'count', bound) });
      devtools.__flushRenderForTest();

      const pick = headerButton(devtools, 'pick');
      pick.click();
      expect(pick.getAttribute('aria-pressed')).toBe('true');
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      devtools.__flushRenderForTest();
      expect(pick.getAttribute('aria-pressed')).toBe('false');
      const wiringText = paneBody(devtools, 'wiring').textContent!;
      expect(wiringText).toContain('context: <button>');
      expect(wiringText).toContain('1 live binding');

      // トグルで開始→即解除の経路
      pick.click();
      expect(pick.getAttribute('aria-pressed')).toBe('true');
      pick.click();
      expect(pick.getAttribute('aria-pressed')).toBe('false');
    });

    it('pickモード中もdevtools自身は選択対象外なこと', () => {
      mount();
      const pick = headerButton(devtools, 'pick');
      pick.click();
      // ホスト要素そのものへの click（実ブラウザの retarget 相当）は無視される
      devtools.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(pick.getAttribute('aria-pressed')).toBe('true');
      pick.click(); // 後始末
    });

    it('テキストノードのpickはnodeNameを文脈表示すること', () => {
      mount();
      const holder = document.createElement('p');
      const text = document.createTextNode('plain');
      holder.append(text);
      document.body.append(holder);
      headerButton(devtools, 'pick').click();
      text.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'wiring').textContent).toContain('context: #text');
    });

    it('解決しないと報告されたパスの配線に印を付け、ツールチップに足りないセグメントを出すこと（ledger-repair V2）', () => {
      const element = {};
      const row = document.createElement('li');
      const amount = document.createElement('span');
      const memo = document.createElement('span');
      row.append(amount, memo);
      document.body.append(row);
      mount();
      const rowAddress = (path: string): IAbsoluteAddressLike =>
        ({ absolutePathInfo: { stateElement: element, pathInfo: { path } }, listIndex: { index: 0, indexes: [0] } });
      source.emit({ type: 'state:binding-added', absoluteAddress: rowAddress('rows.*.amountLabl'), binding: bindingOf('main', 'rows.*.amountLabl', amount) });
      source.emit({ type: 'state:binding-added', absoluteAddress: rowAddress('rows.*.memo'), binding: bindingOf('main', 'rows.*.memo', memo) });
      headerButton(devtools, 'pick').click();
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'wiring').textContent).toContain('context: <li> — 2 live bindings');
      expect(paneBody(devtools, 'wiring').querySelector('.badge-tag.warn')).toBeNull();

      // 診断の add-on の報告（4.0 は stateElement を載せる）が来たら、pick の表示のまま描き直して印を付ける
      source.emit({ type: 'state:path-unresolved', source: 'binding', path: 'rows.*.amountLabl', missingSegment: 'amountLabl', stateElement: element } as DevtoolsEventLike);
      devtools.__flushRenderForTest();
      const rows = [...paneBody(devtools, 'wiring').querySelectorAll<HTMLElement>('.wiring-row')];
      const typo = rows.find((r) => r.textContent!.includes('rows.*.amountLabl'))!;
      const fine = rows.find((r) => r.textContent!.includes('rows.*.memo'))!;
      const mark = typo.querySelector<HTMLElement>('.badge-tag.warn')!;
      expect(mark.textContent).toBe('unresolved');
      expect(mark.title).toContain('"rows.*.amountLabl" does not resolve on the state');
      expect(mark.title).toContain('"amountLabl" is not declared');
      expect(mark.title).toContain('for a binding');
      expect(fine.querySelector('.badge-tag.warn')).toBeNull();
    });

    it('パス文脈選択中にrosterが消えても安全なこと', () => {
      mount();
      devtools.__flushRenderForTest();
      const countKey = [...paneBody(devtools, 'state').querySelectorAll<HTMLElement>('.key')]
        .find((key) => key.textContent === 'count:')!;
      countKey.click();
      // roster を空にして wiring を再描画
      (source.getStateElements as unknown as { mockReturnValue?: never });
      (source as unknown as { getStateElements: () => never[] }).getStateElements = () => [];
      devtools.core!.refreshRoster();
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'wiring').textContent).toContain('context: count');
      expect(paneBody(devtools, 'wiring').textContent).toContain('0 live bindings');
    });
  });

  describe('Timelineペイン', () => {
    function emitWrite(path: string): void {
      source.emit({
        type: 'state:write',
        absoluteAddress: addressOf('main', path),
        value: 1,
        oldValue: undefined,
        hasOldValue: false,
      });
    }

    it('イベント行を描画し、空撃ちtokenに警告を付けること', () => {
      mount();
      emitWrite('count');
      source.emit({ type: 'state:token-emit', kind: 'command', tokenName: 'orphan', args: [1], subscriberCount: 0 });
      // batch 行（パスでなく件数が主語の行）も混ぜる
      source.emit({ type: 'state:update-batch', addresses: new Set([addressOf('main', 'count')]) });
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'timeline');
      expect(body.textContent).toContain('count');
      expect(body.textContent).toContain('orphan');
      expect(body.textContent).toContain('1 address');
      expect(body.querySelectorAll('.badge-tag.warn')).toHaveLength(1);
    });

    it('$watch の失敗行に警告を付けること（ランタイムが握るので唯一の気づける場所）', () => {
      mount();
      source.emit({ type: 'state:watch-error', phase: 'handler', path: 'total', error: new Error('boom') });
      source.emit({ type: 'state:watch-chain-limit', maxDepth: 32, paths: ['a'] });
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'timeline');
      expect(body.textContent).toContain('handler: Error: boom');
      expect(body.textContent).toContain('depth > 32');
      const warned = Array.from(body.querySelectorAll('.badge-tag.warn')) as HTMLElement[];
      expect(warned.map((el) => el.textContent)).toEqual(['watch-error', 'watch-chain-limit']);
      expect(warned[0].title).toContain('$watch or $scan failure');
      expect(warned[0].title).toContain('see the phase');
      expect(warned[1].title).toContain('depth limit');
    });

    it('描画中の書き込みの連鎖の打ち切り行に警告を付けること（#338・console を見ていないと気づけない種類）', () => {
      mount();
      source.emit({ type: 'state:render-chain-limit', maxDepth: 100, paths: ['mode', 'view'] });
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'timeline');
      expect(body.textContent).toContain('depth > 100');
      expect(body.textContent).toContain('mode, view');
      const warned = Array.from(body.querySelectorAll('.badge-tag.warn')) as HTMLElement[];
      expect(warned.map((el) => el.textContent)).toEqual(['render-chain-limit']);
      expect(warned[0].title).toContain('writes made while rendering');
      expect(warned[0].title).toContain('not rendered');
    });

    it('解決しないパスと隔離された適用失敗の行に警告を付けること（console を見ていないと気づけない種類）', () => {
      mount();
      source.emit({
        type: 'state:path-unresolved',
        source: 'binding',
        path: 'user.nmae',
        missingSegment: 'nmae',
      });
      source.emit({
        type: 'state:binding-apply-error',
        path: 'items.*.label',
        bindingType: 'text',
        error: new Error('boom'),
      });
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'timeline');
      expect(body.textContent).toContain('binding: "nmae" is not declared');
      expect(body.textContent).toContain('text: Error: boom');
      const warned = Array.from(body.querySelectorAll('.badge-tag.warn')) as HTMLElement[];
      expect(warned.map((el) => el.textContent)).toEqual(['path-unresolved', 'binding-apply-error']);
      expect(warned[0].title).toContain('does not resolve');
      expect(warned[1].title).toContain('isolated it');
    });

    it('propagation打ち切りとcontract driftの行に警告を付け、suppressed/coalescedは通常表示にすること', () => {
      mount();
      source.emit({ type: 'propagation:suppressed', reason: 'confirmation', transactionId: 1, edgeId: 2, node: document.createElement('input'), member: 'value' });
      source.emit({ type: 'propagation:coalesced', absoluteAddress: addressOf('main', 'count'), droppedTransactionId: 1, winnerTransactionId: 2 });
      source.emit({ type: 'propagation:hop-limit', absoluteAddress: addressOf('main', 'count'), transactionId: 3, hop: 16 });
      source.emit({ type: 'contract:drift', reason: 'missing-member', tag: 'wcs-fetch', member: 'data' });
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'timeline');
      expect(body.textContent).toContain('confirmation (tx 1, edge 2)');
      expect(body.textContent).toContain('tx 1 dropped (winner tx 2)');
      expect(body.textContent).toContain('hop 16 (tx 3)');
      expect(body.textContent).toContain('missing-member: data');
      const warned = Array.from(body.querySelectorAll('.badge-tag.warn')) as HTMLElement[];
      expect(warned.map((el) => el.textContent)).toEqual(['propagation-hop-limit', 'contract-drift']);
      expect(warned[0].title).toContain('hop limit');
      expect(warned[1].title).toContain('drifted');
    });

    it('切断後のpause/clearボタンは何もしないこと', () => {
      mount();
      devtools.remove();
      expect(devtools.core).toBeNull();
      expect(() => headerButton(devtools, 'pause').click()).not.toThrow();
      expect(() => headerButton(devtools, 'clear').click()).not.toThrow();
    });

    it('活動が無ければ空メッセージになること', () => {
      mount();
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'timeline').textContent).toContain('no activity yet');
    });

    it('描画上限を超えた分は省略行にまとめること', () => {
      mount({ attrs: { buffer: '1000' } });
      for (let index = 0; index < 205; index++) {
        emitWrite(`p${index}`);
      }
      devtools.__flushRenderForTest();
      const body = paneBody(devtools, 'timeline');
      expect(body.textContent).toContain('…(5 earlier entries)');
      expect(body.querySelectorAll('.timeline-row')).toHaveLength(200);
    });

    it('pause/clearボタンが機能すること', () => {
      mount();
      const pause = headerButton(devtools, 'pause');
      pause.click();
      expect(devtools.core!.paused).toBe(true);
      expect(pause.getAttribute('aria-pressed')).toBe('true');
      emitWrite('ignored');
      expect(devtools.core!.getTimeline()).toHaveLength(0);
      pause.click();
      emitWrite('recorded');
      expect(devtools.core!.getTimeline()).toHaveLength(1);
      headerButton(devtools, 'clear').click();
      expect(devtools.core!.getTimeline()).toHaveLength(0);
    });

    it('buffer属性がCoreへ渡ること', () => {
      const rootNode = document.createElement('div');
      mount({
        attrs: { buffer: '2' },
        summaries: [summaryOf('main', rootNode)],
      });
      expect(devtools.core!.getRoster()).toHaveLength(1);
      for (const path of ['a', 'b', 'c']) {
        emitWrite(path);
      }
      expect(devtools.core!.getTimeline()).toHaveLength(2);
    });

    it('不正なbuffer属性は既定値になること', () => {
      mount({ attrs: { buffer: 'abc' } });
      expect(devtools.core).not.toBeNull();
      emitWrite('x');
      expect(devtools.core!.getTimeline()).toHaveLength(1);
    });
  });

  describe('失敗の数と失敗だけの表示（ledger-repair V1: 72 行の timeline に 2 行の失敗が埋もれた）', () => {
    function emitNoise(count: number): void {
      for (let index = 0; index < count; index++) {
        source.emit({ type: 'state:write', absoluteAddress: addressOf('main', `p${index}`), value: index, oldValue: undefined, hasOldValue: false });
        source.emit({ type: 'state:update-batch', addresses: new Set([addressOf('main', `p${index}`)]) });
      }
    }

    function emitApplyError(path: string): void {
      source.emit({ type: 'state:binding-apply-error', path, bindingType: 'for', error: new Error('[wcs/getter-write] boom') });
    }

    function badgeOf(): HTMLElement {
      return shadowOf(devtools).querySelector<HTMLElement>('.badge')!;
    }

    function timelineKinds(): string[] {
      return [...paneBody(devtools, 'timeline').querySelectorAll<HTMLElement>('.timeline-row .kind')].map((el) => el.textContent!);
    }

    it('失敗が無ければバッジは従来どおりの見た目で、失敗が来ると閉じたバッジの右上に数を出すこと', () => {
      mount();
      emitNoise(3);
      devtools.__flushRenderForTest();
      const badge = badgeOf();
      const count = badge.querySelector<HTMLElement>('.badge-count')!;
      expect(count.hidden).toBe(true);
      expect(badge.textContent).toBe('WCS');
      expect(badge.classList.contains('has-failures')).toBe(false);
      expect(badge.title).toBe('wcstack DevTools');

      emitApplyError('rows');
      emitNoise(30);
      emitApplyError('budgetRows');
      devtools.__flushRenderForTest();
      expect(devtools.open).toBe(false);
      expect(count.hidden).toBe(false);
      expect(count.textContent).toBe('2');
      expect(badge.classList.contains('has-failures')).toBe(true);
      expect(badge.title).toBe('wcstack DevTools — 2 failures');
      expect(badge.getAttribute('aria-label')).toBe('wcstack DevTools — 2 failures');
    });

    it('100件からはバッジに99+と出し、ヘッダーには数そのものを出すこと', () => {
      mount();
      for (let index = 0; index < 100; index++) {
        emitApplyError(`p${index}`);
      }
      devtools.__flushRenderForTest();
      expect(badgeOf().querySelector('.badge-count')!.textContent).toBe('99+');
      expect(headerButton(devtools, 'failures').textContent).toBe('⚠ 100 failures');
    });

    it('ヘッダーに失敗の数を出し、押すとTimelineが失敗の行だけになり、もう一度押すと戻ること', () => {
      mount({ attrs: { open: '' } });
      const failures = headerButton(devtools, 'failures');
      expect(failures.textContent).toBe('0 failures');
      expect(failures.classList.contains('has-failures')).toBe(false);

      emitNoise(2);
      emitApplyError('rows');
      source.emit({ type: 'state:token-emit', kind: 'command', tokenName: 'orphan', args: [], subscriberCount: 0 });
      emitNoise(2);
      devtools.__flushRenderForTest();
      expect(failures.textContent).toBe('⚠ 1 failure');
      expect(failures.classList.contains('has-failures')).toBe(true);
      expect(timelineKinds()).toHaveLength(10);

      failures.click();
      expect(failures.getAttribute('aria-pressed')).toBe('true');
      devtools.__flushRenderForTest();
      // 空撃ちは warn 表示のままだが失敗には数えないので、絞り込みにも出ない
      expect(timelineKinds()).toEqual(['binding-apply-error']);
      expect(paneBody(devtools, 'timeline').textContent).toContain('for: Error: [wcs/getter-write] boom');
      expect(shadowOf(devtools).querySelector('.pane-timeline h3')!.textContent).toBe('Timeline — failures only');

      failures.click();
      expect(failures.getAttribute('aria-pressed')).toBe('false');
      devtools.__flushRenderForTest();
      expect(timelineKinds()).toHaveLength(10);
      expect(shadowOf(devtools).querySelector('.pane-timeline h3')!.textContent).toBe('Timeline');
    });

    it('失敗が無いときに絞り込むと空メッセージになること', () => {
      mount({ attrs: { open: '' } });
      emitNoise(2);
      headerButton(devtools, 'failures').click();
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'timeline').textContent).toBe('no failures recorded');
    });

    it('失敗だけの表示はtimelineから押し出された失敗も描き、容量から落ちた分を省略行で数えること', () => {
      mount({ attrs: { open: '', buffer: '3' } });
      emitApplyError('rows');
      emitNoise(3);
      headerButton(devtools, 'failures').click();
      devtools.__flushRenderForTest();
      expect(devtools.core!.getTimeline().some((entry) => entry.kind === 'binding-apply-error')).toBe(false);
      expect(timelineKinds()).toEqual(['binding-apply-error']);

      for (const path of ['a', 'b', 'c', 'd']) {
        emitApplyError(path);
      }
      devtools.__flushRenderForTest();
      expect(paneBody(devtools, 'timeline').textContent).toContain('…(2 earlier failures)');
      expect(timelineKinds()).toHaveLength(3);
      expect(headerButton(devtools, 'failures').textContent).toBe('⚠ 5 failures');
    });

    it('⏸の間の失敗も数えてバッジに出し、🗑で数が0に戻ってバッジが元の見た目になること', () => {
      mount();
      headerButton(devtools, 'pause').click();
      emitNoise(2);
      emitApplyError('rows');
      devtools.__flushRenderForTest();
      expect(devtools.core!.getTimeline()).toHaveLength(0);
      expect(badgeOf().querySelector('.badge-count')!.textContent).toBe('1');

      headerButton(devtools, 'clear').click();
      devtools.__flushRenderForTest();
      expect(badgeOf().querySelector<HTMLElement>('.badge-count')!.hidden).toBe(true);
      expect(badgeOf().classList.contains('has-failures')).toBe(false);
      expect(headerButton(devtools, 'failures').textContent).toBe('0 failures');
    });
  });

  describe('ハイライト', () => {
    it('重複要素・未接続ノード・親なしテキストをスキップし、時間経過で消えること', () => {
      vi.useFakeTimers();
      try {
        const connected = document.createElement('span');
        document.body.append(connected);
        const detached = document.createElement('span');
        const orphanText = document.createTextNode('orphan');
        const textInConnected = document.createTextNode('t');
        connected.append(textInConnected);

        mount();
        // node と replaceNode が同一要素に解決される binding → box は 1 個
        const binding: IBindingLike = {
          propName: 'textContent',
          statePathName: 'count',
          bindingType: 'text',
          node: textInConnected,
          replaceNode: connected,
        };
        source.emit({ type: 'state:binding-added', absoluteAddress: addressOf('main', 'count'), binding });
        const detachedBinding = bindingOf('main', 'count', detached);
        source.emit({ type: 'state:binding-added', absoluteAddress: addressOf('main', 'count'), binding: detachedBinding });
        const orphanBinding = bindingOf('main', 'count', orphanText);
        source.emit({ type: 'state:binding-added', absoluteAddress: addressOf('main', 'count'), binding: orphanBinding });
        devtools.__flushRenderForTest();

        const rows = paneBody(devtools, 'wiring').querySelectorAll<HTMLElement>('.wiring-row');
        expect(rows).toHaveLength(3);
        rows[0].click();
        expect(shadowOf(devtools).querySelectorAll('.hl-box')).toHaveLength(1);
        rows[1].click(); // 未接続 → 0
        expect(shadowOf(devtools).querySelectorAll('.hl-box')).toHaveLength(0);
        rows[2].click(); // 親なしテキスト → 0
        expect(shadowOf(devtools).querySelectorAll('.hl-box')).toHaveLength(0);

        rows[0].click();
        expect(shadowOf(devtools).querySelectorAll('.hl-box')).toHaveLength(1);
        // 1500ms 後に再クリックするとタイマーが延長され、さらに 500ms 後も残ること
        vi.advanceTimersByTime(1500);
        rows[0].click();
        vi.advanceTimersByTime(500);
        expect(shadowOf(devtools).querySelectorAll('.hl-box')).toHaveLength(1);
        vi.advanceTimersByTime(1500);
        expect(shadowOf(devtools).querySelectorAll('.hl-box')).toHaveLength(0);

        // ハイライト表示中に disconnect すると待機中タイマーが解除されること
        rows[0].click();
        expect(shadowOf(devtools).querySelectorAll('.hl-box')).toHaveLength(1);
        devtools.remove();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
