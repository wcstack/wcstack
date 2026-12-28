# DevTools Hook Protocol 設計 (devtools-hook-protocol)
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

- Status: **v1 実装完了（2026-07-14）** — UI 側は [devtools-tag-design.md](devtools-tag-design.md)。
  実装: ランタイム側 = packages/state/src/devtools/（bridge + 計装 5 点）、
  消費者側 = packages/devtools/src/protocol/。受け入れゲート §7 は全て通過
  （state 1747 tests / jsfb-verify 計装前後一致 / detach 残留ゼロテスト）。
  §9 G-R は実ブラウザ e2e（devtools-smoke.mjs）の編集ラウンドトリップで実証済み、
  G-P は素通しのまま実測問題なし（UI 側 rAF 合流で吸収）。
- 位置づけ: 「静的検査可能性の弱さを**実行時検査可能性**で補う」ための規範プロトコル。
  wc-bindable / command-token / event-token に続く第 4 のプロトコル文書であり、
  UI（`<wcs-devtools>`）とランタイム（state / 将来 signals）の唯一の接点。
- スコープ決定（2026-07-14 ユーザー決裁）:
  - A: Phase 1（フック実装 + オーバーレイ UI）まで進める
  - B: 提供形態はページ内オーバーレイ（ブラウザ拡張は Phase 3 判断保留）
  - C: v1 は **state + 配線（binding / token）** のみ。signals は namespace 予約に留める
- **English**: [devtools-hook-protocol.md](./devtools-hook-protocol.md)

## 0. 一言要約

ランタイム側は「**フックが繋がっていなければ分岐 1 個**」の計装点だけを持ち、
検査用の台帳・整形・UI はすべてフック消費者（devtools）側に置く。
接点は `globalThis.__WCSTACK_DEVTOOLS_HOOK__` ただ 1 つ。モジュール同一性に依存しない
（CDN で state のコピーが複数あっても、各コピーが独立した source として登録される）。

---

## 1. 設計原則（規範）

1. **detached zero-cost**: フック未接続時、各計装点のコストは「null チェック 1 回」を
   超えてはならない（MUST）。未接続時のアロケーション・文字列整形・クロージャ生成は禁止。
   先例: signals `dev.ts` の call-time 判定 + 早期 return。
2. **台帳はフック側**: ランタイムは列挙用の恒常台帳を持たない（イベント台帳リーク教訓:
   [state-append-clear-cost] の detach 不呼出で DOM 永久保持）。例外は §4.1 の
   state 要素 registry のみ（要素数個・disconnect で削除・上限が DOM に拘束される）。
3. **push + pull の二層**: 変化はイベント（push）で流し、接続時点の世界はスナップショット
   API（pull）で取る。遅延アタッチはこの二層で成立する範囲まで（§6）。
4. **プロトコルはモジュール境界を跨がない値のみ**: イベント payload はランタイム内部
   オブジェクト（IBindingInfo 等）への**生参照を含んでよい**（同一 realm・オーバーレイ前提。
   B 決定の直接の帰結）。ただし消費者は participant の内部を変異してはならない（MUST NOT）。
   将来ブラウザ拡張化する場合はシリアライズ層を devtools 側に足す（プロトコル不変更）。
5. **inspected と inspector の分離**: DevTools UI 自身も wcstack で動く（ドッグフーディング）
   が、自分自身を検査対象から外せること（§5 ignore 機構）。
6. **SSR 不活性**: `inSsr()` が真の環境では bridge は global を作らず、イベントも発しない。

## 2. グローバルとハンドシェイク

```ts
// 双方が create-if-missing で取得する（ロード順非依存）
interface IDevtoolsHookRegistry {
  readonly version: 2;                       // プロトコル版。additive change は版を上げない
  readonly sources: Map<string, IDevtoolsSource>;
  register(source: IDevtoolsSource): void;   // ランタイム → registry
  unregister(sourceId: string): void;
  addListener(l: IDevtoolsListener): () => void;  // devtools → registry。戻り値は解除
}

interface IDevtoolsListener {
  onSourceRegistered?(source: IDevtoolsSource): void;
  onEvent?(sourceId: string, event: DevtoolsEvent): void;
}
```

