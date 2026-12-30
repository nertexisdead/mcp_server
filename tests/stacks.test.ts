import { beforeEach, describe, expect, it, vi } from "vitest";
import { run } from "../src/lib/exec.js";
import { composeArgs, stackStatus } from "../src/lib/stacks.js";
import type { Stack } from "../src/lib/registry.js";

vi.mock("../src/lib/exec.js", () => ({ run: vi.fn() }));
const runMock = vi.mocked(run);

const stack: Stack = {
  name: "t",
  path: "/tmp/stack",
  composeFile: "docker-compose.local.yml",
  ports: [59999],
};

beforeEach(() => {
  runMock.mockReset();
});

describe("composeArgs", () => {
  it("adds -f only when a compose file is set", () => {
    expect(composeArgs(stack, ["up", "-d"])).toEqual([
      "compose",
      "-f",
      "docker-compose.local.yml",
      "up",
      "-d",
    ]);
    expect(composeArgs({ name: "x", path: "/x" }, ["ps"])).toEqual(["compose", "ps"]);
  });
});

describe("stackStatus", () => {
  it("parses compose ps json rows", async () => {
    runMock.mockResolvedValueOnce({
      code: 0,
      stdout:
        '{"Name":"web-1","Service":"webserver","State":"running","Status":"Up 2 hours","Health":"healthy"}\n' +
        '{"Name":"db-1","Service":"postgres","State":"exited","Status":"Exited (0)"}\n',
      stderr: "",
      timedOut: false,
    });
    const status = await stackStatus(stack);
    expect(status.composeOk).toBe(true);
    expect(status.services).toHaveLength(2);
    expect(status.services[0]).toMatchObject({ name: "web-1", state: "running", health: "healthy" });
    expect(status.services[1]?.health).toBeUndefined();
  });

  it("reports compose failures", async () => {
    runMock.mockResolvedValueOnce({
      code: 1,
      stdout: "",
      stderr: "no configuration file provided",
      timedOut: false,
    });
    const status = await stackStatus(stack);
    expect(status.composeOk).toBe(false);
    expect(status.error).toContain("no configuration");
  });

  it("handles empty compose output", async () => {
    runMock.mockResolvedValueOnce({ code: 0, stdout: "", stderr: "", timedOut: false });
    const status = await stackStatus(stack);
    expect(status.composeOk).toBe(true);
    expect(status.services).toEqual([]);
  });
});
