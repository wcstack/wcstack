import { mountDisplay } from "./display.js";

// the whole display lives under one ownership root; tests reach it through window.__display
const app = mountDisplay(document.getElementById("display"));
globalThis.__display = app;
