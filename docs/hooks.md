# Wing in Claude Code hooks

Every Claude Code session can start already knowing the machine's state.
A `SessionStart` hook runs a command when a session opens and its stdout is
added to the model's context. Point it at `wing doctor --brief`:

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "wsl.exe -d ubuntu -- node /home/username/work/another/mcp_server/dist/cli.js doctor --brief"
          }
        ]
      }
    ]
  }
}
```

Put that in `~/.claude/settings.json` (all sessions) or a project's
`.claude/settings.json` (just that project). Output looks like:

```
wing: 3/14 stacks up; docker running; disk 2%; down: crm_gen2, raexrr
```

The full listing is available on demand — the MCP `machine_status` and
`stacks` tools give details, and `node dist/cli.js doctor` prints the same
information when Claude has no MCP connection (for example in a plain
terminal session).

Notes:

- `--brief` is deliberately one line: hooks run on every session start and
  their output consumes context window space.
- `doctor` never starts or stops anything; hooks stay read-only.
- The hook runs `wsl.exe` because Claude Code on this machine executes hooks
  on the Windows side; inside WSL-only setups drop the `wsl.exe` wrapper.
