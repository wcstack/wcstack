#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, unlinkSync, writeFileSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { constants, tmpdir } from 'node:os';
import { dirname, isAbsolute, resolve, join, basename, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * typescriptSupport.ts — which `typescript` this package can run on.
 *
 * TypeScript 5 and 6 publish a JavaScript compiler API: `wcs-schema` (and
 * `loadStateFile`) read state files through `import ts from "typescript"`, and
 * `wcs-tsc` runs the project's `typescript/lib/tsc.js` through Volar's `runTsc`.
 * TypeScript 7 (the native compiler) publishes neither — its `typescript` export is
 * `{ version, versionMajorMinor }` and its `exports` has no `./lib/tsc`. From 7.1 it
 * reads other file types through content mappers, and this package is one
 * (`typescript.contentMapper` in its package.json, docs/typescript-content-mapper.md):
 * `wcs-tsc` runs the project's `tsc` with it. 7.0 has neither, and `wcs-schema` has
 * no 7 path yet; both refuse by name instead of failing on what is missing.
 */
function typeScriptSupport(version) {
    const match = /^(\d+)\.(\d+)/.exec(version ?? "");
    if (match === null)
        return "api";
    const major = Number(match[1]);
    if (major < 7)
        return "api";
    return major === 7 && Number(match[2]) === 0 ? "unsupported" : "content-mapper";
}
/** `wcs-tsc`'s refusal of TypeScript 7.0 (exit code 2), without a trailing newline. */
function unsupportedTscMessage(version) {
    return `the project has TypeScript ${version}, which has neither a JavaScript compiler API nor content mappers; wcs-tsc needs TypeScript 5 or 6, or 7.1 and later: npm i -D typescript@^7.1 (or typescript@6)`;
}

/**
 * tsconfigChain.ts — what TypeScript 7 does not tell `wcs-tsc` about a tsconfig.
 *
 * Under TypeScript 7 there is no JavaScript API to parse a config, and
 * `tsc --showConfig` prints the resolved `compilerOptions` / `include` / `files`
 * but not `contentMappers`. A config's own `contentMappers` replaces the inherited
 * array (an empty one removes them), so the effective list is the one of the nearest
 * config in the `extends` chain that declares it — the config itself first, then its
 * bases from the last to the first, each with its own chain.
 *
 * Reading is best effort: a base that cannot be found or parsed declares nothing
 * (tsc reports it on the real run).
 */
/** JSON with comments and trailing commas, as tsconfig files are written. */
function parseJsonc(text) {
    const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    return JSON.parse(withoutTrailingCommas(withoutComments(source)));
}
/** The end of the string literal that starts at `start` (just past its closing quote). */
function stringEnd(text, start) {
    let i = start + 1;
    while (i < text.length && text[i] !== '"')
        i += text[i] === "\\" ? 2 : 1;
    return i + 1;
}
function withoutComments(text) {
    let out = "";
    for (let i = 0; i < text.length;) {
        if (text[i] === '"') {
            const end = stringEnd(text, i);
            out += text.slice(i, end);
            i = end;
        }
        else if (text.startsWith("//", i)) {
            while (i < text.length && text[i] !== "\n")
                i++;
        }
        else if (text.startsWith("/*", i)) {
            const end = text.indexOf("*/", i + 2);
            i = end < 0 ? text.length : end + 2;
        }
        else {
            out += text[i++];
        }
    }
    return out;
}
function withoutTrailingCommas(text) {
    const closes = /\s*[}\]]/y;
    let out = "";
    for (let i = 0; i < text.length;) {
        closes.lastIndex = i + 1;
        if (text[i] === '"') {
            const end = stringEnd(text, i);
            out += text.slice(i, end);
            i = end;
        }
        else if (text[i] === "," && closes.test(text)) {
            i++;
        }
        else {
            out += text[i++];
        }
    }
    return out;
}
/** Where `extends: specifier` written in `fromConfig` points, or `undefined`. */
function resolveExtends(specifier, fromConfig) {
    const dir = dirname(fromConfig);
    if (specifier.startsWith(".") || isAbsolute(specifier)) {
        const path = resolve(dir, specifier);
        if (existsSync(path))
            return path;
        return existsSync(`${path}.json`) ? `${path}.json` : undefined;
    }
    const require = createRequire(join(dir, "__wcs_tsc_extends__.js"));
    for (const candidate of [specifier, `${specifier}.json`, `${specifier}/tsconfig.json`]) {
        try {
            return require.resolve(candidate);
        }
        catch {
            /* try the next form */
        }
    }
    return undefined;
}
/** The `contentMappers` `configPath` ends up with, and the config that declares them. */
function effectiveContentMappers(configPath, seen = new Set()) {
    if (seen.has(configPath))
        return undefined;
    seen.add(configPath);
    let config;
    try {
        config = parseJsonc(readFileSync(configPath, "utf8"));
    }
    catch {
        return undefined;
    }
    if (Array.isArray(config.contentMappers)) {
        return { entries: config.contentMappers.filter((e) => typeof e === "object" && e !== null), from: configPath };
    }
    const bases = typeof config.extends === "string" ? [config.extends] : Array.isArray(config.extends) ? config.extends : [];
    for (const base of [...bases].reverse()) {
        if (typeof base !== "string")
            continue;
        const path = resolveExtends(base, configPath);
        const found = path === undefined ? undefined : effectiveContentMappers(path, seen);
        if (found !== undefined)
            return found;
    }
    return undefined;
}

