# Agent terminal bridge

Coding agents (ACP agents in the Agent panel, and any CLI agent the user runs in a
Terax terminal) get first-class access to Terax terminals: list them, read their
screen and scrollback, type into them, wait for commands to finish, and open new
ones, on the local machine and on SSH hosts alike.

## Pieces

```
 agent (claude-code / codex / opencode …)          on this PC or on an SSH host
   │  MCP over stdio
   ▼
 `terax mcp`  (MCP server mode of the terax CLI; `terax-remote mcp` on SSH hosts)
   │  control protocol (newline JSON, token-authenticated)
   ▼
 Terax control server (src-tauri/src/modules/control.rs)
   │  local: loopback TCP            SSH: unix socket on the host, reverse-forwarded
   │                                       (`ssh -R <host-sock>:127.0.0.1:<port>`)
   ▼
 frontend bridge (src/modules/control/useControlBridge.ts → terminal handlers)
   ▼
 Ghostty sessions (src/modules/terminal/lib/terminalSessionApi.ts)
```

ACP sessions additionally advertise the ACP `terminal` client capability and pass
the Terax MCP server in `session/new` `mcpServers`.

## Control methods (protocol v1, additive)

All terminal methods are forwarded to the frontend (`forward_to_frontend`).
`terminal_id` is the Terax pane leaf id (stable for the pane's lifetime).

| method | params | result |
|---|---|---|
| `terminal_list` | `{}` | `{ terminals: [{ terminal_id, tab_id, title, cwd, host: string\|null, kind: "local"\|"ssh"\|"wsl", focused, running: bool, private: bool }] }` |
| `terminal_read` | `{ terminal_id, mode?: "screen"\|"scrollback", lines?: number (≤2000), since_offset?: number }` | `{ text, offset, cursor?: {row,col}, running, exit_code: number\|null }` |
| `terminal_write` | `{ terminal_id, text, submit?: bool }` | `{ written: number }` |
| `terminal_key` | `{ terminal_id, keys: string[] }` (e.g. `["ctrl+c"]`, `["enter"]`, `["up"]`) | `{}` |
| `terminal_run` | `{ terminal_id?, command, timeout_ms? (≤600000), new?: bool, cwd? }` | `{ terminal_id, output, exit_code: number\|null, timed_out: bool }` |
| `terminal_wait` | `{ terminal_id, pattern?: string (regex), idle_ms?: number, timeout_ms? }` | `{ matched: bool, text, timed_out: bool }` |
| `terminal_open` | `{ host?: string (host alias/id), cwd?, title? }` | `{ terminal_id }` |

Rules:
- Private terminals (`private: true`) are listed but `read`/`write`/`run` refuse with `terminal_private`.
- Writes go through the same path as user typing (`writeToSession` / `submitToLeaf`).
- `terminal_run` uses OSC 133 command boundaries when shell integration is active; otherwise it falls back to a unique end marker echo and output diffing.
- Every agent-originated write is surfaced in the UI (pane badge "Agent typing…", and the Agent panel tool card).
- `FRONTEND_TIMEOUT` stays 5 s for quick methods; `terminal_run`/`terminal_wait` use their own `timeout_ms` (server side waits up to `timeout_ms + 5 s`).

## Credentials

Agents never receive the main control token. Every ACP session gets a fresh
scoped token (`ControlState::mcp_endpoint` → `ScopedControlToken`) that may only
call `ping` and `terminal_*` (`open`/`identify` answer `forbidden`), and is
revoked when the session ends (the guard lives in the `AcpSession`). On SSH the
reverse-forwarded socket is per session (`/tmp/terax-ctl-<16 hex>.sock`,
`StreamLocalBindUnlink=yes`, `ExitOnForwardFailure=yes`) and is removed when the
agent exits.

## Permissions

A per-session policy decides what an agent may do without asking:
`read` (always allowed for non-private terminals), `type`/`run` (ask once per
terminal by default, "always allow for this chat" option). Approvals reuse the
Agent panel approval card.
