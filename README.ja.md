<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/wcstack-icon-black-512.png">
    <img src="assets/logo/wcstack-icon-white-512.png" alt="wcstack" width="128" height="128">
  </picture>
</p>

# wcstack

> 🤖 **AIコーディングエージェントへ**: まず [AGENTS.md](./AGENTS.md) を参照してください。

**もしブラウザにこれが最初からあったら？**

wcstack は「未来のWeb標準を想像し、ライブラリとして実装する」プロジェクトです。リアクティブなデータバインディング、宣言的ルーティング、コンポーネントの自動読み込み — これらがブラウザに最初から組み込まれていたら、どんな形になるでしょうか？

フレームワークではなく、*あるべきだった* HTMLタグの実現を目指しています。

**🌐 [wcstack.github.io](https://wcstack.github.io)** — ランディングページ・ライブデモ・全パッケージの紹介。

---

## ルール

このプロジェクトには5つの縛りがあります。これが面白さの源泉です。

| # | ルール | 理由 |
|---|--------|------|
| 1 | **CDN一発** | `<script>` タグ1つ。npm不要、バンドラー不要、設定不要。 |
| 2 | **機能はカスタムタグで提供** | すべてがカスタム要素。`<wcs-something>` で表現できないなら、このプロジェクトの範囲外。 |
| 3 | **初期ロード = タグ定義だけ** | スクリプトはカスタム要素を登録するだけ。初期化コードもブートストラップも不要。 |
| 4 | **HTMLのセマンティクスを崩さない** | 式は `data-*` 属性とテキストノードに収まる — HTMLが拡張を許している場所だけを使う。DOM構造とセマンティクスはそのまま。 |
| 5 | **最新のECMAScript** | 最新のJS機能を積極的に採用。ES5へのトランスパイルはしない。未来を作ってるんだから。 |

この縛り、簡単そうに見えるでしょう？　そうでもないです。

HTMLのセマンティクスを崩さないためには、仕様のどこが拡張を許していて、どこが許していないかを深く理解していないと破綻する。すべてをカスタムタグで作るには、ライフサイクル・順序制御・コンポーネント間通信をCustom Elementsの仕組みの中で解決しないといけない。依存ライブラリゼロということは、すべてのアルゴリズムを自分で書くということ。そしてそのすべてが、「ブラウザ組み込みかも」と思えるクオリティでなければならない。

---

## 設計の核心

既存のすべてのフレームワークでは、**コンポーネント**がUIと状態の出会う場所になっている。状態ストアを外部に切り出しても、コンポーネント内に状態を引き込むグルーコードを書くことになる。UIと状態は常にJavaScriptの中で結合する。

wcstack は、文字通り別の **パス** を選んだ。

UIと状態を結びつけている**唯一の契約（コントラクト）**は**パス文字列**です。 — `user.name`、`cart.items.*.subtotal`、そして `state: user` のようなマウントポイント。フックもインポートも結合のためのコードもありません。コンポーネントのJavaScriptには状態を参照するコードが一切含まれていません。HTMLだけが、すべてのデータ依存関係を宣言的に記述します。

```
State  ← "user.name" →    UI          パスが2つのレイヤーを結ぶ
Host   ← "state: user" →  Component   マウントがコンポーネントを 1 本のツリーに接ぎ木する
Loop   ← "items.*" →      Template    ワイルドカードがインデックスを抽象化する
```

つまり、UIを作り直しても状態に触れなくていい。状態をリファクタリングしてもDOMに触れなくていい。HTMLを読めばすべてが分かる。REST APIのURLと同じ発想 — シンプルな文字列契約、共有コードなし。

---

## AI開発

AIコーディングエージェント（Claude Code、Codex、Cursor、Copilot など）で開発するなら、まず **[AGENTS.md](./AGENTS.md)** を読ませてください。このリポジトリのベンダー中立な入口で、2つの方向を両方カバーしています。

- **wcstack を使ってアプリを作る** — [wcstack-app スキル](https://github.com/wcstack/wcstack-skill)に `data-wcs` バインディング構文の完全なリファレンスとタグカタログがあります。生成した HTML は `npx @wcstack/lint --errors-only` が exit code `0` になるまで検証・修正のループを回してください。
- **wcstack 本体を改修する** — パッケージ構成とコマンド、生成ファイルの取り扱い、気軽に変えてはいけないプロトコルをまとめてあります。

Claude Code は [CLAUDE.md](./CLAUDE.md)（より詳細なツール別ガイド）を自動で読み込みます。それ以外のエージェントには、AGENTS.md から読み始めるよう指示してください。

---

## パッケージ

51個の独立したランタイムパッケージ + 1つのツール拡張パッケージ。ランタイム依存ゼロ（SSR用の `@wcstack/happy-dom`（happy-dom の fork）と acorn を除く）。ビルド不要。

### もしHTMLにリアクティブなデータバインディングがあったら？

[`@wcstack/state`](packages/state/) — 状態をインラインで宣言し、属性でDOMにバインドする。

```html
<wcs-state>
  <script type="module">
    export default {
      taxRate: 0.1,
      cart: {
        items: [
          { name: "ウィジェット", price: 500, quantity: 2 },
          { name: "ガジェット", price: 1200, quantity: 1 }
        ]
      },
      removeItem(event, index) {
        this["cart.items"] = this["cart.items"].toSpliced(index, 1);
      },
      get "cart.items.*.subtotal"() {
        return this["cart.items.*.price"] * this["cart.items.*.quantity"];
      },
      get "cart.total"() {
        return this.$getAll("cart.items.*.subtotal", []).reduce((a, b) => a + b, 0);
      },
      get "cart.grandTotal"() {
        return this["cart.total"] * (1 + this.taxRate);
      }
    };
  </script>
</wcs-state>

<template data-wcs="for: cart.items">
  <div>
    {{ .name }} &times;
    <input type="number" data-wcs="value: .quantity">
    = <span data-wcs="textContent: .subtotal|locale"></span>
    <button data-wcs="onclick: removeItem">削除</button>
  </div>
</template>
<p>合計: <span data-wcs="textContent: cart.grandTotal|locale(ja-JP)"></span></p>
```

- **パスgetter** — `get "users.*.fullName"()` あらゆる深さの算出プロパティ
- **構造ディレクティブ** — `<template>` による `for`、`if` / `elseif` / `else`
- **46種類のフィルタ** — 比較、算術、文字列、日付、フォーマット
- **双方向バインディング** — `<input>`、`<select>`、`<textarea>` で自動
- **Mustache構文** — テキストノード内の `{{ path|filter }}`
- **Web Componentバインディング** — Shadow DOMとの双方向状態同期

[詳細ドキュメント &rarr;](packages/state/README.ja.md)

---

### もしルーティングがただのHTMLタグだったら？

[`@wcstack/router`](packages/router/) — アプリのナビゲーション構造をマークアップで定義する。

```html
<wcs-router>
  <template>
    <wcs-route path="/">
      <wcs-layout layout="main-layout">
        <nav slot="header">
          <wcs-link to="/">ホーム</wcs-link>
          <wcs-link to="/products">商品一覧</wcs-link>
        </nav>
        <wcs-route index>
          <wcs-head><title>ホーム</title></wcs-head>
          <app-home></app-home>
        </wcs-route>
        <wcs-route path="products">
          <wcs-route index>
            <product-list></product-list>
          </wcs-route>
          <wcs-route path=":id(int)">
            <product-detail data-bind="props"></product-detail>
          </wcs-route>
        </wcs-route>
      </wcs-layout>
    </wcs-route>
    <wcs-route fallback>
      <error-404></error-404>
    </wcs-route>
  </template>
</wcs-router>
<wcs-outlet></wcs-outlet>
```

- **ネストされたルート & レイアウト** — Light DOMで宣言的にUI構造を組み立て
- **型付きパラメータ** — `:id(int)`、`:slug(slug)`、`:date(isoDate)` で自動変換
- **自動バインディング** — `data-bind` でURLパラメータをコンポーネントに注入
- **Head管理** — `<wcs-head>` でルートごとに `<title>` と `<meta>` を切り替え
- **Navigation API** — モダンな標準APIベース、popstateフォールバック付き
- **ルートガード** — 非同期の判定関数でルートを保護

[詳細ドキュメント &rarr;](packages/router/README.ja.md)

---

### もし fetch がタグだったら？

[`@wcstack/fetch`](packages/fetch/) — 宣言的な HTTP 通信をヘッドレス Web Component として。

```html
<wcs-state>
  <script type="module">
    export default {
      users: [],
      loading: false,
      filterRole: "",
      get usersUrl() {
        const role = this.filterRole;
        return role ? "/api/users?role=" + role : "/api/users";
      },
    };
  </script>
</wcs-state>

<!-- URL が変わると自動的に再フェッチ -->
<wcs-fetch data-wcs="url: usersUrl; value: users; loading: loading"></wcs-fetch>

<template data-wcs="if: loading">
  <p>読み込み中...</p>
</template>
<template data-wcs="for: users">
  <div data-wcs="textContent: .name"></div>
</template>
```

- **CSBC アーキテクチャ** — Core / Shell / Binding Contract 分離
- **wc-bindable-protocol** — React、Vue、Svelte、Solid と薄いアダプタで連携
- **URL 監視** — バインドされた URL の変更で自動再フェッチ
- **trigger プロパティ** — 状態から宣言的に fetch 実行、DOM 参照不要
- **HTML リプレースモード** — htmx 的な `target` 属性でサーバーレンダリング断片を差し替え
- **ヘッドレス Core** — `FetchCore` は Node.js、Deno、Cloudflare Workers で動作

[詳細ドキュメント &rarr;](packages/fetch/README.ja.md)

---

### もしカスタム要素が勝手に読み込まれたら？

[`@wcstack/autoloader`](packages/autoloader/) — タグを書くだけで読み込まれる。登録コード不要。

```html
<script type="importmap">
  {
    "imports": {
      "@components/ui/": "./components/ui/",
      "@components/ui|lit/": "./components/ui-lit/"
    }
  }
</script>

<!-- ./components/ui/button.js から自動読み込み -->
<ui-button></ui-button>

<!-- Litローダーで ./components/ui-lit/card.js から自動読み込み -->
<ui-lit-card></ui-lit-card>
```

- **Import Mapベース** — 名前空間解決、コンポーネントごとの登録不要
- **即時 & 遅延読み込み** — 重要なコンポーネントを先に、残りはオンデマンドで
- **MutationObserver** — 動的に追加された要素も自動検知
- **プラガブルローダー** — Vanilla、Lit、カスタムローダーを混在可能
- **`is` 属性** — カスタマイズされた組み込み要素の `extends` 自動検出

[詳細ドキュメント &rarr;](packages/autoloader/README.ja.md)

---

### もしテンプレートがサーバーでレンダリングされたら？

[`@wcstack/server`](packages/server/) — 同じHTML、サーバーでレンダリング。特別な構文不要。

```javascript
import { renderToString } from "@wcstack/server";

const html = await renderToString(`
  <wcs-state enable-ssr>
    <script type="module">
      export default {
        items: [],
        async $connectedCallback() {
          const res = await fetch("/api/items");
          this.items = await res.json();
        }
      };
    </script>
  </wcs-state>
  <template data-wcs="for: items">
    <div data-wcs="textContent: items.*.name"></div>
  </template>
`, { url: "http://localhost:3000/" }); // リクエストの URL: 相対の fetch() はその origin で解決される
```

- **ドロップインSSR** — `<wcs-state>` に `enable-ssr` を追加して `renderToString()` を呼ぶだけ
- **自動ハイドレーション** — クライアントがサーバーの続きをシームレスに引き継ぎ、フリッカーなし
- **相対URL自動解決** — リクエストの `url`（か `baseUrl`）を渡すと `fetch("/api/...")` がサーバー上でも動作。どちらも無いと `Failed to parse URL` で失敗する
- **バージョン安全フォールバック** — 別の minor のクライアントはスナップショットを捨て、ページを自分で描く。クライアントには `<wcs-ssr version>` の版を配ること（古いクライアントは新しい版向けのマークアップで失敗し得る）
- **`<wcs-ssr>` ハイドレーションデータ** — 状態スナップショット、テンプレート、プロパティを1要素に集約

[詳細ドキュメント &rarr;](packages/server/README.ja.md)

[`@wcstack/server-lite`](packages/server-lite/) は、同じ HTML を DOM なしで描きます。速くて小さく、`<wcs-state>`、`<wcs-fetch>`、`<wcs-router>` のページに向きます。描けないページは、理由を言うエラーになります。5.2 から。

---

### 追加パッケージ

- [`@wcstack/websocket`](packages/websocket/) — `<wcs-ws>` でリアルタイム通信を宣言的に扱い、接続状態や受信データをバインド可能。
- [`@wcstack/upload`](packages/upload/) — ファイルアップロードを宣言的に記述し、進捗・状態管理をフレームワーク非依存で提供。
- [`@wcstack/storage`](packages/storage/) — `<wcs-storage>` で localStorage / sessionStorage と状態を宣言的に同期。
- [`@wcstack/cookie`](packages/cookie/) — `<wcs-cookie>` で cookie 1 つの値を state に渡し、サーバーや別のタブが入れ替えても追う（CSRF のトークンを要求のヘッダーに載せる用途など）。5.1 から。
- [`@wcstack/timer`](packages/timer/) — `<wcs-timer>` で時刻経過やポーリングを宣言的な状態変化として扱う。
- [`@wcstack/raf`](packages/raf/) — `<wcs-raf>` で requestAnimationFrame を宣言的に。フレーム tick・一級の `dt`・非表示タブの `suspended` 出力。
- [`@wcstack/geolocation`](packages/geolocation/) — `<wcs-geo>` で位置情報を宣言的に扱い、単発/継続取得、精度、ライブな権限状態を提供。
- [`@wcstack/debounce`](packages/debounce/) — `<wcs-debounce>` と `<wcs-throttle>` で値・シグナルのストリームをまとめる debounce/throttle を宣言的に。
- [`@wcstack/clipboard`](packages/clipboard/) — `<wcs-clipboard>` でクリップボードの読み書き、リッチな `ClipboardItem`、copy/cut/paste 監視、ライブな権限状態を宣言的に。
- [`@wcstack/broadcast`](packages/broadcast/) — `<wcs-broadcast>` で同一オリジンの BroadcastChannel による pub/sub をバインド可能な状態としてタブ間メッセージング。
- [`@wcstack/worker`](packages/worker/) — `<wcs-worker>` で重い処理をバックグラウンドスレッドに退避し、message/error/running 状態をバインド可能に。
- [`@wcstack/sse`](packages/sse/) — `<wcs-sse>` で Server-Sent Events（EventSource）による一方向ストリーミングを、message/接続状態をバインド可能な状態として、名前付きイベント対応で。
- [`@wcstack/intersection`](packages/intersection/) — `<wcs-intersect>` で遅延読み込み・無限スクロール・スクロールスパイを、可視状態をバインド可能な IntersectionObserver として。
- [`@wcstack/wakelock`](packages/wakelock/) — `<wcs-wakelock>` で Screen Wake Lock を宣言的に。バインドした boolean が true の間スクリーンを起こしたままにし、visibility 変化をまたいで再取得する。
- [`@wcstack/resize`](packages/resize/) — `<wcs-resize>` で要素サイズ・コンテナ幅の測定・サイズ依存ロジックを、バインド可能な状態として ResizeObserver で。
- [`@wcstack/scroll`](packages/scroll/) — `<wcs-scroll>` で要素やページのスクロール位置を state に渡し、コマンドで動かす。5.1 から。
- [`@wcstack/pointer-drag`](packages/pointer-drag/) — `<wcs-pointer-drag>` で、マウス・指・ペンが何をどれだけドラッグしたかをイベントで受け取る。ページの中のものを動かす、伸ばす、つなぐ操作に。5.1 から。
- [`@wcstack/speech`](packages/speech/) — `<wcs-speak>`（text-to-speech を command-token として）と `<wcs-listen>`（認識結果を event-token 状態として）で音声を宣言的に。
- [`@wcstack/permission`](packages/permission/) — `<wcs-permission>` で Permissions API を監視し、ライブな `granted`/`denied`/`prompt` 状態を公開。読み取り専用ウォッチャー（コマンドなし）で、`<wcs-geo>` などの機能ノードと組み合わせる。
- [`@wcstack/network`](packages/network/) — `<wcs-network>` で Network Information を監視し、アダプティブ読み込み向けにライブな `effectiveType`/`downlink`/`rtt`/`saveData` 状態を公開。読み取り専用ウォッチャー（コマンド・属性なし）で、非対応（Firefox/Safari）がエッジケースではなく常態。
- [`@wcstack/media-query`](packages/media-query/) — `<wcs-media-query query="...">` で `matchMedia` を監視し、`prefers-color-scheme` / `prefers-reduced-motion` / ビューポート幅の真偽をライブな `matched`/`media`/`supported` 状態として公開。読み取り専用ウォッチャー（コマンドなし）。`query` 変更で再購読し、出力名は `Element.prototype.matches()` を潰さないよう `matched`。
- [`@wcstack/screen-orientation`](packages/screen-orientation/) — `<wcs-screen-orientation>` で画面の向きを監視し `lock`/`unlock` コマンドを提供、`type`/`angle`/`portrait`/`landscape` を公開。監視は同期のため `_gen` ガード不要、`lock()` は非同期のため必要（監視とは独立）。
- [`@wcstack/fullscreen`](packages/fullscreen/) — `<wcs-fullscreen target="...">` で Fullscreen API を宣言的に。`<wcs-intersect>` の target 解決パターンを再利用し、`active` は解決した target が document の `fullscreenElement` かを追跡。
- [`@wcstack/picture-in-picture`](packages/picture-in-picture/) — `<wcs-pip target="...">`（target は `<video>` 要素）で Picture-in-Picture を宣言的に。`<wcs-fullscreen>` と同じ target 解決パターン。
- [`@wcstack/pointer-lock`](packages/pointer-lock/) — `<wcs-pointer-lock target="...">` でゲームや canvas UI 向けの Pointer Lock を。`movementX`/`movementY` は v1 では意図的に対象外（必要なら後日 `@wcstack/debounce`/`@wcstack/throttle` と組み合わせ）。
- [`@wcstack/share`](packages/share/) — `<wcs-share>` で Web Share API を宣言的に。`share(data)` コマンド、`value`/`loading`/`error`/`cancelled` 状態。`cancelled`（ユーザーが共有シートを閉じた）は `error`（真の失敗）と区別。
- [`@wcstack/eyedropper`](packages/eyedropper/) — `<wcs-eyedropper>` で EyeDropper API（デスクトップのカラーピッカー）を。`open()`/`abort()` コマンド、`value` は `{ sRGBHex }`。`<wcs-share>` と同じ `value`/`loading`/`error`/`cancelled` の形。
- [`@wcstack/contacts`](packages/contacts/) — `<wcs-contacts>` で Contact Picker API を。`select(properties, options)` コマンド（Android Chrome のみ — それ以外は非対応が既定）。`value` は `multiple: false` でも常に配列。
- [`@wcstack/credential`](packages/credential/) — `<wcs-credential>` で Credential Management（パスワード/フェデレーションのみ — WebAuthn は明確に対象外）を。`get(options)`/`store(credential)` コマンドが1つの `_gen` を共有（文書化済みの並行性制限）。
- [`@wcstack/idle`](packages/idle/) — `<wcs-idle>` で Idle Detection を。ジェスチャ必須の `requestPermission()` + `start`/`stop`、`userState`/`screenState`/`active` を公開。権限状態は重複させず `<wcs-permission name="idle-detection">` と組み合わせる。接続時に自動開始しない。
- [`@wcstack/tilt`](packages/tilt/) — `<wcs-tilt>` で Device Orientation を。iOS のジェスチャ必須 `requestPermission()`（ゲートの無い環境では即 `"granted"`）を吸収し、どこでも同じフローで書ける。`permissionState` はローカルで追跡する3値語彙（対応する Permissions API エントリが存在しない）。4.25 から、`heading` 出力（北からの時計回りの度数）と `supported`。
- [`@wcstack/accelerometer`](packages/accelerometer/) / [`@wcstack/gyroscope`](packages/gyroscope/) / [`@wcstack/magnetometer`](packages/magnetometer/) / [`@wcstack/ambient-light-sensor`](packages/ambient-light-sensor/) — Generic Sensor API ファミリ。`<wcs-accelerometer>`/`<wcs-gyroscope>`/`<wcs-magnetometer>` は `x`/`y`/`z` を、`<wcs-ambient-light-sensor>` は単一の `illuminance` スカラーを公開（ブラウザ対応が最も弱く、フィンガープリンティング対策で無効化しているブラウザもある）。4つとも権限状態を重複させず `<wcs-permission name="...">` と組み合わせ、ガード付きセンサーコンストラクタ呼び出し以外に `_gen` ガードは不要（同期的な start/stop）。4.25 から、`<wcs-accelerometer>` と `<wcs-gyroscope>` はセンサーのクラスが無いブラウザ（iPhone の Safari）で `devicemotion` を読み（iOS の質問のための `requestPermission` コマンド付き）、4つとも `supported` を持つ。
- [`@wcstack/notification`](packages/notification/) — `<wcs-notify>` でデスクトップ通知を宣言的に。command-token（`notify`）で表示し、event-token（`clicked`）でクリックを受け取る — 双方向を1タグで。権限は自己完結、モバイル向けに Service Worker フォールバック。
- [`@wcstack/defined`](packages/defined/) — `<wcs-defined>` でカスタム要素の準備完了を。タグ集合の `whenDefined()` を監視し `defined`/`pending`/`missing`/`count`/`total` 状態を公開、タイムアウトによる読み込み失敗検知付き。autoloader の相棒で、CSS `:defined` にできないことを実現。
- [`@wcstack/camera`](packages/camera/) — `<wcs-camera>`（getUserMedia + 組み込みプレビュー）と `<wcs-recorder>`（MediaRecorder）でカメラ撮影・録画を宣言的に。ライブな `MediaStream` は command-token 引数で要素へ直接バインドし、**シリアライズ可能な状態には決して格納しない** — 派生値（権限、録画フラグ、録画した `Blob`/URL）だけが状態を流れる。
- [`@wcstack/audio`](packages/audio/) — `<wcs-audio>` と 10 個のノードタグで、Web Audio のグラフをマークアップとして書く。入れ子が信号チェーン、`out=`/`param=` の id 参照がそれ以外の結線、`<wcs-voice poly="N">` でポリフォニー。プロトコル境界を越えるのは素の descriptor であり、ライブな `AudioNode` ハンドルは Core の外に出ない。
- [`@wcstack/midi`](packages/midi/) — `<wcs-midi>` で Web MIDI を宣言的に。入力と出力を 1 つのタグで扱い、メッセージは `type`/`note`/`velocity`/`channel` にデコード（velocity 0 の note-on は `noteoff` に正規化）、ポートの状態もライブに公開。`input` を省略すると全入力ポートを購読する。
- [`@wcstack/view-transition`](packages/view-transition/) — `<wcs-view-transition>` で View Transition を宣言的に調停する。ルータのルート差し替えと state のリスト／分岐更新をアニメーションさせ、同一 microtask の変更を 1 つの遷移へ合流させ、衝突を `latest`/`queue`/`exhaust` で裁く。DOM 変更はアニメーションの成否に関わらずちょうど 1 回適用される。担当は退場と移動 — フレームワークが消した DOM に CSS だけでは届かない 2 つ。タグが無いページのタイミングは一切変わらない。
- [`@wcstack/turbo`](packages/turbo/) — `<wcs-state>` のあるページを Turbo（Rails）と一緒に使うためのスクリプト 1 つ。「戻る」で入力が残り、Stream と Frame の中身が束縛され、morph の後も画面と状態が揃う。5.2 から。
- [`@wcstack/sync`](packages/sync/) — `<wcs-state>` の一部を、あなたのサーバーを通して、同じ部屋にいる全員で共有する。接続と、だれが入ってよいかの確認を持ち、読み書きはあなたの関数を呼ぶ。実験的。5.5（未リリース）から。
- [`@wcstack/signals`](packages/signals/) — シグナルベースのきめ細かいリアクティブ**コア**（`@wcstack/state` の JS ファースト版）。`signal`/`computed`/`effect`、非同期の `resource`/`streamResource`、keyed な `For`/`Index`、同じ wc-bindable IO ノードをシグナル経由で駆動する `bindNode` アダプタ。TC39-Signals 準拠、依存ゼロ。
- [`@wcstack/devtools`](packages/devtools/) — `<wcs-devtools>` によるページ内 DevTools オーバーレイ。state ツリーの検査（通常のリアクティブパイプラインを通るインライン編集付き）、各パスがどの DOM ノードに配線されているかの表示、write / 更新バッチ / command・event トークン発火のライブタイムライン — 購読者ゼロの「空撃ち」警告付き。`<script>` 一行、DevTools Hook Protocol で接続、依存ゼロ。
- [`@wcstack/lint`](packages/lint/) — 静的契約検査 CLI（`npx @wcstack/lint`・コマンド名 `wcs-validate`）。HTML の `data-wcs` バインディングと `wcstack.manifest.json` sidecar を、VS Code 拡張と同一の validator core でヘッドレスに検査 — IDE と CI で diagnostic code / range が完全一致し、安定した exit code 契約で生成→検証→修正ループに組み込める。依存ゼロ。
- [`@wcstack/typescript`](packages/typescript/) — アプリ向け TypeScript ツール。`wcs-schema` が型付き state ファイルをコンパイルして検証器が消費する sidecar `stateSchema` を書き出し、`data-wcs` パスを CI でも全エディタでも本当の型で検査できるようにする（typo は error に、偽警告は消える）。`wcs-schema check` は manifest が型から乖離すると CI を落とし、`wcs-tsc` は HTML 内のインライン `<script type="module">` state を同じコンパイラで型検査する。`typescript` は peer dependency・ランタイム依存ゼロ。TypeScript の話全体は [docs/typescript.ja.md](docs/typescript.ja.md)。
- [`@wcstack/testing`](packages/testing/) — ヘッドレステストヘルパー。`mount(html)` が要素を登録し、ページ断片を happy-dom 上に挿入して全要素と全バインドを待つ（`@wcstack/server` の `waitForReady` 経由で router のルートも）。`state().read/write`・`settle()`・`fire()` でユーザーやハンドラと同じ経路から動かす。README のレシピを 1 import にしたもの — 便利であって必須ではない。
- [`wcstack-intellisense`](packages/vscode-wcs/) — `<wcs-state>` インラインスクリプト向けの VS Code 言語サポート拡張。

---

## Quick Start

```html
<!DOCTYPE html>
<html>
<head>
  <script type="module" src="https://esm.run/@wcstack/state/auto"></script>
</head>
<body>

<wcs-state>
  <script type="module">
    export default {
      count: 0,
      countUp() { this.count++; }
    };
  </script>
</wcs-state>

<p>Count: {{ count }}</p>
<button data-wcs="onclick: countUp">+1</button>

</body>
</html>
```

`<script>` タグ1つ。カスタム要素1つ。あとはHTML。以上。

> Content-Security-Policy を敷いている場合: 上記の内包 `<script type="module">` は `blob:` URL 経由で評価されるため、state を読み込む `<script>` にページの nonce を付けるか、`script-src blob:` が必要です。state を `src="./state.js"` に切り出せば追加ディレクティブは不要になります。機能別のディレクティブ表は [docs/csp.ja.md](docs/csp.ja.md)。

本番ではバージョンを固定して `integrity` を付けてください。`dist/auto.min.js` は import ゼロの自己完結バンドルなので、**ハッシュ 1 個で実行される wcstack のコード全体をカバーできます** — 「integrity はエントリしか守らず import 先は対象外」という ESM の通例が当てはまりません:

```html
<script type="module"
        src="https://cdn.jsdelivr.net/npm/@wcstack/state@5.4.0/dist/auto.min.js"
        integrity="sha384-..."></script>
```

全パッケージのダイジェストは各 GitHub Release の本文（と添付の `sri.json`）に載ります。CDN から取得したものではなく、公開する tree から算出しています。詳細と「意図的にカバーしない範囲」は [docs/sri.ja.md](docs/sri.ja.md)。

複数パッケージを使うページには **`wcstack` エントリバンドル**があります。SPA コア（state / router / fetch / storage / autoloader）を自己完結の 1 タグに束ねたもので、1 リクエスト・ハッシュ 1 個がコア全体をカバーします（4.0 時点で 218 KB min / 70 KB gzip）。少なくて済むページでは従来どおり個別パッケージが既定です。jsDelivr の `/combine/` で自分で連結してはいけません（minify 済み ESM は連結に耐えません — [docs/sri.ja.md §3.1](docs/sri.ja.md)）:

```html
<script type="module"
        src="https://cdn.jsdelivr.net/npm/wcstack@5.4.0/dist/auto.min.js"
        integrity="sha384-..."></script>
```

ページをテストするには？ 素の DOM なので、happy-dom 上にマウントしてバインドを待ち、assert するだけです: [ページをテストする](packages/state/README.ja.md#ページをテストする)。

---

## コンポーネント状態で CSS を切り替える — `:state()`

全 I/O ノードは boolean の出力状態（`loading` / `connected` / `error` / `granted` など）を [CustomStateSet](https://developer.mozilla.org/ja/docs/Web/API/CustomStateSet) に反映します。JavaScript を書かずに、CSS だけでコンポーネントの状態に反応できます:

```css
wcs-fetch:state(loading) ~ .spinner    { display: block; }
form:has(wcs-fetch:state(error)) .msg  { display: block; }
wcs-ws:state(connected) ~ .indicator   { color: limegreen; }
wcs-permission:state(denied) ~ .help   { display: block; }
```

各パッケージの README に反映される状態の一覧があります。対応ブラウザは Chrome/Edge 125+・Safari 17.4+・Firefox 126+。非対応ブラウザではスタイルが当たらないだけで、コンポーネントの機能は完全に動作します。SSR 出力には状態がシリアライズされません（初期描画のスタイリングには `wcs-x:not(:defined)` を併用してください）。

デバッグ時はタグに `debug-states` 属性を付けると、状態が `data-wcs-state-*` 属性としてミラーされ、DevTools の Elements パネルでリアルタイムに観測できます（`debugStates` プロパティでも読めます）。本番の CSS はこの属性ではなく `:state()` に書いてください。

---

## React / Vue / Svelte / Solid のアプリから使う

すべての I/O ノードは [wc-bindable-protocol](https://github.com/wc-bindable-protocol/wc-bindable-protocol) を実装しているので、薄いアダプター（`@wc-bindable/react` / `/vue` / `/svelte` / `/solid` ほか）を挟むだけで、要素の出力をフレームワークの状態へ配線できます。要素ごとの糊コードは不要です。そのために必要な規則は 3 つです。

**1. `@wc-bindable` 0.9 以降を使うか、render より前に定義を読み込む。** 0.9 からのアダプターは遅れた定義を待ち（既定の `syncOn: "define"`）、定義が届いた時点でバインドします。0.8 までのアダプターは mount 時に一度だけ `isWcBindable(el)` を判定し、再試行しません。後から upgrade された要素は、エラーも出さずに永久に無反応のままになります。どの版でも確実なのはアプリのエントリでの静的 import です。

```ts
import "@wcstack/websocket/auto";   // main.tsx / main.js — アプリの描画より前に
```

0.8 のアダプターで、autoloader・CDN タグ・code-split などで定義が遅れるのが避けられない場合は、`customElements.whenDefined("wcs-ws")` を待ってから mount してください。`connectedCallbackPromise` は接続を待つもので、定義の待機には使えません。

**2. object を渡す input はプロパティとして渡す。** DOM 属性は文字列しか持てず、要素が未 upgrade だと属性側へフォールバックするフレームワークがあるため、payload が文字列化されます。Vue の `.prop`、Solid の `prop:`、Lit の `.prop=`、または ref 経由の代入を使ってください。

**3. reactive な Proxy は raw にしてから渡す。** Vue の `reactive`、Svelte の `$state`、Qwik の `useStore` は plain object を Proxy で包みます。Proxy は structured clone を越えられないため、`<wcs-worker>` や `<wcs-broadcast>` は送信の代わりに `DataCloneError` を報告します（4.6 から `[wcs/post-uncloneable]` で警告もします）。深い素の写しを渡してください。Svelte では `$state.snapshot()`、Vue と Qwik では `JSON.parse(JSON.stringify(value))` です — Vue の `toRaw()` は 1 段しか剥がさず、リアクティブな一覧の行はまだ Proxy です（[フレームワーク統合 §3](docs/framework-adapter-integration.ja.md#3-reactive-store-の値は-raw-で渡す)）。

`<wcs-camera>` の `MediaStream` のような live handle は、意図的に snapshot state に載せていません。ref で要素を掴んでイベントから受け取ってください。なお Angular のテンプレートと JSX はコロンを含むイベント名を束縛できないため、`addEventListener`（または `Renderer2.listen`）が可搬な経路になります。

詳細な手順・フレームワーク別のコード・判断の根拠は [docs/framework-adapter-integration.ja.md](docs/framework-adapter-integration.ja.md) にあります。動くデモは [examples/websocket-chat](examples/websocket-chat/)（React 19 と Vue 3 が、vanilla / state / signals と同じサーバーに繋ぎます）。

---

## プロジェクト構成

```
wcstack/
├── packages/
│   ├── state/         # @wcstack/state
│   ├── router/        # @wcstack/router
│   ├── fetch/         # @wcstack/fetch
│   ├── autoloader/    # @wcstack/autoloader
│   ├── server/        # @wcstack/server
│   ├── server-lite/   # @wcstack/server-lite
│   ├── storage/       # @wcstack/storage
│   ├── cookie/        # @wcstack/cookie
│   ├── timer/         # @wcstack/timer
│   ├── raf/           # @wcstack/raf
│   ├── geolocation/   # @wcstack/geolocation
│   ├── websocket/     # @wcstack/websocket
│   ├── upload/        # @wcstack/upload
│   ├── debounce/      # @wcstack/debounce
│   ├── clipboard/     # @wcstack/clipboard
│   ├── broadcast/     # @wcstack/broadcast
│   ├── worker/        # @wcstack/worker
│   ├── sse/           # @wcstack/sse
│   ├── intersection/  # @wcstack/intersection
│   ├── wakelock/      # @wcstack/wakelock
│   ├── resize/        # @wcstack/resize
│   ├── scroll/        # @wcstack/scroll
│   ├── pointer-drag/  # @wcstack/pointer-drag
│   ├── speech/        # @wcstack/speech
│   ├── permission/    # @wcstack/permission
│   ├── network/       # @wcstack/network
│   ├── media-query/   # @wcstack/media-query
│   ├── screen-orientation/     # @wcstack/screen-orientation
│   ├── fullscreen/             # @wcstack/fullscreen
│   ├── picture-in-picture/     # @wcstack/picture-in-picture
│   ├── pointer-lock/           # @wcstack/pointer-lock
│   ├── share/                  # @wcstack/share
│   ├── eyedropper/             # @wcstack/eyedropper
│   ├── contacts/               # @wcstack/contacts
│   ├── credential/             # @wcstack/credential
│   ├── idle/                   # @wcstack/idle
│   ├── tilt/                   # @wcstack/tilt
│   ├── accelerometer/          # @wcstack/accelerometer
│   ├── gyroscope/              # @wcstack/gyroscope
│   ├── magnetometer/           # @wcstack/magnetometer
│   ├── ambient-light-sensor/   # @wcstack/ambient-light-sensor
│   ├── notification/  # @wcstack/notification
│   ├── defined/       # @wcstack/defined
│   ├── camera/        # @wcstack/camera
│   ├── audio/         # @wcstack/audio
│   ├── midi/          # @wcstack/midi
│   ├── view-transition/  # @wcstack/view-transition
│   ├── turbo/         # @wcstack/turbo
│   ├── sync/          # @wcstack/sync
│   ├── signals/       # @wcstack/signals
│   ├── devtools/      # @wcstack/devtools
│   ├── lint/          # @wcstack/lint
│   ├── typescript/    # @wcstack/typescript
│   ├── testing/       # @wcstack/testing
│   ├── wcstack/       # wcstack（エントリパッケージ: wcstack/auto の SPA コアバンドル）
│   └── vscode-wcs/    # wcstack-intellisense (VS Code拡張)
```

各パッケージは独立してビルド・テスト・公開されます。

`examples/` 配下のデモは、このリポジトリに残っている package に対応します。旧 AI/Auth0 デモは `@csbc-dev/ai-agent` と `@csbc-dev/auth0` へ移動したため、このリポジトリには含めていません。従来の npm package である `@wcstack/ai` と `@wcstack/auth0` は deprecated 扱いです。

## 開発

各パッケージのディレクトリ内で実行します（例: `packages/state/`）:

```bash
npm run build            # dist削除、TypeScriptコンパイル、Rollupバンドル
npm test                 # テスト実行 (Vitest)
npm run test:coverage    # カバレッジ（statements/functions/lines は100%、branches は97%以上）
npm run lint             # ESLint
```

## バージョニングと破壊的変更

公開パッケージは全て同一バージョンで、リリースは一斉に行います（変更の有無に関わらず全パッケージが揃って上がります）。

**semver の対象** — 以下を非互換に変えるときはメジャーリリースです:

- `data-wcs` バインディング構文と、ドキュメントに記載されたその意味論（パス・フィルタ・構造ディレクティブ・spread）
- 各パッケージのドキュメント化された要素サーフェス: タグ名・属性・`static wcBindable` 宣言（`properties` / `event` / `getter`）
- 相互運用プロトコル: wc-bindable / command-token / event-token / transition-runner / binder / ssr-snapshot
- ツールの契約: manifest スキーマ（`schemaVersion`）、`wcs-schema` / `wcs-tsc` CLI、`@wcstack/testing` API。devtools hook protocol は自身の `version` フィールドを持ち、非可換な変更はそれを上げてメジャーに同乗します

**対象外** — minor / patch で変わり得ます:

- 内部モジュール構成と、パッケージのエントリポイントから再エクスポートされていないもの
- コンソールメッセージの文言・性能特性
- ドキュメントで experimental / 予約と明示されているもの

**deprecation の運用**: 可能な限り、削除の前に最低 1 つの minor リリースで予告します（移行先を指す lint ルールおよび/または実行時の告知）— v1.x は `wcs/named-state-deprecated` で名前付き State を予告し、v2.0 が `name=` / `@name` を削除しました。

Hono・Django・Rails・Laravel で使うなら [docs/server-frameworks.ja.md](./docs/server-frameworks.ja.md)。サーバーが描くページに wcstack を足す手順を、サーバーごとに動く例つきで説明しています。

React から来た人へ: [docs/coming-from-react.ja.md](./docs/coming-from-react.ja.md) —— どの構文がどこへ行くか、どの習慣が噛みつくか。

リリース履歴: [CHANGELOG.md](./CHANGELOG.md)（英語）。4.x の中での更新 —— 各リリースで動いているページに何が変わるか、どの回避策が要らなくなったか: [docs/upgrading-4x.ja.md](./docs/upgrading-4x.ja.md)。4.x からの移行: [docs/migration-v5.ja.md](./docs/migration-v5.ja.md)。3.x からの移行: [docs/migration-v4.ja.md](./docs/migration-v4.ja.md)。2.x からの移行: [docs/migration-v3.ja.md](./docs/migration-v3.ja.md)。1.x からの移行: [docs/migration-v2.ja.md](./docs/migration-v2.ja.md)。

## License

MIT
