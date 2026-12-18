/**
 * The module a page's thread runs, built from the sources: a worker is Node's, which reads no
 * TypeScript of vitest's. It goes under node_modules, where the packages it imports are found.
 */
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { rollup, type OutputOptions, type RollupOptions } from "rollup";

export interface BuiltThread {
  readonly url: URL;
  /** Builds the library beside it too, for a process of its own. */
  library(): Promise<URL>;
  remove(): void;
}

export async function builtThread(): Promise<BuiltThread> {
  const { default: configs } = (await import(new URL("../rollup.config.js", import.meta.url).href)) as { default: RollupOptions[] };
  const cache = fileURLToPath(new URL("../node_modules/.cache", import.meta.url));
  mkdirSync(cache, { recursive: true });
  const directory = mkdtempSync(join(cache, "page-thread-"));
  const build = async (input: string, name: string): Promise<URL> => {
    const config = configs.find((c) => c.input === input) as RollupOptions;
    const file = join(directory, name);
    const bundle = await rollup(config);
    await bundle.write({ ...(config.output as OutputOptions), file });
    await bundle.close();
    return pathToFileURL(file);
  };
  return {
    url: await build("src/page-thread.ts", "page-thread.js"),
    library: () => build("src/exports.ts", "index.esm.js"),
    remove() {
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
