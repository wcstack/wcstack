import { GuardCancel } from "../GuardCancel.js";
import { builtinParamTypes } from "../builtinParamTypes.js";
import { raiseError } from "../raiseError.js";
import { config } from "../config.js";
import { ISegmentInfo, SegmentType, IRouteMatchResult, GuardHandler, GuardData } from "../components/types.js";
import { createGuardContext } from "../guardContext.js";
import { decodeSegment } from "../normalizePathname.js";
import { BuiltinParamTypes } from "../types.js";

const weights: Record<SegmentType, number> = {
  'static': 2,
  'param': 1,
  'catch-all': 0
};

export interface RouteParseOptions {
  isIndex?: boolean;
  isFallback?: boolean;
  hasGuard?: boolean;
  guardFallback?: string | null;
  name?: string;
}

/**
 * NOTE: RouteCore / Route は `static wcBindable` を**宣言しない**
 * （docs/router-state-contract-design.md §5.1 / D2）。
 *
 * `<wcs-route>` は parse 時に clone された detached コントローラであり、live DOM に
 * 入るのは placeholder コメントとスタンプされた子ノードだけ。data-wcs は live DOM
 * 上の属性走査で結線する仕組みなので、宣言しても構造的に到達不能な「果たせない
 * 約束」になる。params / typedParams / routeName の観測面は live DOM に居る
 * `<wcs-router>` に集約した（Router.wcBindable）。
 *
 * `wcs-route:params-changed` / `wcs-route:active-changed` の dispatch は存置する —
 * RouteCore は EventTarget であり、Core 直接消費（signals の正式推奨形）と
 * ユニットテストの観測面として生きている。
 */
export class RouteCore extends EventTarget {
  private _target: EventTarget;
  private _parentCore: RouteCore | null = null;
  private _path: string = '';
  private _name: string = '';
  private _isFallbackRoute: boolean = false;
  private _segmentInfos: ISegmentInfo[] = [];
  private _absoluteSegmentInfos: ISegmentInfo[] | undefined;
  private _paramNames: string[] | undefined;
  private _absoluteParamNames: string[] | undefined;
  private _weight: number | undefined;
  private _absoluteWeight: number | undefined;
  private _segmentCount: number | undefined;
  private _params: Record<string, string> = {};
  private _typedParams: Record<string, any> = {};
  private _active: boolean = false;

  // Guard
  private _hasGuard: boolean = false;
  private _guardHandler: GuardHandler | null = null;
  private _guardFallbackPath: string = '';
  private _waitForSetGuardHandler: Promise<void> | null = null;
  private _resolveSetGuardHandler: (() => void) | null = null;
  private _guardHandlerLoadFailed: boolean = false;

  constructor(target?: EventTarget) {
    super();
    this._target = target ?? this;
  }

  get parentCore(): RouteCore | null {
    return this._parentCore;
  }

  set parentCore(value: RouteCore | null) {
    this._parentCore = value;
  }

  get path(): string {
    return this._path;
  }

  get name(): string {
    return this._name;
  }

  get isFallbackRoute(): boolean {
    return this._isFallbackRoute;
  }

  get isRelative(): boolean {
    return !this._path.startsWith('/');
  }

  get segmentInfos(): ISegmentInfo[] {
    return this._segmentInfos;
  }

  private _checkParentCore<T>(
    hasParentCallback: (parentCore: RouteCore) => T,
    noParentCallback: () => T
  ): T {
    if (!this._isFallbackRoute) {
      if (this.isRelative && !this._parentCore) {
        raiseError(`${config.tagNames.route} is relative but has no parent route.`);
      }
      if (!this.isRelative && this._parentCore) {
        raiseError(`${config.tagNames.route} is absolute but has a parent route.`);
      }
    }
    if (this.isRelative && this._parentCore) {
      return hasParentCallback(this._parentCore);
    } else {
      return noParentCallback();
    }
  }

  get absolutePath(): string {
    return this._checkParentCore<string>((parentCore) => {
      const parentPath = parentCore.absolutePath;
      return parentPath.endsWith('/')
        ? parentPath + this._path
        : parentPath + '/' + this._path;
    }, () => {
      return this._path;
    });
  }

  get absoluteSegmentInfos(): ISegmentInfo[] {
    if (typeof this._absoluteSegmentInfos === 'undefined') {
      this._absoluteSegmentInfos = this._checkParentCore<ISegmentInfo[]>((parentCore) => {
        return [
          ...parentCore.absoluteSegmentInfos,
          ...this._segmentInfos
        ];
      }, () => {
        return [...this._segmentInfos];
      });
    }
    return this._absoluteSegmentInfos;
  }

