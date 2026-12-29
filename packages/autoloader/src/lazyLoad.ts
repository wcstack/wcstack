import { resolveLoader } from "./resolveLoader.js";
import { failedTags, getLoadingTags } from "./tags.js";
import {
  ICustomElementRegistryAdapter,
  getCustomElementRegistry,
} from "./platform/customElementRegistry.js";
import { IConfig, ILoader, INameSpaceInfo, IPrefixMap, ITagInfo } from "./types.js";

const isCustomElement = (node: Node): boolean => {
  return (node instanceof Element && (node.tagName.includes("-") || node.getAttribute("is")?.includes("-"))) ?? false;
}

export function getCustomTagInfo(e: Element): ITagInfo {
  const elementTagName = e.tagName.toLowerCase();
  let name;
  let extendsName;
  if (elementTagName.includes("-")) {
    name = elementTagName;
    extendsName = null;
  } else {
    const tagName = e.getAttribute("is");
    if (tagName === null) {
      throw new Error("Custom element without a dash or 'is' attribute found: " + elementTagName);
    }
    if (!tagName.includes("-")) {
      throw new Error("Custom element 'is' attribute without a dash found: " + elementTagName);
    }
    name = tagName;
    extendsName = elementTagName;
  }
  return { name, extends: extendsName };
}

const observedCustomElements: WeakSet<Element> = new WeakSet<Element>();

// Elements that already carry a whenDefined() follow-up. `lazyLoads` rescans
// until nothing more loads, and the MutationObserver reruns it on every DOM
// change, so without this an element whose tag never gets defined collects one
// never-settling continuation per scan.
const upgradeWatchedElements: WeakSet<Element> = new WeakSet<Element>();

async function observeShadowRoot(element: Element, config: IConfig, prefixMap: IPrefixMap) {
  observedCustomElements.add(element);
  await handlerForLazyLoad(element.shadowRoot!, config, prefixMap);
}

async function checkObserveShadowRoot(element: Element, config: IConfig, prefixMap: IPrefixMap) {
  if (element.shadowRoot) {
    if (!observedCustomElements.has(element)) {
      await observeShadowRoot(element, config, prefixMap);
    }
  }
}

function matchNameSpace(tagName: string, prefixMap: IPrefixMap): INameSpaceInfo | null {
  for (const [prefix, info] of Object.entries(prefixMap)) {
    if (tagName.startsWith(prefix + "-")) {
      return info;
    }
  }
  return null;
}

async function tagLoad(
  tagInfo: ITagInfo,
  config: IConfig,
  info: INameSpaceInfo,
  registry: ICustomElementRegistryAdapter,
): Promise<void> {
  const loadingTags = getLoadingTags(registry);
  const inFlight = loadingTags.get(tagInfo.name);
  if (inFlight !== undefined) {
    // Wait on the load itself, never on the definition: a load that fails never
    // defines the tag, so whenDefined() would stay pending forever and wedge
    // every caller above — including the one that installs the MutationObserver,
    // which stops all further lazy loading on the page.
    await inFlight;
    return;
  }

  const load = performTagLoad(tagInfo, config, info, registry);
  loadingTags.set(tagInfo.name, load);
  try {
    await load;
  } finally {
    loadingTags.delete(tagInfo.name);
  }
}

// Never rejects: a failure is reported and recorded in `failedTags`, which keeps
// the tag out of later scans.
async function performTagLoad(
  tagInfo: ITagInfo,
  config: IConfig,
  info: INameSpaceInfo,
  registry: ICustomElementRegistryAdapter,
): Promise<void> {
  try {
    let loader: ILoader;
    try {
      loader = resolveLoader("", info.loaderKey, config.loaders);
    } catch (e) {
      if (e instanceof Error && e.message === "Loader redirection is not supported here") {
        throw new Error("Loader redirection is not supported for lazy loaded components: " + tagInfo.name);
      }
      throw e;
    }

    const file: string = tagInfo.name.slice(info.prefix.length + 1);
    if (file === "") {
      throw new Error("Invalid component name for lazy loaded component: " + tagInfo.name);
    }
    const path = info.key + file + loader.postfix;

    if (registry.get(tagInfo.name)) {
      // すでに定義済み
      return;
    }
    const componentConstructor = await loader.loader(path);
    if (componentConstructor !== null) {
      if (registry.get(tagInfo.name)) {
        // すでに定義済み
        return;
      }
      if (tagInfo.extends === null) {
        registry.define(tagInfo.name, componentConstructor);
      } else {
        registry.define(tagInfo.name, componentConstructor, { extends: tagInfo.extends });
      }
    } else {
      throw new Error("Loader returned null for component: " + tagInfo.name);
    }
  } catch(e) {
    console.error(`Failed to lazy load component '${tagInfo.name}':`, e);
    failedTags.add(tagInfo.name);
  }
}

