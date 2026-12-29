import { IConfig, IWritableConfig } from "./types.js";
import { createConfigStore } from "./protocol/configStore.js";

const store = createConfigStore<IConfig, IWritableConfig>(
  {
    autoTrigger: true,
    triggerAttribute: "data-fetchtarget",
    tagNames: {
      fetch: "wcs-fetch",
      fetchHeader: "wcs-fetch-header",
      fetchBody: "wcs-fetch-body",
      fetchDefaults: "wcs-fetch-defaults",
      infiniteScroll: "wcs-infinite-scroll",
    },
  },
  "[@wcstack/fetch] bootstrapFetch",
);

export const config: IConfig = store.config;
export const getConfig: () => IConfig = store.getConfig;
export const setConfig: (partialConfig: IWritableConfig) => void = store.setConfig;
