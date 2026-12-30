import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { createServer } from "../src/server.js";
import { projectRoot } from "../src/lib/registry.js";

async function makeClient() {
  const client = new Client({ name: "vitest", version: "0.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createServer();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

function contentText(res: { content?: Array<{ type: string; text?: string }> }): string {
  return res.content?.map((c) => c.text ?? "").join("\n") ?? "";
}

describe("mcp e2e (in-memory)", () => {
  it("exposes the five tools", async () => {
    const client = await makeClient();
    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name).sort()).toEqual([
      "history",
      "logs",
      "machine_status",
      "ping",
      "stacks",
    ]);
  });

  it("answers ping", async () => {
    const client = await makeClient();
    const res = await client.callTool({ name: "ping", arguments: {} });
    expect(contentText(res)).toContain("pong");
  });

  it("returns an error result for unknown stack", async () => {
    const client = await makeClient();
    const res = await client.callTool({ name: "logs", arguments: { stack: "definitely-not-a-stack" } });
    expect(res.isError).toBe(true);
    expect(contentText(res)).toContain("known stacks");
  });

  it("requires stack name for status action", async () => {
    const client = await makeClient();
    const res = await client.callTool({ name: "stacks", arguments: { action: "status" } });
    expect(res.isError).toBe(true);
    expect(contentText(res)).toContain("is required for action=status");
  });

  it("machine_status returns the machine shape", async () => {
    const client = await makeClient();
    const res = await client.callTool({ name: "machine_status", arguments: {} });
    const data = JSON.parse(contentText(res));
    expect(data.host).toBeTruthy();
    expect(data.docker).toBeDefined();
    expect(data.disk.usePct).toMatch(/%$/);
    expect(Array.isArray(data.ports)).toBe(true);
  });

  it("stacks status returns a live stack shape", async () => {
    const client = await makeClient();
    const res = await client.callTool({ name: "stacks", arguments: { action: "status", stack: "esg_arm" } });
    const data = JSON.parse(contentText(res));
    expect(data.name).toBe("esg_arm");
    expect(Array.isArray(data.services)).toBe(true);
    expect(data.composeOk).toBe(true); // docker daemon runs on this machine
  });
});

describe("mcp e2e (real stdio)", () => {
  it("speaks JSON-RPC over stdio via tsx", async () => {
    const tsx = path.join(projectRoot(), "node_modules/.bin/tsx");
    if (!existsSync(tsx)) return; // dev-only guard

    const child = spawn(tsx, ["src/index.ts"], {
      cwd: projectRoot(),
      stdio: ["pipe", "pipe", "pipe"],
    });
    const responses = new Map<number, { result?: { tools?: Array<{ name: string }> } }>();
    let buffer = "";
    child.stdout.on("data", (d: Buffer) => {
      buffer += d.toString();
      let idx = buffer.indexOf("\n");
      while (idx !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line) {
          try {
            const msg = JSON.parse(line) as { id?: number; result?: { tools?: Array<{ name: string }> } };
            if (msg.id != null) responses.set(msg.id, msg);
          } catch {
            // ignore partial lines
          }
        }
        idx = buffer.indexOf("\n");
      }
    });

    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "vitest", version: "0.0.0" },
        },
      }) + "\n",
    );
    await new Promise((r) => setTimeout(r, 1500));
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    await new Promise((r) => setTimeout(r, 300));
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) + "\n");
    await new Promise((r) => setTimeout(r, 1500));
    child.kill();
    await new Promise((r) => child.on("exit", r));

    const toolsMsg = responses.get(2);
    expect(toolsMsg?.result?.tools?.map((t) => t.name).sort()).toEqual([
      "history",
      "logs",
      "machine_status",
      "ping",
      "stacks",
    ]);
  });
});
