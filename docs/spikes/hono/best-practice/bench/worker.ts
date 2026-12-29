// The bench on workerd. globalThis.fetch is made its own property first: 5.3.0 loses it otherwise (wcstack#1074)
import { benchApp } from "./app.ts";
globalThis.fetch = globalThis.fetch.bind(globalThis);
export default benchApp({ full: () => import("@wcstack/server"), lite: () => import("@wcstack/server-lite"), file: (p) => "/bundle" + p });
