export interface ITagNames {
  readonly pointerDrag: string;
}

export interface IWritableTagNames {
  pointerDrag?: string;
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

/** From the pointer to each visible edge of the target. Negative past the edge. */
export interface WcsPointerDragInset {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** What `start`, `move`, `end` and `cancelled` carry. Copies only: no element. */
export interface WcsPointerDragDetail {
  /** The grabbed element's `data-*` attributes, as they were when it was grabbed. */
  readonly data: Readonly<Record<string, string>>;
  /** The pointer in the target's content: from its top left corner, with what is scrolled away. */
  readonly x: number;
  readonly y: number;
  /** From where it was grabbed, scrolling included. */
  readonly dx: number;
  readonly dy: number;
  /** The `data-*` attributes of the `drop` element under the pointer. */
  readonly over: Readonly<Record<string, string>> | null;
  readonly inset: WcsPointerDragInset;
  /** `"mouse"`, `"touch"` or `"pen"`. */
  readonly pointerType: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

/** Value types for PointerDragCore (headless) — the observable properties. */
export interface WcsPointerDragCoreValues {
  dragging: boolean;
  start: WcsPointerDragDetail;
  move: WcsPointerDragDetail;
  end: WcsPointerDragDetail;
  cancelled: WcsPointerDragDetail;
}

/** Value types for the Shell (`<wcs-pointer-drag>`): the Core's outputs and the inputs. */
export type WcsPointerDragValues = WcsPointerDragCoreValues & {
  target: string;
  handle: string;
  drop: string;
  threshold: number;
};