var version = "5.0.0-rc.3";
var pkg = {
	version: version};

const VERSION = pkg.version;

/**
 * wcsTscMapper.ts — `wcs-tsc` on TypeScript 7.1 and later.
 *
 * TypeScript 7 has no `lib/tsc.js` to patch; it reads `.html` through the content
 * mapper this package declares (`typescript.contentMapper` in package.json, built
 * from packages/vscode-wcs — docs/typescript-content-mapper.md). `wcs-tsc` stays one
 * command across both worlds: it runs the project's own `tsc` with
 * `--runExternalCode`, and when the project's tsconfig does not name the mapper, with
 * a temporary config next to it that `extends` it and adds the mapper:
 *
 *   { "extends": "./tsconfig.json",
 *     "contentMappers": [ ...inherited, { "package": "@wcstack/typescript", "extensions": [".html"] } ] }
 *
 * A config's `contentMappers` replaces the inherited array, so the inherited entries
 * are copied (tsconfigChain.ts). TypeScript resolves the mapper package from the
 * config's directory, so the project must have `@wcstack/typescript` installed —
 * `wcs-tsc` checks that first, because `tsc --showConfig` (used to audit what the
 * check needs) does not report a mapper it cannot resolve: the `.html` files just
 * disappear from `files`.
 *
 * The temporary config has a fixed name (`.wcs-tsc.<config file name>`), so an
 * `incremental` project keeps one `.tsbuildinfo` for it instead of a new one per run;
 * two runs on the same config at the same time share it. It is removed on exit and on
 * SIGINT / SIGTERM / SIGHUP (SIGBREAK on Windows).
 */
