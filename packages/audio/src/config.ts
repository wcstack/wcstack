import { IConfig, IWritableConfig } from "./types.js";
import { defaultCreateContext } from "./core/audioContext.js";
import { createConfigStore } from "./protocol/configStore.js";

const store = createConfigStore<IConfig, IWritableConfig>(
  {
    tagNames: {
      audio: "wcs-audio",
      voice: "wcs-voice",
      osc: "wcs-osc",
      noise: "wcs-noise",
      biquad: "wcs-biquad",
      gain: "wcs-gain",
      delay: "wcs-delay",
      shaper: "wcs-shaper",
      env: "wcs-env",
      lfo: "wcs-lfo",
      analyser: "wcs-analyser",
    },
    createContext: defaultCreateContext,
  },
  "[@wcstack/audio] bootstrapAudio",
);

export const config: IConfig = store.config;
export const getConfig: () => IConfig = store.getConfig;
export const setConfig: (partialConfig: IWritableConfig) => void = store.setConfig;
