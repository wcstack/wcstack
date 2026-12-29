export const files = { map: {} };
export const readFile = async (p) => { if (p in files.map) return files.map[p]; throw new Error("no file " + p); };
export const fileURLToPath = (u) => new URL(u).pathname;
export const pathToFileURL = (p) => new URL("file://" + p);
export const dirname = (p) => p.replace(/\/[^/]*$/, "");
export const Buffer = { from: () => ({ toString: () => "" }) };
export const compileFunction = (body, names) => (0, eval)(`(function (${names}) { ${body} })`);
export const constants = {};
export class AsyncLocalStorage { getStore() {} run(_v, f) { return f(); } }
export default {};
