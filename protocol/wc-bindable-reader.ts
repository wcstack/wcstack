import type {
  IWcBindable,
  IWcBindableCommand,
  IWcBindableInput,
  IWcBindableProperty,
} from "./wc-bindable.js";

export const MIN_WC_BINDABLE_VERSION = 1;

export interface WcBindableElement {
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
  readonly constructor: {
    readonly wcBindable: IWcBindable;
  };
}

export interface ReadBindableResult {
  readonly target: WcBindableElement;
  readonly liveDeclaration: IWcBindable;
  readonly knownProperties: ReadonlyMap<string, IWcBindableProperty>;
  readonly declaredInputs: ReadonlyMap<string, IWcBindableInput>;
  readonly declaredCommands: ReadonlyMap<string, IWcBindableCommand>;
}

/**
 * Repository-local conformance mirror of @wc-bindable/core's
 * getWcBindableDeclaration(). Discovery has one path only:
 * target.constructor.wcBindable.
 *
 * The declaration remains live. The maps are read-time indexes and are not a
 * clone, freeze, or normalized replacement for liveDeclaration.
 */
export function readBindableDeclaration(target: unknown): ReadBindableResult | null {
  try {
    if (target === null || (typeof target !== "object" && typeof target !== "function")) {
      return null;
    }

    const candidate = target as {
      readonly addEventListener?: unknown;
      readonly removeEventListener?: unknown;
      readonly constructor?: { readonly wcBindable?: IWcBindable };
    };
    const addEventListener = candidate.addEventListener;
    const removeEventListener = candidate.removeEventListener;
    const declaration = candidate.constructor?.wcBindable;

    if (typeof addEventListener !== "function" || typeof removeEventListener !== "function") {
      return null;
    }
    if (declaration?.protocol !== "wc-bindable") return null;
    if (!Number.isInteger(declaration.version) || declaration.version < MIN_WC_BINDABLE_VERSION) {
      return null;
    }

    const knownProperties = readNamedList(declaration.properties, isValidPropertyDescriptor);
    if (knownProperties === null) return null;

    const declaredInputs = declaration.inputs === undefined
      ? new Map<string, IWcBindableInput>()
      : readNamedList(declaration.inputs, isValidInputDescriptor);
    if (declaredInputs === null) return null;

    const declaredCommands = declaration.commands === undefined
      ? new Map<string, IWcBindableCommand>()
      : readNamedList(declaration.commands, isValidCommandDescriptor);
    if (declaredCommands === null) return null;

    return {
      target: target as WcBindableElement,
      liveDeclaration: declaration,
      knownProperties,
      declaredInputs,
      declaredCommands,
    };
  } catch {
    return null;
  }
}

function isValidPropertyDescriptor(value: unknown): value is IWcBindableProperty {
  if (typeof value !== "object" || value === null) return false;
  const descriptor = value as Partial<IWcBindableProperty>;
  if (typeof descriptor.name !== "string" || descriptor.name.length === 0) return false;
  if (typeof descriptor.event !== "string" || descriptor.event.length === 0) return false;
  return descriptor.getter === undefined || typeof descriptor.getter === "function";
}

function isValidInputDescriptor(value: unknown): value is IWcBindableInput {
  if (typeof value !== "object" || value === null) return false;
  const descriptor = value as Partial<IWcBindableInput>;
  if (typeof descriptor.name !== "string" || descriptor.name.length === 0) return false;
  // `initial` (proposed upstream as wc-bindable-protocol#67) is not checked: the 1.0 revision does not define it, and
  // discovery refuses no key it does not define (conformance vector 61) — a later revision validates a field it adds
  // leniently. A reader takes `initial: "target"` and reads any other value as absent
  return descriptor.attribute === undefined || typeof descriptor.attribute === "string";
}

function isValidCommandDescriptor(value: unknown): value is IWcBindableCommand {
  if (typeof value !== "object" || value === null) return false;
  const descriptor = value as Partial<IWcBindableCommand>;
  if (typeof descriptor.name !== "string" || descriptor.name.length === 0) return false;
  if (descriptor.async !== undefined && typeof descriptor.async !== "boolean") return false;
  // `requires` (wc-bindable 0.11): only its type is checked — an array of non-empty strings. Whether
  // each name is declared is for tooling to report, not a reason to refuse the declaration.
  const requires: unknown = descriptor.requires;
  if (requires === undefined) return true;
  if (!Array.isArray(requires)) return false;
  // (an index loop, so a hole in a sparse array is seen)
  for (let i = 0; i < requires.length; i++) {
    const name: unknown = requires[i];
    if (typeof name !== "string" || name.length === 0) return false;
  }
  return true;
}

function readNamedList<T extends { readonly name: string }>(
  value: unknown,
  isValidEntry: (entry: unknown) => entry is T,
): ReadonlyMap<string, T> | null {
  if (!Array.isArray(value)) return null;
  const entries = new Map<string, T>();
  for (const entry of value) {
    if (!isValidEntry(entry) || entries.has(entry.name)) return null;
    entries.set(entry.name, entry);
  }
  return entries;
}
