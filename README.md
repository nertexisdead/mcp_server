# Wing — an MCP server for AI agents

**Wing** ("Крыло") is a local [Model Context Protocol](https://modelcontextprotocol.io) server
that gives coding agents first-class eyes and hands on the host machine:

- one-call machine diagnostics instead of ten shell probes,
- a registry of local docker compose stacks with live status and port-conflict detection,
- error-first log scanning across projects,
- a monitor with 24h uptime history, incidents and a live dashboard,
- alerting through an outbox that never claims to have sent anything it didn't.

Built for a Windows 11 + WSL2 Ubuntu workstation running a fleet of `raan_*` project stacks,
but nothing in it is specific to that setup except the generated `stacks.json`.

## Tools

| Tool | What it does |
|---|---|
| `ping` | Liveness check: `{ pong, server, version, timestamp }` |
| `machine_status` | Proxy reachability, docker engine state, disk usage, TCP port occupancy — one structured JSON |
| `stacks` | `list` (all stacks + live status + port conflicts), `status`, `up`, `down` a compose stack by name |
| `logs` | Recent error lines of a stack: newest `laravel-*.log` (if any) + `docker compose logs`, level- and substring-filtered |
| `history` | Uptime recorded by the monitor: per-stack 24h uptime + open incidents; pass `stack` for recent checks and incident history |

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
npm test             # vitest: unit + in-memory MCP e2e + real stdio e2e + monitor/history/API suites
npm run serve        # optional: HTTP API + monitor on http://127.0.0.1:8899 (see below)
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

Registry location and other defaults are configurable — see
[Environment variables](#environment-variables).

## Monitor and check history

`npm run serve` starts a monitor that polls every stack (every 60 seconds by default) and
writes each check into SQLite — `data/wing.db`, better-sqlite3 in WAL mode (env `WING_DB`).
Three tables: `checks` (one row per poll), `incidents`, `outbox`.

Per-stack state machine:

| State | Meaning |
|---|---|
| `up` | `compose ps` succeeds and at least one service is running; the health check, if the stack has one, passes |
| `degraded` | containers are running but the stack's `healthUrl` fails |
| `down` | compose errors out or 0 running containers |

- `down` beats `degraded`; a stack without a `healthUrl` is `up` whenever its containers run.
- Transitions: a previously `up` stack that turns `degraded`/`down` **breaks** — an incident
  opens (at most one open incident per stack) and a message is enqueued to the outbox.
  A return to `up` **heals** the incident. Other flips (`down` ↔ `degraded`) update state
  without opening or closing anything.
- The first observation after startup never fires — no alert storm when the monitor itself
  has only just been started.
- Checks older than 7 days are pruned automatically. `uptime(stack, sinceMs)` and the
  downsampled `recentChecks` feed the dashboard and the `history` tool.

## Dashboard and HTTP API

```bash
npm run build        # tsc -> dist/ (server code)
npx vite build       # web/ -> dist-web/ (dashboard)
npm run serve        # monitor + fastify on http://127.0.0.1:8899; serves dist-web/ when present
npx vite --host      # dev server on 5173, /api proxied to 8899
```

Endpoints:

| Endpoint | What it does |
|---|---|
| `GET /api/ping` | liveness |
| `GET /api/machine` | machine probes (`machine_status` data), 10s cache |
| `GET /api/summary` | all stacks merged with monitor state, 24h uptime and port conflicts; 5s cache, single-flight |
| `GET /api/monitor-state` | raw monitor snapshot and poll interval |
| `GET /api/stacks/:name` | one stack: live status, recorded checks, incidents |
| `GET /api/stacks/:name/logs` | error-first log scan (`?lines=&level=&filter=&service=`) |
| `POST /api/stacks/:name/action` | `{"action":"up"}` or `{"action":"down"}` — same guarded code paths as the MCP tool |
| `GET /api/incidents` | recent incidents (`?limit=`) |
| `GET /api/outbox` | undelivered alert rows |
| `POST /api/outbox/ack` | `{"ids":[1,2]}` — mark rows as delivered |
| `GET /api/events` | SSE: `cycle`, `state`, `incident_opened`, `incident_closed` events, 15s heartbeat |

The dashboard is Vue 3 + vue-router (hash routing) with a dark-only dataviz palette:
a Dashboard view (status tiles, 96-bucket 24h uptime strips, latency charts, machine panel,
incident list) and a per-stack view with a log viewer. The repo's `.claude/launch.json`
has preview configs for both modes (`wing-serve` on 8899, `wing-web-dev` on 5173).

## Alerts

The monitor never delivers alerts itself. When an incident opens or heals, a message is
enqueued into the SQLite `outbox`; delivery is a separate pull step. `scripts/notify-outbox.ps1`
runs on the Windows side: it polls `GET /api/outbox`, sends each row to a Telegram bot and
acknowledges it via `POST /api/outbox/ack` — so nothing is sent twice, and if the relay is
down the messages simply wait in the queue.

Why the send happens on Windows: on this machine WSL cannot reach `api.telegram.org`
(DNS filter) and cannot reach the Windows-side proxy either (WSL NAT), so the HTTPS call
is made where the proxy is reachable.

```powershell
powershell -File scripts\notify-outbox.ps1 -Token <bot-token> -ChatId <chat-id>
# optional: -Base http://127.0.0.1:8899  -IntervalSec 30  -Proxy http://127.0.0.1:10809
#           -Once  (single pass — pair with a Windows scheduled task)
```

No bot token exists in the repo; the relay takes it as a runtime parameter.

## Claude Code hooks

A `SessionStart` hook can inject one line of machine state into every new session's context:

```
wing: 3/14 stacks up; docker running; disk 2%; down: crm_gen2, raexrr
```

The ready-made snippet lives in [docs/hooks.md](docs/hooks.md).

## CLI

```bash
node dist/cli.js doctor          # per-stack lines + a machine line (docker, disk, busy ports)
node dist/cli.js doctor --brief  # one line — made for session-start hooks
```

`doctor` is read-only: it counts running services and never starts or stops anything.

## Safety

- `stacks down` never passes `-v` — volumes are never dropped by this tool.
- Every `up`/`down` is appended to `logs/actions.log` (who did what, when, and whether it worked).
- The HTTP action endpoint calls the same guarded `stackUp`/`stackDown` — both doors have the same locks.

## Environment variables

| Variable | Default | What it controls |
|---|---|---|
| `WING_STACKS_FILE` | `<repo>/stacks.json` | stacks registry location |
| `WING_PROXY` | `http://127.0.0.1:10809` | proxy probed by `machine_status` |
| `WING_DB` | `<repo>/data/wing.db` | SQLite history database |
| `WING_PORT` | `8899` | HTTP API port (`npm run serve`) |
| `WING_CHECK_INTERVAL_MS` | `60000` | monitor poll interval |

## Architecture

Thin tool definitions, logic in modules (services, not monoliths):

```
src/
  index.ts          entry: stdio transport bootstrap
  server.ts         tool registration (the only place that knows all tools)
  serve.ts          entry: monitor + HTTP API (`npm run serve`)
  cli.ts            doctor / doctor --brief for hooks and plain terminals
  tools/            thin: schema + call lib + format result
  lib/
    exec.ts         run(): execFile wrapper that never throws, with timeouts
    machine.ts      tcp/proxy/docker/disk probes
    registry.ts     stacks.json load/validate (zod), conflict detection
    stacks.ts       compose ps/up/down, health checks, audit log
    logscan.ts      tail + level/substring filtering, dated laravel log resolution
    history.ts      SQLite (better-sqlite3, WAL): checks, incidents, alert outbox
    monitor.ts      poll loop, up/degraded/down state machine, SSE event bus
  web/api.ts        fastify app factory: /api/* routes, SSE, static SPA
web/                Vue 3 dashboard (vite build -> dist-web/)
scripts/
  gen-registry.mjs  regenerate stacks.json from disk
  notify-outbox.ps1 Windows-side Telegram relay for the alert outbox
docs/
  hooks.md          Claude Code SessionStart hook snippet (doctor --brief)
tests/              vitest: unit + in-memory MCP e2e + real stdio JSON-RPC e2e + monitor/history/API
```

## Machine notes

- From inside WSL (NAT mode) a proxy listening on the Windows host's `127.0.0.1` is
  unreachable — `machine_status` reports it with an explanatory note instead of pretending
  the proxy is down.
- Laravel daily logs are dated (`laravel-2026-06-29.log`); `logs` resolves the newest one
  in the configured directory automatically.
- Containers on this machine are normally stopped overnight, so a dashboard showing 0/14
  at 3am is the truth about the host, not a fault of the monitor.
