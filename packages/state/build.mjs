// The files the package's `exports` map (the same layout as @wcstack/state 3.x):
// dist/index.esm.js      `.`: the full engine as named exports; bootstrapState() installs every add-on
// dist/auto.min.js       `./auto`: the full engine, self-contained — the CDN one-liner, one integrity
// dist/split/core.js + dist/split/features/*.js + dist/split/chunks/*
//                        `./core` + `./features/*`: ONE esbuild build, so every output shares the
//                        shortened internal names (mangle.mjs) and an add-on reaches the core's
//                        internals directly. Core and add-ons must come from the same build.
// dist/split/auto.js     not exported (a plain path, no bundler can follow it): the split build as one
//                        <script type="module">; it installs the add-ons the root <wcs-state>'s
//                        `features` names and loads a state's `$features`, from `./features/` beside it
// dist/headless.js       `./headless`: the engine and the add-ons that need no DOM, self-contained — a
//                        page's state object on a server. Not in the split build: sharing its chunks
//                        would make every `./core` page download more (docs/headless-state-design.md)
// dist/string.js         `./string`: draws a page's HTML without a DOM, for @wcstack/server-lite; self-contained and
//                        out of the split build for the same reason (docs/server-lite-design.md)
// dist/hub.js            `./hub`: the server's side of the `remote` add-on's `$remote`; self-contained and out of the split
//                        build for the same reason (docs/remote-state-design.md)
// dist/define.js         `./define`: defineState and the types, no runtime
// dist/manifest.esm.js   `./manifest` (+ dist/wcs-manifest.json): tooling, DOM-free
// dist/parser.esm.js     `./parser`: tooling, DOM-free
// dist/*.d.ts, dist/split/**/*.d.ts: the types (rollup-plugin-dts)
// dist/core.min.js       not exported: the core alone, what the core <= 20 KiB gzip target measures
//
// The runtime bundles and the split build's files then go through terser (minify.mjs).
//
// The published runtime files (index.esm.js, auto.min.js, headless.js, string.js, hub.js, every file of dist/split) carry a source
// map beside them (`<file>.map`) with the TypeScript sources embedded, so a stack trace and the
// debugger show src despite the shortened names; 3.x shipped maps too. core.min.js (a measurement,
// not published) and the tooling entries have none.
//
// The tooling entries are built without shortened names: their results (a parsed binding's
// `statePathName`, the manifest) are read by name outside the bundle.
import { build } from 'esbuild';
import { rollup } from 'rollup';
import { dts } from 'rollup-plugin-dts';
import { gzipSync } from 'node:zlib';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MANGLE_PROPS } from './mangle.mjs';
import { terse } from './minify.mjs';

// (src/features/remote.ts is the one that src/features/all.ts, the set of the full entries, leaves out)
export const FEATURES = ['formats', 'diagnostics', 'temporal', 'list-keys', 'scopes', 'recursion', 'ssr', 'devtools', 'native-commands', 'release', 'forms', 'delegation', 'script-guard', 'after-render', 'remote'];
const base = { bundle: true, format: 'esm', target: 'es2022', legalComments: 'none' };
const common = { ...base, minify: true, mangleProps: MANGLE_PROPS };
// esbuild writes the map without the comment; terser chains it and adds `//# sourceMappingURL=`
const mapped = { ...common, sourcemap: 'external', sourcesContent: true };
const gz = (file) => gzipSync(readFileSync(file), { level: 9 }).length;
const report = (file) => console.log(`${file}: ${readFileSync(file).length} B, gzip ${gz(file)} B`);

rmSync('dist', { recursive: true, force: true });

// the runtime entries
for (const [entry, outfile, options] of [['src/exports.ts', 'dist/index.esm.js', mapped], ['src/auto.ts', 'dist/auto.min.js', mapped], ['src/core-entry.ts', 'dist/core.min.js', common], ['src/headless.ts', 'dist/headless.js', mapped], ['src/string.ts', 'dist/string.js', mapped], ['src/hub.ts', 'dist/hub.js', mapped]]) {
  await build({ ...options, entryPoints: [entry], outfile });
  await terse(outfile);
  report(outfile);
}