  get params(): Record<string, string> {
    return this._params;
  }

  get typedParams(): Record<string, any> {
    return this._typedParams;
  }

  get active(): boolean {
    return this._active;
  }

  get paramNames(): string[] {
    if (typeof this._paramNames === 'undefined') {
      const names: string[] = [];
      for (const info of this._segmentInfos) {
        if (info.paramName) {
          names.push(info.paramName);
        }
      }
      this._paramNames = names;
    }
    return this._paramNames;
  }

  get absoluteParamNames(): string[] {
    if (typeof this._absoluteParamNames === 'undefined') {
      this._absoluteParamNames = this._checkParentCore<string[]>((parentCore) => {
        return [
          ...parentCore.absoluteParamNames,
          ...this.paramNames
        ];
      }, () => {
        return [...this.paramNames];
      });
    }
    return this._absoluteParamNames;
  }

  get weight(): number {
    if (typeof this._weight === 'undefined') {
      let weight = 0;
      for (const info of this._segmentInfos) {
        weight += weights[info.type];
      }
      this._weight = weight;
    }
    return this._weight;
  }

  get absoluteWeight(): number {
    if (typeof this._absoluteWeight === 'undefined') {
      this._absoluteWeight = this._checkParentCore<number>((parentCore) => {
        return parentCore.absoluteWeight + this.weight;
      }, () => {
        return this.weight;
      });
    }
    return this._absoluteWeight;
  }

  get segmentCount(): number {
    if (typeof this._segmentCount === 'undefined') {
      let count = 0;
      for (const info of this._segmentInfos) {
        if (info.type !== 'catch-all') {
          count++;
        }
      }
      this._segmentCount = this._path === "" ? 0 : count;
    }
    return this._segmentCount;
  }

  get absoluteSegmentCount(): number {
    return this._checkParentCore<number>((parentCore) => {
      return parentCore.absoluteSegmentCount + this.segmentCount;
    }, () => {
      return this.segmentCount;
    });
  }

