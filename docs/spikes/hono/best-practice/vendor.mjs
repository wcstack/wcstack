// npm install runs it (postinstall): the browser's bundle goes into public/, its version in its name
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const root = import.meta.dirname, from = join(root, "node_modules/wcstack");
const { version } = JSON.parse(readFileSync(join(from, "package.json"), "utf8"));
mkdirSync(join(root, "public/vendor"), { recursive: true });
copyFileSync(join(from, "dist/auto.min.js"), join(root, `public/vendor/wcstack-${version}.js`));
