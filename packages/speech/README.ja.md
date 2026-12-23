# @wcstack/speech

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/speech` は wcstack エコシステム向けの、ヘッドレスな Web Speech コンポーネント2点セットです。

これらは視覚的な UI ウィジェットではありません。`@wcstack/fetch` がネットワークリクエストを、`@wcstack/geolocation` が現在地をリアクティブな状態に変えるのと同じように、ブラウザの Web Speech API を**リアクティブな状態に変える非同期プリミティブノード**です。

同一プロトコルの両半身となる2つのタグを提供します:

| タグ | API | 向き | プロトコル上の役割 |
|---|---|---|---|
| **`<wcs-speak>`** | SpeechSynthesis（TTS） | state → 音声 | command-token（state が発話を駆動） |
| **`<wcs-listen>`** | SpeechRecognition（STT） | 音声 → state | event-token（認識結果が state へ流れる） |

両者が1つのパッケージに同居していること自体が要点です。`<wcs-speak>` は **command 駆動の出力**、`<wcs-listen>` は **event 駆動の入力**のショーケース。両者を繋げば speak ⇄ listen のループになります。

いずれも [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md)（Core / Shell / Binding Contract）アーキテクチャに従います:

- **Core**（`SpeakCore` / `ListenCore`）はネイティブ API のラップ・データ正規化・ライフサイクル/permission 管理を担い、決して throw しません（失敗は `error` で表面化）。
- **Shell**（`<wcs-speak>` / `<wcs-listen>`）はそれを DOM 属性・ライフサイクル・宣言的コマンドに接続します。
- **Binding Contract**（`static wcBindable`）が観測可能な `properties`・書き込み可能な `inputs`・呼び出し可能な `commands` を宣言します。

## インストール

```bash
npm install @wcstack/speech
```

ビルドレス（CDN・両タグ登録）:

```html
<script type="module" src="https://esm.run/@wcstack/speech/auto"></script>
```

---

## `<wcs-speak>` — 音声合成

### 発話の2つの方法

`<wcs-speak>` は同じ「発話」という動作を、**いつ発火するか**が異なる2つのサーフェスで提供します:

```html
<!-- 1. reactive: status が変わるたびに発話（同値は再発話しない） -->
<wcs-speak data-wcs="say: status"></wcs-speak>

