#!/usr/bin/env node
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, Worker, parentPort } from 'node:worker_threads';
import ts from 'typescript';
import { createRequire } from 'node:module';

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
/** The version, when `wcs-schema` / `loadStateFile` cannot run on it (7 and later); otherwise `undefined`. */
function unsupportedTypeScript(version) {
    return Number.parseInt(version ?? "", 10) >= 7 ? version : undefined;
}
/** The refusal `wcs-schema` and `loadStateFile` report (exit code 2), without a trailing newline. */
function unsupportedTypeScriptMessage(version) {
    return `@wcstack/typescript reads state files with the JavaScript compiler API of TypeScript 5 or 6, and the project has TypeScript ${version}, which has none: npm i -D typescript@6`;
}

/**
 * program.ts — open a state file with the TypeScript compiler API and locate the
 * type of its `export default`.
 *
 * `defineState(x)` is an identity function, so the exported type is `x`'s type —
 * but the call is unwrapped syntactically anyway: when `@wcstack/state` is not
 * resolvable from the state file (a CDN-only page, a fixture in a temp dir), the
 * call expression would type as `any` and every path would be lost, while the
 * argument literal still carries the full object type.
 */
/**
 * Defaults used when no tsconfig.json is found — enough to type a plain state file.
 * The enums are read with `?.` so that this module still loads under TypeScript 7,
 * whose `typescript` has none: `loadStateFile` then refuses that compiler by name.
 */
