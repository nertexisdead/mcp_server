import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerPing } from "./tools/ping.js";
import { registerMachineStatus } from "./tools/machineStatus.js";
import { registerStacks } from "./tools/stacksTool.js";
import { registerLogs } from "./tools/logsTool.js";
import { registerHistory } from "./tools/historyTool.js";

export const SERVER_NAME = "wing";
export const SERVER_VERSION = "0.1.0";

export function createServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  registerPing(server);
  registerMachineStatus(server);
  registerStacks(server);
  registerLogs(server);
  registerHistory(server);
  return server;
}
