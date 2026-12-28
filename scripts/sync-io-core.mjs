#!/usr/bin/env node
// Propagates the single-source IO-core runtime helpers from /io-core into
// consuming packages as generated, do-not-edit copies:
//   packages/<pkg>/src/core/operationLane.ts       (from io-core/operation-lane.ts)
//   packages/<pkg>/src/core/platformCapability.ts  (from io-core/platform-capability.ts)
//   packages/<pkg>/src/core/reconnectWait.ts       (from io-core/reconnect-wait.ts)
//
// These are framework-agnostic primitives (the request lane + the platform
// capability / error-taxonomy layer). Each consuming package bundles its own copy,
// so the package stays independently buildable/publishable with ZERO runtime
// dependency and self-contained CDN drops (rollup inlines the copy into each dist).
// This mirrors the wc-bindable copy-distribution done by sync-protocol-types.mjs.
//
// Node-specific capability registries / error codes are NOT part of the shared
// canonical: each node declares those in its own hand-written file (e.g.
// packages/fetch/src/core/fetchCapabilities.ts) and imports the generic layer here.
//
// Usage:
//   node scripts/sync-io-core.mjs          # write/refresh all copies
//   node scripts/sync-io-core.mjs --check   # CI: fail if any copy is stale/missing

import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");

// Canonical source (kebab) -> generated dest file name (camelCase) under src/core.
const DEST_NAME = {
  "operation-lane.ts": "operationLane.ts",
  "platform-capability.ts": "platformCapability.ts",
  "reconnect-wait.ts": "reconnectWait.ts",
  "sensor-lifecycle.ts": "sensorLifecycle.ts",
};

// Per-package file selection.
// - Competing operation nodes bundle BOTH the concurrency lane and the capability
//   / error-taxonomy layer.
// - Concurrent-independent nodes (clipboard, geolocation) that adopt only the error
//   taxonomy bundle the capability layer ONLY (no lane — their async ops don't
//   compete, so a lane adds no value; see decision: operation nodes only).
// Consumers other than the reference package (fetch) exclude the generated copies
// from coverage — they are byte-identical to fetch's, which tests them fully.
const LANE_AND_CAPABILITY = ["operation-lane.ts", "platform-capability.ts"];
const CAPABILITY_ONLY = ["platform-capability.ts"];
// The two nodes that reconnect. Both test the wait through their Core, and neither excludes it from coverage.
const RECONNECTING = ["platform-capability.ts", "reconnect-wait.ts"];
// The four Generic Sensor nodes. Each tests SensorController through its Core at 100% coverage.
const GENERIC_SENSOR = ["platform-capability.ts", "sensor-lifecycle.ts"];

const PACKAGE_FILES = {
  fetch: LANE_AND_CAPABILITY,
  share: LANE_AND_CAPABILITY,
  contacts: LANE_AND_CAPABILITY,
  eyedropper: LANE_AND_CAPABILITY,
  credential: LANE_AND_CAPABILITY,
  upload: LANE_AND_CAPABILITY,
  clipboard: CAPABILITY_ONLY,
  geolocation: CAPABILITY_ONLY,
  storage: CAPABILITY_ONLY,
  cookie: CAPABILITY_ONLY,
  accelerometer: GENERIC_SENSOR,
  gyroscope: GENERIC_SENSOR,
  magnetometer: GENERIC_SENSOR,
  "ambient-light-sensor": GENERIC_SENSOR,
  notification: CAPABILITY_ONLY,
  midi: CAPABILITY_ONLY,
  audio: CAPABILITY_ONLY,
  wakelock: CAPABILITY_ONLY,
  tilt: CAPABILITY_ONLY,
  "screen-orientation": CAPABILITY_ONLY,
  worker: CAPABILITY_ONLY,
  broadcast: CAPABILITY_ONLY,
  idle: CAPABILITY_ONLY,
  websocket: RECONNECTING,
  sse: RECONNECTING,
  camera: CAPABILITY_ONLY,
  speech: CAPABILITY_ONLY,
  fullscreen: CAPABILITY_ONLY,
  "picture-in-picture": CAPABILITY_ONLY,
  "pointer-lock": CAPABILITY_ONLY,
  permission: CAPABILITY_ONLY,
};

// --- Completeness guards ---------------------------------------------------
// Same two-guard scheme as sync-protocol-types.mjs: (1) every file in /io-core/
// must be registered in DEST_NAME, so a new canonical cannot land undistributed;
// (2) every copy carrying this script's banner must be a registered target, so a
// hand-copy into an unlisted package cannot silently drift. Both fail in write
// mode too.