- global 名: `globalThis.__WCSTACK_DEVTOOLS_HOOK__`。
- 生成規則: 参照する側が `??=` で最小実装を置く。**registry 実装は双方に埋め込む**
  （state 側 bridge / devtools 側 client の両方が同一仕様の最小実装を持ち、先勝ち）。
  実装は 30 行程度に抑え、version 不一致時は console.warn の上で新しい方が勝たない
  （先勝ち固定。振る舞いを差し替えない）。
- ランタイム側の登録タイミング: state は `bootstrapState()` 内で 1 回 register。
  sourceId は `"state:" + ランダム UUID`（`getUUID` 流用）。同一ページに state の
  モジュールコピーが N 個あれば N source になる — これは正常系（§5）。
- **hot path の形**: bridge はモジュールローカルに `let sink: ((e) => void) | null` を
  持つ。listener が 0↔1+ に遷移したとき registry が各 source の `_setSink()` を呼んで
  差し替える。計装点は `sink !== null && sink(...)` のみ（原則 1 の実装形）。
  イベントオブジェクトの生成も `sink !== null` の内側で行う。

## 3. Source インターフェース（pull API）

```ts
interface IDevtoolsSource {
  readonly id: string;
  readonly kind: "state";        // v1。"signals" は予約（§8）
  readonly packageVersion: string;
  // --- pull ---
  getStateElements(): IStateElementSummary[];   // 接続時スナップショットの起点
  keys(rootNode: Node): string[];               // トップレベルキー列挙（状態ツリーの描画起点）
  // v2: マウント記録の列挙（D20 の可視化）。マーカー（#m<id>）ごとにマウント表と
  // 私有面（オーバーレイ専用アドレス空間に住むキー）を要約する。マウント無しは空配列。
  // 注: 2026-09-05 から @wcstack/devtools の State ペインが消費する（選択ツリーの
  // キー一覧の下の「Overlays」セクション — マウントの私有キー・getter はオーバーレイ
  // 空間に住み keys()/read() に現れないため、ここが唯一の可視面）。UI は optional
  // 扱いで呼ぶ: overlays() の無いランタイム（v2 より前の state）ではセクションごと
  // 非表示、空配列でも見出しを残さない。
  overlays(rootNode: Node): IMountOverlaySummary[];
  // v2 追補（additive・要件 D17 — 版は 2 のまま）: このツリーの鍵付き購読（$eq / $eqPath /
  // $eqIndex）を path ごとに 1 件の要約で返す。購読は依存グラフの動的な変化なので、イベントで
  // 流さずここで取る（§4.6。1 万行の描画を 1 万件のイベントにしない）。呼ばれた時点の数えで、
  // 台帳への参照は返さない。$eq 系が一度も評価されていなければ空配列。@wcstack/state 3.0 より
  // 前のランタイムには無いので optional 扱いで呼ぶ（@wcstack/devtools の State ペインは
  // 「Keyed selection」セクションごと出さない）。
  keyedSubscriptions(rootNode: Node): IKeyedSubscriptionSummary[];
  read(rootNode: Node, path: string, indexes?: number[]): unknown;
  write(rootNode: Node, path: string, value: unknown, indexes?: number[]): void;
  // v1 追補（additive）: ランタイム自身の正本パーサによる宣言レベルバインディングの
  // **集合**。ソース = live DOM の属性 + コメントアンカー（spread は live wcBindable
  // から展開・未定義要素は "spread" のまま）+ rootNode 配下のアンカーから到達可能な
  // fragment UUID の推移閉包（DOM 再スキャンでは原理的に見えない構造テンプレート
  // 内部。別 root や破棄済みビューの fragment は漏れ込まない）。宣言タプルで
  // dedupe 済み — レンダリング行クローンでエントリは増えない（インスタンス粒度は
  // binding 台帳の守備範囲）。既知の盲点: 構造テンプレート外のテキストバインディングは
  // binding start がアンカーを Text に差し替えるため活性化後は列挙に現れない
  //（早期アタッチなら binding 台帳が持つ・遅延アタッチではどちらにも無い — §6）。
  // 旧ランタイムには無い可能性があるため optional 扱いで呼ぶ。
  getDeclaredBindings(rootNode: Node): IDeclaredBindingInfo[];
  // --- 内部（registry 専用） ---
  _setSink(sink: ((e: DevtoolsEvent) => void) | null): void;
}

// v2: マウント記録 1 件の要約（overlays の要素・D20 の可視化）。
interface IMountOverlaySummary {
  readonly marker: string;        // D20 の予約セグメント（`#m<id>`）
  readonly componentTag: string;  // マウントされたコンポーネントのタグ名（小文字）
  readonly stateProp: string;
  // マウント表: 内側接頭辞（空 = ルートエントリ）→ 外側パス
  readonly mountTable: readonly { readonly inner: string; readonly outer: string }[];
  readonly delta: number;         // `$n` 補正の Δ（ルート接頭辞のワイルドカード数）
  readonly privateKeys: readonly string[]; // 私有キー（オーバーレイ空間に住む own data key）
  // 公開 accessor 機能で追加。旧 v2 runtime も読む場合は summary.exports ?? [] を使う。
  readonly exports: readonly string[];    // マウントのインスタンス階数で公開する accessor パス（例: users.*.display）
  readonly getterKeys: readonly string[];  // マーカーパスに載る getter のキー
}