<!-- 2. imperative: command token 経由で、同じ文でも都度発話 -->
<wcs-speak data-wcs="command.speak: $command.announce"></wcs-speak>
```

```js
export default {
  $commandTokens: ["announce"],
  status: "準備完了。",
  onClick() {
    this.$command.announce.emit("もう一度クリックされました。");  // imperative — 同値でも発話
  },
};
```

| サーフェス | 発火条件 | 同値で再発話 | 用途 |
|---|---|---|---|
| `say`（reactive input） | 束縛値が**変化**したとき | しない（ガード） | ステータス・a11y アナウンス |
| `speak`（imperative command） | command が**起動**されたとき | する | 「クリックで読む」「もう一度読む」 |

> **ヒント:** `<input>` の value など高頻度ソースは、`<wcs-debounce>`（`source:` → `value:`）で落ち着かせてから `say` に束縛しないと、1キーストロークごとに発話します（`data-wcs` に `debounce` フィルタはありません）。`manual` 属性で `say` を完全にミュートできます（認識中の発話ミュート＝echo 回避のフックにもなります）。

### 単語境界ハイライト

`charIndex` / `spokenWord` は読み上げ中の単語に応じて更新されます。束縛すれば「いま読んでいる単語」をハイライトできます（カラオケ風）。

### 属性 / Inputs

| 属性 | Input | 型 | 既定 | 意味 |
|---|---|---|---|---|
| — | `say` | string | — | reactive: 新しい値を書くと発話 |
| `rate` | `rate` | number | `1` | 速度（0.1–10） |
| `pitch` | `pitch` | number | `1` | ピッチ（0–2） |
| `volume` | `volume` | number | `1` | 音量（0–1） |
| `voice` | `voice` | string | — | `name` で voice 選択 |
| `lang` | `lang` | string | — | BCP-47 言語タグ |
| `manual` | `manual` | boolean | `false` | `say` パスをミュート |

**`null` と `undefined`。** 属性に対応する入力（`rate`・`pitch`・`volume`・`voice`・`lang`・`manual`）は、`null` を「クリア」として扱います。属性を外し、入力は既定値に戻ります。`undefined` は「値が無い」で、属性を最初の書き込みの前の状態 — マークアップに書かれた値、無ければ属性なし — に戻します。どちらも文字列 `"null"` / `"undefined"` として書くことはありません（`@wcstack/state` は 5.0（未リリース）から、値の後の `undefined` を書きます。React 19 は値のあった prop を外したときに書き、直接の代入でも届きます）。`say` はどちらも無視します（発話するものが無いため）。

### 観測プロパティ（出力）

| プロパティ | 型 | 意味 |
|---|---|---|
| `voices` | `SpeechVoiceInfo[]` | 利用可能な voice（非同期で確定） |
| `speaking` | boolean | 発話中 |
| `paused` | boolean | 一時停止中 |
| `pending` | boolean | キューに発話あり |
| `charIndex` | number \| null | 読み上げ中の単語の位置 |
| `spokenWord` | string \| null | 読み上げ中の単語 |
| `error` | `WcsSpeakErrorDetail` \| null | 直近の失敗 |
| `errorInfo` | `WcsIoErrorInfo` \| null | `error` から派生するシリアライズ可能な失敗分類（`code` / `phase` / `recoverable`）。SpeechSynthesis のコード（[注意・制限](#注意制限)参照）。付加的で `error` の形状は不変 |
| `unsupported` | boolean | SpeechSynthesis 非対応 |

### コマンド

| コマンド | 意味 |
|---|---|
| `speak(text)` | 発話をキュー（現在の `rate`/`pitch`/… 属性を使用） |
| `cancel()` | キューをクリアして停止 |
| `pause()` / `resume()` | 一時停止 / 再開 |

### DOM トリガ（任意）

`autoTrigger` 有効時（既定）、`data-speaktarget="<id>"` を持つ要素のクリックで、その `data-speaktext`（無ければ textContent）を `<wcs-speak id="<id>">` で発話します。

```html
<wcs-speak id="tts"></wcs-speak>
<button data-speaktarget="tts" data-speaktext="こんにちは！">読み上げ</button>
```

---

## `<wcs-listen>` — 音声認識

```html
<!-- 接続時に自動開始し、transcript を state に束縛 -->
<wcs-listen lang="ja-JP" interim data-wcs="finalTranscript: transcript; interimTranscript: draft"></wcs-listen>

<!-- manual・continuous・command 駆動 -->
<wcs-listen manual continuous max-restarts="5"
  data-wcs="command.start: $command.listen; finalTranscript: transcript; listening: isListening"></wcs-listen>
