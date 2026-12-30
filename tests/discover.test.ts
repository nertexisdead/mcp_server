import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { discoverStacks, hasGatewayService } from "../src/lib/discover.js";

let root: string;

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "wing-discover-"));
  // gen2-style project: caddy gateway publishing 8080, short port syntax
  mkdirSync(path.join(root, "raan_alpha"), { recursive: true });
  writeFileSync(
    path.join(root, "raan_alpha", "docker-compose.local.yml"),
    [
      "services:",
      "  caddy:",
      "    image: caddy:2",
      "    ports:",
      '      - "8080:80"',
      "  app:",
      "    image: app:latest",
    ].join("\n"),
  );
  // plain project: only postgres published via long syntax, no gateway, no .local compose
  mkdirSync(path.join(root, "raan_beta"), { recursive: true });
  writeFileSync(
    path.join(root, "raan_beta", "docker-compose.yml"),
    [
      "services:",
      "  db:",
      "    image: postgres:17",
      "    ports:",
      "      - published: 5432",
      "        target: 5432",
    ].join("\n"),
  );
  // a dir that must be ignored (not raan_*)
  mkdirSync(path.join(root, "not_raan"), { recursive: true });
  // a raan_* dir without any compose file -> ignored
  mkdirSync(path.join(root, "raan_empty"), { recursive: true });

  process.env.WING_WORK_ROOT = root;
});

afterAll(() => {
  delete process.env.WING_WORK_ROOT;
  rmSync(root, { recursive: true, force: true });
});

describe("hasGatewayService", () => {
  it("matches plain and prefixed gateway service keys", () => {
    expect(hasGatewayService("services:\n  traefik:\n    image: traefik")).toBe(true);
    expect(hasGatewayService("services:\n  raan_x_traefik:\n    image: traefik")).toBe(true);
    expect(hasGatewayService("services:\n  caddy:\n    image: caddy")).toBe(true);
    expect(hasGatewayService("services:\n  web:\n    labels:\n      traefik.enable=true")).toBe(false);
    expect(hasGatewayService("services:\n  web:\n    image: nginx:alpine")).toBe(false);
  });
});

describe("discoverStacks", () => {
  it("finds raan_* projects and derives fields from disk", async () => {
    const stacks = await discoverStacks();
    expect(stacks.map((s) => s.name)).toEqual(["alpha", "beta"]); // empty + non-raan skipped

    const alpha = stacks.find((s) => s.name === "alpha")!;
    expect(alpha.path).toBe(path.join(root, "raan_alpha"));
    expect(alpha.composeFile).toBe("docker-compose.local.yml");
    expect(alpha.ports).toEqual([8080]);
    expect(alpha.healthUrl).toBe("http://127.0.0.1:8080/");
    expect(alpha.healthExpect).toBe("any"); // gateway present
    expect(alpha.notes).toBe("unknown"); // no app markers in the fixture

    const beta = stacks.find((s) => s.name === "beta")!;
    expect(beta.composeFile).toBe("docker-compose.yml");
    expect(beta.ports).toEqual([5432]);
    expect(beta.healthUrl).toBeUndefined(); // no preferred HTTP port
    expect(beta.healthExpect).toBeUndefined();
  });

  it("returns [] when the work root is missing", async () => {
    process.env.WING_WORK_ROOT = path.join(root, "does-not-exist");
    const stacks = await discoverStacks();
    expect(stacks).toEqual([]);
  });
});
