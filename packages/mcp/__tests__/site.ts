/**
 * The fixture pages, copied to a temp directory: a test may then edit a page and open it again
 * without touching the repository. `site` is the root a host is given; `outside.html` sits beside it.
 */
import { cpSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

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