const DEFAULT_COMPILER_OPTIONS = {
    target: ts.ScriptTarget?.ESNext,
    module: ts.ModuleKind?.ESNext,
    moduleResolution: ts.ModuleResolutionKind?.Bundler,
    lib: ["lib.esnext.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
    strict: true,
};
/** The compiler API compares paths it attaches diagnostics to against `/`-separated ones; feed it those on Windows too. */
function toPosix(path) {
    return path.replace(/\\/g, "/");
}
function resolveCompilerOptions(stateFile, options = {}) {
    const configPath = options.tsconfig !== undefined
        ? toPosix(resolve(options.tsconfig))
        : ts.findConfigFile(toPosix(dirname(stateFile)), ts.sys.fileExists, "tsconfig.json");
    let base = { ...DEFAULT_COMPILER_OPTIONS };
    if (configPath !== undefined) {
        let parsedOptions;
        try {
            const read = ts.readConfigFile(configPath, ts.sys.readFile);
            if (read.error !== undefined) {
                throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, "\n"));
            }
            parsedOptions = ts.parseJsonConfigFileContent(read.config, ts.sys, toPosix(dirname(configPath)), undefined, configPath).options;
        }
        catch (e) {
            throw new Error(`cannot read ${configPath}: ${e.message}`);
        }
        base = { ...DEFAULT_COMPILER_OPTIONS, ...parsedOptions };
    }
    return {
        ...base,
        // The generator only reads types: never write, always accept JS (JSDoc types), keep it fast.
        noEmit: true,
        allowJs: true,
        checkJs: true,
        // (only the project's own files are asked for diagnostics — unresolvedImports — and a generated .d.ts is one)
        skipLibCheck: false,
        declaration: false,
        declarationMap: false,
        sourceMap: false,
        composite: false,
        incremental: false,
        tsBuildInfoFile: undefined,
    };
}
/** Unwrap `defineState(x)` (any callee whose last identifier is `defineState`) and `satisfies` / `as`-free wrappers. */
function stateExpression(expression) {
    let current = expression;
    while (ts.isParenthesizedExpression(current))
        current = current.expression;
    if (ts.isCallExpression(current) && current.arguments.length > 0) {
        const callee = current.expression;
        const name = ts.isIdentifier(callee)
            ? callee.text
            : ts.isPropertyAccessExpression(callee)
                ? callee.name.text
                : undefined;
        if (name === "defineState")
            return current.arguments[0];
    }
    return current;
}
function loadStateFile(file, options = {}) {
    const unsupported = unsupportedTypeScript(ts.version);
    if (unsupported !== undefined)
        throw new Error(unsupportedTypeScriptMessage(unsupported));
    const abs = resolve(file);
    if (!existsSync(abs))
        throw new Error(`cannot read ${file}: no such file`);
    // Read up front so an unreadable file fails with a plain message, not a compiler internals one.
    readFileSync(abs, "utf8");
    const compilerOptions = resolveCompilerOptions(abs, options);
    const program = ts.createProgram([abs], compilerOptions);
    const sourceFile = program.getSourceFile(abs);
    /* v8 ignore next -- the file exists and is a root name; the compiler always returns it */
    if (sourceFile === undefined)
        throw new Error(`cannot open ${file} as a TypeScript/JavaScript source`);
    const syntax = program.getSyntacticDiagnostics(sourceFile);
    if (syntax.length > 0) {
        const lines = syntax.map((d) => {
            // Syntactic diagnostics always carry their file and position; the fallback is type-level only.
            /* v8 ignore next 2 */
            const pos = d.file !== undefined && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : undefined;
            const where = pos !== undefined ? `${file}:${pos.line + 1}:${pos.character + 1}` : file;
            return `${where} ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`;
        });
        throw new Error(`syntax error(s) in ${file}:\n${lines.join("\n")}`);
    }
    const exportAssignment = sourceFile.statements.find((s) => ts.isExportAssignment(s) && !s.isExportEquals);
    if (exportAssignment === undefined) {
        throw new Error(`${file} has no \`export default\` — a wcstack state file exports its state object as the default export`);
    }
    const location = stateExpression(exportAssignment.expression);
    const checker = program.getTypeChecker();
    const warnings = [];
    // A spread whose type does not list its keys first: the type of the whole literal is not needed then (and is the
    // expensive one, below)
    const spread = openSpread(checker, sourceFile, location);
    if (spread !== null) {
        warnings.push(`the spread \`${spread.text}\` (${file}:${spread.line}) brings in keys its type does not list (\`${spread.type}\`); the generated stateSchema will be open ({}). Give that expression a type that lists them (a JSDoc @returns or @type)`);
        return { program, checker, sourceFile, type: checker.getAnyType(), location, warnings, open: true };
    }
    let type;
    try {
        type = checker.getTypeAtLocation(location);
        warnings.push(...unresolvedImports(program));
    }
    catch (e) {
        /* v8 ignore next 2 -- the checker's own overflow, exercised against the built dist (stack.test.ts) */
        if (!(e instanceof RangeError))
            throw e;
        throw new Error(`the TypeScript checker ran out of stack on ${file}: an \`export default { … }\` with a top-level spread makes it recurse once per getter that reads \`this\`. The wcs-schema command runs on a larger stack; from the API, call generateStateSchema() on a worker with a larger resourceLimits.stackSizeMb`);
    }
    if ((type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) {
        warnings.push(`the default export of ${file} has type \`${checker.typeToString(type)}\`; the generated stateSchema will be open ({})`);
    }
    return { program, checker, sourceFile, type, location, warnings, open: false };
}
/** TS2305 / 2614 / 2694 / 2724: no such export; 2306: not a module; 2307 / 2792: no such module; 7016: a module without types. */
const UNRESOLVED_IMPORT = new Set([2305, 2306, 2307, 2614, 2694, 2724, 2792, 7016]);
/**
 * The imports of the project's files that give no type. What they name is `any` to the checker — `{}` in the schema,
 * under which every path is accepted: a generated type file that is not there, or a type renamed in it. Left out: a URL, which a buildless page imports and no compiler resolves, and
 * `@wcstack/state`, whose `defineState` is read without it (above).
 */
function unresolvedImports(program) {
    const out = [];
    for (const file of program.getSourceFiles()) {
        if (program.isSourceFileDefaultLibrary(file) || file.fileName.includes("/node_modules/"))
            continue;
        for (const { code, start, messageText } of program.getSemanticDiagnostics(file)) {
            if (!UNRESOLVED_IMPORT.has(code) || start === undefined)
                continue;
            if (/^["'](?:https?:|@wcstack\/state\b)/.test(file.text.slice(start)))
                continue;
            const line = file.getLineAndCharacterOfPosition(start).line + 1;
            const [reason] = ts.flattenDiagnosticMessageText(messageText, "\n").split("\n");
            out.push(`${file.fileName}:${line} ${reason} What it types is open ({}) in the generated stateSchema, and a misspelt path under it is not an error`);
        }
    }
    return out;
}
/**
 * A top-level spread of the state literal whose type does not list the keys it brings in — `any`, `unknown`, or an
 * index signature (`...sanitizeInputs({}).inputs` returning `Record<string, unknown>`). The compiler drops an
 * index signature from a spread, so the literal's type then lists only its own keys: a schema made from it would
 * call every key of the spread nonexistent (`wcs/path-nonexistent`, an error), where the validator knows nothing.
 * Found by an outside evaluation (a tax return draft whose 34 inputs come from such a spread).
 */
function openSpread(checker, sourceFile, location) {
    if (!ts.isObjectLiteralExpression(location))
        return null;
    for (const property of location.properties) {
        if (!ts.isSpreadAssignment(property))
            continue;
        const type = checker.getTypeAtLocation(property.expression);
        const open = (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0
            || (type.isUnion() ? type.types : [type]).some((t) => checker.getIndexInfosOfType(t).length > 0);
        if (!open)
            continue;
        return {
            text: property.getText(sourceFile),
            line: sourceFile.getLineAndCharacterOfPosition(property.getStart(sourceFile)).line + 1,
            type: checker.typeToString(type),
        };
    }
    return null;
}

/**
 * typeToSchema.ts — TypeScript type → `stateSchema` (the JSON-Schema subset of
 * docs/wcstack-manifest-schema.md §4: type / properties / required / items /
 * enum / const / anyOf only).
 *
 * Rules (docs/app-testing-and-typescript-impl-plan.md §4-2-2):
 * - `$`-prefixed keys are dropped (runtime namespaces, never data paths).
 * - Members with call signatures (methods, function-valued properties) are dropped.
 * - Getters contribute their return type. Path getters (`get "users.*.ageCategory"()`)
 *   are injected at the path they compute, so the validator sees them as members; one declared
 *   for several paths (`get "users.*.full,staff.*.full"()`) at each of them.
 * - Arrays → `items`; unions split `null` out into `anyOf`; literal unions → `enum`. The members of
 *   an `enum` and an `anyOf` come in a fixed order, not in the order TypeScript made their types.
 * - Built-in / library object types (`Date`, `Map`, DOM types, …) become a **bare `{}`**
 *   — never `{ "type": "object" }`: the validator treats a bare `{}` as *unknown*
 *   (silent) and a typed object without the member as *nonexistent* (error).
 * - Nesting stops at `maxDepth` (default 5 = the validator's candidate budget) with a bare `{}`.
 * - An object type with an index signature (`{ [year: number]: Sale }`, `{ [key: string]: T }`) becomes a bare
 *   `{}`: its keys are open, and the subset has no open-object form — a typed object would make every key
 *   (`byYear.2024`) *nonexistent*.
 */
const DEFAULT_MAX_DEPTH = 5;
/**
 * Convert the type of a state object into a `stateSchema` node.
 */
function stateTypeToSchema(checker, program, type, location, options = {}) {
    const ctx = {
        checker,
        program,
        location,
        maxDepth: options.maxDepth ?? DEFAULT_MAX_DEPTH,
        stack: new Set(),
        pathGetters: [],
    };
    const root = convertType(type, 0, ctx, true);
    for (const getter of ctx.pathGetters) {
        injectPath(root, getter.segments, convertType(getter.type, getter.segments.length, ctx, false));
    }
    return root;
}
function convertType(type, depth, ctx, isRoot) {
    const flags = type.flags;
    if (flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never | ts.TypeFlags.TypeParameter | ts.TypeFlags.NonPrimitive)) {
        return {};
    }
    if (flags & ts.TypeFlags.Null)
        return { type: "null" };
    if (flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void))
        return {};
    if (flags & ts.TypeFlags.Boolean)
        return { type: "boolean" };
    if (flags & ts.TypeFlags.BooleanLiteral)
        return { type: "boolean", const: literalValue(type, ctx) };
    if (flags & ts.TypeFlags.StringLiteral)
        return { type: "string", const: type.value };
    if (flags & ts.TypeFlags.NumberLiteral)
        return { type: "number", const: type.value };
    if (flags & (ts.TypeFlags.BigInt | ts.TypeFlags.BigIntLiteral | ts.TypeFlags.ESSymbolLike))
        return {};
    if (flags & ts.TypeFlags.String)
        return { type: "string" };
    if (flags & ts.TypeFlags.Number)
        return { type: "number" };
    if (type.isUnion())
        return convertUnion(type, depth, ctx);
    if (ctx.checker.isArrayType(type) || ctx.checker.isTupleType(type)) {
        return convertArray(type, depth, ctx);
    }
    const callable = type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0;
    if (callable && ctx.checker.getPropertiesOfType(type).length === 0)
        return {};
    const symbol = type.getSymbol() ?? type.aliasSymbol;
    if (symbol !== undefined && isLibrarySymbol(symbol, ctx) && !isOwnMapped(type, ctx))
        return {};
    return convertObject(type, depth, ctx, isRoot);
}
function convertUnion(type, depth, ctx) {
    const members = type.types.filter((t) => (t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) === 0);
    const hasNull = members.some((t) => (t.flags & ts.TypeFlags.Null) !== 0);
    const nonNull = members.filter((t) => (t.flags & ts.TypeFlags.Null) === 0);
    let node;
    if (nonNull.length === 0) {
        return { type: "null" };
    }
    else if (nonNull.every((t) => (t.flags & ts.TypeFlags.BooleanLiteral) !== 0) && nonNull.length === 2) {
        node = { type: "boolean" };
    }
    else if (nonNull.every((t) => t.isLiteral() || (t.flags & ts.TypeFlags.BooleanLiteral) !== 0)) {
        // in a fixed order: TypeScript lists a union's members in the order it first made their types, so an edit
        // elsewhere in the file reordered the same values (the Advent Calendar's record, docs/v4-direction-2026-10.md §5.27)
        const values = nonNull.map((t) => literalValue(t, ctx)).sort(compareLiterals);
        const kinds = [...new Set(values.map((v) => typeof v))];
        node = kinds.length === 1 && (kinds[0] === "string" || kinds[0] === "number" || kinds[0] === "boolean")
            ? { type: kinds[0], enum: values }
            : { enum: values };
    }
    else if (nonNull.length === 1) {
        node = convertType(nonNull[0], depth, ctx, false);
    }
    else {
        // (in a fixed order, as an enum's values; `null`, when the union has it, stays last)
        const converted = dedupeNodes(nonNull.map((t) => convertType(t, depth, ctx, false))).sort(compareNodes);
        node = converted.length === 1 ? converted[0] : { anyOf: converted };
    }
    if (!hasNull)
        return node;
    if (node.type === "null")
        return node;
    return node.anyOf !== undefined ? { anyOf: [...node.anyOf, { type: "null" }] } : { anyOf: [node, { type: "null" }] };
}
function convertArray(type, depth, ctx) {
    const args = ctx.checker.getTypeArguments(type);
    if (args.length === 0)
        return { type: "array", items: {} };
    if (ctx.checker.isTupleType(type)) {
        const converted = dedupeNodes(args.map((t) => convertType(t, depth, ctx, false)));
        return { type: "array", items: converted.length === 1 ? converted[0] : { anyOf: converted } };
    }
    return { type: "array", items: convertType(args[0], depth, ctx, false) };
}
function convertObject(type, depth, ctx, isRoot) {
    if (depth >= ctx.maxDepth)
        return {};
    if (ctx.stack.has(type))
        return {};
    // Open keys (an index signature): unknown to the validator, not an object without members
    if (ctx.checker.getIndexInfosOfType(type).length > 0)
        return {};
    ctx.stack.add(type);
    try {
        const properties = {};
        const required = [];
        for (const prop of ctx.checker.getPropertiesOfType(type)) {
            const name = prop.getName();
            if (name.startsWith("$"))
                continue;
            if (isMethodSymbol(prop))
                continue;
            const propType = ctx.checker.getTypeOfSymbolAtLocation(prop, ctx.location);
            if (isFunctionValued(propType, ctx))
                continue;
            // An accessor declared for several paths lists them with commas (`get "incomes.*.label,expenses.*.label"()`):
            // each path gets the member. Split at `.` alone, the key's middle segment (`label,expenses`) matched nothing
            // and the getter was dropped without a word (the Advent Calendar's record, docs/v4-direction-2026-10.md §5.27)
            const names = isRoot && name.includes(",") ? name.split(",").map((part) => part.trim()).filter((part) => part !== "") : [name];
            for (const member of names) {
                if (isRoot && (member.includes(".") || member.includes("*"))) {
                    // A path getter declares a member at a nested position; inject it once the tree exists.
                    ctx.pathGetters.push({ segments: member.split("."), type: propType });
                    continue;
                }
                properties[member] = convertType(propType, depth + 1, ctx, false);
                if (!isOptional(prop, propType))
                    required.push(member);
            }
        }
        const node = { type: "object", properties };
        if (required.length > 0)
            node.required = required;
        return node;
    }
    finally {
        ctx.stack.delete(type);
    }
}
/** Walk `segments` (`*` = array items) into a definite object and add the leaf; unknown (`{}`) containers stay unknown. */
function injectPath(root, segments, leaf) {
    const last = segments[segments.length - 1];
    if (last === "*" || last === "")
        return;
    let node = root;
    for (const segment of segments.slice(0, -1)) {
        node = segment === "*" ? node.items : descendObject(node)?.properties?.[segment];
        if (node === undefined)
            return;
        node = unwrapNullable(node);
    }
    const container = descendObject(node);
    if (container === undefined || container.properties === undefined)
        return;
    container.properties[last] = leaf;
}
/** For `anyOf: [object, null]` return the object member; otherwise the node itself. */
function unwrapNullable(node) {
    if (node.anyOf === undefined)
        return node;
    const objects = node.anyOf.filter((n) => n.properties !== undefined || n.items !== undefined);
    return objects.length === 1 ? objects[0] : node;
}
function descendObject(node) {
    if (node === undefined)
        return undefined;
    const unwrapped = unwrapNullable(node);
    return unwrapped.properties !== undefined ? unwrapped : undefined;
}
function isMethodSymbol(symbol) {
    if (symbol.flags & ts.SymbolFlags.Method)
        return true;
    return (symbol.declarations ?? []).some((d) => ts.isMethodDeclaration(d) || ts.isMethodSignature(d) || ts.isFunctionDeclaration(d));
}
function isFunctionValued(type, ctx) {
    const members = type.isUnion() ? type.types : [type];
    return members.some((t) => t.getCallSignatures().length > 0 && ctx.checker.getPropertiesOfType(t).length === 0);
}
function isOptional(symbol, type) {
    if (symbol.flags & ts.SymbolFlags.Optional)
        return true;
    return type.isUnion() && type.types.some((t) => (t.flags & ts.TypeFlags.Undefined) !== 0);
}
/** What a library's mapped type makes of the author's own fields (`Data<typeof access.shape>`, zod's `infer`): its members are declared in the author's code. */
function isOwnMapped(type, ctx) {
    if ((type.objectFlags & ts.ObjectFlags.Mapped) === 0)
        return false;
    return type.getProperties().some((p) => (p.declarations?.length ?? 0) > 0 && !isLibrarySymbol(p, ctx));
}
/** Declared in a default lib (`lib.*.d.ts`) or under node_modules → opaque `{}` (Date, Map, DOM types, third-party classes). */
function isLibrarySymbol(symbol, ctx) {
    const declarations = symbol.declarations ?? [];
    if (declarations.length === 0)
        return false;
    return declarations.every((d) => {
        const sf = d.getSourceFile();
        return ctx.program.isSourceFileDefaultLibrary(sf) || /[\\/]node_modules[\\/]/.test(sf.fileName);
    });
}
function literalValue(type, ctx) {
    if (type.flags & ts.TypeFlags.BooleanLiteral)
        return ctx.checker.typeToString(type) === "true";
    if (type.isLiteral()) {
        const value = type.value;
        return typeof value === "object" ? Number(`${value.negative ? "-" : ""}${value.base10Value}`) : value;
    }
    /* v8 ignore next -- callers only pass literal types; unreachable fallback for type narrowing */
    return undefined;
}
/** Literal values in a fixed order: by kind (boolean, number, string), then by value. */
function compareLiterals(a, b) {
    const ka = typeof a;
    const kb = typeof b;
    if (ka !== kb)
        return ka < kb ? -1 : 1;
    return a < b ? -1 : a > b ? 1 : 0;
}
/** Schema nodes in a fixed order: by their JSON. */
function compareNodes(a, b) {
    const ja = JSON.stringify(a);
    const jb = JSON.stringify(b);
    return ja < jb ? -1 : ja > jb ? 1 : 0;
}
function dedupeNodes(nodes) {
    const seen = new Set();
    const out = [];
    for (const n of nodes) {
        const key = JSON.stringify(n);
        if (seen.has(key))
            continue;
        seen.add(key);
        out.push(n);
    }
    return out;
}

/**
 * generate.ts — one call from a state file to its `stateSchema`.
 */
function generateStateSchema(file, options = {}) {
    const loaded = loadStateFile(file, options);
    const schema = loaded.open ? {} : stateTypeToSchema(loaded.checker, loaded.program, loaded.type, loaded.location, options);
    const warnings = [
        ...loaded.warnings,
        ...untypedRows(schema).map((path) => `\`${path}\` is a list whose rows have no type (it starts empty and nothing types it): the generated stateSchema ` +
            `says nothing under \`${path}.*\` — not the rows' fields, not the row getters declared there — and a misspelt ` +
            `path under it is not an error. Give it a type that lists the fields (a JSDoc @type, e.g. ` +
            `/** @type {{ id: number, name: string }[]} */)`),
    ];
    return { schema, warnings };
}
/**
 * The lists whose `items` is a bare `{}` — unknown to the validator, which then checks nothing under them against
 * the schema. A state that starts a list empty (`dependents: []`) gets one, and a page that had a near-miss
 * reported without the schema had it reported no more once the schema was there, with nothing said (the Advent
 * Calendar's record, docs/v4-direction-2026-10.md §5.27).
 */
function untypedRows(node, path = "", out = []) {
    if (node.items !== undefined) {
        if (Object.keys(node.items).length === 0)
            out.push(path);
        else
            untypedRows(node.items, `${path}.*`, out);
    }
    for (const [key, child] of Object.entries(node.properties ?? {}))
        untypedRows(child, path === "" ? key : `${path}.${key}`, out);
    for (const member of node.anyOf ?? [])
        untypedRows(member, path, out);
    return out;
}

/**
 * manifest.ts — build / merge / compare the `application` sidecar artifact.
 *
 * The manifest is a **derived artifact** (D9): the TypeScript type is the source
 * of truth, `wcs-schema emit` writes the manifest, and `wcs-schema check`
 * detects drift between the two in CI.
 *
 * v2 (schemaVersion 2): the application namespace carries a **single**
 * `stateSchema` — one state tree per root, no name dimension
 * (docs/state-mount-design.md D15). A volume (`<wcs-state mount="path">`)
 * contributes a **subtree**: `--mount=<path>` merges the module's schema under
 * that path inside the single `stateSchema`. `--merge` keeps everything else in
 * an existing manifest (filters, listContexts); a hand-written schema for the
 * same slot does not survive, by design: there is no implicit merge in the
 * sidecar spec (§5).
 *
 * `stateSource` (4.26) names the file the root schema was generated from, relative
 * to the manifest's directory with forward slashes: the validator applies the
 * schema only to a page whose root `<wcs-state src>` is that file (`.js` / `.ts`
 * of the same path count as the same), so one manifest at the root serves an app
 * whose other pages have states of their own.
 *
 * `stateMounts` (4.28) lists the mount paths written with `--mount`: the tree is the
 * root's type plus those subtrees, each generated from a file of its own. The root's
 * `check` compares the tree without them, and a root `emit` into an existing manifest
 * keeps them — without the list, `check <root>` reported every volume's key as drift,
 * and the `emit --merge` it suggested dropped the volumes (docs/seam-apps.md, garden-plots).
 */
const APPLICATION_MANIFEST_FILENAME = "wcstack.manifest.json";
const SCHEMA_VERSION = 2;
const APPLICATION_NAMESPACE = "wcstack.application";
/**
 * Create the manifest object for the state tree, or graft into `existing`
 * (a parsed manifest object; envelope fields are normalized to v2 — a v1
 * manifest's `states` map does not survive, its replacement is exactly this
 * regeneration path).
 *
 * `mountPath === null` replaces the whole `stateSchema`; a mount path merges
 * the schema as a subtree at that path (intermediate object nodes are created).
 *
 * `stateSource` is recorded with the root schema: given, it replaces the one in
 * `existing`; omitted, the root schema's source is unknown and an old
 * `stateSource` is dropped (it named the file of the schema being replaced).
 * A volume's schema (`mountPath` set) leaves `stateSource` as it is, and is recorded in
 * `stateMounts`; a root schema written into `existing` keeps the recorded mounts' subtrees.
 */
function buildManifest(mountPath, schema, existing, stateSource) {
    const base = existing !== null && typeof existing === "object" && !Array.isArray(existing)
        ? { ...existing }
        : {};
    base.schemaVersion = SCHEMA_VERSION;
    base.kind = "application";
    const extensions = base.manifestExtensions !== null && typeof base.manifestExtensions === "object" && !Array.isArray(base.manifestExtensions)
        ? { ...base.manifestExtensions }
        : {};
    const nsRaw = extensions[APPLICATION_NAMESPACE];
    const ns = nsRaw !== null && typeof nsRaw === "object" && !Array.isArray(nsRaw) ? { ...nsRaw } : {};
    ns.version = SCHEMA_VERSION;
    // v1 leftovers: the name dimension is gone; regeneration does not carry it
    delete ns.states;
    const mounts = readStateMounts(ns);
    if (mountPath === null) {
        // the root's slot is the tree without the volumes: their subtrees are carried over
        let tree = schema;
        for (const path of mounts) {
            const subtree = subtreeAt(ns.stateSchema, path);
            if (subtree !== undefined)
                tree = graft(tree, path, subtree);
        }
        ns.stateSchema = tree;
        if (stateSource === undefined)
            delete ns.stateSource;
        else
            ns.stateSource = stateSource;
    }
    else {
        ns.stateSchema = graft(ns.stateSchema, mountPath, schema);
        ns.stateMounts = [...new Set([...mounts, mountPath])].sort();
    }
    extensions[APPLICATION_NAMESPACE] = ns;
    base.manifestExtensions = extensions;
    return base;
}
/** `tree` with `subtree` at `mountPath` (the nodes on the way are copied, or created as objects). */
function graft(tree, mountPath, subtree) {
    const root = tree !== null && typeof tree === "object" && !Array.isArray(tree)
        ? { ...tree }
        : { type: "object" };
    let node = root;
    const segments = mountPath.split(".");
    for (let i = 0; i < segments.length; i++) {
        const properties = node.properties !== null && typeof node.properties === "object" && !Array.isArray(node.properties)
            ? { ...node.properties }
            : {};
        node.properties = properties;
        if (i === segments.length - 1) {
            properties[segments[i]] = subtree;
            break;
        }
        const childRaw = properties[segments[i]];
        const child = childRaw !== null && typeof childRaw === "object" && !Array.isArray(childRaw)
            ? { ...childRaw }
            : { type: "object" };
        properties[segments[i]] = child;
        node = child;
    }
    return root;
}
/** The mount paths recorded in an application namespace (strings only). */
function readStateMounts(ns) {
    const mounts = ns?.stateMounts;
    return Array.isArray(mounts) ? mounts.filter((path) => typeof path === "string" && path !== "") : [];
}
/**
 * `tree` without the subtree at `mountPath`, and without the object nodes the graft created on
 * the way to it (an object with no property left and nothing else said about it).
 */
function prune(tree, segments) {
    if (tree === null || typeof tree !== "object" || Array.isArray(tree))
        return tree;
    const node = tree;
    const properties = node.properties;
    if (properties === null || typeof properties !== "object" || Array.isArray(properties) || !(segments[0] in properties))
        return tree;
    const rest = { ...properties };
    if (segments.length === 1)
        delete rest[segments[0]];
    else {
        const child = prune(rest[segments[0]], segments.slice(1));
        if (stableStringify(child) === '{"properties":{},"type":"object"}')
            delete rest[segments[0]];
        else
            rest[segments[0]] = child;
    }
    return { ...node, properties: rest };
}
function applicationNamespace(manifest) {
    if (manifest === null || typeof manifest !== "object")
        return undefined;
    const extensions = manifest.manifestExtensions;
    if (extensions === null || typeof extensions !== "object")
        return undefined;
    const ns = extensions[APPLICATION_NAMESPACE];
    if (ns === null || typeof ns !== "object")
        return undefined;
    return ns;
}
/** Read the single `stateSchema` from a parsed manifest object, or undefined. */
function readStateSchema(manifest) {
    return applicationNamespace(manifest)?.stateSchema;
}
/** Read the `stateSource` (a string) from a parsed manifest object, or undefined. */
function readStateSource(manifest) {
    const source = applicationNamespace(manifest)?.stateSource;
    return typeof source === "string" ? source : undefined;
}
/**
 * True when two `stateSource` paths name the same state file: separators and a
 * leading `./` aside, `.js` and `.ts` (and `.mjs` and `.mts`) of one path are the
 * same file — a page loads the built `.js` of the `.ts` the schema came from.
 */
function sameStateSource(a, b) {
    const key = (path) => path.replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\.(m?)ts$/, ".$1js");
    return key(a) === key(b);
}
/**
 * True for a v1-shaped manifest (`schemaVersion: 1` or a `states` map in the
 * application namespace). `check` uses it to point at the regeneration path
 * instead of reporting a confusing "missing stateSchema".
 */
function isV1Manifest(manifest) {
    if (manifest === null || typeof manifest !== "object")
        return false;
    if (manifest.schemaVersion === 1)
        return true;
    const extensions = manifest.manifestExtensions;
    if (extensions === null || typeof extensions !== "object")
        return false;
    const ns = extensions[APPLICATION_NAMESPACE];
    if (ns === null || typeof ns !== "object")
        return false;
    return ns.states !== undefined;
}
/** Navigate `properties` by mount-path segments; undefined when the subtree is absent. */
function subtreeAt(schema, mountPath) {
    let node = schema;
    for (const segment of mountPath.split(".")) {
        if (node === null || typeof node !== "object")
            return undefined;
        const properties = node.properties;
        if (properties === null || typeof properties !== "object")
            return undefined;
        node = properties[segment];
    }
    return node;
}
/**
 * The canonical form used for comparison: JSON with object keys sorted at every level, and the members of an
 * `enum` or an `anyOf` — sets in JSON Schema — in a fixed order. TypeScript lists a union's members in the order
 * it first made their types, so an edit elsewhere in the state file reordered an `enum` with the same values,
 * and `check` reported a schema that had not changed (the Advent Calendar's record, docs/v4-direction-2026-10.md
 * §5.27). `emit` writes them in that order too; a manifest written by an earlier emit still compares equal.
 */
function stableStringify(value) {
    return JSON.stringify(sortKeys(value));
}
const SET_KEYWORDS = new Set(["enum", "anyOf"]);
function sortKeys(value, set = false) {
    if (Array.isArray(value)) {
        const members = value.map((member) => sortKeys(member));
        if (!set)
            return members;
        return members
            .map((member) => [JSON.stringify(member), member])
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([, member]) => member);
    }
    if (value !== null && typeof value === "object") {
        const out = {};
        for (const key of Object.keys(value).sort()) {
            out[key] = sortKeys(value[key], SET_KEYWORDS.has(key));
        }
        return out;
    }
    return value;
}
/**
 * Compare the schema generated from the type with the one stored in `manifestText`
 * (the whole tree, or the subtree at `mountPath`).
 * `changes` lists JSON pointers: `+ ptr` (only in generated), `- ptr` (only in
 * manifest), `~ ptr` (both, different value).
 *
 * `stateSource` (the root state file, relative to the manifest's directory) is
 * compared too, for the root tree: a manifest that names another file is drift —
 * the validator would apply the schema to the pages of that file, not of this one.
 * A manifest without `stateSource` (written before 4.26) is not.
 *
 * The root tree is compared without the subtrees `stateMounts` records.
 */
