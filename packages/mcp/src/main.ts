/**
 * `wcs-mcp` — what the bin runs, apart from the process's own wiring (src/cli.ts): read the
 * arguments, make the pages ready, serve them over stdio.
 */
import { parseArgs } from "node:util";
import type { Transport } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createMcpServer } from "./server.js";
import { createPages, type Pages } from "./threads.js";
import { VERSION } from "./version.js";

export const USAGE = `wcs-mcp ${VERSION} — an MCP server (stdio) that runs a wcstack page headlessly

Usage: wcs-mcp [--root <dir>] [page.html]

  --root <dir>   The directory pages are read from (default: the current directory).
                 Neither page_open nor a <wcs-state src> reads a file outside it.
  page.html      A page to open at the start. An agent opens one with page_open.
  -h, --help     Print this text.
  -v, --version  Print the version.
`;

export interface RunIo {
  /** Where the usage and the version go. */
  readonly print: (text: string) => void;
  /** Where everything else goes — the page's console too. Never stdout: it carries the protocol. */
  readonly stderr: (line: string) => void;
  /** The directory `--root` defaults to (default: the process's). */
  readonly cwd?: string;
  /** The transport to serve on, instead of the process's stdio (a test's in-memory pair). */
  readonly transport?: Transport;
  /** See `PagesOptions.thread`. */
  readonly thread?: URL;
}

export interface Running {
  readonly pages: Pages;
  /** Ends the connection and the pages. */
  close(): Promise<void>;
}

/**
 * Runs the server. Resolves with the running server — or with an exit code when there is nothing
 * to run: `0` after `--help` / `--version`, `1` after arguments it does not take.
 */
export async function run(argv: readonly string[], io: RunIo): Promise<Running | number> {
  let values: { root?: string; help?: boolean; version?: boolean };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: [...argv],
      options: {
        root: { type: "string" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
      allowPositionals: true,
    }));
    if (positionals.length > 1) throw new Error(`One page at most, got ${positionals.length}: ${positionals.join(", ")}`);
  } catch (error) {
    io.stderr(`wcs-mcp: ${(error as Error).message}\n\n${USAGE}`);
    return 1;
  }
  if (values.help) {
    io.print(USAGE);
    return 0;
  }
  if (values.version) {
    io.print(`${VERSION}\n`);
    return 0;
  }

  let pages: Pages;
  try {
    pages = createPages({ root: values.root ?? io.cwd, stderr: io.stderr, thread: io.thread });
  } catch (error) {
    io.stderr(`wcs-mcp: ${(error as Error).message}`);
    return 1;
  }
  const [page] = positionals;
  if (page !== undefined) {
    // (the server starts whatever came of it: the agent reads this with its first answer, and opens a page itself)
    const { error, report } = await pages.open(page);
    pages.keep(report);
    if (error !== undefined) pages.say("error", `wcs-mcp could not open "${page}" at the start: ${error}`);
  }

  const handle = serveStdio(() => createMcpServer(pages), {
    transport: io.transport,
    onerror: (error) => io.stderr(`wcs-mcp: ${error.message}`),
  });
  io.stderr(`wcs-mcp ${VERSION}: serving pages under ${pages.root}`);
  return {
    pages,
    async close() {
      await handle.close();
      await pages.close();
    },
  };
}
