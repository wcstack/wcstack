import { IConfig, IWritableConfig } from "./types.js";
import { createConfigStore } from "./protocol/configStore.js";

const store = createConfigStore<IConfig, IWritableConfig>(
  {
    tagNames: {
      ambientLightSensor: "wcs-ambient-light-sensor",
    },
  },
  "[@wcstack/ambient-light-sensor] bootstrapAmbientLightSensor",
);

export const config: IConfig = store.config;
export const getConfig: () => IConfig = store.getConfig;
export const setConfig: (partialConfig: IWritableConfig) => void = store.setConfig;