```

`<wcs-geo>` と同様に二相を持ちます: **一発**認識（既定）と、**連続**セッション（`continuous` 属性）。ブラウザは無音でセッションを終了しますが、自動再開は **`max-restarts` でのオプトイン**です — `continuous` **単独**（既定 `max-restarts="0"`）では無音で再開**しません**。`max-restarts="5"` で最大5回の無音をまたぎます。この上限は意図的です（無制限再開は無限ループ/クォータ枯渇のリスク）。

> **マイクの自動起動。** `manual` を付けないと `<wcs-listen>` は接続時に `start()` を呼びます — タグを DOM に置くだけで認識が始まります（permission プロンプト→継続キャプチャ）。**明示的な `start()` / DOM トリガ / `trigger` 書き込みを要求したい場合は `manual` を付けてください。** `<wcs-geo>` の `manual` 慣習に倣っていますが、マイクキャプチャはよりプライバシー感度が高い点に注意。

### 属性 / Inputs

| 属性 | Input | 型 | 既定 | 意味 |
|---|---|---|---|---|
| `lang` | `lang` | string | — | BCP-47 言語タグ |
| `continuous` | `continuous` | boolean | `false` | セッション継続＋end で自動再開 |
| `interim` | `interim` | boolean | `false` | 途中経過の interim を出す |
| `max-restarts` | `maxRestarts` | number | `0` | 自動再開の上限（continuous） |
| `manual` | `manual` | boolean | `false` | 接続時に自動開始しない |
| — | `trigger` | boolean | — | モーメンタリ: `false`→`true` で開始 |

**`null` と `undefined`。** `<wcs-speak>` と同じく、属性に対応する入力（`lang`・`continuous`・`interim`・`maxRestarts`・`manual`）は `null` を「クリア」（属性を外し、入力は既定値に戻る）、`undefined` を「値が無い」（属性をマークアップに書かれた値、無ければ属性なしに戻す）として扱い、どちらも文字列 `"null"` / `"undefined"` として書くことはありません。`trigger` はどちらも無視します。

### 観測プロパティ（出力）

| プロパティ | 型 | 意味 |
|---|---|---|
| `interimTranscript` | string | 未確定の途中テキスト |
| `finalTranscript` | string | 蓄積された確定テキスト |
| `result` | `WcsListenResultDetail` \| null | 直近結果（transcript / confidence / alternatives / isFinal） |
| `listening` | boolean | セッション中 |
| `permission` | `"prompt"\|"granted"\|"denied"\|"unsupported"` | マイク permission |
| `error` | `WcsListenErrorDetail` \| null | 直近の失敗 |
| `errorInfo` | `WcsIoErrorInfo` \| null | `error` から派生するシリアライズ可能な失敗分類（`code` / `phase` / `recoverable`）。SpeechRecognition のコード（[注意・制限](#注意制限)参照）。付加的で `error` の形状は不変 |
| `unsupported` | boolean | SpeechRecognition 非対応。4.5 から、このページでマイクを使えないとき（secure context でない、Permissions-Policy が切っている）も。そのとき `permission` も `"unsupported"` になり、`start()` は理由を `error` に書く |

### コマンド

| コマンド | 意味 |
|---|---|
| `start()` | セッション開始（transcript をリセット）。止めたセッションがまだ終わりきっていなければ、それが終わったときに始まる（ブラウザは一度に 1 つしか動かさない）。前のセッションが後から返す結果は捨てる。4.36 から。それまで、この `start()` は失われた |
| `stop()` | 穏やかに停止（自動再開しない） |
| `abort()` | 即時停止 |

### DOM トリガ（任意）

`data-listentarget="<id>"` を持つ要素のクリックで、対象 `<wcs-listen>` の `start()` / `stop()` をトグルします。

---

## `:state()` による CSS スタイリング

`<wcs-speak>` と `<wcs-listen>` はそれぞれ、自分自身の boolean 出力ステートを
[`ElementInternals` の `CustomStateSet`](https://developer.mozilla.org/ja/docs/Web/API/CustomStateSet)
に反映します。そのため `data-wcs` バインディングやクラスの手動トグルなしに、CSS の
`:state()` 疑似クラスで直接スタイリングできます。

### `<wcs-speak>`

| ステート | on になる条件 |
|----------|----------------|
| `speaking` | `wcs-speak:speaking-changed` が `true` で発火（`false` でクリア） |
| `paused` | `wcs-speak:paused-changed` が `true` で発火（`false` でクリア） |
| `pending` | `wcs-speak:pending-changed` が `true` で発火（`false` でクリア） |
| `unsupported` | `wcs-speak:unsupported-changed` が `true` で発火（`false` でクリア） |
| `error` | `wcs-speak:error` が非 `null` の detail で発火（`null` でクリア） |

```css
wcs-speak:state(speaking) ~ .indicator { color: green; }
wcs-speak:state(unsupported) ~ .fallback { display: block; }
```

### `<wcs-listen>`

| ステート | on になる条件 |
|----------|----------------|
| `listening` | `wcs-listen:listening-changed` が `true` で発火（`false` でクリア） |
| `unsupported` | `wcs-listen:unsupported-changed` が `true` で発火（`false` でクリア） |
| `error` | `wcs-listen:error` が非 `null` の detail で発火（`null` でクリア） |

```css
wcs-listen:state(listening) ~ .mic-indicator { color: red; }
form:has(wcs-listen:state(error)) .banner { display: block; }
```

属性やクラスと異なり `:state()` は要素の外部から書き込めないため、この出力ステートが
入力と混同される心配がありません。

**対応ブラウザ**（新構文 `:state(x)`）: Chrome/Edge 125+、Safari 17.4+、Firefox 126+。
非対応の環境ではステートが一切 set されないだけです — `:state()` セレクタがマッチしなく
なりますが、各コンポーネント自体は通常どおり動作し続けます（graceful degradation・
never-throw）。これは特に `<wcs-listen>` の `unsupported` ステートで意味を持ちます。
SpeechRecognition 自体が Chrome 系のみの対応だからです（後述の「注意・制限」参照）——
`:state(unsupported)` はまさに、それ以外のブラウザでフォールバックを表示するために使う
セレクタです。

**SSR:** `:state()` は HTML にシリアライズできないため、サーバーレンダリングされた
マークアップの初期ペイントにはこれらのステートは乗りません（`@wcstack/server` は無改変）。
ハイドレーション前の見た目を制御したい場合は、代わりに
`wcs-speak:not(:defined)` / `wcs-listen:not(:defined)` と組み合わせてください。

### デバッグ

カスタムステートは DevTools の Elements パネルには表示されず、`attachInternals()`
は同一要素に 2 回呼べないため、コンソールから直接覗く手段がありません。そのための
デバッグ専用の補助を 2 つ用意しています:

- `el.debugStates` — 現在 on になっているステート名の**スナップショット**配列
  （例: `["speaking"]`）。`wc-bindable` の一部ではなく（バインド対象ではない）、
  形状も契約として保証されません — デバッグ用途にのみ使ってください。
- `debug-states` 属性（opt-in・既定 OFF）は、ステート変化を要素の
  `data-wcs-state-*` 属性にミラーします。Elements パネルを開いておけば、
  トグルのたびにハイライトされます:

  ```html
  <wcs-speak say="Hello" debug-states></wcs-speak>
  <wcs-listen debug-states></wcs-listen>
  ```

**CSS は `data-wcs-state-*` ではなく `:state()` に書いてください。** ミラーされた
属性は、DevTools を開いた状態でステート変化を可視化するためだけのものであり、
スタイリング用の正式なフックではありません。

## 注意・制限

- **4.8 から、`<wcs-listen>` は接続の 1 マイクロタスク後に決める**: 開始するか（`manual`）、どの `lang` / `continuous` / `interim` / `max-restarts` でかを、そのときの属性で（[タイミング契約](../../docs/timing-and-firing-contract.ja.md) §23）。`@wcstack/router` はパラメータだけの遷移でルートの要素を入れ直し、`@wcstack/state` が次のルートの入力を書くのはその後 — その場で始めると前のルートの言語で聞いていた。同じタスクの `stop()` / `abort()` は開始を取り消す。
- **セキュアコンテキスト必須。** 両 API とも HTTPS か `localhost` が必要。`<wcs-listen>` はさらにマイク permission が必要です。
- **ブラウザ対応。** SpeechSynthesis は広く対応。SpeechRecognition は Chrome 系のみ（`webkitSpeechRecognition`）で、それ以外では `<wcs-listen>` は `unsupported` を報告します。
- **SpeechSynthesis はグローバルシングルトン。** `<wcs-speak>` は切断時に `cancel()` しません（他インスタンスまで止まるため）。音声を止めるには明示的に `cancel()` を。切断された要素は追跡を止めますが、発話中の utterance は自然に完了します。
- **echo ループ。** `<wcs-listen>` → state → `<wcs-speak>` を繋ぐときは、認識中は発話をミュート（例: `manual` を束縛）して合成音声が再認識されないように。echo の例を参照。4.5 から、ページの `<wcs-listen>` が聞いている間に話し始めた `<wcs-speak>` は、要素ごとに 1 回警告します（`[wcs/speech-echo]`）。ミュートが無いと、聞いたものがまた話され、回るたびに長くなります。
- **`errorInfo`——付加的な失敗分類。** `error` と並んで、各要素は付加的なバインド可能出力 `errorInfo`（`WcsIoErrorInfo` = 安定した `code` / `phase` / `recoverable` / `message`）を公開します。同じ失敗から派生し（`error` の形状は不変）、成功時に `null` へクリアされます。2 つの要素は **異なる** code セット（SpeechRecognition と SpeechSynthesis の error enum）を持ち、どちらも `core/speechCapabilities.ts` に定義されています:
  - **`<wcs-listen>`**（`WCS_LISTEN_ERROR_CODE`・イベント `wcs-listen:error-info-changed`）: `capability-missing`（phase `probe`——SpeechRecognition 非対応）・`not-allowed`（`start`——`not-allowed` / `service-not-allowed`、マイク権限拒否）・`not-readable`（`start`——`audio-capture`、マイク読取不可）・`no-speech`（`execute`・recoverable——無音で検出なし）・`network-error`（`execute`・recoverable——`network`）・`aborted`（`execute`・recoverable——セッション中断）・`invalid-argument`（`start`——`language-not-supported` / `bad-grammar`）・`speech-error`（`execute`——その他コードへの防御的 fallback）。
  - **`<wcs-speak>`**（`WCS_SPEAK_ERROR_CODE`・イベント `wcs-speak:error-info-changed`）: `capability-missing`（phase `probe`——SpeechSynthesis 非対応）・`not-allowed`（`start`——合成不許可）・`aborted`（`execute`・recoverable——`canceled` / `interrupted`）・`not-readable`（`execute`——`audio-busy` は recoverable、`audio-hardware` は不可）・`network-error`（`execute`・recoverable——`network`）・`invalid-argument`（`start`——`language-unavailable` / `voice-unavailable` / `text-too-long` / `invalid-argument`）・`synthesis-failed`（`execute`——`synthesis-unavailable` / `synthesis-failed`）・`speech-error`（`execute`——防御的 fallback）。

  `WcsIoErrorInfo` 型と `WCS_LISTEN_ERROR_CODE` / `WCS_SPEAK_ERROR_CODE` 定数は export されます。

## ヘッドレス利用（`SpeakCore` / `ListenCore`）

どちらの Core もフレームワーク非依存で、カスタム要素なしに `@wc-bindable/core` の `bind()` 経由で利用できます:

```js
import { SpeakCore } from "@wcstack/speech";
const core = new SpeakCore();
core.speak("こんにちは。");
```

Core の構造サーフェスは wcstack I/O ノード横断の規範です([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.ja.md))。要素なしで signals に束縛するには [@wcstack/signals — Core を直接束縛する](../signals/README.ja.md#core-を直接束縛する要素なし) を参照。

## アクセシビリティ

**WCAG 1.4.2 Audio Control（レベル A）**: 合成音声も音声である — ユーザー操作なしに始まりうる・長く続きうるなら、システム音量と独立の可視の停止手段（`<wcs-speak>` の `pause` / `cancel` コマンド）を必ず用意する。合成音声はスクリーンリーダー自身の声とも正面衝突する: ユーザー自身のリーダーが読み上げるべき適切なマークアップの代わりに `<wcs-speak>` を使ってはならない（リーダーは*ユーザーが選んだ*声・速度・言語で話す）。認識側の `<wcs-listen>` は入力手段であり、モーションセンサーと同じ扱いを: 同じ操作への並行入力（タイピング）と、マイクを止める可視の手段（`stop` / `abort`）を常に用意する。

## ライセンス

MIT
