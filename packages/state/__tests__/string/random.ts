/** Random pages for `packages/server/__tests__/string.random.test.ts`: what they hold is what both renderers draw. */
import fc from "fast-check";
import { randomPages } from "./randomPages";

export { fc };
export const pages = randomPages(fc);
