import typescript from '@rollup/plugin-typescript';
import terser from '@rollup/plugin-terser';
import json from '@rollup/plugin-json';
import dts from 'rollup-plugin-dts';

const external = ['@wcstack/happy-dom', '@wcstack/state', '@wcstack/state/string', 'acorn', 'parse5'];

// src/text.ts is a file of its own, dist/text.js, which the first `renderer: "auto"` render loads (its header).
const besideText = () => ({
  name: 'wcstack-beside-text',
  resolveId: (id) => (id === './text.js' ? { id: './text.js', external: true } : null),
});

const typescriptPlugin = typescript({
  tsconfig: './tsconfig.json',
  declaration: false,
  declarationMap: false,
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
    external,
    plugins: [besideText(), json(), typescriptPlugin],
  },
  {
    input: 'src/text.ts',
    output: {
      file: 'dist/text.js',
      format: 'esm',
      sourcemap: true,
    },
    external,
    plugins: [json(), typescriptPlugin],
  },
  // ESM minified build
  {
    input: 'src/exports.ts',
    output: {
      file: 'dist/index.esm.min.js',
      format: 'esm',
      sourcemap: true,
    },
    external,
    plugins: [
      besideText(),
      json(),
      typescript({
        tsconfig: './tsconfig.json',
        declaration: false,
        declarationMap: false,
      }),
      terser(),
    ],
  },
  // Type declarations
  {
    input: 'src/exports.ts',
    output: {
      file: 'dist/index.d.ts',
      format: 'esm',
    },
    external,
    plugins: [dts()],
  },
];
