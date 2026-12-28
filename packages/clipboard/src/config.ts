import { IConfig, IWritableConfig } from "./types.js";
import { createConfigStore } from "./protocol/configStore.js";

const store = createConfigStore<IConfig, IWritableConfig>(
  {
    autoTrigger: true,
    triggerAttribute: "data-clipboardtarget",
    tagNames: {
      clipboard: "wcs-clipboard",
    },
  },
  "[@wcstack/clipboard] bootstrapClipboard",
);

export const config: IConfig = store.config;
export const getConfig: () => IConfig = store.getConfig;
export const setConfig: (partialConfig: IWritableConfig) => void = store.setConfig;
