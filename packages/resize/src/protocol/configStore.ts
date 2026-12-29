// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/config-store.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================

/**
 * Shared configuration store helpers (`deepFreeze`, `deepClone`, `createConfigStore`)
 * used by @wcstack packages with `config`, `getConfig()`, and `setConfig()`.
 */

export function deepFreeze<T>(obj: T): T {
  if (obj === null || typeof obj !== "object") return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    deepFreeze((obj as Record<string, unknown>)[key]);
  }
  return obj;
}

export function deepClone<T>(obj: T): T {
  if (obj === null || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map((item) => deepClone(item)) as T;
  const clone: Record<string, unknown> = {};
  for (const key of Object.keys(obj)) {
    clone[key] = deepClone((obj as Record<string, unknown>)[key]);
  }
  return clone as T;
}

/**
 * Creates a live mutable config store with cached frozen snapshot reads (`getConfig`)
 * and strict runtime option validation (`setConfig`).
 *
 * Undefined entries are ignored. Unknown options, wrong types (including `null` or
 * array/object mismatch), or unknown/non-string `tagNames` entries throw before
 * mutating any option.
 */
export function createConfigStore<
  TConfig extends { readonly tagNames: object },
  TWritable extends { tagNames?: object },
>(
  initial: TConfig,
  label: string,
): {
  readonly config: TConfig;
  getConfig: () => TConfig;
  setConfig: (partialConfig: TWritable) => void;
} {
  const _config = initial;
  let frozenConfig: TConfig | null = null;

  const invalid = (key: string): never => {
    throw new Error(`${label}: "${key}" is not one of its options, or not of the option's type.`);
  };

  return {
    config: _config,
    getConfig(): TConfig {
      if (!frozenConfig) {
        frozenConfig = deepFreeze(deepClone(_config));
      }
      return frozenConfig;
    },
    setConfig(partialConfig: TWritable): void {
      const options = _config as unknown as Record<string, unknown>;
      const tags = _config.tagNames as Record<string, string>;
      const given = Object.entries(partialConfig).filter(([, value]) => value !== undefined);
      const givenTags = Object.entries(partialConfig.tagNames ?? {}).filter(([, tag]) => tag !== undefined);
      for (const [key, value] of given) {
        const current = options[key];
        if (!Object.hasOwn(options, key) || value === null || typeof value !== typeof current || Array.isArray(value) !== Array.isArray(current)) {
          invalid(key);
        }
      }
      for (const [name, tag] of givenTags) {
        if (!Object.hasOwn(tags, name) || typeof tag !== "string") invalid(`tagNames.${name}`);
      }
      for (const [key, value] of given) {
        if (key !== "tagNames") {
          options[key] = value;
        }
      }
      for (const [name, tag] of givenTags) tags[name] = tag as string;
      frozenConfig = null;
    },
  };
}