/** The package TypeScript loads the mapper from, as a tsconfig names it. */
const MAPPER_PACKAGE = "@wcstack/typescript";
/** `tsc`'s bin in the project's `typescript` (7 has no `typescript/lib/tsc.js` export). */
function tscBinOf(tsPackagePath, tsPackage) {
    const bin = tsPackage.bin;
    const relative = typeof bin === "string" ? bin
        : typeof bin === "object" && bin !== null && typeof bin.tsc === "string" ? bin.tsc
            : "bin/tsc";
    return join(dirname(tsPackagePath), relative);
}
/** `@wcstack/typescript` as TypeScript would find it from `dir` (node_modules, walking up). */
function findInstalledMapper(dir) {
    for (let at = dir;; at = dirname(at)) {
        const path = join(at, "node_modules", "@wcstack", "typescript", "package.json");
        if (existsSync(path)) {
            try {
                const pkg = JSON.parse(readFileSync(path, "utf8"));
                if (pkg.name === MAPPER_PACKAGE)
                    return { path, version: String(pkg.version) };
            }
            catch {
                /* an unreadable package.json is not the mapper */
            }
        }
        if (dirname(at) === at)
            return undefined;
    }
}
/** `tscArgs` reading `configPath` instead of the project's config. */
function argsWithProject(tscArgs, index, configPath) {
    const args = [...tscArgs];
    if (index >= 0) {
        const flag = args[index].startsWith("-") ? args[index] : undefined;
        if (flag !== undefined)
            args[index] = `${flag.slice(0, flag.indexOf("=") + 1)}${configPath}`;
        else
            args[index] = configPath;
    }
    else {
        args.push("-p", configPath);
    }
    return args;
}
/** Read `tsc --showConfig` output; `undefined` when tsc could not show the config (the real run reports why). */
function auditShownConfig(shown) {
    let config;
    try {
        config = JSON.parse(shown);
    }
    catch {
        return undefined;
    }
    const files = Array.isArray(config.files) ? config.files : [];
    // (`noImplicitThis` is not needed since 4.26, as on 5 / 6: the inline script is JavaScript, whose object literal's
    // `this` is typed without it)
    const needsHtml = !files.some((file) => typeof file === "string" && /\.html$/i.test(file));
    const missing = [];
    if (needsHtml)
        missing.push('include: "**/*.html" (no .html file is in the program)');
    return {
        missing,
        include: Array.isArray(config.include) ? config.include : undefined,
        hasFiles: files.length > 0,
        needsHtml,
    };
}
/**
 * Run the project's tsc with the content mapper. Returns tsc's exit code (0 clean; 1 or 2
 * with errors), or 2 when it cannot start.
 */
function runWithContentMapper(context) {
    const { args, io, run, version } = context;
    const cwd = io.cwd();
    const tscBin = tscBinOf(context.tsPackagePath, context.tsPackage);
    const tscArgs = args.tscArgs.filter((arg) => arg !== "--runExternalCode");
    if (tscArgs.some((arg) => arg === "-b" || arg === "--build")) {
        io.stderr(`wcs-tsc: --build runs tsc as it is: each project's tsconfig has to name ${MAPPER_PACKAGE} in "contentMappers" for its HTML to be checked\n`);
        if (args.urlImportsExplicit)
            io.stderr(`wcs-tsc: --url-imports has no effect with --build; set "options": { "urlImports": … } on the contentMappers entry\n`);
        return run(tscBin, [...tscArgs, "--runExternalCode"], { cwd, capture: false }).status ?? 1;
    }
    const project = context.project;
    if (project === undefined || !existsSync(project.path)) {
        const why = project === undefined ? `there is no tsconfig.json in ${cwd}` : `${project.path} does not exist`;
        io.stderr(`wcs-tsc: TypeScript ${version} checks <wcs-state> through a content mapper named in the project's tsconfig, and ${why}: pass -p <tsconfig>\n`);
        return 2;
    }
    const configDir = dirname(project.path);
    const installed = findInstalledMapper(configDir);
    if (installed === undefined) {
        io.stderr(`wcs-tsc: TypeScript ${version} loads the content mapper from ${MAPPER_PACKAGE} installed for ${project.path}, and there is none: npm i -D ${MAPPER_PACKAGE}\n`);
        return 2;
    }
    if (installed.version !== VERSION) {
        io.stderr(`wcs-tsc: the project has ${MAPPER_PACKAGE} ${installed.version} and this wcs-tsc is ${VERSION}; TypeScript runs the project's content mapper\n`);
    }
    const declared = effectiveContentMappers(project.path);
    const inherited = declared?.entries ?? [];
    const named = inherited.some((entry) => entry.package === MAPPER_PACKAGE);
    if (!named) {
        const clash = inherited.find((entry) => Array.isArray(entry.extensions) && entry.extensions.includes(".html"));
        if (clash !== undefined) {
            io.stderr(`wcs-tsc: ${declared.from} maps .html with ${String(clash.package)}, and TypeScript takes one content mapper per extension: map .html with ${MAPPER_PACKAGE} there\n`);
            return 2;
        }
    }
    else if (args.urlImportsExplicit) {
        io.stderr(`wcs-tsc: --url-imports is ignored: ${declared.from} configures ${MAPPER_PACKAGE}; set "options": { "urlImports": … } on its entry\n`);
    }
    const tempPath = join(configDir, `.wcs-tsc.${basename(project.path)}`);
    const temporary = { extends: `./${basename(project.path)}` };
    if (!named) {
        const ours = { package: MAPPER_PACKAGE, extensions: [".html"], ...(args.urlImports === "error" ? { options: { urlImports: "error" } } : {}) };
        temporary.contentMappers = [...inherited, ours];
    }
    const files = [];
    const writeTemporary = () => {
        writeFileSync(tempPath, JSON.stringify(temporary, null, 2), "utf8");
        if (!files.includes(tempPath))
            files.push(tempPath);
        return tempPath;
    };
    return withCleanup(files, () => {
        let config = named ? project.path : writeTemporary();
        const showArgs = argsWithProject(tscArgs, project.index, config).filter((arg) => arg !== "-w" && arg !== "--watch");
        const shown = run(tscBin, [...showArgs, "--showConfig", "--runExternalCode"], { cwd, capture: true });
        const audit = shown.status === 0 ? auditShownConfig(shown.stdout) : undefined;
        if (audit !== undefined && audit.missing.length > 0) {
            if (args.wcsDefaults) {
                temporary.include = [...(audit.include ?? (audit.hasFiles ? [] : ["**/*"])), "**/*.html"];
                config = writeTemporary();
                io.stderr(`wcs-tsc: running with a temporary config that adds ${audit.missing.join(", ")} (--wcs-defaults)\n`);
            }
            else {
                io.stderr(`wcs-tsc: ${project.path} is missing ${audit.missing.join(", ")} — HTML may not be checked; pass --wcs-defaults or add them\n`);
            }
        }
        return run(tscBin, [...argsWithProject(tscArgs, project.index, config), "--runExternalCode"], { cwd, capture: false }).status ?? 1;
    });
}
/** Run `body`, removing `files` afterwards — also when the process exits or is interrupted. */
function withCleanup(files, body) {
    const cleanup = () => {
        for (const file of files.splice(0)) {
            try {
                unlinkSync(file);
            }
            catch {
                /* already gone */
            }
        }
    };
    // tsc runs synchronously; a signal is delivered to these listeners once it returns.
    const signals = ["SIGINT", "SIGTERM", "SIGHUP", ...(process.platform === "win32" ? ["SIGBREAK"] : [])];
    const onSignal = (signal) => {
        cleanup();
        process.exit(128 + (constants.signals[signal] ?? 0));
    };
    for (const signal of signals)
        process.on(signal, onSignal);
    process.on("exit", cleanup);
    try {
        return body();
    }
    finally {
        cleanup();
        for (const signal of signals)
            process.off(signal, onSignal);
        process.off("exit", cleanup);
    }
}