//
async function lazyLoad(
  root: Node,
  config: IConfig,
  prefixMap: IPrefixMap,
  registry: ICustomElementRegistryAdapter,
): Promise<number> {
  const elements: Element[] = [];

  // Create TreeWalker for element nodes
  const walker = (root.ownerDocument ?? (root as Document)).createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT,
    (node: Node): number => {
      return isCustomElement(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    } 
  );
  
  // Move to next node with TreeWalker and add matching nodes to array
  while (walker.nextNode()) {
    elements.push(walker.currentNode as Element);
  }

  const tagInfos: [ITagInfo, INameSpaceInfo][] = [];
  const tagNames = new Set<string>();
  for(const element of elements) {
    const tagInfo = getCustomTagInfo(element);
    const customClass = registry.get(tagInfo.name);
    if (customClass === undefined) {
      // undefined
      if (!upgradeWatchedElements.has(element)) {
        upgradeWatchedElements.add(element);
        registry.whenDefined(tagInfo.name).then(async () => {
          // upgraded
          await checkObserveShadowRoot(element, config, prefixMap);
        });
      }
      // 名前空間の外のタグ（別のライブラリのもの、後で定義される wcstack のもの）は読みに行かない。
      // 以前はここで投げ、走査の残りと MutationObserver の設置ごと止めていた — 前に 1 つあるだけで
      // ページの部品が 1 つも読まれなかった（docs/seam-apps.md、prod-booking）
      const info = matchNameSpace(tagInfo.name, prefixMap);
      if (info !== null && !tagNames.has(tagInfo.name) && !failedTags.has(tagInfo.name)) {
        tagNames.add(tagInfo.name);
        tagInfos.push([tagInfo, info]);
      }
    } else {
      // upgraded
      await checkObserveShadowRoot(element, config, prefixMap);
    }
  }
  let tagCount = 0;
  for(const [tagInfo, info] of tagInfos) {
    await tagLoad(tagInfo, config, info, registry);
    tagCount++;
  }
  return tagCount;

}

async function lazyLoads(
  root: Document | ShadowRoot,
  config: IConfig,
  prefixMap: IPrefixMap,
  registry: ICustomElementRegistryAdapter,
): Promise<void> {
  while(await lazyLoad(root, config, prefixMap, registry) > 0) {
    // Repeat until no more tags to load
  }
}

export async function handlerForLazyLoad(
  root: Document | ShadowRoot,
  config: IConfig,
  prefixMap: IPrefixMap
): Promise<MutationObserver | null> {
  if (Object.keys(prefixMap).length === 0) {
    return null;
  }
  // Definitions must land in the registry this root resolves against: a scoped
  // registry does not see global definitions, so defining globally would leave
  // these elements un-upgraded and the whenDefined below pending forever.
  const registry = getCustomElementRegistry(root);
  if (registry === null) {
    // A null-registry root cannot receive definitions at all until someone calls
    // registry.initialize() on it, so there is nothing autoloading can do here.
    console.error(
      "Cannot autoload components: the root has a null custom element registry.",
    );
    return null;
  }
  try {
    await lazyLoads(root, config, prefixMap, registry);
  } catch(e) {
    throw new Error("Failed to lazy load components: " + e);
  }

  if (!config.observable) {
    return null;
  }
  const mo = new MutationObserver(async (): Promise<void> => {
    try {
      await lazyLoads(root, config, prefixMap, registry);
    } catch(e) {
      console.error("Failed to lazy load components: " + e);
    }
  });
  mo.observe(root, { childList: true, subtree: true });
  return mo;
}