function compareStateSchema(manifestText, mountPath, generated, stateSource) {
    let parsed;
    try {
        parsed = JSON.parse(manifestText);
    }
    catch (e) {
        return { kind: "broken", message: e.message };
    }
    if (isV1Manifest(parsed))
        return { kind: "v1-manifest" };
    let stored = readStateSchema(parsed);
    if (stored !== undefined && mountPath !== null) {
        stored = subtreeAt(stored, mountPath);
    }
    else if (stored !== undefined) {
        // the root's type does not have the volumes: each is checked with its own `--mount`
        for (const path of readStateMounts(applicationNamespace(parsed)))
            stored = prune(stored, path.split("."));
    }
    if (stored === undefined)
        return { kind: "missing-state" };
    const storedSource = mountPath === null && stateSource !== undefined ? readStateSource(parsed) : undefined;
    const sourceDiff = storedSource !== undefined && !sameStateSource(storedSource, stateSource)
        ? { stored: storedSource, expected: stateSource }
        : undefined;
    const source = sourceDiff === undefined ? {} : { stateSource: sourceDiff };
    if (stableStringify(stored) === stableStringify(generated)) {
        return sourceDiff === undefined ? { kind: "same" } : { kind: "differs", changes: [], stateSource: sourceDiff };
    }
    // (in the canonical form: an `enum` or `anyOf` in another order is not listed as a change)
    const a = flatten(sortKeys(generated));
    const b = flatten(sortKeys(stored));
    const changes = [];
    for (const key of [...new Set([...a.keys(), ...b.keys()])].sort()) {
        const inA = a.has(key);
        const inB = b.has(key);
        if (inA && !inB)
            changes.push(`+ ${key}`);
        else if (!inA && inB)
            changes.push(`- ${key}`);
        else if (a.get(key) !== b.get(key))
            changes.push(`~ ${key}`);
    }
    return { kind: "differs", changes, ...source };
}
/** Leaf pointer → canonical JSON. Objects with children are not listed themselves; empty objects/arrays are leaves. */
function flatten(value, pointer = "", out = new Map()) {
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
        const entries = Object.entries(value);
        if (entries.length === 0) {
            out.set(pointer || "/", "{}");
            return out;
        }
        for (const [key, child] of entries) {
            flatten(child, `${pointer}/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`, out);
        }
        return out;
    }
    out.set(pointer || "/", stableStringify(value));
    return out;
}

