import typescript from '@rollup/plugin-typescript';
import json from '@rollup/plugin-json';
import dts from 'rollup-plugin-dts';

const external = ['@wcstack/state/string', 'acorn', 'parse5', /^node:/];

export default [
  {
    input: 'src/exports.ts',
    output: { file: 'dist/index.esm.js', format: 'esm', sourcemap: true },
    external,
    plugins: [json(), typescript({ tsconfig: './tsconfig.json', declaration: false, declarationMap: false })],
  },
  {
    input: 'src/exports.ts',
    output: { file: 'dist/index.d.ts', format: 'esm' },
    external,
    plugins: [dts()],
  },
];
