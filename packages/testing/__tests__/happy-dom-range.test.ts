import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

const manifest = (path: string) => JSON.parse(readFileSync(path, "utf8"));

// A range takes a prerelease only of the version it names (semver): `>=20` alone refuses every
// `@wcstack/happy-dom`, and `>=21.0.4-wcs.5` refuses 21.0.5-wcs.1. So the range moves with the server's pin.
describe("happy-dom の peer の範囲", () => {
  it("server が描画に使う @wcstack/happy-dom の版を受け付ける", () => {
    const range: string = manifest("package.json").peerDependencies["happy-dom"];
    const pinned: string = manifest("../server/package.json").dependencies["@wcstack/happy-dom"];
    const least = /^>=20 \|\| >=(\d+\.\d+\.\d+)-wcs\.(\d+)$/.exec(range);
    const [upstream, patch] = pinned.split("-wcs.");
    expect(least?.[1]).toBe(upstream);
    expect(Number(least?.[2])).toBeLessThanOrEqual(Number(patch));
  });
});
