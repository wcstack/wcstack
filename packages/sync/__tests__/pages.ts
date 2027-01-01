/** 仮想の時計の上のページ: 本物の状態エンジンと `remote`。通信は、試験が渡すもの（DOM も WebSocket も無い）。 */
import { afterEach, beforeEach, vi } from "vitest";
import { copyState } from "../../state/src/copy";
import { Engine } from "../../state/src/engine";
import { listKeys } from "../../state/src/features/list-keys";
import { recursion } from "../../state/src/features/recursion";
import { installRemote, remote } from "../../state/src/features/remote";
import { scriptGuard } from "../../state/src/features/script-guard";
import { temporal } from "../../state/src/features/temporal";
import { hooks, installFeatures } from "../../state/src/hooks";
import { DirtyStrategy } from "../../state/src/strategy/dirty";

export const tick = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

/** One side of the connection of a page: what `installRemote` takes. */
type Dial = (url: string, onPatch: (p: any) => void, onClose: (code: number) => void) => { close(): void; invoke(name: string, ...args: any[]): Promise<any> };
let dialing: Dial;
export const dial = (d: Dial): void => void (dialing = d);

/** 試験の間、時計は `tick` でだけ進む。 */
export function virtualTime(): void {
  let installed = false;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("document", { documentElement: { hasAttribute: () => false } });
    if (installed) return;
    installed = true;
    installFeatures([temporal, listKeys, recursion, scriptGuard, remote]);
    installRemote((url, _declaration, onPatch, onClose) => dialing(url, onPatch, onClose) as any);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
}

/** A page with this state. `s`: as its code writes it; `t`: what is there. */
export function mount(definition: any): { s: any; t: any; drain(): void; leave(): void } {
  const e = new Engine(copyState(definition), new DirtyStrategy());
  hooks.element!(e, "mounting");
  hooks.element!(e, "connected");
  return { s: e.proxy, t: e.target, drain: () => e.drain(), leave: () => void hooks.element!(e, "disconnected") };
}