/**
 * wcsTsc.ts — the `wcs-tsc` command: `tsc` over `.html` files.
 *
 *   wcs-tsc [--url-imports=any|error] [--wcs-defaults] [tsc arguments...]
 *
 * Every `<wcs-state>` inline `<script type="module">` is mapped through the same
 * Volar language plugin the VS Code extension uses (dist/tsc-core.cjs, built from
 * vscode-wcs), so `this.coutn++` fails CI with a `file.html(line,col): error TS2339`
 * exactly where the editor underlines it. The script is checked as JavaScript — what
 * the browser runs (4.26): JSDoc types count, TypeScript syntax is an error (TS8010…),
 * and the plugin's `// @ts-check` turns the check on whatever `checkJs` says. On
 * TypeScript 5 and 6 the mechanism is vue-tsc's: `@volar/typescript`'s `runTsc` patches
 * the `typescript/lib/tsc.js` the project already has to accept `.html` and to build the
 * program through the plugin. On TypeScript 7.1 and later it is the content mapper this
 * package declares, run by the project's own `tsc --runExternalCode` (wcsTscMapper.ts).
 *
 * Options
 *   --url-imports=any    (default) treat every `https://` / `http://` module import
 *                        as `any` — buildless pages import from a CDN, and tsc has
 *                        nothing to resolve those against. `@wcstack/state` URL
 *                        imports are stripped by the plugin and typed by its preamble.
 *   --url-imports=error  leave URL imports alone (TS2307 for each).
 *   --wcs-defaults       when the project tsconfig lacks what the check needs
 *                        (`include` covering `**\/*.html`, a `target` / `lib` of ES2015 or
 *                        later), run with a temporary config that extends it and adds
 *                        them, instead of only warning. (`noImplicitThis`, `allowJs` and
 *                        `checkJs` are not needed since 4.26: the script is JavaScript,
 *                        whose `this` is typed without `noImplicitThis`, and the plugin
 *                        turns the check on itself.)
 *
 * Peers: `typescript` (required: 5 or 6, or 7.1 and later — 7.0 has neither lib/tsc.js
 * nor content mappers, see typescriptSupport.ts), `@volar/typescript` +
 * `@volar/language-core` (optional — only this command needs them, and only on 5 / 6).
 * Resolved from the project first, then from this package's own location.
 *
 * Exit codes: tsc's own (0 clean; 1 or 2 with errors — tsc gives 2 for type errors
 * when it does not skip emitting, `--noEmit` included) — plus 2 when the peers are
 * missing or unsupported, or the arguments are invalid. A refusal and a type error
 * can both be 2; the message on stderr tells them apart.
 */
