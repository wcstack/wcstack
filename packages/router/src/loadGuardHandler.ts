import { GuardHandler } from "./components/types.js";
import { IRoute } from "./components/types.js";
import { raiseError } from "./raiseError.js";
import { config } from "./config.js";

type ScriptModule = { default?: unknown };

const CSP_GUIDE = "https://github.com/wcstack/wcstack/blob/main/docs/csp.md";

/**
 * ガードスクリプトの評価失敗を、原因の分かるメッセージに変換する。
 *
 * CSP にブロックされた動的 import の rejection は CSP に一切言及しないため、
 * ブロックされた事実は securitypolicyviolation の観測（`cspBlocked`）でしか取れない。
 * 真ならブロック確定として対処方法を書き、偽なら構文エラー等と区別できないので
 * 元のエラーを主にして CSP は参照先を添えるに留める。
 *
 * blob: の import は、router を読み込んだ `<script>` の nonce を引き継ぐので、そこに nonce を
 * 付ければ通る（docs/csp.md §5）。nonce を付けられない構成なら、`src=` で外部ファイルに出せば
 * blob: を経由しない（5.0、#1003）。
 */
function describeImportFailure(error: unknown, firstError: unknown, cspBlocked: boolean): string {
  if (cspBlocked) {
    return `The guard <script> was blocked by Content-Security-Policy. ` +
      `An inline guard script is evaluated through a blob: URL: move it to a file ` +
      `(<${config.tagNames.guardHandler} src="./guard.js">), give the page's nonce to the <script> that loads @wcstack/router, ` +
      `or allow blob: in script-src. See ${CSP_GUIDE}`;
  }
  const detail = `loadGuardHandler: failed to import guard script. ` +
    `data: URL error: ${(error as Error)?.message ?? String(error)}` +
    (firstError ? `. Blob URL error: ${(firstError as Error)?.message ?? String(firstError)}` : '');
  // 解決できない import（Chromium "Failed to resolve module specifier"、Firefox "… specifier …"、
  // WebKit "does not resolve"）: blob: URL が基準なので相対パスは解決できない。CSP は関係しない
  // （docs/seam-apps.md、ekiden-entry。state のインラインと同じ — community-hall）
  if (/specifier|does not resolve/i.test(detail)) {
    return `${detail}. A guard <script> is evaluated from a blob: URL, against which a relative or ` +
      `root-relative import ("./x.js", "/js/x.js") does not resolve: import a full URL inside the guard function — ` +
      `await import(new URL("/js/x.js", location.href).href) — or a name the page's import map gives ` +
      `({ "imports": { "@app/": "/js/" } }) — or move the guard to a file (<${config.tagNames.guardHandler} src="./guard.js">), ` +
      `whose imports resolve against it.`;
  }
  return `${detail}. If this page sets a Content-Security-Policy, see ${CSP_GUIDE}`;
}

/**
 * `src=` のガード: `<wcs-state src>` と同じく、文書の基準 URL で解決して import する。サーバーでは、
 * レンダラーがその URL に当てるローカルのモジュールを読む（Node のローダーは http: を読めない）。
 */
async function importFile(src: string): Promise<GuardHandler | null> {
  const url = new URL(src, document.baseURI).href;
  const target: string = (globalThis as any)[Symbol.for("wcstack.ssr.resolveModule")]?.(url) ?? url;
  let mod: ScriptModule;
  try {
    mod = await import(/* @vite-ignore */ target) as ScriptModule;
  } catch (e) {
    raiseError(`loadGuardHandler: failed to import "${src}" (${url}): ${(e as Error)?.message ?? String(e)}`, { cause: e });
  }
  return typeof mod.default === "function" ? mod.default as GuardHandler : null;
}

async function importModule(script: HTMLScriptElement, route: IRoute): Promise<GuardHandler | null> {
  let scriptModule: ScriptModule | null = null;
  let firstError: unknown = null;
  // devtools での識別用 sourceURL suffix。
  // uuid を使う: Route インスタンスでは constructor で getUUID() により必ず設定される。
  // partial mock 等で undefined の可能性に備えて空文字列フォールバックを置く。
  const routeTag = route.uuid || "";
  const sourceURL = routeTag ? `wcs-guard-handler:${routeTag}` : `wcs-guard-handler`;
  const sourceComment = `\n//# sourceURL=${sourceURL}\n`;
  const scriptText = script.text + sourceComment;
  // import() の失敗が CSP 由来かを判別するため、評価の間だけ違反を購読する。
  // blob: と data: はどちらも script-src で拒否されるので、両分岐を1つの観測で覆える。
  let cspBlocked = false;
  const onViolation = (event: Event) => {
    if ((event as SecurityPolicyViolationEvent).effectiveDirective.startsWith("script-src")) {
      cspBlocked = true;
    }
  };
  document.addEventListener("securitypolicyviolation", onViolation);
  try {
    if (typeof URL.createObjectURL === 'function') {
      const blob = new Blob([scriptText], { type: "application/javascript" });
      const url = URL.createObjectURL(blob);
      try {
        scriptModule = await import(url) as ScriptModule;
      } catch (e) {
        // Blob URL import failed (e.g. happy-dom), fall through to data: URL
        firstError = e;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (!scriptModule) {
      // Fallback: Base64 data: URL (for test environments). The bytes go into the binary string in chunks: spread
      // into one call (String.fromCodePoint(...bytes)), every byte was an argument, and a script past some tens of
      // kilobytes went over the engine's limit — a RangeError, and the guard never loaded (5.0)
      const bytes = new TextEncoder().encode(scriptText);
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const b64 = btoa(binary);
      try {
        scriptModule = await import(`data:application/javascript;base64,${b64}`) as ScriptModule;
      } catch (e) {
        // Firefox は違反イベントを import の失敗より後（次のタスク）に出す（Chromium と WebKit は先）。
        // 判定の前に 1 タスク待って、どのエンジンでも CSP を観測できるようにする
        await new Promise((resolve) => setTimeout(resolve));
        // 両 import が失敗した場合、Blob URL 側の元エラーを cause として失わないように包む
        // （Blob URL も失敗していなければ firstError は null）
        raiseError(describeImportFailure(e, firstError, cspBlocked), { cause: firstError ?? e });
      }
    }
  } finally {
    document.removeEventListener("securitypolicyviolation", onViolation);
  }
  if (scriptModule && typeof scriptModule.default === 'function') {
    return scriptModule.default as GuardHandler;
  }
  return null;
}

export function loadGuardHandler(source: HTMLScriptElement | string, route: IRoute): void {
  (typeof source === "string" ? importFile(source) : importModule(source, route)).then(handler => {
    if (handler) {
      route.guardHandler = handler;
    } else {
      // default export が関数でない: 黙ってリダイレクトに倒すと理由が分からないので知らせる
      console.error(`${config.tagNames.guardHandler}: ${typeof source === "string" ? `"${source}"` : `the <script type="module">`} has no default-exported function, so the route's guard redirects every navigation.`);
      // ハンドラが取得できなかった場合は guardCheck の待ちを解除する
      route.notifyGuardHandlerLoadFailed();
    }
  }).catch(err => {
    console.error('loadGuardHandler failed:', err);
    // import 失敗時も guardCheck の待ちを解除する
    route.notifyGuardHandlerLoadFailed();
  });
}
