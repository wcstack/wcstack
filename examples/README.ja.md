# wcstack examples

パッケージ横断のデモアプリ集: どのデモも **2 つ以上の wcstack パッケージの複合**
（または SSR・フレームワーク相互運用といったリポジトリレベルの関心事）を示します。
単一パッケージにフォーカスしたデモは、各パッケージ自身の `examples/` にあります:

- `packages/fetch/examples/` — `pagination`（5 スタック比較）, `users-crud`, `infinite-scroll`
- `packages/speech/examples/` — `speech-echo`, `speak-highlight`
- `packages/defined/examples/` — `defined-loader`
- `packages/midi/examples/` — `midi-fader`
- `packages/state/examples/` — バインディングの基礎

すべてのデモはビルドレスで、パッケージを CDN から直接ロードします
（`https://esm.run/@wcstack/<pkg>/auto` の 1 行。signals デモは単一の
`@wcstack/signals/dom` エントリを import）。例外は `websocket-chat` の
React / Vue variant と継ぎ目アプリ `fw-inventory`（Vite 使用）、それに継ぎ目アプリ
`prod-booking`（わざと jsDelivr のファイルを版と `integrity` で固定し、npm から入れたものを自前で配信する）です。

**script の順序**: I/O ノード系パッケージを `@wcstack/state` より*先*に並べて
ください。module script は文書順で実行されるため、state がバインディングを
確立する時点で全カスタム要素の define が保証されます。これは体裁の問題では
ありません:

- **プロパティ / spread バインディング**は、未 define 要素に対しては
  `customElements.whenDefined` で保留され、クラスが揃った時点で*最新値*で
  再適用されます。取りこぼしはありません。
- **command-token の emit はリプレイされません**。購読も同じく保留されるため、
  state を先に読み込むと、CDN が遅い（あるいは片方だけ失敗した）ときに
  「UI は配線済みだが I/O 要素は未 define」という窓が開き、その間のクリックで
  撃った `$command.x.emit()` は購読者ゼロのまま黙って捨てられます。

state を最後に読み込めばこの窓は閉じます — 全要素が define されるまで UI には
何も配線されないからです。順序を制御できない場合（大きなページに断片を貼る、
`@wcstack/autoloader` 経由でタグが後から来る等）は、emit する UI 側を
[`@wcstack/defined`](../packages/defined/) でゲートしてください。
`<wcs-defined>` の `pending` を `disabled:` に束ねれば、購読が存在する前に
ボタンを押せなくなります。ハンドラ内で `customElements.whenDefined()` を
await するのは避けてください — あの Promise は「永久に register されない
タグ」に対して reject しないため、import 失敗時にハンドラが永久停止します
（[`state-tilt-maze/`](state-tilt-maze/) 参照）。

## デモ一覧

