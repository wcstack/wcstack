import { IConfig, IWritableConfig } from "./types.js";
import { createConfigStore } from "./protocol/configStore.js";

const store = createConfigStore<IConfig, IWritableConfig>(
  {
    autoTrigger: true,
    triggerAttribute: "data-uploadtarget",
    tagNames: {
      upload: "wcs-upload",
      uploadHeader: "wcs-upload-header",
    },
  },
  "[@wcstack/upload] bootstrapUpload",
);

export const config: IConfig = store.config;
export const getConfig: () => IConfig = store.getConfig;
export const setConfig: (partialConfig: IWritableConfig) => void = store.setConfig;