// v2 追補: 1 つの path の鍵付き購読の要約（keyedSubscriptions の要素 — D17）。
interface IKeyedSubscriptionSummary {
  readonly path: string;       // $eq / $eqPath / $eqIndex の第 1 引数（選択を持つパス）
  readonly tracked: boolean;   // path が getter かその下にあり、追跡付きの読みに落ちた:
                               // path が変わるたびに、それを読む getter がすべて再評価される
  readonly rows: number;       // 行ごとの購読の数（$eq / $eqPath、$eqIndex の外側の段、行の外の getter）
  readonly keys: number;       // それらの購読が使っている鍵の数
  readonly lists: number;      // $eqIndex の最内段が置くリスト単位の監視の数（行ごとの購読を持たない）
  readonly lastValue: unknown; // path の最後に見た値（登録時か書き込み時）。見ていなければ undefined。生値（原則 4）
}

interface IStateElementSummary {
  readonly rootNode: Node;
  readonly element: Element;          // <wcs-state> 生参照（原則 4）
  readonly paths: {
    list: ReadonlySet<string>; element: ReadonlySet<string>;
    getter: ReadonlySet<string>; setter: ReadonlySet<string>;
  };
  readonly commandTokenNames: ReadonlySet<string>;
  readonly eventTokenNames: ReadonlySet<string>;
  readonly staticDependency: ReadonlyMap<string, readonly string[]>;
  readonly dynamicDependency: ReadonlyMap<string, readonly string[]>;
  // v1 追補（additive）: `$watch` の宣言パス集合（宣言なしは null）—
  // 配線カバレッジの「宣言面」。旧ランタイムにはフィールド自体が無い可能性がある。
  readonly watchPaths: ReadonlySet<string> | null;
  // v1 追補（additive）: `$listKeys` 宣言のリストパス集合（宣言なしは null）—
  // ワイルドカード行 watch のリスト書き込み前提判定に paths.list と対で使う。
  readonly keyedListPaths: ReadonlySet<string> | null;
}