| デモ | 組み合わせ | 起動 | URL |
|------|-----------|------|-----|
| [`websocket-chat/`](websocket-chat/) | websocket × 5 スタック (vanilla / state / signals / React / Vue) | [README](websocket-chat/README.ja.md) 参照 | :3300–:3302, :3304–:3305 |
| [`router-spa/`](router-spa/) | router + fetch + state（SPA カタログ: URL ⇄ state ブリッジ） | `node examples/router-spa/server.js` | :3000 |
| [`router-i18n/`](router-i18n/) | router + state（i18n: ロケールは basename、辞書は ES モジュール） | `node examples/router-i18n/server.js` | :3000 |
| [`shared-list/`](shared-list/) | @wcstack/sync + state（`$remote`）: 何人かで同時に開く一覧。サインインと SQLite の表はアプリのもの | `cd examples/shared-list && npm install && node server.js` | :3000 |
| [`state-camera-record-upload/`](state-camera-record-upload/) | camera + permission + upload + state | 任意の静的サーバー（secure context 必須） | — |
| [`state-color-palette/`](state-color-palette/) | eyedropper + clipboard + storage + state | 任意の静的サーバー（EyeDropper は Chromium 限定） | — |
| [`state-cross-tab-todo/`](state-cross-tab-todo/) | storage + broadcast + state | `node examples/state-cross-tab-todo/server.js`（2 タブで開く） | :3000 |
| [`state-custom-states/`](state-custom-states/) | fetch + websocket + state（`:state()` ショーケース） | `node examples/state-custom-states/server.js`（[websocket-chat の shared インストール](websocket-chat/README.ja.md#セットアップ)が必要） | :3303 |
| [`state-devtools-playground/`](state-devtools-playground/) | devtools + state + timer（オーバーレイインスペクタのデモ） | 任意の静的サーバー | — |
| [`state-intersect-fetch/`](state-intersect-fetch/) | intersection + fetch + state（2 つの I/O ノードを state でつなぐ: event token で受け、command token で動かす） | `node examples/state-intersect-fetch/server.js` | :3000 |
| [`state-intersect-scroll/`](state-intersect-scroll/) | intersection + scroll + state（`$stream` の switchMap restart + 有界リトライ、`$watch` での feed の累積） | `node examples/state-intersect-scroll/server.js` | :3000 |
| [`state-notification-chat/`](state-notification-chat/) | notification + permission + state | 任意の静的サーバー | — |
| [`state-permission-banner/`](state-permission-banner/) | geolocation + permission + state | 任意の静的サーバー | — |
| [`state-pomodoro/`](state-pomodoro/) | timer + wakelock + notification + state | 任意の静的サーバー（secure context 必須） | — |
| [`state-search/`](state-search/) | fetch + debounce + state | `node examples/state-search/server.js` | :3000 |
| [`state-sse-dashboard/`](state-sse-dashboard/) | sse + state（`$stream`）+ network — 1 フィード・2 流儀 | `node examples/state-sse-dashboard/server.js` | :3000 |
| [`state-tilt-maze/`](state-tilt-maze/) | tilt + accelerometer + raf + wakelock + pointer-drag + defined + state（センサーゲーム） | 任意の静的サーバー（secure context 必須） | — |
| [`signals-live-search/`](signals-live-search/) | signals + fetch | `node examples/signals-live-search/server.js` | :3000 |
| [`signals-tilt-maze/`](signals-tilt-maze/) | signals × `state-tilt-maze` と同じ 5 つの I/O ノード（コア差し替え比較） | 任意の静的サーバー（secure context 必須） | — |
| [`ssr/`](ssr/) | @wcstack/server（SSR + ハイドレーション） | `cd examples/ssr && npm install && node server.js` | :3001 |
| [`server-frameworks/`](server-frameworks/) | サーバーが描くページに wcstack/auto（state + fetch）: 同じアプリを Hono・Django・Rails・Laravel（PHP・Go・Rust）で | [README](server-frameworks/README.ja.md) を参照 | :3000 / :8000 |
| [`synth-playground/`](synth-playground/) | 🎹 audio + midi + state（マークアップで書くモジュラーシンセ） | 任意の静的サーバー | — |

「任意の静的サーバー」のデモにはバックエンドが一切ありません —
`http://localhost` で配信できれば何でも動きます。例:

```bash
npx serve examples/state-permission-banner
```

## 継ぎ目アプリ

機能を見せるためではなく、欠陥を見つけるために書いた大きめのアプリ。初めての作者が公開文書だけから作り、引っかかりはすべて再現して分類した（[docs/seam-apps.ja.md](../docs/seam-apps.ja.md)）。どれもパッケージの間の継ぎ目を越え、`e2e/tests/` の spec が意図 — 中身がどこに描かれるか、再読み込みで何が残るか、2 回目、2 つ目のタブ、失敗するネットワーク — を確かめる。

| アプリ | 越える継ぎ目 | 起動 | URL |
|------|------|-----|-----|
| [`router-auth/`](router-auth/) | router のガード × state × `<wcs-storage>` × トークンの要る `<wcs-fetch>`（会員エリア: ログイン・守られたページ・セッション切れ・2 つのタブ） | `node examples/router-auth/server.js` | :3000 |
| [`router-admin/`](router-admin/) | `<wcs-layout>` × クエリ ⇄ state ⇄ fetch × サーバー検証のあるフォーム × `leaveConfirm` × `<wcs-view-transition>` × 2 言語（管理画面） | `node examples/router-admin/server.js` | :3000 |
| [`state-collab-board/`](state-collab-board/) | `<wcs-sse>` × 楽観的な `fetch` × `<wcs-network offline>` × 再接続と追いつき（共有ボード・2 つのブラウザ） | `node examples/state-collab-board/server.js` | :3000 |
| [`signals-shop/`](signals-shop/) | `@wcstack/signals` × router × `<wcs-fetch>` / `<wcs-storage>`（チュートリアルのショップをもう一方のリアクティブコアで） | `node examples/signals-shop/server.js` | :3000 |
| [`ssr-news/`](ssr-news/) | `@wcstack/server` × router × state × サーバーとハイドレーションでの `<wcs-fetch>` × SSR の下の `<wcs-link>` / `<wcs-head>` / `<wcs-layout>` × クライアントの版（サーバーで描くニュースサイト。JavaScript 無しでも読める） | `cd examples/ssr-news && npm install && node server.js` | :3000 |
| [`state-field-report/`](state-field-report/) | `<wcs-permission>` × 取得する要素 × `<wcs-camera>` → `<wcs-recorder>` → `<wcs-upload>` × ルートのノード × `<wcs-network offline>` × `<wcs-storage>` × `Permissions-Policy` / `<iframe>`（スマートフォンからの現場報告: クリップ・位置・口述のメモ・送信待ちの箱） | `node examples/state-field-report/server.js` | :3000 |
| [`fw-inventory/`](fw-inventory/) | I/O ノード × `@wc-bindable/react` / `vue` × React 19 の props × Vue のリアクティビティと structured clone × `key` と `<wcs-storage>` × 片方が React でもう片方が Vue の 2 つのタブ（店の在庫の道具: React の管理画面と Vue の倉庫のパネル。`@wcstack/state` は使わない。Vite のアプリ） | `cd examples/fw-inventory && npm install && npm run build && node server.js` | :3000 |
| [`prod-booking/`](prod-booking/) | 配信 × すべてのパッケージ: `integrity` × split の chunk、`installFeatures` × 2 つのエンジンのコピー、厳しい CSP と Trusted Types × import map・インラインのガード・コンポーネント、`<wcs-router>` × 再読み込み、`<wcs-autoloader>` × ほかのライブラリのタグ、開いたままのタブ × 次の版のファイル（`/booking/` の下の会議室の予約アプリ。6 つの配信の形と 2 つの版で、タブを開いたまま配備する） | `cd examples/prod-booking && npm install && node server.js` | :3000–:3005 |
| [`shift-desk/`](shift-desk/) | 時間 × すべての I/O ノード: `<wcs-timer>` × スリープと隠れたタブ、`<wcs-sse>` / `<wcs-ws>` × 閉じられずに途絶えた接続（`stale-after`）、ルートの `<wcs-ws>` × パラメータだけの移動、`<wcs-head>` × 何百回の移動、`<wcs-ws>` × bfcache、真夜中 × 今日の数、期限の切れるトークン × 送信待ちの箱（一つの勤務のあいだ開いたままのサポートデスクの担当者コンソール: キュー、チャット、SLA の残り時間、在席、壁の画面、2 つのタブ） | `cd examples/shift-desk && npm install && node server.js` | :3000 |
| [`family-ledger/`](family-ledger/) | 作者 × スキル: AI の作成スキルだけから書いたアプリで、1 巡目の継ぎ目を通る — ルートのガード × `<wcs-storage>`、クエリ ⇄ state ⇄ fetch、422 と 409 × フォーム、`<wcs-sse auto-reconnect>` × 開いている月、`<wcs-upload>` × Bearer トークン、`leaveConfirm`、`@wcstack/testing` × 自分のファイルにある state（二人で使う家計簿。日本語と円: 月・予算・領収書・2 つのブラウザの間のライブの更新） | `node examples/family-ledger/server.js` | :3000 |
| [`city-library/`](city-library/) | アクセシビリティ × 言語: router × 遷移の後のフォーカスと読み上げ、`<base>` の下のスキップリンク、クエリ付きのリンクの `aria-current`、`<wcs-view-transition>` × `$watch` × フォーカス、422 × `aria-invalid` と最初の誤った欄、`<dialog>` × フォーカス、`<wcs-sse>` × ライブリージョン、日付のフィルタ × タイムゾーン、言語ごとの basename × `leaveConfirm`、`dir="rtl"` × 双方向の文（キーボードとスクリーンリーダーの利用者のための、日本語・英語・アラビア語の市立図書館の利用者サイト: 蔵書目録、予約、ライブで知らせる予約の準備完了、東京時刻の開館時間） | `node examples/city-library/server.js` | :5520 |
| [`homeroom/`](homeroom/) | 版 × すべてのパッケージ: 4.2.0 で書いたアプリと、それを更新した同じアプリを並べる — 回避策 × 後の版の直し、`<wcs-upload-header>` × Bearer トークン、`<wcs-ws>` × 接続中に離れるルート、`<wcs-link to="/notices?">` × ページ送り、エラーの報告 × `reportError()`、開いたままのタブ × 配備、保存した値 × 両方の版（日本語のクラスの連絡帳: 区分のタブとページが URL にあるお知らせ、ライブで答える質問、先生の添付、欠席連絡。`v4.2.0/` と `public/` を一つのサーバーで） | `cd examples/homeroom && npm install && node server.js` | :5566 |
| [`music-room/`](music-room/) | audio × midi × state: `<wcs-midi>` → state → `<wcs-audio>`（イベントトークンからコマンドトークンへ）、URL のクエリ ⇄ state ⇄ audio の入力、構造の属性 × 束縛、I/O ノード × ルート、ブラウザの音のきまり × 最初の操作、`<wcs-timer>` × テンポ、アプリより古い保存した音、リミッター × パッチの音量（日本語の音楽室の練習キーボード: MIDI 鍵盤・画面・コンピューターのキーボードで弾く 8 声のシンセ、リンクになる音色、メトロノーム、16 ステップのシーケンサー、テイク） | `node examples/music-room/server.js` | :5610 |
| [`org-planner/`](org-planner/) | 木と図を直接さわる: `$recursion` × 1 回だけ書いた木（数・検索・ARIA の文字列・組織図の配置の `**` の getter）× 子ごとに自分を描く部品（自分のデータを持たない `bind-component`、入れ子の shadow root）、同じ案 × SVG の組織図（`<svg>` の中の `for:`、描く窓）、ドラッグ × pointer capture × `<wcs-raf>` × shadow root を降りる当たり判定、キーボード × WAI-ARIA の木（切り取りと貼り付け）、同じ id の木への差し替え × id で合わせる行、直接のリンク × router の最初の値の下の watch、元に戻す × パスで書く編集、差分と比較 × 同じ形の 2 本の木、409 × 競合のダイアログ（市役所の組織再編のプランナー、日本語: 木・組織図・差分・比較） | `node examples/org-planner/server.js` | :3000 |

## 共有サーバーコア

`shared/server.js` は上記デモが委譲する静的配信 + JSON API コアです —
各デモの `server.js` は自分のルート定義だけを持つ薄いファイルに保たれています。
デモを 1 つだけリポジトリ外へコピーする場合は `examples/shared/` も一緒に
コピーしてください。（例外は `websocket-chat/`: `ws` 依存が必要なため
`websocket-chat/shared/` に自己完結サーバーを持ち、シナリオ単位で持ち出せます。）

多くのデモサーバーはデフォルトでポート 3000 を使うため（`PORT=…` で変更可）、
同時起動は 1 つずつにするか、リポジトリ全体をモック API 付きで配信する e2e 静的
サーバー（`cd e2e && npm run serve` → `http://127.0.0.1:4173`）を使ってください。
