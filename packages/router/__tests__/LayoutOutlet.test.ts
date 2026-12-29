import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LayoutOutlet, createLayoutOutlet } from '../src/components/LayoutOutlet';
import { Layout } from '../src/components/Layout';
import { ILayout } from '../src/components/types';
import './setup';

describe('LayoutOutlet', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });

  it('LayoutOutletクラスが存在すること', () => {
    expect(LayoutOutlet).toBeDefined();
    expect(typeof LayoutOutlet).toBe('function');
  });

  it('HTMLElementを継承していること', () => {
    expect(Object.getPrototypeOf(LayoutOutlet.prototype)).toBe(HTMLElement.prototype);
  });

  it('インスタンスを作成できること', () => {
    const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
    expect(layoutOutlet).toBeInstanceOf(LayoutOutlet);
    expect(layoutOutlet).toBeInstanceOf(HTMLElement);
  });

  describe('createLayoutOutlet', () => {
    it('createLayoutOutlet関数でインスタンスを作成できること', () => {
      const layoutOutlet = createLayoutOutlet();
      expect(layoutOutlet).toBeInstanceOf(LayoutOutlet);
    });
  });

  describe('layout プロパティ', () => {
    it('layoutが設定されていない場合にエラーを投げること', () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      expect(() => layoutOutlet.layout).toThrow();
    });

    it('layoutを設定できること', () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const mockLayout: ILayout = {
        name: 'test-layout',
        uuid: 'test-uuid',
        enableShadowRoot: false,
        loadTemplate: vi.fn().mockResolvedValue(document.createElement('template')),
      } as any;

      layoutOutlet.layout = mockLayout;
      expect(layoutOutlet.layout).toBe(mockLayout);
      expect(layoutOutlet.getAttribute('name')).toBe('test-layout');
    });

    it('nameプロパティがlayout.nameを返すこと', () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const mockLayout: ILayout = {
        name: 'my-layout',
        uuid: 'uuid',
        enableShadowRoot: false,
        loadTemplate: vi.fn().mockResolvedValue(document.createElement('template')),
      } as any;

      layoutOutlet.layout = mockLayout;
      expect(layoutOutlet.name).toBe('my-layout');
    });
  });

  describe('レイアウトの無い outlet（サーバーが描いたもの）', () => {
    it('接続しても throw せず、何も描かない（router が内容を描き直して置き換える）', async () => {
      const outlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      outlet.innerHTML = '<aside>server</aside>';
      // (接続時の呼び出しの promise は捨てられるので、同じ呼び出しを直に待つ)
      await expect(outlet.connectedCallback()).resolves.toBeUndefined();
      document.body.appendChild(outlet);
      expect(outlet.shadowRoot).toBeNull();
      expect(outlet.innerHTML).toBe('<aside>server</aside>');
    });
  });

  describe('pendingPromise（サーバーが待つ、レイアウトの読み込み）', () => {
    const outletOf = (loadTemplate: () => Promise<HTMLTemplateElement>): LayoutOutlet => {
      const outlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      outlet.layout = { name: '', uuid: 'u', enableShadowRoot: false, childNodes: [], loadTemplate } as any;
      return outlet;
    };

    it('読み込みの間だけ Promise で、終わったときにはレイアウトが置かれていること', async () => {
      expect(LayoutOutlet.hasPendingPromise).toBe(true);
      let loaded!: (template: HTMLTemplateElement) => void;
      const outlet = outletOf(() => new Promise((resolve) => { loaded = resolve; }));
      expect(outlet.pendingPromise).toBeNull();
      document.body.appendChild(outlet);
      const pending = outlet.pendingPromise;
      expect(pending).toBeInstanceOf(Promise);
      const template = document.createElement('template');
      template.innerHTML = '<b>layout</b>';
      loaded(template);
      await pending;
      expect(outlet.innerHTML).toBe('<b>layout</b>');
      await Promise.resolve();
      expect(outlet.pendingPromise).toBeNull();
    });

    it('読み込みに失敗したら、その Promise は失敗し、後には残らないこと', async () => {
      const outlet = outletOf(() => Promise.reject(new Error('no layout')));
      // （接続は手で呼ぶ: 文書に入れると、その呼び出しの Promise の失敗が捕まらない）
      const connected = outlet.connectedCallback();
      await expect(outlet.pendingPromise).rejects.toThrow('no layout');
      await expect(connected).rejects.toThrow('no layout');
      expect(outlet.pendingPromise).toBeNull();
    });
  });

  describe('connectedCallback と _initialize', () => {
    it('shadowRootが有効な場合にshadowRootを作成すること', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<div>Shadow Content</div>';

      const mockLayout: ILayout = {
        name: 'shadow-layout',
        uuid: 'uuid',
        enableShadowRoot: true,
        loadTemplate: vi.fn().mockResolvedValue(template),
        childNodes: [],
      } as any;

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);

      await new Promise(resolve => setTimeout(resolve, 0));

      expect(layoutOutlet.shadowRoot).not.toBeNull();
      expect(layoutOutlet.shadowRoot?.innerHTML).toContain('Shadow Content');
    });

    it('shadowRootが無効な場合、通常のDOMとして追加されること', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<div>Normal Content</div>';

      const mockLayout: ILayout = {
        name: 'normal-layout',
        uuid: 'uuid',
        enableShadowRoot: false,
        loadTemplate: vi.fn().mockResolvedValue(template),
        childNodes: [],
      } as any;

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);

      await new Promise(resolve => setTimeout(resolve, 0));

      expect(layoutOutlet.shadowRoot).toBeNull();
      expect(layoutOutlet.innerHTML).toContain('Normal Content');
    });

    it('shadowRoot使用時にlayout.childNodesを追加すること', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<slot></slot>';

      const child1 = document.createElement('div');
      child1.textContent = 'Child 1';
      const child2 = document.createElement('div');
      child2.textContent = 'Child 2';

      const mockLayout: ILayout = {
        name: 'shadow-layout',
        uuid: 'uuid',
        enableShadowRoot: true,
        loadTemplate: vi.fn().mockResolvedValue(template),
        childNodes: [child1, child2],
      } as any;

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);

      await new Promise(resolve => setTimeout(resolve, 0));

      expect(layoutOutlet.contains(child1)).toBe(true);
      expect(layoutOutlet.contains(child2)).toBe(true);
    });

    it('名前付きslotを正しく処理すること', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<div><slot name="header"></slot><slot></slot></div>';

      const headerChild = document.createElement('div');
      headerChild.setAttribute('slot', 'header');
      headerChild.textContent = 'Header Content';

      const defaultChild = document.createElement('div');
      defaultChild.textContent = 'Default Content';

      const mockLayout: ILayout = {
        name: 'slot-layout',
        uuid: 'uuid',
        enableShadowRoot: false,
        loadTemplate: vi.fn().mockResolvedValue(template),
        childNodes: [headerChild, defaultChild],
      } as any;

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);

      await new Promise(resolve => setTimeout(resolve, 0));

      const content = layoutOutlet.innerHTML;
      expect(content).toContain('Header Content');
      expect(content).toContain('Default Content');
    });

    it('名前付きslotの最初の割り当てでfragmentを作成すること', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<div><slot name="header"></slot><slot></slot></div>';

      const headerChild = document.createElement('div');
      headerChild.setAttribute('slot', 'header');
      headerChild.textContent = 'Header First';

      const mockLayout: ILayout = {
        name: 'slot-layout-first',
        uuid: 'uuid',
        enableShadowRoot: false,
        loadTemplate: vi.fn().mockResolvedValue(template),
        childNodes: [headerChild],
      } as any;

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);

      await new Promise(resolve => setTimeout(resolve, 0));

      expect(layoutOutlet.innerHTML).toContain('Header First');
    });

    it('同じslot名の複数要素を一つのfragmentに追加すること', async () => {
      const layout = document.createElement('wcs-layout') as Layout;
      layout.setAttribute('name', 'multi-header');

      const template = document.createElement('template');
      template.innerHTML = '<div><slot name="header"></slot><slot></slot></div>';

      vi.spyOn(layout, 'loadTemplate').mockResolvedValue(template);
      layout.setAttribute('disable-shadow-root', '');

      const header1 = document.createElement('div');
      header1.setAttribute('slot', 'header');
      header1.textContent = 'Header A';

      const header2 = document.createElement('div');
      header2.setAttribute('slot', 'header');
      header2.textContent = 'Header B';

      layout.appendChild(header1);
      layout.appendChild(header2);

      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      layoutOutlet.layout = layout;
      document.body.appendChild(layoutOutlet);

      await new Promise(resolve => setTimeout(resolve, 0));

      const content = layoutOutlet.innerHTML;
      expect(content).toContain('Header A');
      expect(content).toContain('Header B');
    });

    it('デフォルトslotに要素を配置すること', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<div><slot></slot></div>';

      const child = document.createElement('p');
      child.textContent = 'Paragraph';

      const mockLayout: ILayout = {
        name: 'default-slot-layout',
        uuid: 'uuid',
        enableShadowRoot: false,
        loadTemplate: vi.fn().mockResolvedValue(template),
        childNodes: [child],
      } as any;

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);

      await new Promise(resolve => setTimeout(resolve, 0));

      expect(layoutOutlet.innerHTML).toContain('Paragraph');
    });

    it('重複するslot名に対して警告を出すこと', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<slot name="test"></slot><slot name="test"></slot>';

      const mockLayout: ILayout = {
        name: 'duplicate-slot-layout',
        uuid: 'uuid',
        enableShadowRoot: false,
        loadTemplate: vi.fn().mockResolvedValue(template),
        childNodes: [],
      } as any;

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);

      await new Promise(resolve => setTimeout(resolve, 0));

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('duplicate slot name "test"')
      );
      warnSpy.mockRestore();
    });

    it('slot属性がない要素はデフォルトslotに配置されること', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<div><slot name="header"></slot><slot></slot></div>';

      const child1 = document.createElement('div');
      child1.textContent = 'No slot attr';

      const child2 = document.createElement('div');
      child2.setAttribute('slot', '');
      child2.textContent = 'Empty slot attr';

      const mockLayout: ILayout = {
        name: 'layout',
        uuid: 'uuid',
        enableShadowRoot: false,
        loadTemplate: vi.fn().mockResolvedValue(template),
        childNodes: [child1, child2],
      } as any;

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);

      await new Promise(resolve => setTimeout(resolve, 0));

      expect(layoutOutlet.innerHTML).toContain('No slot attr');
      expect(layoutOutlet.innerHTML).toContain('Empty slot attr');
    });

    it('非Element childNodeも処理できること', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<slot></slot>';

      const textNode = document.createTextNode('Text node content');

      const mockLayout: ILayout = {
        name: 'text-node-layout',
        uuid: 'uuid',
        enableShadowRoot: false,
        loadTemplate: vi.fn().mockResolvedValue(template),
        childNodes: [textNode],
      } as any;

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);

      await new Promise(resolve => setTimeout(resolve, 0));

      expect(layoutOutlet.textContent).toContain('Text node content');
    });

    it('loadTemplateの await 中に切断された場合は DOM 副作用を残さないこと', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<div>Content</div>';

      // loadTemplate を pending Promise にして、await 中に切断する
      let resolveLoadTemplate!: (t: HTMLTemplateElement) => void;
      const loadTemplatePromise = new Promise<HTMLTemplateElement>((resolve) => {
        resolveLoadTemplate = resolve;
      });
      const loadTemplateMock = vi.fn().mockReturnValue(loadTemplatePromise);

      const mockLayout: ILayout = {
        name: 'disconnect-during-load',
        uuid: 'uuid',
        enableShadowRoot: false,
        loadTemplate: loadTemplateMock,
        childNodes: [],
      } as any;

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);

      // loadTemplate が await 中に親から切断する
      expect(layoutOutlet.isConnected).toBe(true);
      document.body.removeChild(layoutOutlet);
      expect(layoutOutlet.isConnected).toBe(false);

      // loadTemplate を解決させる（_initialize の await 後に isConnected===false で早期 return）
      resolveLoadTemplate(template);
      await new Promise(resolve => setTimeout(resolve, 0));

      // 副作用なし: シャドウルートも appendChild も実行されていない
      expect(layoutOutlet.shadowRoot).toBeNull();
      expect(layoutOutlet.children.length).toBe(0);
    });

    it('enableShadowRoot=true で loadTemplate の await 中に切断 -> 再接続しても attachShadow が二重呼び出しにならないこと', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<div>Shadow Content</div>';

      // 1 回目: loadTemplate を pending Promise にして、await 中に切断する
      let resolveLoadTemplate1!: (t: HTMLTemplateElement) => void;
      const loadTemplatePromise1 = new Promise<HTMLTemplateElement>((resolve) => {
        resolveLoadTemplate1 = resolve;
      });
      // 2 回目: 再接続後の loadTemplate は即解決させる
      const loadTemplateMock = vi.fn()
        .mockReturnValueOnce(loadTemplatePromise1)
        .mockResolvedValue(template);

      const mockLayout: ILayout = {
        name: 'reattach-shadow-layout',
        uuid: 'uuid',
        enableShadowRoot: true,
        loadTemplate: loadTemplateMock,
        childNodes: [],
      } as any;

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);

      // attachShadow は同期的に走るので、この時点で shadowRoot が存在
      expect(layoutOutlet.shadowRoot).not.toBeNull();

      // loadTemplate の await 中に切断
      document.body.removeChild(layoutOutlet);
      resolveLoadTemplate1(template);
      await new Promise(resolve => setTimeout(resolve, 0));

      // 再接続 — attachShadow が二重呼び出しされず InvalidStateError にならないことを確認
      expect(() => document.body.appendChild(layoutOutlet)).not.toThrow();
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(layoutOutlet.shadowRoot).not.toBeNull();
      expect(layoutOutlet.shadowRoot?.innerHTML).toContain('Shadow Content');
    });

    it('_initialize中にDOMから切断された場合はconnectedCallbackが早期returnすること', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<div>Content</div>';

      // _initialize をモックして、初期化中にDOMから切り離す動作を再現
      const originalInitialize = (layoutOutlet as any)._initialize;
      (layoutOutlet as any)._initialize = vi.fn().mockImplementation(async () => {
        (layoutOutlet as any)._initialized = true;
        // 自身をDOMから取り除いて isConnected = false にする
        if (layoutOutlet.parentNode) {
          layoutOutlet.parentNode.removeChild(layoutOutlet);
        }
      });

      const mockLayout: ILayout = {
        name: 'disconnect-during-init',
        uuid: 'uuid',
        enableShadowRoot: false,
        loadTemplate: vi.fn().mockResolvedValue(template),
        childNodes: [],
      } as any;

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);
      // connectedCallback は appendChild で自動的に呼ばれる。完了を待つ。
      await new Promise(resolve => setTimeout(resolve, 0));

      // _initialize が呼ばれたが、その後切断されたので isConnected は false
      expect((layoutOutlet as any)._initialize).toHaveBeenCalled();
      expect(layoutOutlet.isConnected).toBe(false);

      // 元の _initialize を復元（cleanup）
      (layoutOutlet as any)._initialize = originalInitialize;
    });

    it('_initializeは一度だけ実行されること', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<div>Content</div>';

      const loadTemplateMock = vi.fn().mockResolvedValue(template);
      const mockLayout: ILayout = {
        name: 'once-layout',
        uuid: 'uuid',
        enableShadowRoot: false,
        loadTemplate: loadTemplateMock,
        childNodes: [],
      } as any;

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);

      await new Promise(resolve => setTimeout(resolve, 0));

      // 再度appendChildでconnectedCallbackが再実行される想定
      document.body.removeChild(layoutOutlet);
      document.body.appendChild(layoutOutlet);

      await new Promise(resolve => setTimeout(resolve, 0));

      // loadTemplateは一度だけ呼ばれる
      expect(loadTemplateMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('assignParams', () => {
    it('子要素のdata-bind属性にパラメータを割り当てること', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<slot></slot>';

      const child = document.createElement('div');
      child.setAttribute('data-bind', '');

      const mockLayout: ILayout = {
        name: 'param-layout',
        uuid: 'uuid',
        enableShadowRoot: false,
        loadTemplate: vi.fn().mockResolvedValue(template),
        childNodes: [child],
      } as any;

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);

      await new Promise(resolve => setTimeout(resolve, 0));

      layoutOutlet.assignParams({ testProp: 'Test Value' });

      expect((child as any).testProp).toBe('Test Value');
    });

    it('孫要素のdata-bind属性にもパラメータを割り当てること', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<slot></slot>';

      const child = document.createElement('div');
      const grandchild = document.createElement('span');
      grandchild.setAttribute('data-bind', 'attr');
      child.appendChild(grandchild);

      const mockLayout: ILayout = {
        name: 'nested-param-layout',
        uuid: 'uuid',
        enableShadowRoot: false,
        loadTemplate: vi.fn().mockResolvedValue(template),
        childNodes: [child],
      } as any;

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);

      await new Promise(resolve => setTimeout(resolve, 0));

      layoutOutlet.assignParams({ title: 'New Title' });

      expect(grandchild.getAttribute('title')).toBe('New Title');
    });

    it('非Element childNodeに対してはassignParamsをスキップすること', async () => {
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = '<slot></slot>';

      const textNode = document.createTextNode('Text');

      const mockLayout: ILayout = {
        name: 'text-param-layout',
        uuid: 'uuid',
        enableShadowRoot: false,
        loadTemplate: vi.fn().mockResolvedValue(template),
        childNodes: [textNode],
      } as any;

      layoutOutlet.layout = mockLayout;
      document.body.appendChild(layoutOutlet);

      await new Promise(resolve => setTimeout(resolve, 0));

      // エラーなく実行されること
      expect(() => {
        layoutOutlet.assignParams({ test: 'value' });
      }).not.toThrow();
    });
  });

  describe('置かれない中身の警告（docs/seam-apps.md、router-admin）', () => {
    /** template と子でレイアウトを置き、初期化を待つ。console.warn の呼び出しを返す */
    async function place(html: string, children: Node[], enableShadowRoot = false) {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const layoutOutlet = document.createElement('wcs-layout-outlet') as LayoutOutlet;
      const template = document.createElement('template');
      template.innerHTML = html;
      layoutOutlet.layout = {
        name: 'admin', uuid: 'uuid', enableShadowRoot,
        loadTemplate: vi.fn().mockResolvedValue(template), childNodes: children,
      } as any;
      document.body.appendChild(layoutOutlet);
      await new Promise(resolve => setTimeout(resolve, 0));
      const calls = warn.mock.calls.map((c) => String(c[0]));
      warn.mockRestore();
      return { layoutOutlet, calls };
    }
    const el = (tag: string, slot?: string) => {
      const e = document.createElement(tag);
      if (slot !== undefined) e.setAttribute('slot', slot);
      return e;
    };

    it('既定の slot の無いテンプレートに名前付きの外の子（ルート）を渡すと 1 回警告する', async () => {
      const { calls } = await place('<header><slot name="nav"></slot></header><main></main>', [el('nav', 'nav'), el('wcs-route'), el('wcs-route')]);
      expect(calls.filter((m) => m.includes('[wcs/layout-slot-missing]'))).toHaveLength(1);
    });

    it('既定の slot がある・名前付きの子と空白とコメントだけなら警告しない', async () => {
      const a = await place('<main><slot></slot></main>', [el('wcs-route')]);
      const b = await place('<slot name="nav"></slot>', [el('nav', 'nav'), document.createTextNode(' \t '), document.createComment('x')]);
      expect([...a.calls, ...b.calls].some((m) => m.includes('layout-slot-missing'))).toBe(false);
    });

    it('shadow root でも、既定の slot が無ければ警告する（slot="" は既定の slot へ行く子）', async () => {
      const a = await place('<slot name="nav"></slot>', [el('nav', 'nav'), el('section', '')], true);
      expect(a.calls.filter((m) => m.includes('[wcs/layout-slot-missing]'))).toHaveLength(1);
      const b = await place('<slot name="nav"></slot><slot></slot>', [el('nav', 'nav'), el('section')], true);
      const c = await place('<slot name="nav"></slot>', [el('nav', 'nav')], true);
      expect([...b.calls, ...c.calls].some((m) => m.includes('layout-slot-missing'))).toBe(false);
    });

    it('テンプレートが持ち込んだ、どの router にも使われない outlet を警告する（router の直後のものは除く）', async () => {
      const stray = await place('<main><wcs-outlet></wcs-outlet></main>', []);
      expect(stray.calls.filter((m) => m.includes('[wcs/router-outlet-misplaced]'))).toHaveLength(1);
      const paired = await place('<main><wcs-router></wcs-router><wcs-outlet></wcs-outlet></main>', []);
      expect(paired.calls.some((m) => m.includes('router-outlet-misplaced'))).toBe(false);
      const shadow = await place('<wcs-outlet></wcs-outlet><slot></slot>', [], true);
      expect(shadow.calls.filter((m) => m.includes('[wcs/router-outlet-misplaced]'))).toHaveLength(1);
    });
  });
});