// v1 追補: 宣言レベルのバインディング 1 件（getDeclaredBindings の要素）。
// 正本パーサの結果がそのまま流れる — filters はランタイム IFilterInfo の
// 構造的サブセット { filterName, args, literals? } として読める。
interface IDeclaredBindingInfo {
  readonly node: Node | null;   // origin "fragment" は live DOM にノードを持たないため null
  readonly propName: string;
  readonly statePathName: string;
  readonly bindingType: string;
  // `literals` は引数の原文（args）に対する**型付きの値**（要件 B9）。フィルタの鍵は
  // `literals ?? args` で作られ、eq / ne / defaults の比較もこれを読む。source を自作する
  // 側が args だけ渡すと型は通るのに鍵が縮退する（`"1"` と `1` が同じ鍵になる）ので、
  // 正本パーサが付けている literals は落とさずに流す。
  readonly inFilters: readonly { filterName: string; args: readonly string[]; literals?: readonly unknown[] }[];
  readonly outFilters: readonly { filterName: string; args: readonly string[]; literals?: readonly unknown[] }[];
  readonly origin: "attribute" | "comment" | "fragment";
  // 宣言の原文。構造ディレクティブのアンカーは原文が DOM に残らないため
  // レジストリ UUID、fragment 由来は空文字。
  readonly raw: string;
}
```

- `keys` はメソッド・`$` 始まり・ワイルドカードを含むキーを除外したトップレベルキーを
  返す（メソッド判別の typeof アクセスが getter を 1 回実行する点は仕様。コンテキスト外で
  throw する getter は「キーとして存在する」側に倒す）。IStateElementSummary の paths が
  binding 済みパスしか持たないのに対し、こちらは宣言された全データ面が起点になる。
- `read` / `write` は `stateElement.createState("readonly" | "writable", cb)` を通す。
  つまり **write は通常のリアクティブパイプライン（set trap → enqueue → drain）を通り**、
  DevTools からの編集がユーザーコードの set と完全に同じ経路になる（別経路を作らない）。
- `read` の副作用について: readonly proxy の get は依存追跡スコープ外（binding 適用中でも
  `$updatedCallback` 中でもない呼び出し）なら依存グラフを汚さない。実装時に
  `trackDependency` の発火条件を再確認し、汚す経路が見つかった場合は plain-read 用の
  内部 API（`getByAddress` 直呼び）に切り替える（実装ゲート G-R、§9）。
- ワイルドカードパスの読み出しは `indexes` で具体化する（`$resolve` と同じ意味論）。

## 4. state 側の計装点（v1 で追加するフック）

変更ファイルと発火点。すべて §2 の `sink` 経由・原則 1 準拠。

> **この節は @wcstack/state 3.x のランタイムについて書いている**。ファイルへのリンクは v3.5.4 のタグの 3.x を指す。4.0 のエンジンは同じプロトコル（v2）を 1 つの後付け [`packages/state/src/devtools/devtools.ts`](../packages/state/src/devtools/devtools.ts)（`features/devtools`）で話す: 要約とイベントを自分の台帳から組み立て、drain ごとにバインディングの一覧を取って差分を `state:binding-added` / `state:binding-removed` として送り、遅れてアタッチした DevTools にもその時点のバインディングを送る（§6）。

### 4.1 state 要素の登録簿を列挙可能化

- [stateElementByName.ts](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/stateElementByName.ts) の WeakMap は維持し、
  **並走する `Set<IStateElement>`（モジュールローカル）を追加**。register で add /
  unregister（`State.ts` の disconnectedCallback → `setStateElementByName(…, null)`）で delete。
- これだけは常時 ON の台帳（原則 2 の明示的例外）。サイズは `<wcs-state>` 要素数に拘束され、
  disconnect で必ず削除されるためリークしない。`getStateElements()` の実体。
- イベント: `state:element-registered` / `state:element-unregistered`
  payload = `{ rootNode, element }`（v2: 名前次元は無い — 1 rootNode 1 ツリー）。

### 4.2 書き込みログ

- [setByAddress.ts](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/proxy/methods/setByAddress.ts) の
  same-value guard **通過後**（実書き込みのみ）に発火。
- payload = `{ absoluteAddress, value, oldValue, hasOldValue }`（`absoluteAddress` が
  stateElement・path・listIndex を運ぶ — v2 の絶対アドレスは stateElement 参照が正）。
  `oldValue` は guard が既に取得している場合（primitive かつ guard ON）のみ意味を持つ。
  参照型のために追加の get はしない（MUST NOT — ホットパス保護）。
- swap 経路（`_setByAddressWithSwap`）も同一点を通るため個別対応不要。

### 4.3 更新バッチ（drain）

- 既存の [updater.ts](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/updater/updater.ts)
  `registerUpdateBatchListener` をそのまま使う。**ランタイム変更ゼロ**。
- bridge が attach 時に register / detach 時に unregister する（$streams リスナーと同格の
  消費者としてぶら下がる）。
- イベント: `state:update-batch` payload = `{ addresses: ReadonlySet<IAbsoluteStateAddress> }`。
- **実行順**: drain リスナーは優先度昇順で呼ばれ、devtools は
  `DEVTOOLS_LISTENER_PRIORITY`（0）＝ `$watch`（10）・`$streams` restart（20）より**先**に流れる。
  `state:update-batch` は「そのバッチに何が載ったか」の観測であり、watch ハンドラや restart の
  副作用が乗る前の生の集合を報告すべきだから。優先度を省略しても既定 0 で同じ結果になるが、
  それは偶然なので `define.ts` の定数で意図として固定してある。
- イベント: `state:render-chain-limit`（additive・#338）payload = `{ maxDepth, paths }`（4.0 は `stateElement` を足す、§4.3.2）。
  **binding の適用中**に起きた書き込み（行の要素の初期同期・`$renderedCallback` の書き込み）の
  連鎖が `MAX_RENDER_CHAIN_DEPTH`（100）を超えたときに 1 回。そのバッチの binding は適用せず、値は
  巻き戻さない（`propagation:hop-limit` と同じ姿勢）。`paths` はそのバッチのパス（重複を畳む）。
  `$watch` / `$scan` の書き込みは連鎖を引き継ぐので、それらを挟む循環もこの上限で止まる（#353）。
  報告は連鎖ごとに 1 回 —— 打ち切ったバッチのリスナーが連鎖を引き継いでも、続くバッチは流さずに適用しない。
  4.0 のエンジン（`packages/state`）は、1 回の drain が `MAX_DRAIN_PASSES`（32）回のパスで落ち着かない
  とき（binding が値を設定すると同期に書き戻す要素など）にも、同じイベントを `maxDepth: 32` で、これも
  連鎖ごとに 1 回送る。4.0 の `paths` は、捨てた仕事（次に適用するはずだった binding と一覧）のパス（重複を畳む）。

### 4.3.1 `$watch` の失敗

`$watch` はハンドラの例外を**自分で握る**（1 つのユーザー例外で drain と `$streams` の
restart を巻き添えにしないため、[state-watch-hook-design.ja.md](./state-watch-hook-design.md) §7-1）。
つまり `console.error` を見ていない限り失敗が表に出ない。ここが唯一の可視化点になる。

- イベント: `state:watch-error`
  payload = `{ phase: "prime" | "evaluate" | "handler", path, error }`（4.0 は `stateElement` を足す、§4.3.2）。
  `phase` は throw 元 —— `prime` は接続時の初回評価、`evaluate` は `cur` の解決（watch した
  getter の強制評価）、`handler` はハンドラ本体。getter の失敗とハンドラの失敗は直し方が
  違うので畳まない。
- イベント: `state:watch-chain-limit` payload = `{ maxDepth, paths }`（4.0 は `stateElement` を足す、§4.3.2）。watch 起点の書き込み
  連鎖が深さ上限で打ち切られたときに 1 回。値と binding 適用は巻き戻さない
  （`propagation:hop-limit` と同じ姿勢）。`$streams` の restart も 1 段に数えるので、restart を
  挟む連鎖（args で互いを読む stream どうしを含む）は、有効な `$watch` が無くても流れる。
- イベント: `state:watch-fired`（v1 追補・additive —
  [state-watch-hook-design.md](./state-watch-hook-design.md) §11 の予約イベント）
  payload = `{ path, stateElement? }`。各ハンドラ呼び出しの直前に 1 回。**値は載せない** —
  「宣言したのに一度も発火しない」の検出には発火の事実だけで足り、値を載せると発火
  ホットパスに直列化コストが乗る。`IStateElementSummary.watchPaths`（宣言面）と対で
  配線カバレッジの実測面になる。
  `stateElement`（v2 追補 2026-09-05・additive/optional）は発火元ツリーの識別 —
  複数ツリーが同名 watch パスを宣言するページで、消費側が実測台帳をツリー別に持てる。
  旧 payload にはフィールドが無く、識別の無い発火はどのツリーにも帰属できないため、
  消費側は**全ツリーの照会へ合算で残さなければならない**（欠測を欠落にしない —
  wiring 台帳の stateElement スコープと同じ姿勢）。
- summary フィールド: `IStateElementSummary.keyedListPaths`（v1 追補・additive）—
  `$listKeys` で宣言されたリストパスの集合（宣言なしは null）。ワイルドカード行 watch に
  **リスト書き込み**が届くのは「for バインド（paths.list に現れる）or `$listKeys` 宣言」の
  場合のみ（[state-watch-hook-design.md](./state-watch-hook-design.md) §6-3）。明示 index
  書き込み（`$resolve` / `items.0.price` 代入 — `$getAll` で listIndex 台帳が生えた後）は
  前提に依らず発火し得るため、この前提はリスト書き込み経路に限る主張。正確な判定には
  両面が要る。出すのはパスのみ — キー指定（文字列/関数）は境界を越えない。この前提は 3.x の
  ランタイムのもの: 4.0 のランタイム（`packageVersion` が 4 以上）は行 watch がまたがるリストを
  自分で追従させ、`for` も `$listKeys` も無くても発火させるので、消費側は前提を古いランタイム
  についてだけ判定する（`@wcstack/devtools` はそうしている）。
- いずれも `devtoolsSink !== null` の内側でのみ生成する（コスト規範 §1-1）。

### 4.3.2 黙って死ぬ配線

消費者から見えなかった失敗が 2 つある: **まったく解決しないパスへの配線**と、**適用中に throw した
binding**。どちらもランタイムは報告して続行する ＝ ここに出ないとコンソール以外に現れない。

- Event: `state:path-unresolved`（v1 追補・additive）、
  payload = `{ source: "binding" | "watch", path, missingSegment, stateElement? }`。バインド確立時
  （または `$watch` 宣言時）に「このパスは解決しない」と確定したとき、(state 要素, パス) ごとに
  1 回だけ流れる。4.x は `source: "postUpdate"`（`$postUpdate` のパス、4.4）と `source: "getter"`（getter が
  読んだパスで、近い名前があるもの、4.4）を足す。受け手は知らない source をそのまま表示する。判定は**過小近似**: getter の戻り値の先・null 親・mapped な
  `bind-component` の子は沈黙する。4.20 までは、getter が返すリストの行と空のリストの行も沈黙した。
  4.21 からは、ランタイムが getter のリストの行を検査し（データのリストと同じく、近い名前があるときだけ言う）、
  空のリストの下のパスはリストに行が届いた時点で検査し直す。なので、**イベントが無いことは正しさの証明にならない**
  （3.x は [pathDiagnostics.ts](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/pathDiagnostics.ts)、
  4.x は [diagnostics.ts](../packages/state/src/features/diagnostics.ts)）。
  `stateElement`（4.0 追補・additive/optional）は、そのパスを持つ binding や `$watch` のツリー（state 要素）。
  受け手は、報告されたままのパスとツリーで、報告を配線の行と突き合わせる（`@wcstack/devtools` 4.21 の
  `unresolved` の印がそうする）。3.x の payload にはこのフィールドが無いので、パスと、報告したランタイム（登録された source）だけで突き合わせる。
- Event: `state:binding-apply-error`（v1 追補・additive）、
  payload = `{ path, bindingType, error }`。binding 1 本の適用が throw したときに流れる。
  ランタイムは失敗を隔離してバッチの残り・`$updatedCallback`・drain リスナーを守る —
  `state:watch-error` と同じ姿勢であり、存在理由も同じ（見えない隔離は「失敗が無かった」と区別できない）。
- **4.0 の `stateElement`。** 4.0 のランタイムは、エンジンと add-on が気づいて送るイベントのすべてに `stateElement` を載せる:
  `state:watch-fired`・`state:watch-error`・`state:watch-chain-limit`・`state:render-chain-limit`・
  `state:path-unresolved`。どちらもこれらのイベントを、出どころのエンジンと一緒に source に渡し、
  source がそのエンジンの要素を足す。payload は消費者が付いている間だけ組み立てる
  （[devtools.ts](../packages/state/src/devtools/devtools.ts)）。`state:binding-apply-error` には載らない。
  `state:watch-fired` と同じく additive/optional で、受け手はあれば読み、無いイベントは全ツリーの分として残す。

### 4.4 binding 台帳の増減

- [getBindingSetByAbsoluteStateAddress.ts](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/binding/getBindingSetByAbsoluteStateAddress.ts)
  の `addBindingByAbsoluteStateAddress` / `removeBindingByAbsoluteStateAddress` /
  `clearBindingSetByAbsoluteStateAddress` に発火点を置く。
- イベント: `state:binding-added` / `state:binding-removed`
  payload = `{ absoluteAddress, binding /* IBindingInfo 生参照 */ }`。
  clear は `state:binding-cleared` `{ absoluteAddress }`。
- devtools 側はこれで node⇔binding⇔path の台帳を組む。**ランタイムは台帳を持たない**。

### 4.5 token 発火（command / event）

- [CommandToken.ts](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/command/CommandToken.ts) /
  [EventToken.ts](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/event/EventToken.ts) の `emit` を薄く override
  （`sink && sink(...)` → `super.emit(...)`）。
- プロトコル外部仕様（command-token-protocol / event-token-protocol）は不変更。
- イベント: `state:token-emit`
  payload = `{ kind: "command" | "event", tokenName, args: unknown[], subscriberCount, stateElement? }`。
  `subscriberCount === 0` の emit は「空撃ち」としてそのまま流す — raf で踏んだ
  whenDefined 前の command 空撃ちレースが**タイムライン上で見える**ようにするのが狙い。
  `stateElement`（v2 追補 2026-09-05・additive/optional）は属するツリーの識別 — token
  registry が生成時に焼き込む。registry 外で直接生成された token と旧ランタイムの emit
  には載らない。`state:watch-fired` と同じく、識別の無い emit は捨てずに全ツリーの
  照会へ合算で残す。

### 4.6 v1 でやらない計装

- get（読み取り）トレース: 量が桁違いでホットパス直撃。やらない。
- 依存グラフの動的変化イベント: pull（`IStateElementSummary.staticDependency` 等）で足りる。鍵付き購読も
  同じ扱いで、`state:keyed-subscribed` イベントではなく `keyedSubscriptions(rootNode)`（§3）で取る。
- `$streams`: status/error は `$streamStatus.*` 等の**通常パスとして** 4.2/4.3 に乗るため
  専用イベント不要（設計済みの reactive 露出を再利用）。

## 5. 複数 source と自己除外

- 同一ページに state コピーが複数（CDN `.`/`.dom` 混在事故、または devtools 自身が
  持ち込むコピー）→ それぞれが独立 source。UI は source 単位でタブ/フィルタ表示。
- **自己除外**: devtools は自分の UI が使うランタイムの sourceId を知っている
  （自分が import したモジュールの register を `onSourceRegistered` で捕捉できる…では
  同一版が dedup された場合に曖昧）。確実な機構として、source 登録**前**に
  `globalThis.__WCSTACK_DEVTOOLS_IGNORE_NEXT__` のような暗黙印は採らず、
  **予約 state 名 prefix `"wcs-devtools"`** を規範化する:
  - devtools が生成する `<wcs-state>` の name は `wcs-devtools*` で始めなければならない（MUST）
  - UI は既定でこの prefix の要素・アドレス・イベントを表示から除外する
  - 加えて `rootNode` が `<wcs-devtools>` の ShadowRoot 配下かの包含判定を第 2 の網とする

## 6. 遅延アタッチの成立範囲（明示的な制限）

接続タイミングで得られる情報を 2 層に分ける。**この差は仕様であり、UI に明示する。**

> この制限は 3.x のランタイムのもの。4.0 のランタイムも台帳は持たないが、バインディングを列挙できる: DevTools がアタッチすると、その時点のバインディングをすべて `state:binding-added` として送るので、遅れてアタッチしてもライブの台帳が見える。

| 情報 | 先行ロード時 | 遅延アタッチ時 |
|---|---|---|
| state 要素一覧・状態ツリー・値の読み書き | ✓ | ✓（4.1 registry + pull） |
| 更新バッチ / 書き込み / token タイムライン | ✓ | ✓（接続以降分のみ） |
| **binding 台帳（内部オブジェクト）** | ✓（4.4 イベント蓄積） | ✗ — 過去分は復元不能 |
| 宣言配線ビュー（element⇔path の対応） | ✓ | ✓（**DOM 再スキャン**で代替） |

- 復元不能の理由: binding 台帳のキー `IAbsoluteStateAddress` のキャッシュは
  [AbsoluteStateAddress.ts:4](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/address/AbsoluteStateAddress.ts#L4) の
  WeakMap 二段で**列挙不能**。列挙可能化は GC 寿命を変えるため却下。
- 代替の DOM 再スキャン: `data-wcs` 属性と `<!--wcs-*-->` コメントは binding 構築後も
  DOM に残るため、devtools 側が `bindTextParser` 相当（または同パーサの import）で
  **宣言レベルの配線ビュー**を組める。ライブ binding 由来のエントリと区別して
  「declared」バッジ表示（詳細は tag-design §UI）。
- 推奨導線: 遅延アタッチ時、UI に「完全なライブ配線ビューにはリロードが必要」を表示し、
  ワンクリックリロード（`location.reload()`。devtools は `<script>` で入っているので
  リロード後は先行ロードになる）。

## 7. コスト検証ゲート（実装受け入れ条件）

1. detach 状態で `e2e/bench/jsfb-verify.mjs`（append / swap / clear / select）の
   計測が計装前とノイズ範囲で一致すること（リグレッション扱いの閾値は当該ドライバの
   既存運用に従う）。
2. attach → detach 後、bridge 側に残留参照が無いこと（sink null 化・updater listener
   解除・devtools 側台帳 clear）。イベント台帳リークの再演防止。
3. 4.1 の registry が disconnect で確実に縮むこと（テストで要素 add/remove を往復）。

## 8. signals 予約（Phase 2 への引き継ぎ）

- `IDevtoolsSource.kind: "signals"` とイベント namespace `signals:*` を予約。
- 先送りの理由（v1 に入れない根拠）: signal / computed / effect は**無名**であり、
  識別子 API（`signal(v, { name })` 等）を signals 側で先に設計しないと
  表示が「Signal #47」になり無価値。API 表面の変更を伴うため独立の設計判断
  （[signals-migration-plan.md](signals-migration-plan.md) 系列に接続）。
- signals が実装する際の対応表（想定）: source pull = ルート signal 一覧（owner tree）、
  push = write / recompute / effect-run。`dev.ts` の `__WCS_DEV__` とは独立
  （dev.ts = 警告、hook = 検査。統合しない）。

## 9. 未決ゲート

- **G-R（read の副作用）**: §3 の readonly read が依存グラフ・キャッシュを汚さないことの
  実装時検証。汚す場合は `getByAddress` 直読みへ切替。
- **G-P（binding イベントの粒度）**: リスト大量更新時に binding-added/removed が
  バースト発火する。devtools 側 ring buffer で受け切れるか、bridge 側で
  microtask 集約が要るかは実装時にベンチで判定（既定は素通し・集約は複雑化のため後手）。
