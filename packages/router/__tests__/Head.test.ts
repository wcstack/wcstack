import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import './setup';
import { Head, _resetHeadStack } from '../src/components/Head';

describe('Head', () => {
  let container: HTMLDivElement;
  let originalTitle: string;
  let originalHeadHTML: string;

  beforeEach(() => {
    _resetHeadStack();
    container = document.createElement('div');
    document.body.appendChild(container);
    originalTitle = document.title;
    originalHeadHTML = document.head.innerHTML;
  });

  afterEach(() => {
    container.remove();
    document.title = originalTitle;
    document.head.innerHTML = originalHeadHTML;
    _resetHeadStack();
  });

  describe('constructor', () => {
    it('display:noneは接続時に設定されること（コンストラクタでは属性を持たない）', () => {
      const head = document.createElement('wcs-head') as Head;
      expect(head.hasAttribute('style')).toBe(false);
      container.appendChild(head);
      expect(head.style.display).toBe('none');
    });
  });

  describe('サーバー（SSR）', () => {
    afterEach(() => {
      document.documentElement.removeAttribute('data-wcs-server');
    });

    it('サーバーでは子をホストに残し、style 属性を書かない（直列化される出力に残る）', () => {
      document.documentElement.setAttribute('data-wcs-server', '');
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<title>Article</title><meta name="description" content="d">';
      container.appendChild(head);
      expect(head.outerHTML).toBe('<wcs-head><title>Article</title><meta name="description" content="d"></wcs-head>');
      // document.head への反映はする
      expect(document.title).toBe('Article');
    });

    it('サーバーが残した子をクライアントの upgrade が引き取る', () => {
      document.documentElement.setAttribute('data-wcs-server', '');
      const server = document.createElement('wcs-head') as Head;
      server.innerHTML = '<title>Article 3</title>';
      container.appendChild(server);
      const html = container.innerHTML;
      server.remove();
      _resetHeadStack();
      document.documentElement.removeAttribute('data-wcs-server');
      document.title = 'Server title';
      // (ブラウザではクライアントの define はパースの後: 子の揃った要素が upgrade される。happy-dom の
      // innerHTML は開始タグで接続するので、template で組んでから入れる)
      const t = document.createElement('template');
      t.innerHTML = html;
      container.appendChild(t.content);
      const head = container.querySelector('wcs-head') as Head;
      expect(head.children.length).toBe(0);
      expect(head.childElementArray.map((e) => e.outerHTML)).toEqual(['<title>Article 3</title>']);
      expect(document.title).toBe('Article 3');
    });
  });

  describe('初期化', () => {
    it('子要素がchildElementArrayに保持されDOMから削除されること', () => {
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<title>Test Title</title><meta name="description" content="Test">';
      
      container.appendChild(head);
      
      expect(head.childElementArray.length).toBe(2);
      expect(head.children.length).toBe(0);
    });

    it('初期化前にchildElementArrayにアクセスするとエラーになること', () => {
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<title>Test Title</title>';
      
      expect(() => head.childElementArray).toThrow('Head component is not initialized yet.');
    });

    it('複数回初期化しても重複しないこと', () => {
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<title>Test Title</title>';
      
      container.appendChild(head);
      container.removeChild(head);
      container.appendChild(head);
      
      expect(head.childElementArray.length).toBe(1);
    });
  });

  describe('connectedCallback - title', () => {
    it('titleが書き換わること', () => {
      document.title = 'Original Title';
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<title>New Title</title>';
      container.appendChild(head);
      
      expect(document.title).toBe('New Title');
    });

    it('disconnectedでtitleが元に戻ること', () => {
      document.title = 'Original Title';
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<title>New Title</title>';
      container.appendChild(head);
      
      expect(document.title).toBe('New Title');
      
      container.removeChild(head);
      
      expect(document.title).toBe('Original Title');
    });
  });

  describe('変わらない要素', () => {
    it('Head が扱わない head の要素（base・stylesheet）は、接続と切断で入れ直さないこと', () => {
      document.head.innerHTML = '<base href="/app/"><link rel="stylesheet" href="/app.css"><title>Original</title>';
      const base = document.head.querySelector('base');
      const link = document.head.querySelector('link');

      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<title>New Title</title>';
      container.appendChild(head);
      container.removeChild(head);

      expect(document.head.querySelector('base')).toBe(base);
      expect(document.head.querySelector('link')).toBe(link);
      expect(document.title).toBe('Original');
    });

    it('同じ値の要素は入れ直さず、違う値の要素だけ入れ直すこと', () => {
      document.head.innerHTML = '<meta name="robots" content="index"><title>Same</title>';
      const meta = document.head.querySelector('meta');
      const title = document.head.querySelector('title');

      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<title>Same</title><meta name="robots" content="noindex">';
      container.appendChild(head);

      expect(document.head.querySelector('title')).toBe(title);
      expect(document.head.querySelector('meta')).not.toBe(meta);
      expect(document.head.querySelector('meta')!.getAttribute('content')).toBe('noindex');
    });

    it('束縛を持つ要素は、束ねたクローンを入れ直さずに残すこと', () => {
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<title data-wcs="textContent: title">Bound</title>';
      container.appendChild(head);
      const first = document.head.querySelector('title');

      const other = document.createElement('wcs-head') as Head;
      other.innerHTML = '<meta name="x" content="y">';
      container.appendChild(other);

      expect(document.head.querySelector('title')).toBe(first);
      expect(document.head.querySelector('title')!.getAttribute('data-wcs')).toBe('textContent: title');
    });

    it('束縛を持つ要素は、離れて戻っても同じクローンを使い回すこと（遷移ごとに新しいクローンを束ねない）', () => {
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<title data-wcs="textContent: title">Bound</title>';
      container.appendChild(head);
      const first = document.head.querySelector('title');

      head.remove();
      expect(document.head.querySelector('title')).not.toBe(first);
      container.appendChild(head);
      expect(document.head.querySelector('title')).toBe(first);
    });
  });

  describe('connectedCallback - meta', () => {
    it('meta[name]が書き換わること', () => {
      const existingMeta = document.createElement('meta');
      existingMeta.setAttribute('name', 'description');
      existingMeta.setAttribute('content', 'Original description');
      document.head.appendChild(existingMeta);
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<meta name="description" content="New description">';
      container.appendChild(head);
      
      const meta = document.head.querySelector('meta[name="description"]');
      expect(meta?.getAttribute('content')).toBe('New description');
    });

    it('meta[property]が書き換わること', () => {
      const existingMeta = document.createElement('meta');
      existingMeta.setAttribute('property', 'og:title');
      existingMeta.setAttribute('content', 'Original OG Title');
      document.head.appendChild(existingMeta);
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<meta property="og:title" content="New OG Title">';
      container.appendChild(head);
      
      const meta = document.head.querySelector('meta[property="og:title"]');
      expect(meta?.getAttribute('content')).toBe('New OG Title');
    });

    it('meta[http-equiv]が書き換わること', () => {
      const existingMeta = document.createElement('meta');
      existingMeta.setAttribute('http-equiv', 'refresh');
      existingMeta.setAttribute('content', '30');
      document.head.appendChild(existingMeta);
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<meta http-equiv="refresh" content="60">';
      container.appendChild(head);
      
      const meta = document.head.querySelector('meta[http-equiv="refresh"]');
      expect(meta?.getAttribute('content')).toBe('60');
    });

    it('meta[charset]が書き換わること', () => {
      const existingMeta = document.createElement('meta');
      existingMeta.setAttribute('charset', 'UTF-8');
      document.head.appendChild(existingMeta);
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<meta charset="ISO-8859-1">';
      container.appendChild(head);
      
      const meta = document.head.querySelector('meta[charset]');
      expect(meta?.getAttribute('charset')).toBe('ISO-8859-1');
    });

    it('meta[media]で異なるmediaが区別されること', () => {
      const lightMeta = document.createElement('meta');
      lightMeta.setAttribute('name', 'theme-color');
      lightMeta.setAttribute('content', '#ffffff');
      lightMeta.setAttribute('media', '(prefers-color-scheme: light)');
      document.head.appendChild(lightMeta);
      
      const darkMeta = document.createElement('meta');
      darkMeta.setAttribute('name', 'theme-color');
      darkMeta.setAttribute('content', '#000000');
      darkMeta.setAttribute('media', '(prefers-color-scheme: dark)');
      document.head.appendChild(darkMeta);
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<meta name="theme-color" content="#333333" media="(prefers-color-scheme: dark)">';
      container.appendChild(head);
      
      // lightは変わらない
      const lightMetaResult = document.head.querySelector('meta[name="theme-color"][media="(prefers-color-scheme: light)"]');
      expect(lightMetaResult?.getAttribute('content')).toBe('#ffffff');
      
      // darkは書き換わる
      const darkMetaResult = document.head.querySelector('meta[name="theme-color"][media="(prefers-color-scheme: dark)"]');
      expect(darkMetaResult?.getAttribute('content')).toBe('#333333');
    });

    it('disconnectedでmetaが元に戻ること', () => {
      const existingMeta = document.createElement('meta');
      existingMeta.setAttribute('name', 'description');
      existingMeta.setAttribute('content', 'Original description');
      document.head.appendChild(existingMeta);
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<meta name="description" content="New description">';
      container.appendChild(head);
      
      container.removeChild(head);
      
      const meta = document.head.querySelector('meta[name="description"]');
      expect(meta?.getAttribute('content')).toBe('Original description');
    });

    it('元々存在しなかったmetaがdisconnectedで削除されること', () => {
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<meta name="new-meta" content="New value">';
      container.appendChild(head);
      
      expect(document.head.querySelector('meta[name="new-meta"]')).not.toBeNull();
      
      container.removeChild(head);
      
      expect(document.head.querySelector('meta[name="new-meta"]')).toBeNull();
    });
  });

  describe('connectedCallback - link', () => {
    it('link[rel]が書き換わること', () => {
      const existingLink = document.createElement('link');
      existingLink.setAttribute('rel', 'canonical');
      existingLink.setAttribute('href', 'https://example.com/original');
      document.head.appendChild(existingLink);
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<link rel="canonical" href="https://example.com/original">';
      container.appendChild(head);
      
      const links = document.head.querySelectorAll('link[rel="canonical"]');
      expect(links.length).toBe(1);
    });

    it('link[rel]のみで識別できること（hrefなし）', () => {
      const existingLink = document.createElement('link');
      existingLink.setAttribute('rel', 'preconnect');
      document.head.appendChild(existingLink);
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<link rel="preconnect">';
      container.appendChild(head);
      
      const links = document.head.querySelectorAll('link[rel="preconnect"]');
      expect(links.length).toBe(1);
    });

    it('link（mediaなし）が正しく識別されること', () => {
      const existingLink = document.createElement('link');
      existingLink.setAttribute('rel', 'icon');
      existingLink.setAttribute('href', '/favicon.ico');
      document.head.appendChild(existingLink);
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<link rel="icon" href="/new-favicon.ico">';
      container.appendChild(head);
      
      // 異なるhrefなので追加される（置換ではない）
      const icons = document.head.querySelectorAll('link[rel="icon"]');
      expect(icons.length).toBe(2);
    });

    it('link[media]で異なるmediaが区別されること', () => {
      const screenLink = document.createElement('link');
      screenLink.setAttribute('rel', 'canonical');
      screenLink.setAttribute('href', 'https://example.com/screen');
      screenLink.setAttribute('media', 'screen');
      document.head.appendChild(screenLink);
      
      const printLink = document.createElement('link');
      printLink.setAttribute('rel', 'canonical');
      printLink.setAttribute('href', 'https://example.com/print');
      printLink.setAttribute('media', 'print');
      document.head.appendChild(printLink);
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<link rel="canonical" href="https://example.com/print" media="print">';
      container.appendChild(head);
      
      // screenは1つのまま
      const screenLinks = document.head.querySelectorAll('link[media="screen"]');
      expect(screenLinks.length).toBe(1);
      
      // printも1つのまま（置換された）
      const printLinks = document.head.querySelectorAll('link[media="print"]');
      expect(printLinks.length).toBe(1);
    });

    it('disconnectedでlinkが元に戻ること', () => {
      const existingLink = document.createElement('link');
      existingLink.setAttribute('rel', 'canonical');
      existingLink.setAttribute('href', 'https://example.com/original');
      document.head.appendChild(existingLink);
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<link rel="canonical" href="https://example.com/new">';
      container.appendChild(head);
      
      container.removeChild(head);
      
      const link = document.head.querySelector('link[rel="canonical"]');
      expect(link?.getAttribute('href')).toBe('https://example.com/original');
    });
  });

  describe('connectedCallback - base', () => {
    it('baseが書き換わること', () => {
      const existingBase = document.createElement('base');
      existingBase.setAttribute('href', 'https://example.com/');
      document.head.appendChild(existingBase);
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<base href="https://example.com/admin/">';
      container.appendChild(head);
      
      const base = document.head.querySelector('base');
      expect(base?.getAttribute('href')).toBe('https://example.com/admin/');
    });

    it('disconnectedでbaseが元に戻ること', () => {
      const existingBase = document.createElement('base');
      existingBase.setAttribute('href', 'https://example.com/');
      document.head.appendChild(existingBase);
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<base href="https://example.com/admin/">';
      container.appendChild(head);
      
      container.removeChild(head);
      
      const base = document.head.querySelector('base');
      expect(base?.getAttribute('href')).toBe('https://example.com/');
    });
  });

  describe('connectedCallback - その他の要素', () => {
    it('scriptタグが追加されること', () => {
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<script data-test-id="head-script"></script>';
      container.appendChild(head);
      
      const scripts = document.head.querySelectorAll('script[data-test-id="head-script"]');
      expect(scripts.length).toBe(1);
    });

    it('styleタグが追加されること', () => {
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<style>.test { color: red; }</style>';
      container.appendChild(head);
      
      const styles = document.head.querySelectorAll('style');
      const hasTestStyle = Array.from(styles).some(s => s.textContent?.includes('.test'));
      expect(hasTestStyle).toBe(true);
    });
  });

  describe('複数要素の同時適用', () => {
    it('複数要素が同時に適用されること', () => {
      document.title = 'Original';
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = `
        <title>New Title</title>
        <meta name="description" content="New description">
        <meta name="keywords" content="test, keywords">
      `;
      container.appendChild(head);
      
      expect(document.title).toBe('New Title');
      expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('New description');
      expect(document.head.querySelector('meta[name="keywords"]')?.getAttribute('content')).toBe('test, keywords');
    });

    it('disconnectedで複数要素が同時に復元されること', () => {
      document.title = 'Original';
      const existingMeta = document.createElement('meta');
      existingMeta.setAttribute('name', 'description');
      existingMeta.setAttribute('content', 'Original description');
      document.head.appendChild(existingMeta);
      
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = `
        <title>New Title</title>
        <meta name="description" content="New description">
        <meta name="keywords" content="test, keywords">
      `;
      container.appendChild(head);
      container.removeChild(head);
      
      expect(document.title).toBe('Original');
      expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('Original description');
      expect(document.head.querySelector('meta[name="keywords"]')).toBeNull();
    });
  });

  describe('ネストされたHead', () => {
    it('後からconnectedされたHeadが優先されること', () => {
      document.title = 'Original';
      
      const head1 = document.createElement('wcs-head') as Head;
      head1.innerHTML = '<title>First Title</title>';
      container.appendChild(head1);
      
      expect(document.title).toBe('First Title');
      
      const head2 = document.createElement('wcs-head') as Head;
      head2.innerHTML = '<title>Second Title</title>';
      container.appendChild(head2);
      
      expect(document.title).toBe('Second Title');
    });

    it('後からconnectedされたHeadがdisconnectedされると前のHeadの値に戻ること', () => {
      document.title = 'Original';
      
      const head1 = document.createElement('wcs-head') as Head;
      head1.innerHTML = '<title>First Title</title>';
      container.appendChild(head1);
      
      const head2 = document.createElement('wcs-head') as Head;
      head2.innerHTML = '<title>Second Title</title>';
      container.appendChild(head2);
      
      container.removeChild(head2);
      
      // head2がdisconnectedされると、head2がconnected時点で記憶した"First Title"に戻る
      expect(document.title).toBe('First Title');
    });

    it('両方のHeadがdisconnectedされると元の値に戻ること', () => {
      document.title = 'Original';
      
      const head1 = document.createElement('wcs-head') as Head;
      head1.innerHTML = '<title>First Title</title>';
      container.appendChild(head1);
      
      const head2 = document.createElement('wcs-head') as Head;
      head2.innerHTML = '<title>Second Title</title>';
      container.appendChild(head2);
      
      container.removeChild(head2);
      container.removeChild(head1);
      
      expect(document.title).toBe('Original');
    });

    it('先にconnectedされたHeadが先にdisconnectedされても後のHeadの値が維持されること', () => {
      document.title = 'Original';
      
      const head1 = document.createElement('wcs-head') as Head;
      head1.innerHTML = '<title>First Title</title>';
      container.appendChild(head1);
      
      const head2 = document.createElement('wcs-head') as Head;
      head2.innerHTML = '<title>Second Title</title>';
      container.appendChild(head2);
      
      // 先にhead1を切断（逆順）
      container.removeChild(head1);
      
      // head2の値が維持される
      expect(document.title).toBe('Second Title');
      
      // head2を切断すると初期値に戻る
      container.removeChild(head2);
      expect(document.title).toBe('Original');
    });

    it('3つのHeadがスタックで正しく動作すること', () => {
      document.title = 'Original';
      
      const head1 = document.createElement('wcs-head') as Head;
      head1.innerHTML = '<title>First</title>';
      container.appendChild(head1);
      expect(document.title).toBe('First');
      
      const head2 = document.createElement('wcs-head') as Head;
      head2.innerHTML = '<title>Second</title>';
      container.appendChild(head2);
      expect(document.title).toBe('Second');
      
      const head3 = document.createElement('wcs-head') as Head;
      head3.innerHTML = '<title>Third</title>';
      container.appendChild(head3);
      expect(document.title).toBe('Third');
      
      // 中間のhead2を切断
      container.removeChild(head2);
      expect(document.title).toBe('Third'); // head3が最後なのでThirdのまま
      
      // head3を切断
      container.removeChild(head3);
      expect(document.title).toBe('First'); // head1が残っている
      
      // head1を切断
      container.removeChild(head1);
      expect(document.title).toBe('Original');
    });
  });

  describe('内部分岐のカバレッジ', () => {
    it('初期化を複数回呼んでも重複しないこと', () => {
      const titleEl = document.createElement('title');
      titleEl.textContent = 'Original';
      document.head.appendChild(titleEl);
      document.title = 'Original';

      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<title>Once</title>';

      container.appendChild(head);
      (head as any)._initialize();

      expect(document.title).toBe('Once');
      expect(head.childElementArray.length).toBe(1);

      container.removeChild(head);
      expect(document.title).toBe('Original');
    });

    it('初期に存在しない要素はdisconnectedで削除されること', () => {
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<meta name="temp-meta" content="temp">';

      head.connectedCallback();
      expect(document.head.querySelector('meta[name="temp-meta"]')).not.toBeNull();

      head.disconnectedCallback();
      expect(document.head.querySelector('meta[name="temp-meta"]')).toBeNull();
    });

    it('link/base/scriptのキー判定が適用されること', () => {
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = `
        <link rel="canonical" href="https://example.com/">
        <base href="https://example.com/">
        <script>console.log('test');</script>
      `;

      head.connectedCallback();

      expect(document.head.querySelector('link[rel="canonical"]')).not.toBeNull();
      expect(document.head.querySelector('base')).not.toBeNull();
      expect(document.head.querySelector('script')).not.toBeNull();

      head.disconnectedCallback();
      expect(document.head.querySelector('script')).toBeNull();
    });

    it('未接続のHeadを切断してもエラーにならないこと', () => {
      const head = document.createElement('wcs-head') as Head;
      expect(() => head.disconnectedCallback()).not.toThrow();
    });

    it('内部ヘルパーの分岐が通ること', () => {
      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<title>Init</title><link rel="canonical" href="https://example.com/">';

      (head as any)._initialize();
      (head as any)._captureInitialHead();
      (head as any)._captureInitialHead();

      const linkEl = document.createElement('link');
      linkEl.setAttribute('rel', 'canonical');
      linkEl.setAttribute('href', 'https://example.com/');
      expect((head as any)._getKey(linkEl)).toContain('link:canonical');

      head.connectedCallback();
      (head as any)._reapplyHead();
      head.disconnectedCallback();
    });

    it('既存head内のlinkでもキー判定が通ること', () => {
      const existingLink = document.createElement('link');
      existingLink.setAttribute('rel', 'canonical');
      existingLink.setAttribute('href', 'https://example.com/');
      document.head.appendChild(existingLink);

      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<link rel="canonical" href="https://example.com/">';
      head.connectedCallback();

      expect(document.head.querySelector('link[rel="canonical"]')).not.toBeNull();

      head.disconnectedCallback();
    });

    it('同一キーで後発のHeadが優先される経路が通ること', () => {
      const head1 = document.createElement('wcs-head') as Head;
      head1.innerHTML = '<title>First</title>';
      head1.connectedCallback();

      const head2 = document.createElement('wcs-head') as Head;
      head2.innerHTML = '<title>Second</title>';
      head2.connectedCallback();

      (head2 as any)._reapplyHead();
      expect(document.title).toBe('Second');

      head2.disconnectedCallback();
      head1.disconnectedCallback();
    });

    it('linkのrelが未指定でもキー判定が通ること', () => {
      const head = document.createElement('wcs-head') as Head;
      const linkEl = document.createElement('link');
      expect((head as any)._getKey(linkEl)).toContain('link:');
    });

    it('scriptがsrc/idのいずれかを持つ場合にキー判定が正規化されること', () => {
      const head = document.createElement('wcs-head') as Head;
      const scriptEl = document.createElement('script');
      scriptEl.setAttribute('src', '/test.js');
      scriptEl.setAttribute('type', 'module');
      const key = (head as any)._getKey(scriptEl);
      expect(key).toBe('script:/test.js::module');

      const inlineScriptWithId = document.createElement('script');
      inlineScriptWithId.setAttribute('id', 'inline-id');
      const key2 = (head as any)._getKey(inlineScriptWithId);
      expect(key2).toBe('script::inline-id:');
    });

    it('インラインscriptのキー判定が outerHTML 由来であること', () => {
      const head = document.createElement('wcs-head') as Head;
      const scriptEl = document.createElement('script');
      scriptEl.textContent = "console.log('inline')";
      const key = (head as any)._getKey(scriptEl);
      // src も id も無い場合の fallback パス
      expect(key.startsWith('script:::')).toBe(true);
    });

    it('styleがidを持つ場合にキー判定が正規化されること', () => {
      const head = document.createElement('wcs-head') as Head;
      const styleEl = document.createElement('style');
      styleEl.setAttribute('id', 'theme-css');
      styleEl.setAttribute('media', 'print');
      const key = (head as any)._getKey(styleEl);
      expect(key).toBe('style:theme-css:print');
    });

    it('インラインstyleのキー判定が outerHTML 由来であること', () => {
      const head = document.createElement('wcs-head') as Head;
      const styleEl = document.createElement('style');
      styleEl.textContent = '.x { color: red; }';
      const key = (head as any)._getKey(styleEl);
      // id 無し fallback パス
      expect(key.startsWith('style::')).toBe(true);
    });

    it('script/style以外の不明タグはoutterHTMLベースで識別すること', () => {
      const head = document.createElement('wcs-head') as Head;
      const noscriptEl = document.createElement('noscript');
      noscriptEl.textContent = 'fallback';
      const key = (head as any)._getKey(noscriptEl);
      expect(key.startsWith('noscript:')).toBe(true);
    });

    it('キーがHeadに存在しない場合の分岐が通ること', () => {
      const headWithTitle = document.createElement('wcs-head') as Head;
      headWithTitle.innerHTML = '<title>Init</title>';
      headWithTitle.connectedCallback();
      headWithTitle.disconnectedCallback();

      const headWithMeta = document.createElement('wcs-head') as Head;
      headWithMeta.innerHTML = '<meta name="only-meta" content="v">';
      headWithMeta.connectedCallback();

      expect(document.head.querySelector('meta[name="only-meta"]')).not.toBeNull();

      headWithMeta.disconnectedCallback();
    });

    it('初期Headに重複キーがある場合、後勝ちで元の要素が復元されること', () => {
      const meta1 = document.createElement('meta');
      meta1.setAttribute('name', 'dup-test');
      meta1.setAttribute('content', '1');
      document.head.appendChild(meta1);

      const meta2 = document.createElement('meta');
      meta2.setAttribute('name', 'dup-test');
      meta2.setAttribute('content', '2');
      document.head.appendChild(meta2);

      const head = document.createElement('wcs-head') as Head;
      head.innerHTML = '<meta name="dup-test" content="override">';
      head.connectedCallback();
      expect(document.head.querySelector('meta[name="dup-test"]')?.getAttribute('content')).toBe('override');
      head.disconnectedCallback();
      expect(document.head.querySelector('meta[name="dup-test"]')?.getAttribute('content')).toBe('1');

      meta1.remove();
      meta2.remove();
    });
  });
});

