import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = (f: string) => JSON.parse(readFileSync(join(ROOT, f), "utf8"));

/** The lowest Node major a range admits: the smallest leading major over its `||` alternatives. */
function floorMajor(range: string): number {
  return Math.min(...range.split("||").map((alt) => Number(/(\d+)/.exec(alt)?.[1] ?? 0)));
}

describe("advertised Node floor", () => {
  const pkg = json("package.json");
  const lock = json("package-lock.json");
  const manifest = json("manifest.json");

  it("is not below any production dependency's own declared floor", () => {
    const advertised = floorMajor(pkg.engines.node);
    const above = Object.entries(lock.packages as Record<string, { dev?: boolean; engines?: { node?: string } }>)
      .filter(([path, p]) => path !== "" && !p.dev && p.engines?.node)
      .filter(([, p]) => floorMajor(p.engines!.node!) > advertised)
      .map(([path, p]) => `${path} ${p.engines!.node}`);
    expect(above).toEqual([]);
  });

  it("is the same in package.json, the lockfile root and the bundle manifest", () => {
    expect(lock.packages[""].engines.node).toBe(pkg.engines.node);
    expect(manifest.compatibility.runtimes.node).toBe(pkg.engines.node);
  });
});
