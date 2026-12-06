# Security model

This guide elaborates on `TERAX.md`. If anything here conflicts with `TERAX.md`, `TERAX.md` wins.

Terax runs shells, reads and writes files, and sends data to AI providers. The security model is defense-in-depth: no single guard is enough, so every boundary validates input before acting on it.

## Boundaries

The main trust boundaries are:

1. **IPC boundary** - commands registered in `src-tauri/src/lib.rs`, gated by `src-tauri/capabilities/default.json`.
2. **File-system boundary** - AI tools go through `src/modules/ai/lib/security.ts`; PTY spawn goes through the workspace authorization registry.
3. **Network boundary** - AI HTTP proxy in `src-tauri/src/modules/net.rs` with SSRF and DNS-rebinding defenses.
4. **Secret-storage boundary** - keys live in the OS keychain, never on disk or in `localStorage`.
5. **Terminal escape-sequence boundary** - OSC sequences are parsed and acted on, but never blindly trusted to mutate state.

## Secret-path deny-list

`src/modules/ai/lib/security.ts` refuses reads and writes of obvious secret paths. This applies **on both read and write** and must never be bypassed.

Blocked categories include:

- Files: `.env*`, `*.pem`, `*.key`, `*.p12`, `id_rsa*`, `known_hosts`, `credentials`, `service-account*.json`, and similar.
- Directories: `~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`, `~/.config/gh`, `~/.git`, system dirs (`/etc`, `/proc`, `/sys`), and Windows credential stores.
- System write prefixes: `/etc/`, `/var/db/`, `/usr/bin/`, `/windows/`, `/program files/`, etc.

The comparison surface normalizes paths: backslashes to forward slashes, strips Windows drive letters, strips NTFS alternate data streams, strips trailing dots/spaces, lowercases, and collapses duplicate slashes. Protected directories are matched as exact path or descendant, not raw substring.

`checkReadableCanonical` and `checkWritableCanonical` also canonicalize the path and re-check the resolved form so a symlink at an innocent path pointing into `~/.ssh` is caught.

## Workspace authorization registry

`WorkspaceRegistry` (`src-tauri/src/modules/workspace.rs:20`) tracks directories that PTY spawn, git commands, and AI tools are allowed to operate in.

- `workspace_authorize` adds a directory.
- `authorize_spawn_cwd` rejects a spawn cwd outside an authorized root.
- `authorize_user_spawn_cwd` registers the user's chosen cwd as a new root instead of rejecting it.
- The registry is bootstrapped with the launch directory and the user's home directory (`workspace.rs:135`).

This is the allow side of the file-system boundary. Any new feature that spawns a shell or mutates files outside the current workspace must interact with this registry.

## AI tool approval flow

In `src/modules/ai/tools/tools.ts`:

- Read-only tools (`read_file`, `list_directory`, `grep`, `glob`) auto-execute after passing the deny-list.
- Mutating tools (`write_file`, `edit`, `multi_edit`, `create_directory`, `run_command`, `shell_session_run`, `shell_bg_spawn`) set `needsApproval: true`. The AI SDK pauses and surfaces a `tool-approval-request` part rendered as a confirmation card.
- `edit` / `multi_edit` enforce a read-before-edit invariant: the model must have read the file earlier in the session.

Auto-send after approval uses `lastAssistantMessageIsCompleteWithApprovalResponses`.

## SSRF and DNS rebinding defense

`src-tauri/src/modules/net.rs` proxies AI provider requests and local-model pings. Before connecting:

1. Resolve the hostname once (`resolve_and_classify`).
2. Classify every resolved IP as public, private, loopback, or blocked metadata (`net/ip.rs`). An IPv6 address that carries an IPv4 destination (`::ffff:a.b.c.d`, `::a.b.c.d`, NAT64 `64:ff9b::/96`, 6to4 `2002::/16`, Teredo) takes the class of the embedded IPv4, and anything outside global unicast `2000::/3` (unique-local, site-local, link-local, multicast, documentation) is never public. Redirect targets are classified the same way.
3. Block cloud metadata endpoints (`169.254.169.254`, `metadata.google.internal`, AWS IPv6 metadata, etc.).
4. Pin reqwest to the resolved IPs so a second DNS lookup cannot return a different address (DNS rebinding).

Local LLM endpoints are explicitly allowed because the user opted in by pointing Terax at them, but they are still classified and logged.

## SSH remote workspaces

SSH hosts add a remote trust boundary (`docs/architecture/ssh-remote.md`).
The short version:

- Transport is system `ssh`; the desktop links no SSH/crypto crates.
- Host keys: `StrictHostKeyChecking=yes` always, TOFU dialog on unknown,
  hard block on mismatch.
