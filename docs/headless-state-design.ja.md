# 設計: state を DOM なしで動かす入口（`@wcstack/state/headless`）
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

[English](./headless-state-design.md)

- **状態**: 5.1 に入った。2026-12-27 に提案し、同じ日に著者が §6 をすべて推奨どおりに決めた。
- **一言で**: ページの `state.js` を、サーバーでそのまま計算に使えるようにする。`<wcs-state>` も happy-dom も要らない。
- **動機**: wcstack のアプリを MCP サーバーとして提供する研究。確定申告アプリの `state.js` を変えずに Cloudflare Workers で動かし、Muse から呼んで正しい結果を得た（2026-12-27）。ただし当時は公開された入口が無く、エンジンを `src` から束ねて使った。

---

## 1. 使い方

```js
import { createHeadlessState } from "@wcstack/state/headless";
import definition from "./state.js";              // ページと同じファイル

export function calculate(input) {
  const state = createHeadlessState(definition);  // 要求ごとに 1 つ
  state.write((s) => { s.withholding = input.withholding; });
  return state.read((s) => ({ refund: s.refundAmount }));
}
```

| API | 内容 |
|---|---|
| `createHeadlessState(definition)` | 定義の写しから state を 1 つ作る |
| `.read(fn)` | 読み取り専用で `fn(s)` を呼び、返り値を返す。書くと throw |
| `.write(fn)` | 書き込みもできる形で `fn(s)` を呼び、返り値を返す |

`s` はページのメソッドの `this` と同じもので、パス・getter・`$getAll`・`$resolve` が使える。書いた後の getter は、同じ `fn` の中でも新しい値を返す。名前は `@wcstack/testing` の `state().read` / `.write` に合わせた。型は `defineState` の `WcsThis<T>` を使う。

## 2. 動くものと動かないもの

| 宣言 | headless での扱い |
|---|---|
| データ、getter / setter、メソッド、`$getAll`・`$setAll`・`$resolve`・`$update`・`$eq` | 動く |
| `$listKeys`、`$recursion` | 動く（アドオンを束ねる）。`$recursion` の宣言の検査のうち `diagnostics` が行う 3 つは無い |
| `$watch`、`$stream` | 宣言は受けるが動かない。`$stream` の値は `initial` のまま。`@wcstack/server` の描画と同じ |
| `$connectedCallback`、`$disconnectedCallback` | 呼ばない。ページの始まりが無い |
| `this.$afterRender(fn)` | 受けるが呼ばない。描画が無い |
| `$command.x.emit()` | 受け手がいないので `[]` を返す |
| `$stateElement` | `null` |
| ボリューム、DCC、`bind-component`（`scopes`） | 使えない。`$features: ["scopes"]` は throw |

**`$watch` に頼る値は headless で古いままになる。** 導ける値は getter に書く。README にこの表を載せる。

## 3. 定義は写して使う

エンジンは渡された定義オブジェクトに書き込む。サーバーでは 1 つのモジュールを全要求が共有するので、写さないと **前の利用者の入力が次の利用者に見える**。写しは入口が必ず行い、省く選択肢は置かない。

- プレーンなオブジェクトと配列は、入れ子まで写す。getter / setter は記述子のまま写す。
- クラスのインスタンス、`Date`、関数は参照を共有する。中を書き換えると要求をまたぐので、README で注意する。
- `structuredClone` は使わない。関数で失敗し、クラスのプロトタイプを黙って落とすため。
- クラスで書いた state のために、定義のプロトタイプを引き継ぐ。
- 凍結された定義の写しは書けるようにする（試作では書くと throw した）。

## 4. 成果物: 独立した 1 ファイル

`dist/headless.js` を、`index.esm.js` と同じ独立したバンドルにする。main（5.0.0）で両方を作って測った（gzip。値は試作のもので、実装した A は 21,851 B）。

| 案 | headless が読む量 | `split/core.js` への影響 |
|---|---|---|
| **A. 独立したバンドル（採用）** | 21,770 B | なし |
| B. split ビルドに入口を足す | 27,238 B | 24,820 B から 25,691 B（+3.5 %）。サイズの検査の +3 % を超える |

B では、共有のために core のチャンクが割り直され、headless を使わないページまで重くなる。A は `core.min.js`（上限まで 3 B）も変えない。

A の内訳は、エンジンだけで 9,206 B、`temporal`・`list-keys`・`recursion` を足して 15,603 B、エラー文を足して 21,770 B。サーバーでは番号だけのエラーより文のほうが役に立つので、エラー文も入れる。

アドオンを後から足す口は置かない。別のビルドのアドオンは `[wcs/feature-foreign]` で断られ、残りのアドオンは DOM のためのものだから。