// the split build
await build({
  ...mapped,
  entryPoints: { core: 'src/core.ts', auto: 'src/split-auto.ts', ...Object.fromEntries(FEATURES.map((f) => [`features/${f}`, `src/features/${f}.ts`])) },
  outdir: 'dist/split', splitting: true, chunkNames: 'chunks/[name]-[hash]',
});
for (const f of readdirSync('dist/split', { recursive: true })) if (String(f).endsWith('.js')) await terse(resolve('dist/split', String(f)));
// auto.js resolves the add-ons against its own URL: it must stay an entry that no file imports
// (esbuild would move its code into chunks/, and ./features/ would point beside the chunk)
if (!readFileSync('dist/split/auto.js', 'utf8').includes('import.meta.url')) throw new Error('dist/split/auto.js does not read its own import.meta.url');
for (const f of readdirSync('dist/split', { recursive: true })) {
  if (String(f).endsWith('.js') && /["'](?:\.\.?\/)+auto\.js["']/.test(readFileSync(resolve('dist/split', String(f)), 'utf8'))) throw new Error(`dist/split/${f} imports auto.js`);
}
// what a page loads for an entry: the entry and every chunk it imports, transitively
const closure = (file, seen = new Set()) => {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const m of readFileSync(file, 'utf8').matchAll(/from\s*"(\.[^"]+)"|import\s*"(\.[^"]+)"/g)) closure(resolve(dirname(file), m[1] ?? m[2]), seen);
  return seen;
};
const core = closure(resolve('dist/split/core.js'));
const sum = (files) => [...files].reduce((n, f) => n + gz(f), 0);
console.log(`split: core.js + ${core.size - 1} chunk(s): gzip ${sum(core)} B (per file)`);
const auto = closure(resolve('dist/split/auto.js'));
console.log(`split: auto.js + ${auto.size - 1} chunk(s): gzip ${sum(auto)} B (per file); auto.js itself ${gz(resolve('dist/split/auto.js'))} B, beyond the core ${sum([...auto].filter((x) => !core.has(x)))} B`);
for (const f of FEATURES) {
  const own = [...closure(resolve(`dist/split/features/${f}.js`))].filter((x) => !core.has(x));
  console.log(`split: features/${f}.js: gzip ${sum(own)} B beyond the core`);
}

// the authoring and tooling entries
await build({ ...base, minify: true, entryPoints: ['src/public/defineState.ts'], outfile: 'dist/define.js' });
await build({ ...base, entryPoints: ['src/public/manifest.ts'], outfile: 'dist/manifest.esm.js' });
await build({ ...base, entryPoints: ['src/public/parser.ts'], outfile: 'dist/parser.esm.js' });
const { getWcsManifest } = await import(pathToFileURL(resolve('dist/manifest.esm.js')).href);
writeFileSync('dist/wcs-manifest.json', JSON.stringify(getWcsManifest(), null, 2) + '\n');
console.log('dist/wcs-manifest.json written');

// the types
const types = [
  ['src/exports.ts', 'dist/index.d.ts'],
  ['src/core.ts', 'dist/split/core.d.ts'],
  ...FEATURES.map((f) => [`src/features/${f}.ts`, `dist/split/features/${f}.d.ts`]),
  ['src/headless.ts', 'dist/headless.d.ts'],
  ['src/string.ts', 'dist/string.d.ts'],
  ['src/hub.ts', 'dist/hub.d.ts'],
  ['src/public/defineState.ts', 'dist/define.d.ts'],
  ['src/public/manifest.ts', 'dist/manifest.d.ts'],
  ['src/public/parser.ts', 'dist/parser.d.ts'],
];
for (const [input, file] of types) {
  const bundle = await rollup({ input, plugins: [dts({ tsconfig: 'tsconfig.json' })], onwarn: (w) => { throw new Error(`${input}: ${w.message}`); } });
  mkdirSync(dirname(file), { recursive: true });
  await bundle.write({ file, format: 'es' });
  await bundle.close();
}
// `./auto` defines <wcs-state> and exports nothing; this gives it a type, so a TypeScript app
// can `import("@wcstack/state/auto")` (config-templates/rollup.config.js writes the same file)
writeFileSync('dist/auto.d.ts', "// Importing this module defines the package's custom elements. It exports nothing.\nexport {};\n");
console.log(`types: ${types.length + 1} .d.ts written`);