// hreflang をキーに含めないと、代表ロケールと x-default を同じ href で併記した
// alternate リンクが同一キーになり、片方が head から落ちる。i18n では
// x-default が既定言語版を指す標準的な書き方なので、実際に踏む。
describe('Head — 文書ごとの状態（サーバーは描画ごとに文書を作る）', () => {
  const page = (base: string, title: string): Document => {
    const doc = document.implementation.createHTMLDocument('');
    doc.head.innerHTML = `<base href="${base}">`;
    const head = document.createElement('wcs-head') as Head;
    head.innerHTML = `<title>${title}</title>`;
    vi.stubGlobal('document', doc);
    head.connectedCallback();
    heads.set(doc, head);
    return doc;
  };
  const heads = new Map<Document, Head>();

  beforeEach(() => _resetHeadStack());
  afterEach(() => {
    vi.unstubAllGlobals();
    heads.clear();
    _resetHeadStack();
  });

  it('後の文書の <base> を、最初の文書のものに置き換えないこと', () => {
    const first = page('/', 'First');
    const second = page('/ja/', 'Second');
    expect(second.head.innerHTML).toBe('<base href="/ja/"><title>Second</title>');
    expect(first.head.innerHTML).toBe('<base href="/"><title>First</title>');
  });

  it('先の文書の Head が外れても、後の文書の <head> に触れないこと', () => {
    const first = page('/', 'First');
    const second = page('/ja/', 'Second');
    vi.stubGlobal('document', first);
    heads.get(first)!.disconnectedCallback();
    expect(first.head.innerHTML).toBe('<base href="/">');
    expect(second.head.innerHTML).toBe('<base href="/ja/"><title>Second</title>');
  });
});

