# wcstack がページを持たないとき
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**English**: [islands.md](./islands.md)

Hono・Django・Rails・Laravel で始めるなら、先に [server-frameworks.ja.md](./server-frameworks.ja.md) を読んでください。サーバーごとに、wcstack を足す手順を説明しています。このガイドはその次に読むものです。

wcstack の文書のほとんどは、ページが wcstack のものだと仮定しています: HTML のファイルが 1 つで、状態がそれを一度束縛し、表示するものは `@wcstack/router` が入れる。よくある 3 つのページは、この仮定に合いません。**サーバーが描くサイト**は、自分のテンプレートからページを作って htmx や Turbo で入れ替え、wcstack はそこにいくつかの対話的な部品 —— アイランド —— を足します。**ウィジェット**は別のサイトのページに貼られ、その中には別の版の wcstack を自分で動かしているページもあります。**React や Vue が描くページ** —— Inertia のアプリ —— では、wcstack が受け持つのはコンポーネントの一部です。この案内は、そうしたページで何が変わり、wcstack が何をし、ページが何をするかを述べます。継ぎ目アプリ `community-hall` から来ています: htmx 2 で動く市民会館の CMS のサイトに wcstack のアイランドを 5 つ足し、提携先の旅館の Turbo のサイト（自分の問い合わせフォームに wcstack 4.17 を使う）に予約のウィジェットを置いたものです（[seam-apps.md](./seam-apps.md)）。Blade・Livewire・React・Vue について述べることは、Laravel のページで、wcstack 4.34 と 5.0.0-rc.1・Livewire 4.4・Inertia 3.11・React 19・Vue 3.5 を使って測りました。

## 何が変わるか

