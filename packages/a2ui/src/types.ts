export interface ITagNames {
  readonly a2ui: string;
}

export interface IWritableTagNames {
  a2ui?: string;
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

/** Value types for `<wcs-a2ui>`. */
export interface WcsA2uiValues {
  source: string;
  text: string;
  error: import("./components/A2ui.js").IA2uiErrorMessage | null;
  action: import("./components/A2ui.js").IA2uiActionMessage;
}
