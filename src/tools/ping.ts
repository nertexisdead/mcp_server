import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { jsonResult } from "./helpers.js";
import { SERVER_NAME, SERVER_VERSION } from "../server.js";

export function registerPing(server: McpServer): void {
  server.registerTool(
    "ping",
    {
      title: "Ping",
      description: "Health check of the wing server itself. No arguments.",
      inputSchema: {},
    },
    async () =>
      jsonResult({
        pong: true,
        server: SERVER_NAME,
        version: SERVER_VERSION,
        timestamp: new Date().toISOString(),
      }),
  );
}