  parsePath(path: string, options: RouteParseOptions = {}): void {
    // 連続呼び出し時のセグメント累積を防ぐためリセット
    this._segmentInfos = [];
    this._absoluteSegmentInfos = undefined;
    this._paramNames = undefined;
    this._absoluteParamNames = undefined;
    this._weight = undefined;
    this._absoluteWeight = undefined;
    this._segmentCount = undefined;
    this._path = path;
    this._name = options.name || '';
    this._isFallbackRoute = options.isFallback || false;

    if (options.isIndex) {
      this._segmentInfos.push({
        type: 'static',
        segmentText: '',
        paramName: null,
        pattern: /^$/,
        isIndex: true
      });
    }

    const segments = path.split('/');
    for (let idx = 0; idx < segments.length; idx++) {
      const segment = segments[idx];
      // 末尾の空セグメントはスキップ（/parent/ のような場合）
      if (segment === '' && idx === segments.length - 1 && idx > 0) {
        continue;
      }
      if (segment === '*') {
        this._segmentInfos.push({
          type: 'catch-all',
          segmentText: segment,
          paramName: '*',
          // （セグメントはデコード済み: `%0A` の改行も受ける）
          pattern: new RegExp('^(.*)$', 's')
        });
        // Catch-all: matches remaining path segments
        break; // Ignore subsequent segments
      } else if (segment.startsWith(':')) {
        const matchType = segment.match(/^:([^()]+)(\(([^)]+)\))?$/);
        let paramName: string;
        let typeName: BuiltinParamTypes = 'any';
        if (matchType) {
          paramName = matchType[1];
          if (matchType[3] && Object.keys(builtinParamTypes).includes(matchType[3])) {
            typeName = matchType[3] as BuiltinParamTypes;
          }
        } else {
          paramName = segment.substring(1);
        }

        this._segmentInfos.push({
          type: 'param',
          segmentText: segment,
          paramName: paramName,
          pattern: new RegExp('^([^\\/]+)$'),
          paramType: typeName
        });
      } else if (segment !== '' || !options.isIndex) {
        // 空セグメントはindex以外の場合のみ追加（絶対パスの先頭 '' など）
        // 静的セグメントは書かれた文字そのもの: 正規表現の文字はエスケープする。そのまま正規表現にしていたので、
        // path="/v1.0" は /v1x0 に一致し、path="/c++" は SyntaxError で router ごと止まった（#694）。
        // 比べる相手はデコード済みの URL のセグメントなので（matchRoutes）、エンコードして書かれた path
        // （"/caf%C3%A9"）もデコードしておく
        this._segmentInfos.push({
          type: 'static',
          segmentText: segment,
          paramName: null,
          pattern: new RegExp(`^${decodeSegment(segment).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
        });
      }
    }

    this._hasGuard = false;
    if (options.hasGuard) {
      this._guardFallbackPath = options.guardFallback || '/';
      this.enableGuard();
    }
  }

  /**
   * guard を有効にする: guard 相がハンドラの設定を待つようにする。`guard` 属性（parsePath）と
   * `<wcs-guard-handler>`（parse）のどちらからも呼ばれる。リダイレクト先の既定は '/'。
   */
  enableGuard(): void {
    if (this._hasGuard) return;
    this._hasGuard = true;
    this._guardFallbackPath ||= '/';
    this._waitForSetGuardHandler = new Promise((resolve) => {
      this._resolveSetGuardHandler = resolve;
    });
  }

  setParams(params: Record<string, string>, typedParams: Record<string, any>): void {
    const wasActive = this._active;
    this._params = params;
    this._typedParams = typedParams;
    this._active = true;
    this._target.dispatchEvent(new CustomEvent("wcs-route:params-changed", {
      detail: { params, typedParams },
      bubbles: true,
    }));
    if (!wasActive) {
      this._target.dispatchEvent(new CustomEvent("wcs-route:active-changed", {
        detail: true,
        bubbles: true,
      }));
    }
  }

  clearParams(): void {
    const wasActive = this._active;
    this._params = {};
    this._typedParams = {};
    this._active = false;
    if (wasActive) {
      this._target.dispatchEvent(new CustomEvent("wcs-route:active-changed", {
        detail: false,
        bubbles: true,
      }));
    }
  }

  shouldChange(newParams: Record<string, string>): boolean {
    for (const key of this.paramNames) {
      if (this._params[key] !== newParams[key]) {
        return true;
      }
    }
    return false;
  }

  /**
   * guard 属性の有無（parsePath の options.hasGuard）。SSR の guard バリア
   * — guard 付きルートはサーバーで描かない（docs/ssr-router-design.md §2-4）—
   * がハンドラのロードを待たずに判定するために使う。
   */
  get hasGuard(): boolean {
    return this._hasGuard;
  }

  get guardHandler(): GuardHandler {
    if (!this._guardHandler) {
      raiseError(`${config.tagNames.route} has no guardHandler.`);
    }
    return this._guardHandler!;
  }

  set guardHandler(value: GuardHandler) {
    this._guardHandler = value;
    this._resolveSetGuardHandler?.();
  }

  /**
   * Guardハンドラのロードに失敗したことを通知し、guardCheck の待ちを解除する。
   * 解除後の guardCheck は guardHandler が未設定のため fallback パスへリダイレクトする。
   */
  notifyGuardHandlerLoadFailed(): void {
    this._guardHandlerLoadFailed = true;
    this._resolveSetGuardHandler?.();
  }

  /**
   * guard 相（components/types.ts の GuardResult を参照）。
   * - 空でない文字列 → その絶対パスへ動的リダイレクト（`guard` 属性より優先）
   * - falsy（false / undefined / null / ""）→ `guard` 属性のパスへ
   * - オブジェクト → 許可し、ロード済みデータとして返す（runGuardPhase が集約）
   * - true → 許可（データ無し = null）
   * - 例外・reject → falsy と同じく `guard` 属性のパスへ（5.0 から。読み込めなかったガードと同じく閉じる側に倒す。
   *   それまでは遷移ごと失敗し、URL だけ変わって前の画面が残った — #1010）。報告は runGuardPhase
   */
  async guardCheck(matchResult: IRouteMatchResult): Promise<GuardData | null> {
    if (this._hasGuard && this._waitForSetGuardHandler) {
      await this._waitForSetGuardHandler;
    }
    if (this._guardHandler) {
      const toPath = matchResult.path;
      const fromPath = matchResult.lastPath;
      let result: Awaited<ReturnType<GuardHandler>>;
      try {
        result = await this._guardHandler(toPath, fromPath, createGuardContext(matchResult));
      } catch (error) {
        throw new GuardCancel('Navigation cancelled: the guard failed.', this._guardFallbackPath, { error });
      }
      if (typeof result === 'string' && result !== '') {
        throw new GuardCancel('Navigation cancelled by guard.', result);
      }
      if (!result) {
        throw new GuardCancel('Navigation cancelled by guard.', this._guardFallbackPath);
      }
      return typeof result === 'object' ? result : null;
    } else if (this._hasGuard && this._guardHandlerLoadFailed) {
      // guardHandler のロードに失敗した場合は fallback パスへ
      throw new GuardCancel('Navigation cancelled: guard handler failed to load.', this._guardFallbackPath);
    }
    return null;
  }
}
