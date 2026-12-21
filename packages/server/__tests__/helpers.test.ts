import { describe, it, expect, afterEach } from 'vitest';
import { Window } from '@wcstack/happy-dom';
import { installGlobals, GLOBALS_KEYS } from '../src/render';

describe('GLOBALS_KEYS', () => {
  it('必要なブラウザグローバルが定義されている', () => {
    expect(GLOBALS_KEYS).toContain('document');
    expect(GLOBALS_KEYS).toContain('customElements');
    expect(GLOBALS_KEYS).toContain('HTMLElement');
    expect(GLOBALS_KEYS).toContain('Node');
    expect(GLOBALS_KEYS).toContain('NodeFilter');
    expect(GLOBALS_KEYS).toContain('Element');
    expect(GLOBALS_KEYS).toContain('DocumentFragment');
    expect(GLOBALS_KEYS).toContain('MutationObserver');
  });
});

describe('installGlobals', () => {
  let restore: (() => void) | null = null;

  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('happy-dom の globals を globalThis にセットする', () => {
    const window = new Window();
    restore = installGlobals(window);

    // happy-dom の document がグローバルにセットされている
    expect((globalThis as any).document).toBe(window.document);
    expect((globalThis as any).customElements).toBe((window as any).customElements);
  });

  it('restore で元のグローバルに戻る', () => {
    const originalDocument = (globalThis as any).document;
    const window = new Window();
    restore = installGlobals(window);

    expect((globalThis as any).document).toBe(window.document);

    restore();
    restore = null;

    expect((globalThis as any).document).toBe(originalDocument);
  });

  it('JavaScript の Blob には、URL.createObjectURL が base64 の data: URL を読み込みごとに別に返す（#850）', () => {
    const window = new Window();
    restore = installGlobals(window);

    // inline の状態（state の loadInnerScript）が作る Blob。本文の "." で Bun が JavaScript として読まなくならないよう base64
    const source = 'export default { message: "a dot." };';
    const first = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }));
    const second = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }));
    expect(first).toMatch(/^data:text\/javascript;base64,[A-Za-z0-9+/=]+$/);
    expect(Buffer.from(first.slice(first.indexOf(',') + 1), 'base64').toString('utf8')).toMatch(/^export default \{ message: "a dot\." \};\n\/\/\d+$/);
    expect(second).not.toBe(first);
    // data: URL の revoke は何もしない
    expect(() => URL.revokeObjectURL(first)).not.toThrow();
  });

  it('JavaScript でない Blob は、元の URL.createObjectURL が blob: URL を返す', () => {
    const window = new Window();
    restore = installGlobals(window);

    const url = URL.createObjectURL(new Blob(['hello'], { type: 'text/plain' }));
    expect(url).toMatch(/^blob:/);
    URL.revokeObjectURL(url);
  });

  it('この間の Blob で作ったものも元の Blob で作ったものも、instanceof Blob になる', async () => {
    const before = new Blob(['made before']);
    const window = new Window();
    restore = installGlobals(window);

    expect(before instanceof Blob).toBe(true);
    expect(new Blob(['made during']) instanceof Blob).toBe(true);
    expect(await new Blob(['made during']).text()).toBe('made during');
  });

  it('restore で URL.createObjectURL・URL.revokeObjectURL・Blob が復元される', () => {
    const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL, Blob: globalThis.Blob };
    const window = new Window();
    restore = installGlobals(window);

    restore();
    restore = null;

    expect(URL.createObjectURL).toBe(original.create);
    expect(URL.revokeObjectURL).toBe(original.revoke);
    expect(globalThis.Blob).toBe(original.Blob);
  });
});
