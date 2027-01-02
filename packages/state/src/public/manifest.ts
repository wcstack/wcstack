/**
 * `@wcstack/state/manifest` (and `dist/wcs-manifest.json`): the binding syntax, the built-in
 * filters and the reserved names as one machine-readable source, derived from the
 * implementation — `@wcstack/lint` and the VS Code extension read it. DOM-free, no side effects.
 *
 * 4.0: the 3.x old names are gone from the runtime, so the three old-name tables are empty
 * (with the diagnostics add-on, declaring or reading an old name fails with its canonical name;
 * without it the name does nothing). `$scan` is no longer reserved.
 * 4.0 adds the state's `$behavior` options (`behaviorOptions`) and the add-on names `$features` and the
 * root `<wcs-state features>` take (`features` — the split loader's allow-list, load.ts). The `$behavior`
 * options are a copy of the engine's list, so this bundle stays without the engine; public-surface.test.ts pins both.
 * It also publishes what a native element's `command.<method>:` may call (`nativeCommands`, the
 * native-commands add-on's table, copied: a consumer's edit does not reach the runtime's).
 */
import { config } from "../config";
import { FEATURE_NAMES } from "../load";
import { NATIVE_COMMANDS } from "../native/commands";
import { WILDCARD } from "../pattern";
import { coreFilters } from "../filters/core";
import { formatFilters } from "../filters/formats";
import { STRUCTURAL_BINDING_TYPE_SET } from "../parser/types";
import {
  ATTR_NAMESPACE, BINDING_SEPARATOR, CLASS_NAMESPACE, COMMAND_NAMESPACE, DELIMITER, ELSE_KEYWORD,
  EVENT_PROP_PREFIX, EVENT_TOKEN_NAMESPACE, FILTER_SEPARATOR, MODIFIER_SEPARATOR, PROP_VALUE_SEPARATOR,
  MAX_INDEX_PARAM, SPREAD_PROP, STYLE_NAMESPACE,
} from "../parser/define";
import { builtinFilterMeta, type IFilterMeta } from "./filterMeta";

export { builtinFilterMeta } from "./filterMeta";
export type { IFilterMeta, FilterResultType, FilterArgType } from "./filterMeta";
export { STRUCTURAL_BINDING_TYPE_SET } from "../parser/types";

/** The manifest's shape version (the same shape as 3.x). */
export const WCS_MANIFEST_VERSION = 2;

/** Filter old names → canonical (3.2): removed in 4.0. */
export const builtinFilterAliases: Readonly<Record<string, string>> = Object.freeze({});

/** Declaration-key old names → canonical (3.2): removed in 4.0 (`$streams` fails as `[wcs/declaration-alias]` with the diagnostics add-on). */
export const DECLARATION_ALIASES: Readonly<Record<string, string>> = Object.freeze({});

/** State API old names → canonical (3.2): removed in 4.0 (`$trackDependency` fails as `[wcs/name-alias]` with the diagnostics add-on). */
export const STATE_API_ALIASES: Readonly<Record<string, string>> = Object.freeze({});

/** Modifier vocabulary (`#` on the left side): flags, and `key=value` keys. */
const MODIFIER_FLAGS: readonly string[] = Object.freeze(["prevent", "stop", "ro", "direct", "delegate"]);
/** (5.0 removed `sync` — `#sync=call` / `#sync=connect`: an element is connected when its bindings are made) */
const MODIFIER_KEYS: readonly string[] = Object.freeze(["init"]);
/** `$1` … `$128` (the limit is the engine's: parser/define.ts). */
const INDEX_PARAM_PREFIX = "$";
/**
 * A state's `$behavior` options, in the order the engine reads them (engine.ts `BEHAVIOR_KEYS` — not imported, so this
 * DOM-free bundle stays without the engine and the core keeps its own list; public-surface.test.ts pins them equal).
 * 5.0 removed `sameValueGuard` and `enableDirectionalInitialSync` (always on): a tool that finds one reports a key that
 * is not an option, as the runtime refuses it.
 */
const BEHAVIOR_OPTION_KEYS: readonly string[] = ["enableMustache"];