function assertCanonicalDirComplete() {
  const unregistered = readdirSync(join(repoRoot, "io-core"), { withFileTypes: true })
    .filter((e) => e.isFile() && !(e.name in DEST_NAME))
    .map((e) => e.name);
  if (unregistered.length === 0) return;
  console.error(
    `Unregistered file(s) in /io-core/: ${unregistered.join(", ")}\n` +
    "Every file in the canonical dir must be copy-distributed by this script.\n" +
    "Register each one in scripts/sync-io-core.mjs (DEST_NAME plus the consuming\n" +
    "packages in PACKAGE_FILES), or move it out of /io-core/.",
  );
  process.exit(1);
}

const BANNER_PATTERN = /Generated from \/io-core\/\S+ by scripts\/sync-io-core\.mjs/;
const SCAN_EXCLUDED_DIRS = new Set(["dist", ".tsc-out", "node_modules", "coverage"]);
const SCAN_EXTENSIONS = new Set([".ts", ".js", ".mjs", ".cjs"]);

function* scannableFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SCAN_EXCLUDED_DIRS.has(entry.name)) yield* scannableFiles(full);
    } else if (SCAN_EXTENSIONS.has(extname(entry.name))) {
      yield full;
    }
  }
}

function assertNoOrphanCopies(expectedDests) {
  const orphans = [];
  for (const file of scannableFiles(join(repoRoot, "packages"))) {
    if (!BANNER_PATTERN.test(readFileSync(file, "utf8").slice(0, 400))) continue;
    if (!expectedDests.has(file)) orphans.push(file.slice(repoRoot.length + 1).split(sep).join("/"));
  }
  if (orphans.length === 0) return;
  console.error(
    `Orphan generated copies (carry this script's banner but are not registered targets):\n  ${orphans.join("\n  ")}\n` +
    "Add the package to PACKAGE_FILES in scripts/sync-io-core.mjs, or delete the copy.",
  );
  process.exit(1);
}

const banner = (sourceName) =>
  "// ===========================================================================\n" +
  "// AUTO-GENERATED FILE - DO NOT EDIT.\n" +
  `// Generated from /io-core/${sourceName} by scripts/sync-io-core.mjs.\n` +
  "// Run `node scripts/sync-io-core.mjs` after editing the source.\n" +
  "// ===========================================================================\n\n";

// CRLF/LF mixed checkouts (e.g. core.autocrlf=true) are tolerated for comparison;
// writes are always LF.
const normalize = (s) => s.replace(/\r\n/g, "\n");

function expectedContent(sourceName) {
  const sourcePath = join(repoRoot, "io-core", sourceName);
  return banner(sourceName) + normalize(readFileSync(sourcePath, "utf8"));
}

function destFor(pkg, fileName) {
  return join(repoRoot, "packages", pkg, "src", "core", fileName);
}

function main() {
  const checkOnly = process.argv.includes("--check");
  const contents = new Map(Object.keys(DEST_NAME).map((source) => [source, expectedContent(source)]));
  const targets = Object.entries(PACKAGE_FILES).flatMap(([pkg, sources]) =>
    sources.map((source) => ({ pkg, fileName: DEST_NAME[source], content: contents.get(source) })),
  );

  assertCanonicalDirComplete();
  assertNoOrphanCopies(new Set(targets.map(({ pkg, fileName }) => destFor(pkg, fileName))));

  const stale = [];

  for (const { pkg, fileName, content } of targets) {
    const dest = destFor(pkg, fileName);
    const current = existsSync(dest) ? normalize(readFileSync(dest, "utf8")) : null;
    if (current === content) continue;

    if (checkOnly) {
      stale.push(`${pkg}/${fileName}`);
      continue;
    }
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content);
    console.log(`  synced  packages/${pkg}/src/core/${fileName}`);
  }

  if (checkOnly) {
    if (stale.length > 0) {
      console.error(
        `IO-core sources are out of date in: ${stale.join(", ")}\n` +
        "Run `node scripts/sync-io-core.mjs` and commit the result.",
      );
      process.exit(1);
    }
    console.log(`IO-core sources are in sync (${targets.length} generated files).`);
    return;
  }

  console.log(`Done. ${targets.length} generated files written/checked.`);
}

main();
