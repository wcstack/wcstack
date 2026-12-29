import { exploreOneResource, type OneResource } from "./one-resource";

/**
 * 「要素 1 つを、ページに 1 つしかない状態（全画面・ポインターロック・Picture-in-Picture）に入れる」Core の全列挙。
 *
 * 状態の持ち主はブラウザが決め、頼みには後から順に答える。Core の外からも変わる（Esc、ページの別の要素）。
 * ゴーストは、最後に頼まれたことと、その頼みの結果だけ。
 */
export interface Ask {
  readonly enter: boolean;
  /** 頼んだときの操作の番号。最後の操作の番号と違えば、もう誰も待っていない。 */
  readonly op: number;
  /** 頼んだ後に破棄された。 */
  disposed: boolean;
  settle(ok: boolean): void;
}
/** Core が使うブラウザ。パッケージの試験は、これを document や要素の形に包む。 */
export class Page {
  /** 今その状態にある要素。 */
  holder: object | null = null;
  readonly asked: Ask[] = [];
  /** Core が付けたままの受け手の数。 */
  listeners = 0;
  /** 最後に頼まれたこと。外から変えられたら none。 */
  last: "none" | "enter" | "exit" | "dispose" = "none";
  op = 0;
  /** 最後に終わった操作の errorInfo.code。undefined は「決まっていない」（破棄の後）。 */
  code: string | null | undefined = null;
  watching = false;
  unwanted = false;
  constructor(
    /** この Core の対象。 */
    readonly target: object,
    private readonly answers: "promise" | "event",
    private readonly tell: (event: "change" | "error", before: object | null) => void,
  ) {}
  enter(): Promise<void> | undefined {
    if (this.last !== "enter") this.unwanted = true;
    return this.ask(true);
  }
  leave(): Promise<void> | undefined {
    if (this.last !== "exit") this.unwanted = true;
    return this.ask(false);
  }
  move(holder: object | null): void {
    const before = this.holder;
    if (before === holder) return;
    this.holder = holder;
    this.tell("change", before);
  }
  answer(ok: boolean): void {
    const { enter, op, disposed, settle } = this.asked.shift()!;
    if (op === this.op) {
      this.code = ok ? null : "not-allowed";
      if (!ok && enter === (this.last === "enter")) this.last = "none";
    }
    // イベントは、誰の要求への答えかを言わない: 破棄の前の要求が後から通ったら、外から入ったのと同じに見える
    if (ok && enter && disposed && this.answers === "event" && this.last === "exit") this.last = "none";
    if (ok) this.move(enter ? this.target : null);
    else if (this.answers === "event") this.tell("error", this.holder);
    settle(ok);
  }
  private ask(enter: boolean): Promise<void> | undefined {
    const { op } = this;
    if (this.answers === "event") {
      this.asked.push({ enter, op, disposed: false, settle: () => {} });
      return undefined;
    }
    return new Promise((resolve, reject) => {
      this.asked.push({ enter, op, disposed: false, settle: (ok) => (ok ? resolve() : reject(new DOMException("denied", "NotAllowedError"))) });
    });
  }
}
export interface TargetCore {
  readonly core: EventTarget & { readonly active: boolean; readonly errorInfo: { readonly code: string } | null };
  observe(): void;
  request(found: boolean): void;
  exit(): void;
  dispose(): void;
  /** 鍵に入れる内部の状態。 */
  inside(): unknown;
}
interface World extends TargetCore { readonly page: Page }

export interface OneTarget {
  readonly prefix: string;
  readonly outputs: OneResource<World>["outputs"];
  readonly answers: "promise" | "event";
  /** 対象の要素。 */
  target(): object;
  make(): TargetCore;
  readonly tell: (page: Page, event: "change" | "error", before: object | null) => void;
  /** 解除の命令が答えを返さない（exitPointerLock）なら false: 頼んだ時に済んだことになり、断られもしない。 */
  readonly exitTells?: boolean;
  /** 見ている間に付いている受け手の数。 */
  readonly listeners: number;
}

const OTHER = {};
export function exploreOneTarget(config: OneTarget, options: { reentrant: boolean; depth?: number; onPage(page: Page): void }) {
  /** 答えを待つ頼みは 2 つまで。イベントで答えるブラウザは、どの要求への答えかを言わないので、要求は 1 つまで。 */
  const full = (page: Page, command: string): boolean => page.asked.length >= (command === "exit" || config.answers === "promise" ? 2 : 1);
  const exitTells = config.exitTells ?? config.answers === "promise";
  const outside = (page: Page, holder: object | null): void => {
    if (page.asked.length === 0 && page.last !== "dispose") page.last = "none";
    page.move(holder);
  };
  const resource: OneResource<World> = {
    prefix: config.prefix,
    outputs: config.outputs,
    make() {
      const page: Page = new Page(config.target(), config.answers, (event, before) => config.tell(page, event, before));
      options.onPage(page);
      return { ...config.make(), page };
    },
    commands: {
      observe: (w) => { w.page.watching = true; w.observe(); },
      request: ({ page, request }) => { page.last = "enter"; page.op++; request(true); },
      requestNothing: ({ page, request }) => { page.last = "none"; page.op++; page.code = "invalid-argument"; request(false); },
      exit: ({ page, exit }) => {
        page.last = "exit";
        // 解除するものがまだ無ければ、待っている頼みはそのまま（断られたら、それを error で知らせる）。許されたら、すぐに解除する
        if (page.holder !== null) {
          page.op++;
          if (!exitTells) page.code = null;
        }
        exit();
      },
      dispose: ({ page, dispose }) => { page.last = "dispose"; page.op++; page.code = undefined; page.watching = false; for (const ask of page.asked) ask.disposed = true; dispose(); },
    },
    refuses: ({ page }, command) => command !== "observe" && command !== "dispose" && (!page.watching || full(page, command)),
    happens: ({ page }) => ({
      ...(page.asked.length > 0 && { grant: () => page.answer(true) }),
      ...(page.asked.length > 0 && (page.asked[0]!.enter || exitTells) && { deny: () => page.answer(false) }),
      ...(page.holder !== null && { esc: () => outside(page, null) }),
      ...(page.holder !== OTHER && { other: () => outside(page, OTHER) }),
    }),
    key: ({ core, page, inside }) => [core.active, core.errorInfo?.code, inside(), page.holder === null ? null : page.holder === OTHER ? "other" : "target",
      page.asked.map(({ enter, op, disposed }) => [enter, op === page.op, disposed]), page.last, page.code, page.watching, page.listeners],
    now: ({ core, page }) => ({
      ActiveIsFact: !core.active || (page.watching && page.holder === page.target),
      AsksOnlyWanted: !page.unwanted,
      ListensWhileWatching: page.listeners === (page.watching ? config.listeners : 0),
    }),
    async quiet({ page }) {
      while (page.asked.length > 0) {
        page.answer(true);
        for (let i = 0; i < 12; i++) await null;
      }
    },
    then: ({ core, page }) => ({
      LastWins: (page.last !== "enter" || (page.holder === page.target && core.active)) && (page.last !== "exit" || page.holder !== page.target),
      ErrorIsLast: page.code === undefined || (core.errorInfo?.code ?? null) === page.code,
    }),
  };
  return exploreOneResource(resource, { ...options, onWorld: ({ page }) => options.onPage(page) });
}
