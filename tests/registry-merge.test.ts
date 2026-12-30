import { mkdtempSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { History } from "../src/lib/history.js";
import { loadAllStacks, type Stack } from "../src/lib/registry.js";

let dir: string;
let history: History;
let stacksFile: string;

const custom: Stack = {
  name: "cust1",
  path: "/tmp/cust1",
  composeFile: "docker-compose.yml",
  healthUrl: "http://127.0.0.1:9999/",
  healthExpect: "any",
  healthHost: "cust.localhost",
  ports: [9999],
  notes: "hand-added",
};

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "wing-merge-"));
  history = new History(path.join(dir, "wing.db"));
  stacksFile = path.join(dir, "stacks.json");
  writeFileSync(
    stacksFile,
    JSON.stringify({
      stacks: [
        { name: "gen1", path: "/home/username/work/raan_gen1", ports: [80] },
        { name: "gen2", path: "/home/username/work/raan_gen2" },
      ],
    }),
  );
  process.env.WING_STACKS_FILE = stacksFile;
});

afterAll(async () => {
  delete process.env.WING_STACKS_FILE;
  history?.close();
  await rm(dir, { recursive: true, force: true });
});

describe("History custom stack CRUD", () => {
  it("addCustom adds once, then reports exists", () => {
    expect(history.addCustom(custom)).toBe("added");
    expect(history.addCustom(custom)).toBe("exists");
  });

  it("listCustom returns stored stacks mapped to Stack shape", () => {
    const list = history.listCustom();
    const found = list.find((s) => s.name === "cust1");
    expect(found).toEqual(custom);
  });

  it("updateCustom patches only existing rows", () => {
    expect(history.updateCustom("cust1", { notes: "updated", ports: [1234] })).toBe(true);
    const found = history.listCustom().find((s) => s.name === "cust1");
    expect(found?.notes).toBe("updated");
    expect(found?.ports).toEqual([1234]);
    expect(found?.healthExpect).toBe("any"); // untouched fields survive
    expect(history.updateCustom("never-existed", { notes: "x" })).toBe(false);
  });

  it("removeCustom reports what it removed", () => {
    expect(history.removeCustom("never-existed")).toBe(false);
    expect(history.removeCustom("cust1")).toBe(true);
    expect(history.listCustom().find((s) => s.name === "cust1")).toBeUndefined();
    // re-add for the merge tests below
    expect(history.addCustom(custom)).toBe("added");
  });
});

describe("loadAllStacks merge", () => {
  it("merges generated + custom; generated wins on name collision", () => {
    history.addCustom({ name: "gen1", path: "/tmp/should-be-ignored" });
    const { stacks, customNames } = loadAllStacks(history);
    const names = stacks.map((s) => s.name);
    expect(names).toContain("gen1");
    expect(names).toContain("gen2");
    expect(names).toContain("cust1");
    const gen1 = stacks.find((s) => s.name === "gen1");
    expect(gen1?.path).toBe("/home/username/work/raan_gen1"); // generated entry kept
    expect(customNames.has("gen1")).toBe(false);
    expect(customNames.has("cust1")).toBe(true);
    expect(customNames.size).toBe(1);
  });

  it("without history returns only generated stacks", () => {
    const { stacks, customNames } = loadAllStacks();
    expect(stacks.map((s) => s.name)).toEqual(["gen1", "gen2"]);
    expect(customNames.size).toBe(0);
  });
});
