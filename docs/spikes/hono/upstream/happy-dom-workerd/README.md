# happy-dom を workerd（Cloudflare Workers）で動かしたときの `new Window()` の失敗

happy-dom 21.0.4 の `new Window()` が、workerd（`wrangler dev`、`nodejs_compat`）で必ず投げる件の再現と、happy-dom 側の直し方の案。wcstack を使わない、happy-dom だけの形。[wcstack/wcstack#852](https://github.com/wcstack/wcstack/issues/852) の 1 の根で、wcstack 側は [#853](https://github.com/wcstack/wcstack/pull/853) で避けている。

happy-dom に報告済み: [capricorn86/happy-dom#2657](https://github.com/capricorn86/happy-dom/issues/2657)（2026-12-09）。本文は [issue-body.md](issue-body.md)（wcstack には触れていない）。

## 何が起きるか

`Window` のコンストラクターが `setupVMContext` で `VM.createContext(this)` → `VMGlobalPropertyScript.runInContext(this)` をする。workerd の `node:vm` はスタブで、`createContext(obj)` は `obj` を文脈にせず別のオブジェクトを返し、`runInContext` は必ず投げる。JavaScript の評価が無効（既定）でも同じ。

## 直し方の案

`createContext` の後に `VM.isContext(this)` を見て、文脈になっていなければ、VM のスクリプトの代わりにこの realm から同じ名前の値（関数とオブジェクト。realm の global は除く）を置く — `GlobalWindow` と同じ形。Node では window はこれまでどおり VM の文脈になる。

## 走らせ方

```sh
node run.mjs                                            # そのままの happy-dom（../wcstack-server-runtimes/node_modules のもの）
node make-patched.mjs                                   # 直し方を当てた写しを .patched/node_modules に作る
CONFIGS=wrangler.patched.jsonc node run.mjs             # その写しで
```

| | workerd（wrangler 4.172.0） | Node 22.19 |
|---|---|---|
| そのまま | 500 `TypeError: The "contextifiedObject" argument must be an vm.Context` | 動く（window は VM の文脈） |
| 直し方を当てた写し | 200（HTML を描け、`window.Array === Array`） | 動く（window は VM の文脈のまま） |