/**
 * schemaCore.ts — the validator core bundle (`dist/schema-core.cjs`, built from
 * packages/vscode-wcs by scripts/build-schema-core.mjs), loaded lazily.
 *
 * The bundle is a self-contained CJS file that requires neither `typescript` nor
 * `vscode`; it is located relative to the running module so the same loader
 * works from `dist/index.esm.js`, `dist/wcs-schema.mjs`, and the TypeScript
 * sources under vitest (`src/…` → `../dist`).
 */
const BUNDLE = "schema-core.cjs";
/** Candidate locations, nearest first: dist/ (built), ../dist (src/), ../../dist (src/cli/). */
function schemaCoreCandidates(fromUrl = import.meta.url) {
    const here = dirname(fileURLToPath(fromUrl));
    return [join(here, BUNDLE), join(here, "..", "dist", BUNDLE), join(here, "..", "..", "dist", BUNDLE)];
}
let cached;
function loadSchemaCore() {
    if (cached !== undefined)
        return cached;
    const candidates = schemaCoreCandidates();
    const found = candidates.find((p) => existsSync(p));
    /* v8 ignore next 5 -- tests run after `npm run build`, so the bundle is always present */
    if (found === undefined) {
        throw new Error(`${BUNDLE} not found — run \`npm run build\` in packages/typescript (looked in: ${candidates.join(", ")})`);
    }
    cached = createRequire(import.meta.url)(found);
    return cached;
}

