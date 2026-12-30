import { describe, expect, it } from "vitest";
import { run } from "../src/lib/exec.js";

describe("run", () => {
  it("captures stdout of a successful command", async () => {
    const res = await run("echo", ["hello"]);
    expect(res.code).toBe(0);
    expect(res.stdout).toBe("hello\n");
    expect(res.stderr).toBe("");
    expect(res.timedOut).toBe(false);
  });

  it("reports non-zero exit codes without throwing", async () => {
    const res = await run("false");
    expect(res.code).not.toBe(0);
  });

  it("captures stderr and exit code of a failing command", async () => {
    const res = await run("sh", ["-c", "echo boom >&2; exit 3"]);
    expect(res.code).toBe(3);
    expect(res.stderr).toContain("boom");
  });

  it("kills long-running commands on timeout", async () => {
    const res = await run("sleep", ["5"], { timeoutMs: 300 });
    expect(res.timedOut).toBe(true);
  }, 10_000);
});
