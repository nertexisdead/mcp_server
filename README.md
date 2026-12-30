# Wing — an MCP server for AI agents

**Wing** ("Крыло") is a local [Model Context Protocol](https://modelcontextprotocol.io) server
that gives coding agents first-class eyes and hands on the host machine:

- one-call machine diagnostics instead of ten shell probes,
- a registry of local docker compose stacks with live status and port-conflict detection,
- error-first log scanning across projects.

Built for a Windows 11 + WSL2 Ubuntu workstation running a fleet of `raan_*` project stacks,
but nothing in it is specific to that setup except the generated `stacks.json`.

## Tools

| Tool | What it does |
|---|---|
| `ping` | Liveness check: `{ pong, server, version, timestamp }` |
| `machine_status` | Proxy reachability, docker engine state, disk usage, TCP port occupancy — one structured JSON |
| `stacks` | `list` (all stacks + live status + port conflicts), `status`, `up`, `down` a compose stack by name |
| `logs` | Recent error lines of a stack: newest `laravel-*.log` (if any) + `docker compose logs`, level- and substring-filtered |

Example `machine_status` response:

```json
{
  "host": "DESKTOP",
  "timestamp": "2026-12-31T02:00:00.000Z",
  "proxy": { "url": "http://127.0.0.1:10809", "reachable": false, "note": "..." },
  "docker": { "running": true, "version": "29.5.3", "containers": 0, "containersRunning": 0 },
  "disk": { "target": "/", "size": "1007G", "used": "15G", "avail": "942G", "usePct": "2%" },
  "ports": [{ "host": "127.0.0.1", "port": 8080, "reachable": false, "latencyMs": null }]
}
```

`stacks list` also reports `portConflicts` — host ports claimed by more than one stack
(those stacks cannot run simultaneously; on this machine all gen2 templates want port 80).

## Quick start

```bash
npm install
npm run build        # tsc -> dist/
npm test             # vitest: unit + in-memory MCP e2e + real stdio e2e
```

Register with Claude Code (Windows host, WSL project):

```bash
claude mcp add wing -- wsl.exe -d ubuntu -- node /home/username/work/another/mcp_server/dist/index.js
```

Or commit-ready project config — `.mcp.json` in the repo root is included.

Inside WSL, the command is simply `node /home/username/work/another/mcp_server/dist/index.js`
(stdio transport; logs go to stderr, protocol to stdout).

## Stacks registry

`stacks.json` maps short names to compose stacks:

```json
{
  "name": "esg_arm",
  "path": "/home/username/work/raan_esg_arm",
  "composeFile": "docker-compose.local.yml",
  "healthUrl": "http://127.0.0.1:8080/",
  "ports": [8080, 5432, 8081],
  "laravelLog": "/home/username/work/raan_esg_arm/application/storage/logs",
  "notes": "Laravel 11"
}
```

Regenerate it from disk (scans `/home/username/work/raan_*`, extracts published ports,
detects app type, finds laravel log dirs):

```bash
npm run registry:gen
```

Override the registry location with `WING_STACKS_FILE`; override the probed proxy with `WING_PROXY`.

## Safety

- `stacks down` never passes `-v` — volumes are never dropped by this tool.
- Every `up`/`down` is appended to `logs/actions.log` (who did what, when, and whether it worked).

## Architecture

Thin tool definitions, logic in modules (services, not monoliths):

```
src/
  index.ts          entry: stdio transport bootstrap
  server.ts         tool registration (the only place that knows all tools)
  tools/            thin: schema + call lib + format result
  lib/
    exec.ts         run(): execFile wrapper that never throws, with timeouts
    machine.ts      tcp/proxy/docker/disk probes
    registry.ts     stacks.json load/validate (zod), conflict detection
    stacks.ts       compose ps/up/down, health checks, audit log
    logscan.ts      tail + level/substring filtering, dated laravel log resolution
scripts/
  gen-registry.mjs  regenerate stacks.json from disk
tests/              vitest: unit + in-memory MCP e2e + real stdio JSON-RPC e2e
```

## Machine notes

- From inside WSL (NAT mode) a proxy listening on the Windows host's `127.0.0.1` is
  unreachable — `machine_status` reports it with an explanatory note instead of pretending
  the proxy is down.
- Laravel daily logs are dated (`laravel-2026-06-29.log`); `logs` resolves the newest one
  in the configured directory automatically.