const USAGE = "usage: wcs-tsc [--url-imports=any|error] [--wcs-defaults] [tsc arguments...]\n" +
    "       e.g. wcs-tsc --noEmit            wcs-tsc -p tsconfig.json --noEmit\n";
function parseTscArgs(argv) {
    let urlImports = "any";
    let urlImportsExplicit = false;
    let wcsDefaults = false;
    let help = false;
    let version = false;
    const tscArgs = [];
    const invalid = [];
    for (const arg of argv) {
        if (arg.startsWith("--url-imports=")) {
            const value = arg.slice("--url-imports=".length);
            if (value === "any" || value === "error") {
                urlImports = value;
                urlImportsExplicit = true;
            }
            else
                invalid.push(arg);
        }
        else if (arg === "--wcs-defaults")
            wcsDefaults = true;
        else if (arg === "--wcs-help")
            help = true;
        else if (arg === "--wcs-version")
            version = true;
        else
            tscArgs.push(arg);
    }
    return { urlImports, urlImportsExplicit, wcsDefaults, help, version, tscArgs, invalid };
}
/** Resolve a module from the project (cwd) first, then from this package. */
function resolveFromProject(id, cwd, fromUrl = import.meta.url) {
    for (const base of [join(cwd, "__wcs_tsc_resolve__.js"), fromUrl]) {
        try {
            return createRequire(base).resolve(id);
        }
        catch {
            /* try the next base */
        }
    }
    return undefined;
}
/** The tsconfig tsc will read: `-p/--project` (a file or a directory), else ./tsconfig.json. */
function findProjectConfig(tscArgs, cwd) {
    for (let i = 0; i < tscArgs.length; i++) {
        const arg = tscArgs[i];
        let value;
        let index = i;
        if (arg === "-p" || arg === "--project") {
            value = tscArgs[i + 1];
            index = i + 1;
        }
        else if (arg.startsWith("--project=") || arg.startsWith("-p=")) {
            value = arg.slice(arg.indexOf("=") + 1);
        }
        if (value === undefined)
            continue;
        let path = isAbsolute(value) ? value : resolve(cwd, value);
        if (existsSync(path) && !path.endsWith(".json"))
            path = join(path, "tsconfig.json");
        return { path, index };
    }
    const fallback = join(cwd, "tsconfig.json");
    return existsSync(fallback) ? { path: fallback, index: -1 } : undefined;
}
/** Without the plugin's parser: a `<wcs-state>` start tag followed by a `<script` before its end tag. */
const roughInlineStateTest = (html) => /<wcs-state\b[^>]*>(?:(?!<\/wcs-state\s*>)[\s\S])*?<script\b/i.test(html);
/**
 * Whether an `include` pattern reaches `.html`, read as tsc reads it: a last segment with
 * neither an extension nor a wildcard names a directory (`src` is `src/**\/*`), a trailing
 * wildcard (`**\/*`, `src/*`) takes every supported extension — `.html` among them under
 * wcs-tsc — and any other pattern names its own extension.
 */
