/** What src/page.ts and src/stateModule.ts take from `node:`, for an engine with no files (build-embedded.mjs puts it there). */

/** The files of this render: the path a page's `src` names → its text */
export const files: { of: Record<string, string> } = { of: {} };

/** A file is read again when this changes (src/page.ts): here, when its text does */
export function statSync(path: string): { mtimeNs: string; ctimeNs: string; size: string } {
  if (!Object.hasOwn(files.of, path)) throw new Error(`no file ${path}`);
  return { mtimeNs: files.of[path], ctimeNs: '', size: '' };
}
export const readFile = async (path: string): Promise<string> => files.of[path];
export const fileURLToPath = (url: string | URL): string => decodeURIComponent(new URL(url).pathname);
export const pathToFileURL = (path: string): URL => new URL(`file://${encodeURI(path)}`);
export const dirname = (path: string): string => path.replace(/\/[^/]*$/, '') || '/';
/** `node:vm`'s. Indirect eval, as the inline modules are compiled; the name shows in a stack where the engine reads it */
export const compileFunction = (body: string, names: string[], { filename }: { filename: string }): unknown =>
  (0, eval)(`(function (${names}) { ${body} })\n//# sourceURL=${filename}`);
export const constants = undefined;
/** Only for `import.meta.url` of an inline module, which names no file here either */
export const Buffer = { from: (): { toString(): string } => ({ toString: () => '' }) };
