/**
 * `URL.createObjectURL()` for a page. Node has one, and `import()` takes none of its URLs: a module the
 * page (or `@wcstack/state`, for an inline state) makes of a text gets a `data:` URL instead. Any other
 * blob — a file to be downloaded, a picture — gets Node's, which `fetch()` reads.
 */
const native = URL.createObjectURL?.bind(URL);

/** What a JavaScript blob was made of, when that is all text. */
const texts = new WeakMap<object, string>();
let made = 0;

/** Puts it on the window's and the global `URL`. Gives what takes it off again. */
export function giveObjectUrls(window: { URL: typeof URL; Blob: typeof Blob }): () => void {
  const { Blob: NativeBlob } = globalThis;
  class PageBlob extends NativeBlob {
    constructor(parts: BlobPart[] = [], options: BlobPropertyBag = {}) {
      super(parts, options);
      if (/javascript/i.test(options.type ?? "") && [...parts].every((part) => typeof part === "string")) texts.set(this, [...parts].join(""));
    }
  }
  const createObjectURL = (blob: globalThis.Blob): string => {
    const text = texts.get(blob);
    return text === undefined ? native(blob) : `data:text/javascript;charset=utf-8,${encodeURIComponent(`${text}\n//${++made}`)}`;
  };
  const owners = [globalThis.URL, window.URL];
  const before = owners.map((owner) => Object.getOwnPropertyDescriptor(owner, "createObjectURL"));
  for (const owner of owners) Object.defineProperty(owner, "createObjectURL", { configurable: true, writable: true, value: createObjectURL });
  globalThis.Blob = PageBlob;
  return () => {
    globalThis.Blob = NativeBlob;
    owners.forEach((owner, i) => {
      const descriptor = before[i];
      if (descriptor === undefined) Reflect.deleteProperty(owner, "createObjectURL");
      else Object.defineProperty(owner, "createObjectURL", descriptor);
    });
  };
}
