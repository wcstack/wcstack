import { IConfig, IWritableConfig } from "./types.js";
import { createConfigStore } from "./protocol/configStore.js";

const store = createConfigStore<IConfig, IWritableConfig>(
  {
    tagNames: {
      fullscreen: "wcs-fullscreen",
    },
  },
  "[@wcstack/fullscreen] bootstrapFullscreen",
);

export const config: IConfig = store.config;
export const getConfig: () => IConfig = store.getConfig;
export const setConfig: (partialConfig: IWritableConfig) => void = store.setConfig;