| ページで | 起きること | すること |
|---|---|---|
| body が入れ替わる（htmx の `hx-boost`、Turbo Drive） | ルートの `<wcs-state>` は古い body と一緒に去り、新しい body のルートが新しいページを束縛します。 | ナビゲーションが入れ替える body の中に、ルートを 1 つ置きます。残す部分（`hx-preserve`、`data-turbo-permanent`）には置きません: 古いルートが残り、新しいページのマークアップは束縛されません。ルートの束縛も置きません: 残す部分の中の束縛は前のページの状態につながったままで、そこに打った値は新しいページの状態に届きません（#894）。5.1 から `diagnostics` add-on が警告します（`[wcs/kept-binding]`）。ページをまたいで残したい島は、残す要素の shadow root に自分のルートの `<wcs-state>` を持たせます。 |
| ページの一部が入れ替わる（`#results` への `hx-get`、Turbo のフレーム、Livewire のコンポーネントの `@if`） | 新しいマークアップは束縛されません: 状態はページを一度だけ歩きました。4.20 から `diagnostics` add-on が警告します（`[wcs/inserted-unbound]`）。 | 入れた要素を 1 つずつ binder に渡し、捨てるものは手放します（[差し込んだマークアップを渡す](#差し込んだマークアップを渡す)）。新しいマークアップの seed の volume は 2 回目から断られます: そのデータはルートの道に書きます（[サーバーの値を渡す](#サーバーの値を渡す)）。 |
| 戻る／進むがキャッシュの写しを戻す（htmx の履歴、Turbo のスナップショットのキャッシュ、Livewire の `wire:navigate`） | 写しは描いたままのページです: 描き直す元の `<template>` も、更新するコメントの束縛もありません。見た目は正しく、二度と変わりません。4.20 から `diagnostics` add-on が警告します（`[wcs/rendered-copy]`）。 | アイランドのあるページではキャッシュを切ります: `<body>` に `hx-history="false"`、`<meta name="turbo-cache-control" content="no-cache">`。戻るはサーバーからページを読み込みます（往復が 1 回増え、htmx はスナップショットが無いとスクロール位置を戻しません）。続けて押しても htmx は先の要求を取り消さないので、URL に関わらず、最後に答えの着いたページが残ります: `htmx:historyCacheMiss` で先の要求を取り消してください（`detail.xhr`。[`hall.js`](../examples/community-hall/public/js/hall.js) がそうしています）。Livewire では、ページを読み込み直します（[Livewire のページで](#livewire-のページで)）。 |
| 束縛が描く要素をサーバーが更新する（`hx-swap-oob`） | 束縛された要素が束縛の無い要素に置き換わり、束縛はもう無い古い要素へ書き続けます。 | 1 つの要素の持ち主は 1 人: アイランドが描くか、サーバーが描くか。 |
| Livewire がコンポーネントを描き直す | コンポーネントの DOM をサーバーの HTML に合わせて書き直します: 束縛がそこに描いた文字・行・属性は消え、次に一覧へ書き込むと失敗します（`reading 'insertBefore'`）。 | コンポーネントの中のアイランドを `wire:ignore` の付いた要素に入れ、ルートと volume はコンポーネントの外に置き、値はイベントで渡します（[Livewire のページで](#livewire-のページで)）。 |
| アイランドを React や Vue のコンポーネントの中に置く | コンポーネントのテンプレートに書いた束縛は、ページの走査より後に入るので束縛されません。そこに書いた `<template>` は `.content` が空です: 渡しても `for:` は 1 行も描きません。4.35 から `diagnostics` add-on が警告します（`[wcs/template-children]`）。4.34 までは何も言いませんでした。 | コンポーネントには空の要素を描かせ、その中に HTML の文字列からアイランドを作ります（[React や Vue のコンポーネントの中のアイランド](#react-や-vue-のコンポーネントの中のアイランド)）。I/O ノードだけで足りるなら、状態を使わずに[アダプター](./framework-adapter-integration.ja.md)経由で使います。 |
| `for:` / `if:` のテンプレートの中の htmx の属性 | 行は htmx がページを処理した後で複製されるので、行の中の `hx-get` は htmx に見えません。`hx-*` を変える束縛も見えません（htmx は要素を処理するときにそれを読みます）。 | `hx-*` は wcstack のテンプレートの外に置くか、行に `htmx.process()` を呼びます。 |
| 束縛が応えるイベントで htmx が決める | htmx はイベントの配送の中で動き、wcstack は束縛を 1 マイクロタスク後に当てます。束縛が付ける属性（`attr.data-invalid:`）は、htmx が読むときにはまだ前の値です。 | htmx 自身のイベント（`htmx:confirm`）で決めるか、トリガーに `delay:` を付けます。 |
| サーバーのテンプレートも `{{ }}` を使う | サーバーがページに残した CMS の欄が束縛になってしまいます。 | 状態に `$behavior: { enableMustache: false }` を書き、束縛は `data-wcs` とコメントの束縛（`<!--@@: x-->`）で書きます。4.20 から lint もこの宣言に従います。 |
| 時間をおいて同じ文書に 2 つの `<wcs-state src="x.js">` | 4.19 までは 1 つのオブジェクトを共有し、次のページは前のページが書いた値で始まりました。 | 4.20 から、それぞれがモジュールを評価し直したものを受け取ります。 |
| 入れ替わるページの volume（`mount=`） | 4.19 までは htmx の入れ替えの 2 回に 1 回、新しいページの volume が拒否されました（htmx は古い中身を外す前に新しい中身を入れる）。 | 4.20 から、volume は始めるときに決めます。これは body が入れ替わるページの話です: 一部だけが入れ替わるページではルートが残り、最初の volume が取った道も残ります（上の行）。 |

## ルートの置き場所

ページごとにルートを 1 つ、入れ替わる body の中に置き、そのページのアイランドはすべて自分のキーの下に持たせます（`booking.*`、`filter.*`）。サーバーがそのページについて知っていること —— 描いたレコード、URL の絞り込み —— は、データとして状態に渡します（[サーバーの値を渡す](#サーバーの値を渡す)）。1 つの文書に別々のルートとして置いたアイランドはぶつかり（`[wcs/second-root]`、`#47`）、どちらが勝つかは読み込みの順で決まります。

サーバーのレイアウトに一度だけ書いて `src=` で読むルートは、4.20 からそのままで構いません: ページごとに新しい状態になります。4.19 までは、状態を inline で書いて factory で作り（inline のモジュールで `export default createSiteState();`）、factory のモジュールを import map に載せます —— inline の状態は `blob:` の URL から評価され、そこでは `"/js/site.js"` が解決できません。

## サーバーの値を渡す

サーバーはそのページの値を JSON のデータブロックに書き、volume がそれをマウントします:

```html
<script type="application/json" id="init">{"name":"Alice","roles":["admin","editor"]}</script>
<wcs-state mount="user" state="init"></wcs-state>
<wcs-state src="/js/site.js"></wcs-state>

<p data-wcs="textContent: user.name"></p>
```

振る舞い（メソッドと getter）は静的なファイル `site.js` に残り、データだけがページごとのものになります。値は、ページが束縛される前に木の `user.*` に入ります: 最初の描画がそれを持ち、ルートの getter と `$connectedCallback` もそれを読めます（`this["user.name"]`）。その後は普通の状態です —— 束縛は書き戻し、ルートのメソッドは書き込みます。Content-Security-Policy に足すものはなく（[csp.ja.md](./csp.ja.md)）、入れ替わるページ（htmx の `hx-boost`、Turbo Drive）では、それぞれのページの volume がそのページの値を運びます。

- **JSON は、フレームワークが JSON の script のために持つ道具で書きます** —— Django の `json_script`、Jinja の `|tojson`、Rails の `json_escape`、Razor の `Json.Serialize`、Laravel の `@json($user)`。データの中の `<` は `\u003c` と書かれていなければなりません: そうでないと、値の中の `</script>` がブロックを終わらせ、`<!--<script>` はブロックを終わらせなくします —— volume もルートもページの残りもブロックの文字になり、コンソールには何も出ません。JSON にコメントは書けません。
- **Blade の `@json` には、変数を 1 つだけ渡します。** `@json` はかっこの中をカンマごとに切り、値・オプション・深さとして読みます。そのため `@json(['name' => $name, 'roles' => $roles])` や `@json($user->only(['name', 'email']))` では `<` のエスケープが外れ、値に `<!--<script>` が入るまでは正しく見えます（`</script>` では分かりません: PHP は `/` を `\/` と書きます）。ビューの中で値を組み立てるなら `{!! Js::encode([...]) !!}` と書きます。`Js::from` と `@js` が書くのは JSON ではなく JavaScript の式で、volume は初期化に失敗します。
- **seed、volume、ルートの順に書きます。** volume は、始めるときに script を読みます。ページがまだ届いている間にタグが定義されるとき（`async` の script とストリームされる応答）、volume より後ろに書いた seed はまだそこに無く —— `no <script> with id "init"` で、volume は接ぎ木されません ——、volume より前に書いたルートは volume 抜きでページを束縛します: その `$connectedCallback` は `undefined` を読みます。
- **ルートはマウントのキーを宣言しません。** 自分の `user` を持つルートの状態は volume を拒否し（`will not graft: the root state already has "user"`）、ページはルートの値を表示します。seed の代わりを埋めるものもありません: seed に無いキーは `undefined` で、空の script は `{}` です。ページが読むキーは、サーバーがすべて書きます。
- **1 つの道に volume は 1 つ、ルートがある間ずっと。** 接ぎ木した volume は、要素がページから外れても道を持ち続けます —— unmount はありません。ページの一部だけが入れ替わり、ルートが残るページ（Turbo のフレーム、領域への `hx-get`）では、同じ seed の volume をもう一度運んできた断片は断られ（`will not graft: another volume already holds "detail"` —— 5.0 から、持ち主はページを去ったことと、新しいデータはルートの `detail` に書くことを足します）、新しいマークアップの束縛は前のデータを描きます。後から来たデータは、新しいマークアップを渡す前に、ルートの道に書きます（Turbo なら `turbo:before-frame-render` の `event.detail.newFrame`）:

  ```js
  // ページのルート: querySelector("wcs-state") は volume を返すことがある
  const root = document.querySelector("wcs-state:not([mount]):not([bind-component])");

  function rootHas(path) {
    try {
      let value;
      root.createState("readonly", (state) => { value = state[path]; });
      return value !== undefined;
    } catch {
      return false; // まだ宣言されていない（#301）: 最初の volume が接ぎ木する
    }
  }

  // 断片の seed を最初の volume が接ぎ木した所に書き、断片の volume は外す
  function takeSeed(fragment, path) {
    const volume = fragment.querySelector(`wcs-state[mount="${path}"]`);
    const seed = volume && fragment.querySelector(`script[type="application/json"]#${volume.getAttribute("state")}`);
    if (!seed || !rootHas(path)) return;
    root.createState("writable", (state) => { state[path] = JSON.parse(seed.textContent); });
    volume.remove();
  }
  ```

  新しい volume で古いものを置き換えるのは、「unmount は無い」を崩します: volume の getter とメソッドはルートにあり、利用者が変えた値も消えます。
- **後から届いた volume は、その上のオブジェクトを読む getter を動かしません。** ページに `comments.c1` があるとき、断片が `<wcs-state mount="comments.c2">` を持ってきても、`Object.keys(this.comments).length` は 1 のままです。パスへの書き込みは、そのパスかその下を読むものに知らせ、親を読んだものには知らせません。増えていく一覧は、一覧全体を持つ 1 つの volume にして、新しい一覧をそのパスに書いてください。
- **テンプレートが書く seed は lint から見えません。** JSON がファイルにそのまま書かれていれば、lint は `user.*` の下のパスを検査します。そこが `{{ seed|tojson }}` や `@json($user)`、`<%= … %>` なら、マウントの下のパスは検査しません —— 綴りを誤った `user.nmae` が通ります。5.2 からは、検査していないことを info で知らせます（`wcs/path-dynamic-unknown`）。ルートのパスはこれまでどおり検査します。検査する方法は 2 つあります。1 つは、サーバーが送った HTML をサーバーのテストから lint に渡すこと（[Rails](./server-frameworks/rails.ja.md#ページを検査する)、[Django](./server-frameworks/django.ja.md#ページを検査する)、[Laravel](./server-frameworks/laravel.ja.md#ページを検査する)）。もう 1 つは、テンプレートの隣の `wcstack.manifest.json` の [`stateSchema`](../packages/lint/README.ja.md#state-の契約を宣言するstateschema) に形を宣言することで、エディタの中でも効きます。schema は状態の木全体のものなので、マウントの下だけでなくルートのキーも書きます。

形をルートが持つべきとき —— 既定値のため、または lint のため —— は、キーをルートに宣言して、seed を `$connectedCallback` で読みます:

```js
export default {
  user: { name: "", roles: [] },
  $connectedCallback() {
    const seed = document.getElementById("init");
    if (seed) this.user = JSON.parse(seed.textContent);
  },
};
```

ページは宣言した値で束縛され、サーバーの値はその後に書き込まれます。`json=` の volume は同じデータを属性で受け取りますが、そこでは引用符がテンプレートの責任になります: Jinja の `|tojson` と Blade の `@json` は、二重引用符の属性の中では安全ではありません（Blade では `json="{{ Js::encode($user) }}"` と書きます）。

## 差し込んだマークアップを渡す

**Turbo では、スクリプト 1 つがこれを引き受けます。** 「戻る」と morph も含みます: [`@wcstack/turbo`](../packages/turbo/README.ja.md)（5.2 から）。以下は、htmx やほかの入れ方と、それより前の版のためのものです。

```js
const binder = () => globalThis[Symbol.for("wcstack.binder")];
const REGIONS = "#results, #booking";   // ページの htmx が入れ替える領域

// htmx: htmx:load は入れ替えが入れた要素ごとに、htmx:beforeCleanupElement は外す要素ごとに起きる
document.addEventListener("htmx:load", (e) => {
  if (e.detail.elt.parentElement?.closest(REGIONS)) binder()?.bind(e.detail.elt);
});
document.addEventListener("htmx:beforeCleanupElement", (e) => {
  // 領域の直下の子 — サーバーが最初に描いた（ページの走査が束縛した）ものも
  if (e.detail.elt.parentElement?.matches(REGIONS)) binder()?.release?.(e.detail.elt);
});

// Turbo のフレーム: フレームの要素は残り、子が入れ替わる
document.addEventListener("turbo:before-frame-render", (e) => {
  for (const el of e.target.children) binder()?.release?.(el);
});
document.addEventListener("turbo:frame-render", (e) => {
  for (const el of e.target.children) binder()?.bind(el);
});
```

- **入れ物ではなく新しいノードを。** ページの走査が歩いた要素は、渡し直されても中身ごとそのままです: `#results` へ入れ替えた後に `#results` を渡しても何も束縛されません。
- **断片の最上位にある `for:` / `if:` のテンプレート**は、渡しても描かれません（`#204`）: その行はテンプレートの横に並び、入れた側の手が届かないためです。要素で包んでください。最上位の `{{ }}` とコメントの束縛も同じです: binder が受け取るのは要素なので、文字のまま残ります —— 最初のページはページの歩みが束縛するので、入れ替えるまで気づきにくいものです。
- **（`@wcstack/turbo` が無ければ）morph では入れ替えません。** `refresh="morph"` の Turbo のフレームと `method="morph"` の Stream は、古い DOM をサーバーの HTML に合わせて書き換えます: 束縛が描いた文字と行は消え、その後の書き込みは残ったものに届きません。束縛のある所では子を差し替え、morph は束縛の無い所だけで使います。5.2 からは、束縛が見せていた値を Turbo の morph が上書きすると、`diagnostics` add-on がページごとに 1 回言います（`[wcs/morphed-binding]`）。
- **入れた側が残すものは手放しません。** Turbo は `data-turbo-permanent` の要素（htmx は `hx-preserve` の要素）を新しい中身に移します。古い子をすべて手放すとそれも手放され、その中の束縛が止まります: 手放すもの（とフレームから外す子）から除いてください。その中のルートの束縛は、そのルートにつながったままです —— 正しいのは、そのルートが束縛するページの上だけです（上の表）。
- **`release` は二度と戻らないもの向けで、ノードの下に束縛されているものをすべて手放します** —— 渡したものも、ページの走査が最初に束縛したもの（サーバーが最初に描いた結果）も。部分木の束縛の登録を外し、`for:` / `if:` の view を片付けます（4.20 から。binder プロトコルの版 2、`release` add-on —— `@wcstack/state` と `/auto` に入っています）。これが無いと、1 時間結果を入れ替えたページは出したすべての結果を持ち続け、変更のたびにそのすべてへ書き込みます。手放したノードは束縛し直されません。戻すもの（隠してまた見せるパネル）は手放さないでください。
- **`@wcstack/state` を読み込む前**は binder は `undefined` です。それより前に入ったマークアップは最初の走査が束縛します。

規則は state の README（[Inserting markup yourself](../packages/state/README.ja.md#マークアップを自分で差し込む)）に、プロトコルは [binder-protocol-design.md](./binder-protocol-design.md) §10 にあります。

## Livewire のページで

Livewire はコンポーネントをサーバーで描き、コンポーネントの DOM をそれに合わせて書き直します。コンポーネントの外は、サーバーが描くほかのページと同じように束縛されます。コンポーネントの中のアイランドには、Livewire が触らない要素が要ります:

```blade
{{-- ページ: ルートは、どのコンポーネントよりも外に置く --}}
<script type="application/json" id="init">@json($user)</script>
<wcs-state mount="user" state="init"></wcs-state>
<wcs-state src="/js/site.js"></wcs-state>

<div data-wcs="onprofile-renamed: renamed">
  <livewire:profile :name="$user['name']" />
</div>

{{-- コンポーネントのビュー --}}
<div>
  <p>{{ $name }}</p>
  <div wire:ignore>
    <p data-wcs="textContent: user.name"></p>
  </div>
</div>
```

そして、Livewire が後から足すアイランドをページが渡します:

```js
const ISLAND = "[wire\\:ignore]";
const binder = () => globalThis[Symbol.for("wcstack.binder")];
const islandsIn = (el) => (el.matches?.(ISLAND) ? [el] : [...(el.querySelectorAll?.(ISLAND) ?? [])]);

// Livewire がコンポーネントに足すアイランドと、外すアイランド
document.addEventListener("livewire:init", () => {
  Livewire.hook("morph.added", ({ el }) => { for (const island of islandsIn(el)) binder()?.bind(island); });
  Livewire.hook("morph.removed", ({ el }) => { for (const island of islandsIn(el)) binder()?.release?.(island); });
});

// wire:navigate の後の戻る／進む: 描いたままの写しではなく、サーバーからページを読み込む（URL はもう変わっている）
document.addEventListener("livewire:navigate", (e) => {
  if (!e.detail.cached) return;
  e.preventDefault();
  location.reload();
});
```

これは `<head>` の `<script type="module">` から読み込みます: それで `livewire:init` に間に合います。

- **どのアイランドも `wire:ignore` で囲みます。** 渡すのはそれだけです: 囲んでいないアイランドは、束縛されても、コンポーネントの次の描画で空になります。
- **ルートと volume はコンポーネントの外に置きます。** Livewire が外して入れ直す部分の中の volume は、2 回目に拒否され（`will not graft: another volume already holds "card"`）、新しいマークアップが古い値を表示します。
- **値はイベントで行き来します。** コンポーネントへは、状態のメソッドで `Livewire.dispatch("rename", { name: this.draft })`、コンポーネントのメソッドに `#[On('rename')]`。コンポーネントからは `$this->dispatch('profile-renamed', name: $name)` で、コンポーネントを囲む要素まで泡立ちます（`onprofile-renamed: renamed`）。値は `event.detail.name` です。
- **1 つの入力に付けるのは、`wire:model` か `data-wcs` のどちらかです。** 状態が入力に書いても `input` イベントは出ないので、Livewire は自分の値を持ったままになります。
- **`wire:navigate` の後の戻る**は、そのままでは 2 つの値を同時に見せます: 状態はページの seed から始まり、コンポーネントは最後に持っていた値を持っています。`wire:navigate` のリンクで進むときは、何も要りません: 新しい body のルートが、新しいページの値で始まります。
- **Content-Security-Policy。** wcstack の側は `script-src 'self'` で動きます。Livewire の既定のビルドは `wire:click` に `'unsafe-eval'` が要ります。`config/livewire.php` の `csp_safe` を有効にすると、どちらもそれ無しで動きます。

## React や Vue のコンポーネントの中のアイランド

ページを React や Vue で書いているチームが、カメラやソケットやストリームを使いたいだけなら、I/O ノードは状態なしでアダプター経由で動きます（[framework-adapter-integration.ja.md](./framework-adapter-integration.ja.md)）: まずそちらを見てください。アイランドは、そうしたページの中に `data-wcs` のマークアップを置くためのものです: サーバーが描くページでも使っているマークアップや、一方からもう一方へ移している途中のページで使います。ルートは、フレームワークが描く要素の外に置きます（Inertia のアプリなら、ルートビューの `#app` の隣）。サーバーの値は、上のとおり seed で渡します（そこでは `@json($page['props']['user'])`）。

```js
// bridge.js — React と Vue で共用する
const binder = () => globalThis[Symbol.for("wcstack.binder")];

// アイランド: el の中身は wcstack が描く。html は定数 — 値は状態を通す。戻り値は後始末
export function mountIsland(el, html) {
  el.innerHTML = html;
  const nodes = [...el.children];
  for (const node of nodes) binder()?.bind(node);
  return () => {
    for (const node of nodes) binder()?.release?.(node);
    el.replaceChildren();
  };
}

// props から状態へ、写しを渡す（Vue の props は Proxy で、structuredClone は受け付けない）
export async function writeState(path, value) {
  await customElements.whenDefined("wcs-state");
  const root = document.querySelector("wcs-state:not([mount])");
  await root.initializePromise;
  root.createState("writable", (state) => { state[path] = JSON.parse(JSON.stringify(value)); });
}
```

```jsx
// React
export function Island({ html, on, ...rest }) {
  const ref = useRef(null);
  useLayoutEffect(() => mountIsland(ref.current, html), [html]);
  useEffect(() => { // アイランドから泡立つイベント
    const el = ref.current;
    const entries = Object.entries(on ?? {});
    for (const [type, fn] of entries) el.addEventListener(type, fn);
    return () => { for (const [type, fn] of entries) el.removeEventListener(type, fn); };
  });
  return <div ref={ref} {...rest} />;
}

// コンポーネントの中で
useEffect(() => { writeState("user", user); }, [user]);
return <Island html={card} on={{ rename: (event) => save(event.detail) }} />;
```

```vue
<!-- Island.vue — イベントは <Island @rename="…"> で受ける -->
<script setup>
import { onBeforeUnmount, onMounted, useTemplateRef } from "vue";
import { mountIsland } from "./bridge.js";

const props = defineProps({ html: String });
const el = useTemplateRef("el");
let unmount;
onMounted(() => { unmount = mountIsland(el.value, props.html); });
onBeforeUnmount(() => unmount());
</script>

<template><div ref="el"></div></template>
```

- **コンポーネントのテンプレートではなく、HTML の文字列で書きます。** React と Vue は `<template>` を作り、子を `.content` ではなく要素そのものに足します: そこの `for:` や `if:` は何も描きません（4.35 から `[wcs/template-children]`）。また React は、wcstack が目印に置き換えた `<template>` を外そうとして失敗します（`removeChild` の `NotFoundError`）。
- **付けるたびに作り直します。** 手放したノードは束縛し直されません。React の Strict Mode は、開発時に effect・その後始末・もう一度 effect、と走らせます: ノードを持ち続けるアイランド —— `dangerouslySetInnerHTML` で置き、effect で `bind`、後始末で `release` するもの —— は、そこでは変わらなくなり、本番ビルドでは動きます。
- **値は props から状態へ、戻りはイベントで渡します。** Vue では `watch(() => props.user, (user) => writeState("user", user), { immediate: true })` と書きます。写しを渡さないと、状態への書き込みが props そのものを変えます。props から来たパスへ状態から書き込まず、利用者が入力中の値は別のキーに持ってください。effect（`watch`）は prop が変わったときに走り、Inertia は等しい値で返ってきた prop のオブジェクトを使い続けます: サーバーの値が変わらなければ、状態が変えた値はページに残ります。
- **ルートはコンポーネントより長生きします。** Inertia ではページよりも長生きし、その値も残ります。
- **クリック。** 5.0から、`onclick:` は要素で聞きます: 状態のハンドラは `event.currentTarget` からイベントを出せて、アイランドの外側のコンポーネントの `stopPropagation()` —— ダイアログの中身によくあります —— にも止められません。`#delegate` を付けたハンドラと、4.x で `#direct` の無いハンドラは、ルートで走ります: そこでの `event.currentTarget` はルートなので `event.target` から出し、その `stopPropagation()` には何も言わずに止められます。
- **マークアップは `.html` のファイルに置きます**（Vite なら `import card from "./card.html?raw"`）。lint は `.jsx` も `.vue` も読みません。そのファイルなら読み、隣の `wcstack.manifest.json` が [`stateSchema`](../packages/lint/README.ja.md#state-の契約を宣言するstateschema) を宣言していれば、パスを検査します。

## 自分の wcstack を動かしているページに置くウィジェット

ページは `<wcs-state>` を一度だけ定義します: 最初に評価した `@wcstack/state` の写しが定義し、2 つ目の写しは何もしません（`[wcs/package-twice]`、[timing-and-firing-contract.md §24](./timing-and-firing-contract.md)）。wcstack を動かしているページで `/auto` を読むウィジェットは、そのページの写し —— 版が何であれ —— で動き、ページが版を上げた日や、ウィジェットがより新しいものを要るようになった日に壊れます。マークアップをページの light DOM に置くウィジェットは、ページのルート（`#47`）とページのスタイルシートにも出会います。

ウィジェットに自分の [scoped custom element registry](./scoped-custom-element-registries.md) を持つ shadow root を与え、wcstack のタグはその registry に定義します。どのパッケージの `bootstrapXxx(config, registry)` も第 2 引数に registry を取り、`@wcstack/state` の `bootstrapState(config, registry)` も同じです:

```js
import { bootstrapState } from "https://esm.run/@wcstack/state@4.37.1";
import { bootstrapSse } from "https://esm.run/@wcstack/sse@4.37.1";

let registry = null;
function widgetRegistry() {
  if (registry === null) {
    registry = new CustomElementRegistry();
    bootstrapSse(undefined, registry);
    bootstrapState(undefined, registry);
  }
  return registry;
}

class PartnerWidget extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const shadow = this.attachShadow({ mode: "open", customElementRegistry: widgetRegistry() });
    shadow.innerHTML = `<wcs-state src="${new URL("./widget-state.js", import.meta.url)}"></wcs-state>…`;
  }
}
customElements.define("partner-widget", PartnerWidget);
```

- パッケージの主の入口（`bootstrapState` を export する）を import し、`/auto`（ページのグローバルな registry に定義する）は使いません。版は 4.37.1 以降に固定します。それより前では、ウィジェットの `for:` の行や `if:` の枝に置いたカスタム要素が、今のブラウザで空のままになります（#956）。
- shadow root はウィジェット自身のルートです: そこに状態の木が 1 つ、ページのものと並び、どちらのスタイルシートも相手に届きません。
- **ブラウザ。** scoped registry は Chrome / Edge 146・Safari 26・Firefox 159 から使えます（[scoped-custom-element-registries.md](./scoped-custom-element-registries.md)）。`new CustomElementRegistry()` が投げるところでウィジェットが何をするかを決めてください —— `community-hall` のものは、ページの写しで動く代わりに、会館のサイトのイベントへのリンクを出します。
- **Turbo。** Turbo のスナップショットはページの複製で、複製には shadow root がありません: そこから戻ったウィジェットは `connectedCallback` で始め直します。Turbo のプレビュー（`<html>` の `data-turbo-preview`）はすぐに捨てられるので、そこでは仮の表示にすれば接続を 1 本省けます。

## そうしたサイトの確かめ方

- **lint** は、`{{ }}` がサーバーの構文であるサーバーのテンプレートと、`<wcs-state>` を持たない断片を読みます。4.20 から `enableMustache: false` に従い、束縛はあるが状態の無いファイルを、検査せずに通すのではなく報告します（`wcs/state-absent`）。断片のパスを検査するには、ブラウザが受け取るとおりのページを lint します: サーバーを通して描き、断片をそのページに入れ、結果に `wcs-validate --root=<サイトの公開ディレクトリ>` をかけます。
- **diagnostics add-on**（`@wcstack/state` と `/auto` に入っています）は、何にも束縛されなかった差し込みのマークアップ（`[wcs/inserted-unbound]`）と、描いたページのキャッシュの写し（`[wcs/rendered-copy]`）、5.2 からは Turbo の morph が上書きした値（`[wcs/morphed-binding]`）、5.1 からは、前のページに束縛されたまま残った部分（`[wcs/kept-binding]`。束縛が `{{ }}` だけの部分は見つけません）を報告します。コンソールの警告で落ちる主な流れのテストが、どれも捕まえます。
- `@wcstack/testing` の**単体テスト**は `mount()` のたびに状態のモジュールを import し直すので、2 つのルートが 1 つのモジュールのオブジェクトを共有することは見えませんでした（4.20 で直りました）。happy-dom は `<template>` に appendChild した子を `.content` に入れますが、ブラウザはそうしません: JSX で書いた `for:` は、単体テストでは行を描き、ページでは描きません。ページからページへの流れと、コンポーネントの中のアイランドは、ブラウザで確かめます。
