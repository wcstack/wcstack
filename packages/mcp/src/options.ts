/**
 * The options a function takes: for each name, the test of its value and the type the message names
 * (the same arrangement as `@wcstack/testing`'s helpers).
 */
export type OptionSpec = Readonly<Record<string, readonly [test: (value: unknown) => boolean, type: string]>>;

export const isString = (value: unknown): boolean => typeof value === "string";
export const isFunction = (value: unknown): boolean => typeof value === "function";
export const isPositiveNumber = (value: unknown): boolean => typeof value === "number" && value > 0;

/**
 * Refuses an option the function does not have, or a value not of the option's type, before the
 * function does anything — as every package's `bootstrapXxx()` does. An option whose value is
 * `undefined` is skipped.
 */
export function checkOptions(what: string, options: unknown, spec: OptionSpec): void {
  const list = (): string => Object.entries(spec).map(([name, [, type]]) => `${name} (${type})`).join(", ");
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new Error(`@wcstack/mcp: ${what}: its options must be an object. Its options: ${list()}.`);
  }
  for (const [name, value] of Object.entries(options)) {
    if (value === undefined) continue;
    const entry = Object.hasOwn(spec, name) ? spec[name] : undefined;
    if (entry === undefined || !entry[0](value)) {
      throw new Error(`@wcstack/mcp: ${what}: "${name}" is not one of its options, or not of the option's type. Its options: ${list()}.`);
    }
  }
}
