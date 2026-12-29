import { IConfig, IWritableConfig } from "./types.js";
import { createConfigStore } from "./protocol/configStore.js";

const store = createConfigStore<IConfig, IWritableConfig>(
  {
    tagNames: {
      pip: "wcs-pip",
    },
  },
  "[@wcstack/picture-in-picture] bootstrapPip",
);

export const config: IConfig = store.config;
export const getConfig: () => IConfig = store.getConfig;
export const setConfig: (partialConfig: IWritableConfig) => void = store.setConfig;