- Host passwords and key passphrases live in the keychain as
  `ssh:<host-id>`; the host store holds connection details only.
- Interactive auth (password/2FA) happens in a user-visible PTY or the
  explicit auth sheet, via a one-shot 0700 askpass helper. The RPC
  channel always runs `BatchMode=yes` and never prompts.
- The remote agent (`terax-remote`) authorizes every path against its
  own registry seeded from the connection root, and enforces the
  deny-list server-side with the remote home. Local `security.ts`
  checks are a pre-filter only.
- Remote OSC 7 paths never enter the local workspace registry.

## Iroh P2P fallback

An optional fallback transport for already-paired SSH hosts
(`docs/architecture/iroh-fallback.md`). The short version:

- SSH stays the only first-contact channel; a host's iroh identity is only
  ever learned once over SSH and explicitly pinned by the user
  (`iroh_confirm_pin`), TOFU-style like SSH host keys - except Terax itself
  owns the pin since there is no OS trust store for iroh identities.
  Un-pinned hosts pay zero cost.
- `terax-remote` goes from "binds nothing" (SSH-child, stdio only) to
  optionally running a detached daemon that binds one iroh QUIC endpoint,
  but only for hosts that explicitly bootstrapped it.
- Two independent auth gates: iroh's own cryptographic peer authentication
  (EndpointId, inherent to the QUIC/TLS handshake), plus the same bearer
  token + constant-time-compare pattern the SSH RPC channel already uses.
- The fallback reuses the exact same `REMOTE_METHODS` allow-list as the SSH
  channel - no new remote capability surface, only a new pipe.
- Transport config is global and set in Settings > Iroh: custom relay URLs
  (non-secret, app data dir) and an optional n0 Iroh Services API key
  (keychain, service `terax-iroh`). Both are pushed to the agent over the
  authenticated SSH channel at bootstrap; the agent writes them 0600. An
  API key is used locally to mint an endpoint-bound relay token and is never
  sent to the relay.
- No relay is Terax-operated. Custom relays can fully replace n0 (address
  lookup is disabled in that mode); no systemd, so a rebooted or crashed
  host's fallback stays down until the next successful SSH connect re-arms
  it.

## Docker management

Docker on SSH hosts rides the same agent channel (`docs/architecture/docker.md`).
The short version:

- The frontend sends structured params only; the agent builds every
  `docker` argv. Identifiers validated, exec shells allow-listed, prune
  targets enumerated, `service update` limited to `--image`.
- Path-scoped ops (compose, stack deploy, cp, build, config create)
  pass the agent's `authorized()` gate. Document socket = host root.
- Registry passwords, swarm join tokens, and swarm secret values travel
  the token-authenticated RPC channel into stdin server-side, never argv,
  never logs. Registry credentials persist in the keychain scoped
  `docker-registry:<host-id>:<registry>`; stores hold login state only.
- `docker exec` tabs never let container-internal cwds drive the
  explorer root or the auth registry; inspect-rendered env values mask
  secret-looking vars in the UI.

## Secret storage

API keys are stored via `secrets_*` commands (`src-tauri/src/modules/secrets.rs`):

- macOS: Keychain via `keyring`
- Windows: Credential Manager via `keyring`
- Linux: a JSON file in the app's local data dir with mode `0600` (atomic write to `.tmp` then rename)

Service constant: `terax-ai`. Keys never touch disk outside the keychain/Linux secrets file, never go in `localStorage`, and never appear in logs.

## OSC trust gating

The terminal parses OSC sequences from the PTY byte stream:

- **OSC 7** updates the tab cwd.
- **OSC 133 A/B/C/D** marks prompt/command boundaries.
- **OSC 777** is used by the agent detector to signal coding-agent state transitions.

The agent detector (`src-tauri/src/modules/pty/agent_detect.rs`) is armed by `OSC 133;C;<cmd>` or by a self-armed marker and emits `terax:agent-signal` events. It is driven **only by OSC sequences**, never by raw output, so a repainting TUI never flaps.

## Invariants

- The deny-list in `security.ts` applies on both read and write. Never bypass it.
- New file-system-touching commands must respect the workspace authorization registry.
- New network-facing commands must go through the `net.rs` proxy or reimplement the same classification and DNS pinning.
- New plugin APIs must be added to `src-tauri/capabilities/default.json`.
- Keys, tokens, and credentials stay in the keychain / Linux secrets file.

## See also

- [`TERAX.md`](../../TERAX.md) - the architecture source of truth
- [`docs/README.md`](../README.md) - index of contributor guides
- [Two-process model](two-process-model.md) - IPC boundary and command catalog
- [AI subsystem](ai-subsystem.md) - tools, approval flow, and provider handling
- [Docker management](docker.md) - remote Docker surface