var version = "5.7.0";
var pkg = {
	version: version};

const VERSION = pkg.version;

/**
 * wcsSchema.ts — the `wcs-schema` command.
 *
 *   wcs-schema emit  <state.ts|state.js> [--mount=<path>] [--out=wcstack.manifest.json] [--merge] [--state-source=<path>] [--tsconfig=<path>] [--max-depth=5]
 *   wcs-schema check <state.ts|state.js> [--mount=<path>] [--manifest=wcstack.manifest.json] [--state-source=<path>] [--tsconfig=<path>] [--max-depth=5]
 *
 * exit codes
 *   emit : 0 written / 2 usage, unreadable file, syntax error, or the generated manifest failed its self-check
 *   check: 0 manifest matches the type / 1 drift (changes listed on stderr) / 2 usage, unreadable file, broken or state-less manifest
 *
 * `--out=-` prints the manifest to stdout instead of writing a file. `--merge`
 * keeps everything in an existing manifest except the slot being written —
 * the whole `stateSchema`, or the subtree at `--mount=<path>` (a volume's type
 * merges as a subtree of the single tree, docs/state-mount-design.md D15).
 *
 * A root emit records the state file as `stateSource`, relative to the manifest's
 * directory (the working directory for `--out=-`) — or `--state-source=<path>`, the
 * file the page's `<wcs-state src>` names when that is not the state file itself (a
 * build's output); `check` reports a manifest that names another file as drift, and
 * one that names none as up to date.
 *
 * The generated artifact is always run through the validator core's
 * `validateManifestArtifact` (dist/schema-core.cjs, built from vscode-wcs) so a
 * generator bug can never write a manifest the validator would reject.
 */
