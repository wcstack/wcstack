/**
 * Every add-on: what `@wcstack/state` (`bootstrapState`) and the auto bundle install. A page
 * that installs only some imports `@wcstack/state/core` and `features/<name>` instead. `remote` is not among them: it does
 * nothing without a connection to a server, which the page gives it (`installRemote`).
 */
import type { Feature } from "../hooks";
import { formats } from "./formats";
import { diagnostics } from "./diagnostics";
import { temporal } from "./temporal";
import { listKeys } from "./list-keys";
import { scopes } from "./scopes";
import { recursion } from "./recursion";
import { ssr } from "./ssr";
import { devtools } from "./devtools";
import { nativeCommands } from "./native-commands";
import { release } from "./release";
import { forms } from "./forms";
import { delegation } from "./delegation";
import { scriptGuard } from "./script-guard";
import { afterRender } from "./after-render";

export const ALL_FEATURES: readonly Feature[] = [formats, diagnostics, temporal, listKeys, scopes, recursion, ssr, devtools, nativeCommands, release, forms, delegation, scriptGuard, afterRender];
