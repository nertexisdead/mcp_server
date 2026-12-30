import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getStack } from "../lib/registry.js";
import { listStacks, stackStatus, stackUp, stackDown } from "../lib/stacks.js";
import { errorMessage, errorResult, jsonResult } from "./helpers.js";

export function registerStacks(server: McpServer): void {
  server.registerTool(
    "stacks",
    {
      title: "Project stacks",
      description:
        "Docker compose stacks registry (stacks.json): list all with live status and port " +
        "conflicts, get one stack's status, or bring a stack up/down. " +
        "down never drops volumes.",
      inputSchema: {
        action: z
          .enum(["list", "status", "up", "down"])
          .describe("list = every stack with live status (no `stack` needed); status/up/down need `stack`"),
        stack: z.string().optional().describe("stack name from stacks.json"),
      },
    },
    async ({ action, stack }) => {
      try {
        if (action === "list") return jsonResult(await listStacks());
        if (!stack) return errorResult(`"stack" is required for action=${action}`);
        const entry = getStack(stack);
        switch (action) {
          case "status":
            return jsonResult(await stackStatus(entry));
          case "up":
            return jsonResult(await stackUp(entry));
          case "down":
            return jsonResult(await stackDown(entry));
          default:
            return errorResult(`unknown action: ${String(action)}`);
        }
      } catch (e) {
        return errorResult(errorMessage(e));
      }
    },
  );
}
