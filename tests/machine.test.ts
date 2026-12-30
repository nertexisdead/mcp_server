import net from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { diskUsage, proxyStatus, tcpCheck } from "../src/lib/machine.js";

let server: net.Server;
let port = 0;

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      port = (server.address() as net.AddressInfo).port;
      resolve();
    });
  });
});

afterAll(() => {
  server?.close();
});

describe("tcpCheck", () => {
  it("sees a listening port", async () => {
    const check = await tcpCheck("127.0.0.1", port, 2000);
    expect(check.reachable).toBe(true);
    expect(check.latencyMs).not.toBeNull();
  });

  it("reports a closed port", async () => {
    const check = await tcpCheck("127.0.0.1", port + 1, 1000);
    expect(check.reachable).toBe(false);
    expect(check.latencyMs).toBeNull();
    expect(check.error).toBeTruthy();
  });
});

describe("diskUsage", () => {
  it("parses df output", async () => {
    const disk = await diskUsage("/");
    expect(disk.usePct).toMatch(/%$/);
    expect(disk.size).toBeTruthy();
    expect(disk.filesystem).toBeTruthy();
  });
});

describe("proxyStatus", () => {
  it("sees a live proxy endpoint via WING_PROXY", async () => {
    process.env.WING_PROXY = `http://127.0.0.1:${port}`;
    const proxy = await proxyStatus();
    expect(proxy.reachable).toBe(true);
    expect(proxy.latencyMs).not.toBeNull();
    delete process.env.WING_PROXY;
  });

  it("returns a shape with url and reachability by default", async () => {
    const proxy = await proxyStatus();
    expect(proxy.url).toContain("10809");
    expect(typeof proxy.reachable).toBe("boolean");
  });
});
