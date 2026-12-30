import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getStack, loadStacks, portConflicts, projectRoot } from "../src/lib/registry.js";

function tempRegistryFile(content: unknown): string {
  const dir = mkdtempSync(path.join(tmpdir(), "wing-test-"));
  const file = path.join(dir, "stacks.json");
  writeFileSync(file, JSON.stringify(content));
  return file;
}

describe("loadStacks", () => {
  it("loads and validates a registry file", () => {
    const file = tempRegistryFile({ stacks: [{ name: "a", path: "/tmp/a", ports: [80] }] });
    process.env.WING_STACKS_FILE = file;
    const reg = loadStacks();
    expect(reg.stacks).toHaveLength(1);
    expect(reg.stacks[0]?.name).toBe("a");
    delete process.env.WING_STACKS_FILE;
  });

  it("rejects invalid entries", () => {
    const file = tempRegistryFile({ stacks: [{ name: "", path: "/tmp" }] });
    process.env.WING_STACKS_FILE = file;
    expect(() => loadStacks()).toThrow();
    delete process.env.WING_STACKS_FILE;
  });

  it("falls back to the project stacks.json (14 raan_* stacks)", () => {
    delete process.env.WING_STACKS_FILE;
    const reg = loadStacks();
    expect(reg.stacks.length).toBeGreaterThan(10);
    expect(reg.stacks[0]?.path).toContain("/home/username/work/raan_");
  });
});

describe("getStack", () => {
  it("throws with known names on miss", () => {
    delete process.env.WING_STACKS_FILE;
    expect(() => getStack("definitely-not-a-stack")).toThrow(/known stacks/);
  });
});

describe("portConflicts", () => {
  it("finds ports claimed by several stacks", () => {
    const conflicts = portConflicts([
      { name: "a", path: "/a", ports: [80, 5432] },
      { name: "b", path: "/b", ports: [80] },
      { name: "c", path: "/c", ports: [9000] },
    ]);
    expect(conflicts["80"]).toEqual(["a", "b"]);
    expect(conflicts["5432"]).toBeUndefined();
    expect(conflicts["9000"]).toBeUndefined();
  });
});

describe("projectRoot", () => {
  it("points at the repo root", () => {
    expect(projectRoot()).toMatch(/mcp_server$/);
  });
});
