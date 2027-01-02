import { BASIC_CATALOG_ID } from "../src/specs";
import { bootstrapA2ui } from "../src/bootstrapA2ui";
import type { WcsA2ui } from "../src/components/A2ui";

export const create = (components: object[] | undefined, more: object = {}) => ({ version: "1.0", createSurface: { surfaceId: "s", catalogId: BASIC_CATALOG_ID, ...(components && { components }), ...more } });
export const update = (...components: object[]) => ({ version: "1.0", updateComponents: { surfaceId: "s", components } });
export const data = (path: string | undefined, value: unknown) => ({ version: "1.0", updateDataModel: { surfaceId: "s", ...(path !== undefined && { path }), value } });
export const text = (id: string, t: unknown, more: object = {}) => ({ id, component: "Text", text: t, ...more });
export const column = (id: string, ...children: string[]) => ({ id, component: "Column", children });
export const path = (p: string) => ({ "@path": p });
export const call = (name: string, args: object) => ({ "@call": name, args });

export interface IScreen {
  el: WcsA2ui;
  actions: any[];
  errors: any[];
  apply(...messages: unknown[]): Promise<boolean>;
  root(id?: string): ShadowRoot;
  $(selector: string): any;
  $$(selector: string): any[];
}

export const later = (): Promise<void> => new Promise((r) => setTimeout(r));

export function screen(): IScreen {
  bootstrapA2ui();
  const el = document.createElement("wcs-a2ui");
  document.body.replaceChildren(el);
  const actions: any[] = [], errors: any[] = [];
  el.addEventListener("wcs-a2ui:action", (e) => actions.push((e as CustomEvent).detail.action));
  el.addEventListener("wcs-a2ui:error", (e) => { const d = (e as CustomEvent).detail; if (d) errors.push(d.error); });
  const root = (id = "s"): ShadowRoot => el.querySelector(`[data-surface="${id}"]`)!.shadowRoot!;
  return {
    el, actions, errors, root,
    async apply(...messages) { const ok = el.apply(messages); await el.drawn; await later(); return ok; },
    $: (s) => root().querySelector(s),
    $$: (s) => [...root().querySelectorAll(s)],
  };
}

/** 欄に入れる（change と input の両方を出す）。 */
export function enter(field: any, value: unknown, prop = "value"): void {
  field[prop] = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
}