function includeCoversHtml(pattern) {
    const last = pattern.replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop() ?? "";
    if (/\.html?$/.test(last))
        return true;
    if (/[*?]/.test(last))
        return last.endsWith("*");
    return last === "." || last === ".." || !last.includes(".");
}
/**
 * Check the project tsconfig for what the HTML check needs:
 * - when there are pages with an inline `<wcs-state>` script under the config's directory (and not
 *   excluded), at least one of them is in the program — `include: ["src"]` covers `src/**\/*.html` but not
 *   a page beside the tsconfig, so the patterns alone cannot tell; the left-out pages are named. A config
 *   that checks some pages and leaves others out (vendored docs, fixtures) chose to: it is not reported;
 * - failing that, `include` reaches `.html` at all (a page may live outside the config's directory), and a
 *   `files`-only config never sees HTML;
 * - a `target` / `lib` of ES2015 or later.
 */
function auditConfig(configPath, ts, hasInlineState = roughInlineStateTest) {
    const read = ts.readConfigFile(configPath, ts.sys.readFile);
    const config = (read.config ?? {});
    const basePath = toPosix(dirname(configPath));
    const extensions = htmlExtensions(ts);
    const parsed = ts.parseJsonConfigFileContent(config, ts.sys, basePath, undefined, toPosix(configPath), undefined, extensions);
    const options = parsed.options;
    const missing = [];
    const include = Array.isArray(config.include) ? config.include : undefined;
    // every file the config would see with `include: ["**/*"]` (its `exclude` kept), minus what it does see
    const { files: _files, include: _include, ...rest } = config;
    const everything = ts.parseJsonConfigFileContent({ ...rest, include: ["**/*"] }, ts.sys, basePath, undefined, toPosix(configPath), undefined, extensions);
    const isPage = (file) => /\.html?$/i.test(file) && hasInlineState(ts.sys.readFile(file) ?? "");
    const inProgram = new Set(parsed.fileNames);
    const pagesInProgram = parsed.fileNames.filter(isPage).length;
    const leftOut = everything.fileNames.filter((file) => !inProgram.has(file) && isPage(file));
    if (pagesInProgram === 0 && leftOut.length > 0) {
        missing.push(`include: "**/*.html" (no page with an inline <wcs-state> is in the program: ${describePages(leftOut, basePath)} ${leftOut.length === 1 ? "is" : "are"} not)`);
    }
    else if (include !== undefined && !include.some(includeCoversHtml))
        missing.push('include: "**/*.html"');
    else if (include === undefined && Array.isArray(config.files))
        missing.push('include: "**/*.html" (a files-only config never sees HTML)');
    // noImplicitThis / allowJs / checkJs are not needed (4.26): the inline script is checked as
    // JavaScript, where TypeScript types an object literal's `this` from ThisType<> without
    // noImplicitThis, the `.html` file is in the program through the plugin's extension (not allowJs),
    // and the plugin's `// @ts-check` turns the check on.
    // With neither target nor lib, tsc's ES5 default lib has no Map / Set / Promise:
    // the preamble's `_WcsThis<T>` degrades silently and `this.typo` stops being an error.
    const target = options.target;
    const needsTarget = options.lib === undefined && (target === undefined || target < ts.ScriptTarget.ES2015);
    if (needsTarget)
        missing.push('compilerOptions.target: "ES2015" or later (the this-typing preamble uses Map / Set / Promise)');
    return { missing, include, compilerOptions: config.compilerOptions ?? {}, needsTarget, pagesInProgram, leftOut };
}
/** `.html` / `.htm` as the plugin registers them, so tsc's file matching takes them (as wcs-tsc's runTsc does). */
function htmlExtensions(ts) {
    return ["html", "htm"].map((extension) => ({ extension, isMixedContent: true, scriptKind: ts.ScriptKind.Deferred }));
}
/** `counter.html, admin/a.html, … and 3 more` (relative to the config's directory). */
function describePages(files, basePath) {
    const names = files.map((file) => posixRelative(basePath, file));
    const shown = names.slice(0, 3).join(", ");
    return names.length > 3 ? `${shown} and ${names.length - 3} more` : shown;
}
function posixRelative(from, to) {
    return toPosix(relative(from, to));
}
/** Write a temporary config next to the project one that extends it with the missing pieces. */
function writeDefaultsConfig(configPath, audit) {
    const dir = dirname(configPath);
    const tempPath = join(dir, `.wcs-tsc.${process.pid}.tsconfig.json`);
    const include = audit.include !== undefined ? [...audit.include, "**/*.html"] : ["**/*", "**/*.html"];
    const config = {
        extends: `./${basename(configPath)}`,
        // only when the project set neither target nor lib — never override an explicit choice
        ...(audit.needsTarget ? { compilerOptions: { target: "ESNext" } } : {}),
        include,
    };
    writeFileSync(tempPath, JSON.stringify(config, null, 2), "utf8");
    return tempPath;
}
/** Ambient shorthand modules: every `http(s)://` import types as `any`. */
function writeUrlImportsDeclaration() {
    const dir = mkdtempSync(join(tmpdir(), "wcs-tsc-"));
    const path = join(dir, "url-imports.d.ts");
    writeFileSync(path, `// wcs-tsc --url-imports=any: CDN module imports resolve to any.\ndeclare module "https://*";\ndeclare module "http://*";\n`, "utf8");
    return path;
}
function toPosix(path) {
    return path.replace(/\\/g, "/");
}
function tscCoreCandidates(fromUrl) {
    const here = dirname(fileURLToPath(fromUrl));
    return [join(here, "tsc-core.cjs"), join(here, "..", "dist", "tsc-core.cjs"), join(here, "..", "..", "dist", "tsc-core.cjs")];
}
/* v8 ignore start -- the real resolver / loader / runner; tests inject fakes to keep tsc from exiting the process */
const defaultRun = (file, args, options) => {
    const result = spawnSync(process.execPath, [file, ...args], {
        cwd: options.cwd,
        encoding: "utf8",
        stdio: options.capture ? ["ignore", "pipe", "inherit"] : "inherit",
    });
    return { status: result.status, stdout: result.stdout ?? "" };
};
const defaultDeps = {
    resolve: (id, cwd) => resolveFromProject(id, cwd),
    load: (path) => createRequire(import.meta.url)(path),
    run: defaultRun,
};
/* v8 ignore stop */
/**
 * Prepare and run. On TypeScript 5 / 6, returns an exit code only on the paths that do
 * not reach tsc; tsc itself calls `process.exit` with its own code. On 7.1 and later,
 * returns tsc's exit code.
 */