describe('Head — hreflang alternate', () => {
  beforeEach(() => {
    _resetHeadStack();
  });

  afterEach(() => {
    document.head.querySelectorAll('link[rel="alternate"]').forEach((el) => el.remove());
    _resetHeadStack();
  });

  it('href が同じでも hreflang が違えばキーが分かれること', () => {
    const head = document.createElement('wcs-head') as Head;
    const make = (hreflang: string) => {
      const el = document.createElement('link');
      el.setAttribute('rel', 'alternate');
      el.setAttribute('href', 'https://example.com/en/');
      el.setAttribute('hreflang', hreflang);
      return el;
    };
    const en = (head as any)._getKey(make('en'));
    const xDefault = (head as any)._getKey(make('x-default'));
    expect(en).not.toBe(xDefault);
  });

  it('href も hreflang も同じならキーが一致すること（重複排除は維持）', () => {
    const head = document.createElement('wcs-head') as Head;
    const make = () => {
      const el = document.createElement('link');
      el.setAttribute('rel', 'alternate');
      el.setAttribute('href', 'https://example.com/ja/');
      el.setAttribute('hreflang', 'ja');
      return el;
    };
    expect((head as any)._getKey(make())).toBe((head as any)._getKey(make()));
  });

  it('x-default と代表ロケールが同じ href でも両方 head に残ること', () => {
    const head = document.createElement('wcs-head') as Head;
    head.innerHTML =
      '<link rel="alternate" hreflang="en" href="https://example.com/en/">' +
      '<link rel="alternate" hreflang="ja" href="https://example.com/ja/">' +
      '<link rel="alternate" hreflang="x-default" href="https://example.com/en/">';
    document.body.appendChild(head);
    head.connectedCallback();

    const applied = Array.from(document.head.querySelectorAll('link[rel="alternate"]'))
      .map((el) => el.getAttribute('hreflang'))
      .sort();
    expect(applied).toEqual(['en', 'ja', 'x-default']);

    head.disconnectedCallback();
    head.remove();
  });
});

// <wcs-head> は子要素を cloneNode で head に映すので、元ノードのバインドは
// クローンに引き継がれない。`<title data-wcs="…">` はページからタイトルを
// 消すという、未翻訳より悪い形で失敗する。挙動は変えず警告だけ出す。
describe('Head — バインドを含む子の警告', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    _resetHeadStack();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    _resetHeadStack();
  });

  it('data-wcs を持つ子があれば警告すること', () => {
    const head = document.createElement('wcs-head') as Head;
    head.innerHTML = '<title data-wcs="textContent: t.title@i18n"></title>';
    document.body.appendChild(head);
    head.connectedCallback();

    expect(warn).toHaveBeenCalled();
    const message = warn.mock.calls.map((c) => String(c[0])).join('\n');
    expect(message).toContain('wcs-head');
    expect(message).toContain('cloneNode');

    head.disconnectedCallback();
    head.remove();
  });

  it('静的な子だけなら警告しないこと', () => {
    const head = document.createElement('wcs-head') as Head;
    head.innerHTML = '<title>Static</title>';
    document.body.appendChild(head);
    head.connectedCallback();

    expect(warn).not.toHaveBeenCalled();

    head.disconnectedCallback();
    head.remove();
  });
});
