import typescript from '@rollup/plugin-typescript';
import terser from '@rollup/plugin-terser';
import json from '@rollup/plugin-json';
import dts from 'rollup-plugin-dts';

const typescriptPlugin = typescript({
  tsconfig: './tsconfig.json',
  declaration: false,
  declarationMap: false,
});

// dist/auto.d.ts, as in config-templates/rollup.config.js: `./auto` exports nothing.
const autoDeclaration = () => ({
  name: 'wcstack-auto-declaration',
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'auto.d.ts',
      source: "// Importing this module defines the package's custom elements. It exports nothing.\nexport {};\n",
    });
  },
});

// `bootstrap()` of src/server-lite.ts loads the package itself, the built file beside dist/server-lite.js: only a page
// drawn with a DOM needs it, and its classes must be evaluated there.
const besideIndex = () => ({
  name: 'wcstack-beside-index',
  resolveId: (id) => (id === './exports.js' ? { id: './index.esm.js', external: true } : null),
});

export default [
  // ESM build
  {
    input: 'src/exports.ts',
    output: {
      file: 'dist/index.esm.js',
      format: 'esm',
      sourcemap: true,
    },
    plugins: [json(), typescriptPlugin],
  },
  // No dist/index.esm.min.js on purpose — see config-templates/rollup.config.js
  // for the rule. It was reachable only through the old auto stub's relative
  // import (now gone) or a raw CDN path; it is in no `exports` entry.
  // Single-tag bootstrap — bundled self-contained, never a stub that imports a
  // sibling dist file. The whole point is that one `integrity` attribute on
  // <script src=".../auto.min.js"> covers every line that runs (docs/sri.md).
  {
    input: 'src/auto.ts',
    output: {
      file: 'dist/auto.min.js',
      format: 'esm',
      sourcemap: true,
    },
    plugins: [
      json(),
      typescript({
        tsconfig: './tsconfig.json',
        declaration: false,
        declarationMap: false,
      }),
      terser(),
      autoDeclaration(),
    ],
  },
  // The elements for @wcstack/server-lite: a Node module, which no page loads.
  {
    input: 'src/server-lite.ts',
    output: {
      file: 'dist/server-lite.js',
      format: 'esm',
      sourcemap: true,
    },
    plugins: [besideIndex(), json(), typescriptPlugin],
  },
  // Type declarations
  {
    input: 'src/server-lite.ts',
    output: {
      file: 'dist/server-lite.d.ts',
      format: 'esm',
    },
    plugins: [dts()],
  },
  {
    input: 'src/exports.ts',
    output: {
      file: 'dist/index.d.ts',
      format: 'esm',
    },
    plugins: [dts()],
  },
];