function main(argv, io = defaultIo(), deps = defaultDeps) {
    const args = parseTscArgs(argv);
    if (args.version) {
        io.stdout(`${VERSION}\n`);
        return 0;
    }
    if (args.help) {
        io.stdout(USAGE);
        return 0;
    }
    if (args.invalid.length > 0) {
        io.stderr(`invalid option(s): ${args.invalid.join(" ")}\n${USAGE}`);
        return 2;
    }
    const cwd = io.cwd();
    // TypeScript 7 resolves as `typescript` but has no lib/tsc.js: 7.1 and later take the
    // content mapper, and 7.0 is named rather than reported as typescript missing.
    const tsPackagePath = deps.resolve("typescript/package.json", cwd);
    const tsPackage = tsPackagePath === undefined ? undefined : deps.load(tsPackagePath);
    const version = tsPackage?.version ?? "";
    const support = typeScriptSupport(version);
    if (support === "unsupported") {
        io.stderr(`wcs-tsc: ${unsupportedTscMessage(version)}\n`);
        return 2;
    }
    if (support === "content-mapper") {
        return runWithContentMapper({
            version,
            tsPackagePath: tsPackagePath,
            tsPackage: tsPackage,
            args,
            project: findProjectConfig(args.tscArgs, cwd),
            io,
            run: deps.run ?? defaultRun,
        });
    }
    const runTscPath = deps.resolve("@volar/typescript/lib/quickstart/runTsc.js", cwd);
    if (runTscPath === undefined) {
        io.stderr("wcs-tsc needs @volar/typescript (an optional peer): npm i -D @volar/typescript@~2.4.0 @volar/language-core@~2.4.0\n");
        return 2;
    }
    const tscPath = deps.resolve("typescript/lib/tsc.js", cwd);
    const tsApiPath = deps.resolve("typescript", cwd);
    if (tscPath === undefined || tsApiPath === undefined) {
        io.stderr("wcs-tsc needs typescript (a peer): npm i -D typescript@6\n");
        return 2;
    }
    const corePath = tscCoreCandidates(import.meta.url).find((p) => existsSync(p));
    /* v8 ignore next 4 -- tests run after `npm run build`, so the bundle is always present */
    if (corePath === undefined) {
        io.stderr("wcs-tsc: dist/tsc-core.cjs not found — run `npm run build` in packages/typescript\n");
        return 2;
    }
    const ts = deps.load(tsApiPath);
    const core = deps.load(corePath);
    const { createWcsLanguagePlugin, parseWcsScriptBlocks } = core;
    let tscArgs = [...args.tscArgs];
    const temporaries = [];
    const project = findProjectConfig(tscArgs, cwd);
    if (project !== undefined && existsSync(project.path)) {
        // the plugin's own reading of a page (a tsc-core.cjs older than 4.26 has no parser to hand out)
        /* v8 ignore next */
        const hasInlineState = parseWcsScriptBlocks !== undefined ? (html) => parseWcsScriptBlocks(html, "wcs-state").length > 0 : roughInlineStateTest;
        const audit = auditConfig(project.path, ts, hasInlineState);
        if (audit.missing.length > 0) {
            if (args.wcsDefaults) {
                const tempConfig = writeDefaultsConfig(project.path, audit);
                temporaries.push(tempConfig);
                tscArgs = argsWithProject(tscArgs, project.index, tempConfig);
                io.stderr(`wcs-tsc: running with a temporary config that adds ${audit.missing.join(", ")} (--wcs-defaults)\n`);
            }
            else {
                // "warning:" — a CI log filter that keeps error / warning lines keeps this one (the exit code stays tsc's)
                io.stderr(`wcs-tsc: warning: ${project.path} is missing ${audit.missing.join(", ")} — HTML may not be checked; pass --wcs-defaults or add them\n`);
            }
        }
    }
    const declaration = args.urlImports === "any" ? writeUrlImportsDeclaration() : undefined;
    if (declaration !== undefined)
        temporaries.push(declaration);
    const { runTsc } = deps.load(runTscPath);
    const cleanup = () => {
        for (const file of temporaries.splice(0)) {
            /* v8 ignore next -- a temp file that vanished before cleanup is not an error */
            try {
                unlinkSync(file);
            }
            catch { /* best effort */ }
        }
    };
    process.once("exit", cleanup);
    // tsc reads its arguments from process.argv when typescript/lib/tsc.js loads.
    process.argv = [process.argv[0], tscPath, ...tscArgs];
    runTsc(tscPath, { extraSupportedExtensions: [".html"], extraExtensionsToRemove: [] }, (_ts, options) => {
        if (declaration !== undefined)
            options.rootNames.push(declaration);
        // tsc mode: proxyCreateProgram supports one service script per file, so every
        // <wcs-state> block of a page is combined into one virtual JavaScript module.
        return [createWcsLanguagePlugin("wcs-state", { mode: "tsc" })];
    });
    // Reached only when runTsc returns (tsc normally exits the process itself).
    cleanup();
    return 0;
}
/* v8 ignore start -- process plumbing; exercised by running the built bin */
function defaultIo() {
    return {
        stdout: (text) => process.stdout.write(text),
        stderr: (text) => process.stderr.write(text),
        cwd: () => process.cwd(),
    };
}
const invokedAsBin = typeof process !== "undefined"
    && Array.isArray(process.argv)
    && /wcs-tsc(\.mjs)?$/.test(process.argv[1] ?? "");
if (invokedAsBin) {
    const code = main(process.argv.slice(2));
    if (code !== 0)
        process.exit(code);
}
/* v8 ignore stop */

export { auditConfig, findProjectConfig, includeCoversHtml, main, parseTscArgs, resolveFromProject, roughInlineStateTest, writeDefaultsConfig, writeUrlImportsDeclaration };
//# sourceMappingURL=wcs-tsc.mjs.map
