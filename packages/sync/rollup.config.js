import { readFileSync } from 'node:fs';
import resolve from '@rollup/plugin-node-resolve';
import terser from '@rollup/plugin-terser';
import typescript from '@rollup/plugin-typescript';
import dts from 'rollup-plugin-dts';

const types = (name, output) => ({
  input: `src/${name}.ts`,
  output: { file: `dist/${output}.d.ts`, format: 'esm' },
  external: [/^@wcstack\//, /^@wc-bindable\//],
  plugins: [dts()],
});
const { version } = JSON.parse(readFileSync('node_modules/@wc-bindable/remote/package.json', 'utf8'));
const ts = () => typescript({ tsconfig: './tsconfig.json', declaration: false, declarationMap: false });

export default [
  {
    input: 'src/exports.ts',
    output: { file: 'dist/index.esm.js', format: 'esm', sourcemap: true },
    external: [/^@wcstack\//, /^@wc-bindable\//, /^node:/],
    plugins: [ts()],
  },
  types('exports', 'index'),
  // The page's side has @wc-bindable/remote in it, so an import map names no package of its own for it. The state is
  // external: the page's add-on must be the very same module.
  {
    input: 'src/client.ts',
    output: {
      file: 'dist/client.esm.js',
      format: 'esm',
      sourcemap: true,
      banner: `/*! includes @wc-bindable/remote ${version}, MIT License, Copyright (c) 2026 wc-bindable-protocol */`,
    },
    external: [/^@wcstack\//],
    plugins: [resolve(), ts(), terser()],
  },
  types('client', 'client'),
];