export interface IWcsManifest {
  version: number;
  syntax: {
    bindAttribute: string;
    tagName: string;
    pathDelimiter: string;
    wildcard: string;
    delimiters: { binding: string; propValue: string; modifier: string; filter: string };
    structuralDirectives: readonly string[];
    modifiers: { flags: readonly string[]; keyValue: readonly string[]; eventNamePrefix: string };
    indexParam: { prefix: string; maxDepth: number };
    bindingTypes: {
      elseKeyword: string;
      spread: string;
      eventPropertyPrefix: string;
      explicitPropertyPrefix: string;
      propNamespaces: { eventToken: string; command: string; class: string; attr: string; style: string };
    };
  };
  /** The built-in filter names: the core set, then the formats add-on's. */
  filters: string[];
  filterMeta: Record<string, IFilterMeta>;
  filterAliases: Readonly<Record<string, string>>;
  declarationAliases: Readonly<Record<string, string>>;
  apiAliases: Readonly<Record<string, string>>;
  /** Reserved lifecycle hooks. */
  reservedLifecycle: readonly string[];
  /** Reserved state keys and `$` namespaces. */
  reservedStateApi: readonly string[];
  /** A state's `$behavior` options (4.0): each key, the type of its value and its value when left out. */
  behaviorOptions: Readonly<Record<string, { type: "boolean"; default: boolean }>>;
  /** The add-on names `$features` and the root `<wcs-state features>` take (4.0). */
  features: readonly string[];
  /** What a native element's `command.<method>:` may call, by tag; `*` is every element's (4.0, the native-commands add-on). */
  nativeCommands: Readonly<Record<string, readonly string[]>>;
}

export function getWcsManifest(): IWcsManifest {
  return {
    version: WCS_MANIFEST_VERSION,
    syntax: {
      bindAttribute: config.bindAttributeName,
      tagName: config.tagNames.state,
      pathDelimiter: DELIMITER,
      wildcard: WILDCARD,
      delimiters: { binding: BINDING_SEPARATOR, propValue: PROP_VALUE_SEPARATOR, modifier: MODIFIER_SEPARATOR, filter: FILTER_SEPARATOR },
      structuralDirectives: Array.from(STRUCTURAL_BINDING_TYPE_SET),
      modifiers: { flags: MODIFIER_FLAGS, keyValue: MODIFIER_KEYS, eventNamePrefix: EVENT_PROP_PREFIX },
      indexParam: { prefix: INDEX_PARAM_PREFIX, maxDepth: MAX_INDEX_PARAM },
      bindingTypes: {
        elseKeyword: ELSE_KEYWORD,
        spread: SPREAD_PROP,
        eventPropertyPrefix: EVENT_PROP_PREFIX,
        explicitPropertyPrefix: DELIMITER,
        propNamespaces: { eventToken: EVENT_TOKEN_NAMESPACE, command: COMMAND_NAMESPACE, class: CLASS_NAMESPACE, attr: ATTR_NAMESPACE, style: STYLE_NAMESPACE },
      },
    },
    // quoted: `filters` is an internal name the bundles shorten (mangle.mjs)
    "filters": [...Object.keys(coreFilters), ...Object.keys(formatFilters)],
    filterMeta: builtinFilterMeta,
    filterAliases: builtinFilterAliases,
    declarationAliases: DECLARATION_ALIASES,
    apiAliases: STATE_API_ALIASES,
    reservedLifecycle: ["$connectedCallback", "$disconnectedCallback", "$renderedCallback", "$errorCallback", "$stateReadyCallback"],
    reservedStateApi: [
      "$bindables", "$commands", "$commandTokens", "$command", "$eventTokens", "$on",
      "$stream", "$watch", "$listKeys", "$subsets", "$recursion", "$streamStatus", "$streamError", "$behavior", "$features", "$remote",
    ],
    // every option is a boolean, true when left out (engine.ts `loadTarget`: `typeof … === "boolean"`, `?? true`)
    behaviorOptions: Object.fromEntries(BEHAVIOR_OPTION_KEYS.map((key) => [key, { type: "boolean" as const, default: true }])),
    features: [...FEATURE_NAMES],
    nativeCommands: Object.fromEntries(Object.entries(NATIVE_COMMANDS).map(([tag, methods]) => [tag, [...methods]])),
  };
}
