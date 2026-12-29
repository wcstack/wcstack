// dist/embedded.js: this package and what it needs as one classic script, for a JavaScript engine inside another
// language's server (src/embedded/). Nothing of Node is left in it.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const node = join(here, 'src/embedded/node.ts');

/** The licenses of what the file carries: parse5 and its entities, acorn, core-js */
function licenses() {
  const from = createRequire(import.meta.url);
  const text = (resolve, name) => {
    let dir = dirname(resolve(name));
    while (!dir.endsWith(`node_modules/${name}`)) dir = dirname(dir);
    return `${name}\n\n${readFileSync(join(dir, 'LICENSE'), 'utf8').trim()}`;
  };
  const parse5 = createRequire(from.resolve('parse5'));
  return [text(from.resolve, 'parse5'), text(parse5.resolve, 'entities'), text(from.resolve, 'acorn'), text((name) => from.resolve(`${name}/package.json`), 'core-js')]
    .join('\n\n---\n\n').replaceAll('*/', '* /');
}

/** goja does not parse `import()`. A state that would use it is refused before (src/embedded/index.ts, unreadable) */
const withoutImport = {
  name: 'without-import',
  setup({ onLoad }) {
    onLoad({ filter: /[\\/]src[\\/]stateModule\.ts$/ }, ({ path }) => {
      const source = readFileSync(path, 'utf8');
      const contents = source.replace(/\bimport\(\/\* @vite-ignore \*\/ specifier(?:, options)?\)/g, 'Promise.reject(new Error(`there is no import here: ${specifier}`))');
      if (contents === source) throw new Error('build-embedded.mjs: stateModule.ts has no import() of the form it takes away');
      return { contents, loader: 'ts' };
    });
  },
};

/** @param {{ outfile?: string, state?: string }} options `state`: another file for `@wcstack/state/string` (the tests': its source) */
export async function buildEmbedded({ outfile, state } = {}) {
  const { outputFiles } = await build({
    entryPoints: [join(here, 'src/embedded/index.ts')],
    outfile: outfile ?? 'embedded.js',
    write: outfile !== undefined,
    bundle: true, minify: true, format: 'iife', target: 'es2022', legalComments: 'none',
    plugins: [withoutImport],
    alias: { ...Object.fromEntries(['fs', 'fs/promises', 'url', 'buffer', 'path', 'vm'].map((name) => [`node:${name}`, node])), ...(state && { '@wcstack/state/string': state }) },
    footer: { js: `/*!\n${licenses()}\n*/` },
  });
  return outputFiles?.[0].text;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildEmbedded({ outfile: join(here, 'dist/embedded.js') });
