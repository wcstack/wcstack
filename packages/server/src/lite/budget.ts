// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /packages/server-lite/src/budget.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================

export const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 2_147_483_647;

/** 描画の時間の上限 */
export class Budget {
  private readonly ends: number;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly ms: number) {
    this.ends = ms > 0 && ms <= MAX_TIMEOUT_MS ? Date.now() + ms : Infinity;
  }

  /** `promise` が時間の内に終わらなければ失敗する。{@link wait} が呼ばれた後は、止めない */
  async within<T>(promise: Promise<T>): Promise<T> {
    if (this.ends === Infinity) return promise;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_resolve, reject) => {
          this.timer = setTimeout(() => reject(new Error(
            `[@wcstack/server] renderToString timed out after ${this.ms} ms: the state did not load, or its $connectedCallback did not end. ` +
            'Raise or disable the limit with the "timeoutMs" option.',
          )), this.ms);
          this.timer.unref?.();
        }),
      ]);
    } finally {
      clearTimeout(this.timer);
    }
  }

  /** 要素が始めた仕事を、残りの時間だけ待つ。使い切ったら、それ抜きで描く（`@wcstack/server` と同じ） */
  readonly wait = async (work: Promise<unknown>): Promise<boolean> => {
    clearTimeout(this.timer);
    if (this.ends === Infinity) return work.then(() => true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = await Promise.race([
      work.then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), Math.max(1, this.ends - Date.now()));
      }),
    ]);
    clearTimeout(timer);
    if (!done) {
      console.warn(
        `[@wcstack/server] [wcs/ssr-pending-timeout] Work an element started during the render (the request of a <wcs-fetch>, a volume's $connectedCallback) did not finish within ${this.ms} ms: ` +
        'the page is rendered without its result, which loads on the client. Raise or disable the limit with the "timeoutMs" option.',
      );
    }
    return done;
  };
}
