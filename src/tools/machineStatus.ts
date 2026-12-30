import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { DEFAULT_PORTS, machineStatus } from "../lib/machine.js";
import { errorMessage, errorResult, jsonResult } from "./helpers.js";

export function registerMachineStatus(server: McpServer): void {
  server.registerTool(
    "machine_status",
    {
      title: "Machine status",
      description:
        "Host diagnostics in one call: proxy reachability, docker engine, disk usage, " +
        "TCP port occupancy. Use before building, running or verifying anything.",
      inputSchema: {
        ports: z
          .array(z.number().int().min(1).max(65535))
          .optional()
          .describe("TCP ports to probe on 127.0.0.1 (default: 80, 8080, 8081, 8090, 5432, 6379, 8025)"),
      },
    },
    async ({ ports }) => {
      try {
        return jsonResult(await machineStatus(ports ?? DEFAULT_PORTS));
      } catch (e) {
        return errorResult(errorMessage(e));
      }
    },
  );
}
