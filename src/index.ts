#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, SERVER_NAME, SERVER_VERSION } from "./server.js";

async function main(): Promise<void> {
  process.stderr.write(`[${SERVER_NAME}] starting v${SERVER_VERSION}\n`);
  const server = createServer();
  await server.connect(new StdioServerTransport());
  process.stderr.write(`[${SERVER_NAME}] stdio connected\n`);
}

process.on("uncaughtException", (err: Error) => {
  process.stderr.write(`[wing] uncaught: ${err.stack ?? String(err)}\n`);
});

main().catch((err: unknown) => {
  process.stderr.write(`[wing] fatal: ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exitCode = 1;
});
