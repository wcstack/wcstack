import { IConfig, IWritableConfig } from "./types";
import { createConfigStore } from "./protocol/configStore";

const store = createConfigStore<IConfig, IWritableConfig>(
  {
    tagNames: {
      route: "wcs-route",
      router: "wcs-router",
      outlet: "wcs-outlet",
      layout: "wcs-layout",
      layoutOutlet: "wcs-layout-outlet",
      link: "wcs-link",
      head: "wcs-head",
      guardHandler: "wcs-guard-handler"
    },
    enableShadowRoot: false,
    basenameFileExtensions: [".html"]
  },
  "[@wcstack/router] bootstrapRouter",
);

export const config: IConfig = store.config;
export const getConfig: () => IConfig = store.getConfig;
export const setConfig: (partialConfig: IWritableConfig) => void = store.setConfig;
