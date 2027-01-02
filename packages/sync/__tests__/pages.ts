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
import { claimVolume, rootEngineCreated } from "../../state/src/scopes/volume";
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

type Mounted = { s: any; t: any; drain(): void; leave(): void };
/** A page with this state. `s`: as its code writes it; `t`: what is there. */
export function mount(definition: any): Mounted {
  const e = new Engine(copyState(definition), new DirtyStrategy());
  hooks.element!(e, "mounting");
  hooks.element!(e, "connected");
  return { s: e.proxy, t: e.target, drain: () => e.drain(), leave: () => void hooks.element!(e, "disconnected") };
}

/** The same states as rooms of one page: each `<wcs-state mount="rooms.<name>">`. `s` and `t` are the room's own. */
export function mountRooms(definitions: Record<string, any>): { e: Engine; rooms: Record<string, Mounted> } {
  const root = {} as Node,
    e = new Engine({}, new DirtyStrategy()),
    inner: Record<string, any> = {};
  for (const [name, definition] of Object.entries(definitions)) {
    const attributes: Record<string, string> = { mount: `rooms.${name}` };
    const el = { isConnected: true, phase() {}, getAttribute: (n: string) => attributes[n] ?? null, hasAttribute: (n: string) => n in attributes, constructor: {} };
    void claimVolume(el as any, root)!.start({ ...copyState(definition), $connectedCallback() { inner[name] = this; } }, () => {});
  }
  rootEngineCreated(e, root);
  hooks.element!(e, "connected");
  const leave = (): void => void hooks.element!(e, "disconnected");
  return { e, rooms: Object.fromEntries(Object.entries(inner).map(([name, s]) => [name, { s, t: (e.target as any).rooms[name], drain: () => e.drain(), leave }])) };
}