const USAGE = "usage: wcs-schema emit  <state.ts|state.js> [--mount=<path>] [--out=wcstack.manifest.json] [--merge] [--state-source=<path>] [--tsconfig=<path>] [--max-depth=5]\n" +
    "       wcs-schema check <state.ts|state.js> [--mount=<path>] [--manifest=wcstack.manifest.json] [--state-source=<path>] [--tsconfig=<path>] [--max-depth=5]\n";
function parseArgs(argv) {
    let command;
    let file;
    let mount = null;
    let out = APPLICATION_MANIFEST_FILENAME;
    let manifest = APPLICATION_MANIFEST_FILENAME;
    let merge = false;
    let stateSource;
    let tsconfig;
    let maxDepth;
    const unknown = [];
    for (const arg of argv) {
        if (arg === "--version" || arg === "-v")
            command ??= "version";
        else if (arg === "--help" || arg === "-h")
            command ??= "help";
        else if (arg.startsWith("--mount="))
            mount = arg.slice("--mount=".length);
        else if (arg.startsWith("--state="))
            unknown.push(arg); // v2: 名前次元は撤去 — --mount=<path> へ
        else if (arg.startsWith("--out="))
            out = arg.slice("--out=".length);
        else if (arg.startsWith("--manifest="))
            manifest = arg.slice("--manifest=".length);
        else if (arg.startsWith("--state-source="))
            stateSource = arg.slice("--state-source=".length);
        else if (arg.startsWith("--tsconfig="))
            tsconfig = arg.slice("--tsconfig=".length);
        else if (arg.startsWith("--max-depth="))
            maxDepth = Number(arg.slice("--max-depth=".length));
        else if (arg === "--merge")
            merge = true;
        else if (arg.startsWith("-"))
            unknown.push(arg);
        else if (command === undefined && (arg === "emit" || arg === "check"))
            command = arg;
        else if (file === undefined)
            file = arg;
        else
            unknown.push(arg);
    }
    return { command, file, mount, out, manifest, merge, stateSource, tsconfig, maxDepth, unknown };
}
function main(argv, io = defaultIo()) {
    const args = parseArgs(argv);
    if (args.command === "version") {
        io.stdout(`${VERSION}\n`);
        return 0;
    }
    if (args.command === "help") {
        io.stdout(USAGE);
        return 0;
    }
    if (args.command === undefined || args.file === undefined || args.unknown.length > 0) {
        if (args.unknown.some((arg) => arg.startsWith("--state="))) {
            io.stderr('--state was removed in v2 — there is a single state tree. Use --mount=<path> for a volume, or no flag for the root tree.\n');
        }
        else if (args.unknown.length > 0) {
            io.stderr(`unknown argument(s): ${args.unknown.join(" ")}\n`);
        }
        io.stderr(USAGE);
        return 2;
    }
    if (args.maxDepth !== undefined && (!Number.isInteger(args.maxDepth) || args.maxDepth < 1)) {
        io.stderr("--max-depth must be a positive integer\n");
        return 2;
    }
    if (args.stateSource !== undefined && (args.mount !== null || args.stateSource === "")) {
        io.stderr(args.mount !== null
            ? "--state-source names the root state's file; a --mount volume has none\n"
            : "--state-source requires a path\n");
        return 2;
    }
    if (args.mount !== null) {
        // runtime（state の validateVolumeMountPath）と同条件: 空セグメント・ワイルドカードと
        // 予約文字（$ # @ — 位置を問わず）を拒否し、数字先頭などはランタイム同様に受理する。
        // 旧 regex は `$` 先頭を受理し数字先頭を拒否していて runtime と両方向にずれていた
        const problem = findMountPathProblem(args.mount);
        if (problem !== null) {
            io.stderr(`--mount ${problem} (got "${args.mount}")\n`);
            return 2;
        }
    }
    let generated;
    try {
        generated = generateStateSchema(resolve(io.cwd(), args.file), { tsconfig: args.tsconfig, maxDepth: args.maxDepth });
    }
    catch (e) {
        io.stderr(`${e.message}\n`);
        return 2;
    }
    for (const warning of generated.warnings)
        io.stderr(`warning: ${warning}\n`);
    return args.command === "emit" ? emit(args, generated.schema, io) : check(args, generated.schema, io);
}
/** `stateSource`: the page's state file (`--state-source`, else the state file) relative to the manifest's directory, with forward slashes. */
function stateSourceOf(io, args, manifestDir) {
    return relative(manifestDir, resolve(io.cwd(), args.stateSource ?? args.file)).replace(/\\/g, "/");
}
/** runtime（validateVolumeMountPath）が raise する形なら理由を返す（妥当なら null）。 */
function findMountPathProblem(mountPath) {
    if (mountPath.length === 0)
        return "requires a non-empty tree path";
    for (const segment of mountPath.split(".")) {
        if (segment.length === 0)
            return "path has an empty segment";
        if (segment === "*")
            return "path must be static (wildcards are not allowed)";
        if (/[$#@]/.test(segment))
            return "path must not use reserved characters ($, #, @)";
    }
    return null;
}
function emit(args, schema, io) {
    const toStdout = args.out === "-";
    const outPath = toStdout ? undefined : resolve(io.cwd(), args.out);
    let existing;
    if ((args.merge || args.mount !== null) && outPath !== undefined && existsSync(outPath)) {
        try {
            existing = JSON.parse(readFileSync(outPath, "utf8"));
        }
        catch (e) {
            io.stderr(`cannot merge into ${args.out}: ${e.message}\n`);
            return 2;
        }
    }
    // the root state's file, for the validator to apply the schema to its pages only (a volume's emit keeps it)
    const stateSource = args.mount === null ? stateSourceOf(io, args, outPath === undefined ? io.cwd() : dirname(outPath)) : undefined;
    const manifest = buildManifest(args.mount, schema, existing, stateSource);
    const text = `${JSON.stringify(manifest, null, 2)}\n`;
    // Self-check: the validator must accept what the generator wrote.
    const core = loadSchemaCore();
    const problems = core.validateManifestArtifact({ text, source: args.out });
    for (const d of problems.filter((p) => p.severity !== "error")) {
        io.stderr(`${d.severity} ${d.code} ${d.message}\n`);
    }
    const errors = problems.filter((p) => p.severity === "error");
    if (errors.length > 0) {
        for (const d of errors)
            io.stderr(`error ${d.code} ${d.message}\n`);
        io.stderr(`generated manifest failed its self-check (${errors.length} error(s)); nothing written\n`);
        return 2;
    }
    if (toStdout) {
        io.stdout(text);
        return 0;
    }
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, text, "utf8");
    io.stderr(`wrote ${args.out} (${args.mount === null ? `state tree of ${stateSource}` : `mount "${args.mount}"`})\n`);
    return 0;
}
function check(args, schema, io) {
    const manifestPath = resolve(io.cwd(), args.manifest);
    if (!existsSync(manifestPath)) {
        io.stderr(`cannot read ${args.manifest}: no such file (run \`wcs-schema emit\` first)\n`);
        return 2;
    }
    const slot = args.mount === null ? "state tree" : `mount "${args.mount}"`;
    // 誘導コマンドは check と同じスロットを指すこと（--mount 抜きだとルートを差し替えてしまう）
    const mountFlag = args.mount === null ? "" : ` --mount=${args.mount}`;
    const text = readFileSync(manifestPath, "utf8");
    const stateSource = args.mount === null ? stateSourceOf(io, args, dirname(manifestPath)) : undefined;
    const comparison = compareStateSchema(text, args.mount, schema, stateSource);
    switch (comparison.kind) {
        case "same":
            io.stderr(`${args.manifest}: ${slot} is up to date\n`);
            // written before 4.26: not drift, but the validator applies the schema to every page under the manifest
            if (stateSource !== undefined && readStateSource(JSON.parse(text)) === undefined) {
                io.stderr(`note: ${args.manifest} names no stateSource, so the validator applies its schema to every page under it; \`wcs-schema emit ${args.file}${args.stateSource === undefined ? "" : ` --state-source=${args.stateSource}`} --merge --out=${args.manifest}\` records "${stateSource}"\n`);
            }
            return 0;
        case "missing-state":
            io.stderr(`${args.manifest}: ${slot} has no stateSchema (run \`wcs-schema emit --merge${mountFlag}\`)\n`);
            return 2;
        case "v1-manifest":
            io.stderr(`${args.manifest}: schemaVersion 1 manifest (states[name]) — the name dimension was removed in v2. Regenerate with \`wcs-schema emit --out=${args.manifest}\` (single stateSchema, schemaVersion 2)\n`);
            return 2;
        case "broken":
            io.stderr(`${args.manifest}: broken JSON: ${comparison.message}\n`);
            return 2;
        case "differs": {
            const source = comparison.stateSource;
            io.stderr(`${args.manifest}: ${slot} is out of date (${comparison.changes.length + (source === undefined ? 0 : 1)} change(s)):\n`);
            for (const change of comparison.changes)
                io.stderr(`  ${change}\n`);
            if (source !== undefined) {
                io.stderr(`  ~ stateSource: the manifest names "${source.stored}", not "${source.expected}"\n`);
            }
            io.stderr(`run \`wcs-schema emit --merge${mountFlag} --out=${args.manifest}\` to update it\n`);
            return 1;
        }
    }
}
/* v8 ignore start -- process plumbing; exercised by running the built bin, not by unit tests */
function defaultIo() {
    return {
        stdout: (text) => process.stdout.write(text),
        stderr: (text) => process.stderr.write(text),
        cwd: () => process.cwd(),
    };
}
// Entry point when executed as the `wcs-schema` bin (rollup emits dist/wcs-schema.mjs
// with a shebang). Under vitest this module is imported, and `process.argv[1]` is
// vitest's own entry, so the branch is not taken.
const invokedAsBin = typeof process !== "undefined"
    && Array.isArray(process.argv)
    && /wcs-schema(\.mjs)?$/.test(process.argv[1] ?? "");
if (invokedAsBin) {
    if (isMainThread) {
        // The TypeScript checker recurses once per getter that reads `this` in a state literal with a top-level spread
        // (program.ts): a state of a hundred getters ran out of the main thread's stack (an outside evaluation, a tax
        // return draft). The command runs on a worker thread with a larger one, and its exit code comes back.
        const worker = new Worker(fileURLToPath(import.meta.url), { argv: process.argv.slice(2), resourceLimits: { stackSizeMb: 256 } });
        worker.on("message", (code) => { process.exitCode = code; });
        worker.on("error", (e) => {
            process.stderr.write(`${e.stack ?? e}
`);
            process.exitCode = 2;
        });
    }
    else {
        parentPort.postMessage(main(process.argv.slice(2)));
    }
}
/* v8 ignore stop */

export { main, parseArgs };
//# sourceMappingURL=wcs-schema.mjs.map
