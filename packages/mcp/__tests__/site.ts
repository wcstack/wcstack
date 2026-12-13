/**
 * The fixture pages, copied to a temp directory: a test may then edit a page and open it again
 * without touching the repository. `site` is the root a host is given; `outside.html` sits beside it.
 */
import { cpSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPageHost, type PageHost, type PageHostOptions } from "../src/host";
import { siteIn } from "../src/site";

export interface Site {
  /** The host's root: the copy of `fixtures/site`. */
  readonly root: string;
  /** The directory above it (holds `outside.html`). */
  readonly parent: string;
  remove(): void;
}

export function copySite(): Site {
  // realpath: on macOS and on Windows short-name setups the temp directory is reached through a link
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "wcs-mcp-")));
  cpSync(fileURLToPath(new URL("./fixtures", import.meta.url)), parent, { recursive: true });
  return {
    root: join(parent, "site"),
    parent,
    remove() {
      rmSync(parent, { recursive: true, force: true });
    },
  };
}

/**
 * A page host that can open one page after another, for tests of a page: each `open()` after the first
 * closes the host and makes another in the same thread (a server gives each page a thread of its own,
 * src/threads.ts). What goes from one page to the next is not for tests with this one: threads.test.ts.
 */
export async function reopeningHost(options: PageHostOptions): Promise<PageHost> {
  let host = await createPageHost(options);
  let used = false;
  return new Proxy({} as PageHost, {
    get(_target, name) {
      if (name !== "open") {
        const value: unknown = Reflect.get(host, name);
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(host) : value;
      }
      return async (...args: Parameters<PageHost["open"]>) => {
        // as the server does: a file that cannot be opened leaves the page there is
        siteIn(options.root as string, "test").visit(args[0], args[1]?.url);
        const another = async (): Promise<void> => {
          await host.close();
          host = await createPageHost(options);
        };
        if (used) await another();
        used = true;
        try {
          return await host.open(...args);
        } catch (error) {
          await another();
          used = false;
          throw error;
        }
      };
    },
  });
}