## 5. 試作で確かめたこと

素の Node 22 で、上の A を使った。

- 確定申告アプリの乱数入力 500 件で、4.37.1 のエンジンを束ねた版と全結果が一致した。後者は、別の 800 件でブラウザの画面と一致している。
- 同じ定義から作った 2 つの state と元の定義は、入れ子の配列に書いても互いに影響しない。
- 生成、書き込み、読み取りの 1 組が 0.036 ms（小さな state、2 万回の平均）。2 万個を捨てた後のヒープの増加は 1.8 MB。
- 存在しないパス、読み取り専用での書き込み、setter の無い getter への書き込みは、文つきのエラーになる。
- エンジンのほか `list-keys`・`recursion` は `document` を参照しない。`temporal` は要素の接続を受ける所だけが参照する。v1 は接続しないので通らない。

## 6. 決めたこと（2026-12-27、すべて推奨どおり）

| | 論点 | 決定 |
|---|---|---|
| **H1** | 名前 | `@wcstack/state/headless` と `createHeadlessState`。`createState` は要素のメソッドと同名で紛れる |
| **H2** | `$watch`・`$stream` を動かすか | **v1 では動かさない**。動かすには接続・切断・落ち着くのを待つ API が要り、要求ごとの計算には不要。要る例が出たら `connect()` として足す |
| **H3** | 出す版 | 5.1（追加だけなので minor） |

## 7. 実装の範囲

1. `src/headless.ts`、`build.mjs` の入口と `.d.ts`、`package.json` の `exports`。
2. `read` は `mangle.mjs` に無いが `write` はある。**返すオブジェクトの両方の名前を引用符つきで書く**。試作では `write` が短縮されて消えた。
3. テスト: DOM の無い環境（`@vitest-environment node`）で、§2 の表の各行、§3 の隔離、束ねた成果物での同じ確認。
4. `public-surface.test.ts` に入口を足す。サイズと結合の検査に項目を足す（ゲートの入力の変更なので PR に理由を書く）。
5. README（日英）、`CHANGELOG.md`、`CLAUDE.md`、wcstack-skill。

## 8. この設計に含めないもの

- MCP の道具の宣言の書き方。2 つ目のアプリで試してから決める。
- `<wcs-state src>` の解決、`<wcs-fetch>` などの要素。ページを丸ごと動かすのは `@wcstack/testing` と `@wcstack/mcp` の仕事。

## 9. 変更の知らせ: `subscribe` と `version`（5.1）

React や Vue で書いた画面が、同じ state のファイルで計算するためのもの。2026-12-27 に決めた。

| API | 内容 |
|---|---|
| `.subscribe(fn)` | 変更の後に `fn()` を呼ぶ。やめる関数を返す |
| `.version` | 変更のたびに別の値になる。`===` で比べるためだけのもの |

| 書き込み | 知らせ |
|---|---|
| `write(fn)` の中 | `write` が返る前に 1 回。何度書いても、`write` が入れ子でも 1 回 |
| メソッドの `await` の後 | マイクロタスクごとに 1 回 |
| 同じ値、または書き込みなし | なし。`version` も変わらない |
| 途中で throw した `write` | 書けた分があれば 1 回。例外は呼び出し元へ渡る |
| 購読の中 | 次のマイクロタスクで 1 回。購読どうしが呼び合わない |
| パスを通らない書き込み（`s.o.x = 1`） | なし。ページと同じ |

**`write` が返る前に知らせる。** React は、イベントハンドラが返るとすぐに、制御された入力欄を前の値へ戻す。知らせを 1 マイクロタスク遅らせると、その後に新しい値が入り、カーソルが末尾へ飛んだ。`hello` の 2 文字目の後に「XYZ」と打つと、`heXYZllo` ではなく `heXlloYZ` になる。`e2e/tests/headless-frameworks.spec.ts` が実ブラウザで固定する。

**`version` は連番ではなくオブジェクトにする。** エンジンは配列やオブジェクトの中を書き換えるので、React は参照では比べられない。フックは、それらを `version` で比べ、数値や文字列は値で比べる。連番だと、次に読んだ数値とたまたま等しいときに変更を見落とす。

購読が throw したら報告し、残りは呼ぶ。パスを指定した購読は無い。getter の依存を追うには、`$watch` を動かすのと同じものが要るため。React と Vue のフックは README の例にとどめ、パッケージにはしない。

エンジンの drain の終わり（`hooks.drained`）を使い、待っているものがあれば `write` がその場で drain する。費用は `dist/headless.js` の gzip で 132 B と、試作での書き込みと読み取り 1 組あたり約 0.3 µs。購読の有無によらない。ほかの入口の動きは変わらない。
