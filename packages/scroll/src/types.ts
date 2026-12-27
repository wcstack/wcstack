export interface ITagNames {
  readonly scroll: string;
}

export interface IWritableTagNames {
  scroll?: string;
}

export interface IConfig {
  readonly tagNames: ITagNames;
}

export interface IWritableConfig {
  tagNames?: IWritableTagNames;
}

// wc-bindable protocol manifest types — single source of truth in /protocol/wc-bindable.ts.
export type {
  IWcBindable, IWcBindableProperty, IWcBindableInput, IWcBindableCommand,
} from "./protocol/wcBindable.js";

/** What `wcs-scroll:change` carries: `scrollLeft` / `scrollTop`. Never changed after it was told. */
export interface WcsScrollPosition {
  readonly left: number;
  readonly top: number;
}

/** Value types for ScrollCore (headless) — the observable state properties. */
export type WcsScrollCoreValues = WcsScrollPosition;

/** Value types for the Shell (`<wcs-scroll>`): the Core's outputs and `target`. */
export type WcsScrollValues = WcsScrollCoreValues & {
  target: string;
};
