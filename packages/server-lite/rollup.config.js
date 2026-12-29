import typescript from '@rollup/plugin-typescript';
import json from '@rollup/plugin-json';
import dts from 'rollup-plugin-dts';

const external = ['@wcstack/state/string', 'acorn', 'parse5', /^node:/];

// `compiled` は `revive` だけの入口で、parse5 も acorn も読み込まない（別の束にするので、共通の部品は両方に入る）
export default [['exports', 'index'], ['compiled', 'compiled']].flatMap(([input, output]) => [
  {
    input: `src/${input}.ts`,
    output: { file: `dist/${output}.esm.js`, format: 'esm', sourcemap: true },
    external,
    plugins: [json(), typescript({ tsconfig: './tsconfig.json', declaration: false, declarationMap: false })],
  },
  {
    input: `src/${input}.ts`,
    output: { file: `dist/${output}.d.ts`, format: 'esm' },
    external,
    plugins: [dts()],
  },
]);
