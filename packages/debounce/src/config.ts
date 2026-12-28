import { IConfig, IWritableConfig } from "./types.js";
import { createConfigStore } from "./protocol/configStore.js";

const store = createConfigStore<IConfig, IWritableConfig>(
  {
    autoTrigger: true,
    triggerAttribute: "data-debouncetarget",
    tagNames: {
      debounce: "wcs-debounce",
      throttle: "wcs-throttle",
    },
  },
  "[@wcstack/debounce] bootstrapDebounce",
);

export const config: IConfig = store.config;
export const getConfig: () => IConfig = store.getConfig;
export const setConfig: (partialConfig: IWritableConfig) => void = store.setConfig;
