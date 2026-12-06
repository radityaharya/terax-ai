//! Stdio host for Agent Client Protocol agents.
//!
//! A dumb byte pipe, like `lsp`: Rust owns the process (spawn, kill, job
//! object, ssh transport) and the webview owns the protocol. The agent is
//! always an argv the user configured; nothing goes through a local shell.
//! On SSH hosts the same `ssh` argv builders as the agent RPC channel are
//! reused (host keys, identity, forwarding, keep-alive, BatchMode), and the
//! agent runs as a non-PTY exec in the host's login shell.

mod session;
pub(crate) mod target;

use std::collections::HashMap;
use std::ffi::OsString;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, RwLock};

use tauri::ipc::{Channel, Request, Response};
use tauri::{Manager, WebviewWindow};

use crate::modules::control::{ControlState, ScopedControlToken};
use crate::modules::fs;
use crate::modules::ipc_body::{bytes_of, JSON_FALLBACK_MAX_BYTES};
use crate::modules::ssh::commands::SshShared;
use crate::modules::workspace::{authorize_spawn_cwd, WorkspaceEnv, WorkspaceRegistry};
use session::{AcpExit, AcpSession, LaunchPlan};
use target::{AcpMcpServerSpec, Location};

const MAX_WRITE_BYTES: usize = 8 * 1024 * 1024;
const MAX_SESSIONS_PER_WINDOW: usize = 16;

pub struct AcpState {
    sessions: RwLock<HashMap<u32, Arc<AcpSession>>>,
    next_id: AtomicU32,
}

impl Default for AcpState {
    fn default() -> Self {
        Self {
            sessions: RwLock::new(HashMap::new()),
            next_id: AtomicU32::new(1),
        }
    }
}

impl AcpState {
    pub(crate) fn take(&self, id: u32) -> Option<Arc<AcpSession>> {
        self.sessions.write().unwrap().remove(&id)
    }

    fn get_owned(&self, id: u32, window: &str) -> Result<Arc<AcpSession>, String> {
        let session = self
            .sessions
            .read()
            .unwrap()
            .get(&id)
            .cloned()
            .ok_or_else(|| format!("acp: unknown session id={id}"))?;
        if !session.owned_by(window) {
            return Err(format!("acp: session id={id} belongs to another window"));
        }
        Ok(session)
    }

    fn count_for(&self, window: &str) -> usize {
        self.sessions
            .read()
            .unwrap()
            .values()
            .filter(|s| s.owned_by(window))
            .count()
    }

    fn drain_where(&self, keep: impl Fn(&AcpSession) -> bool) -> Vec<Arc<AcpSession>> {
        let mut map = self.sessions.write().unwrap();
        let ids: Vec<u32> = map
            .iter()
            .filter(|(_, s)| !keep(s))
            .map(|(id, _)| *id)
            .collect();
        ids.into_iter().filter_map(|id| map.remove(&id)).collect()
    }

    /// Reload or destruction of a window drops its agents: the channels that
    /// carry their output die with the page.
    pub fn reset_window(&self, window: &str) {
        for session in self.drain_where(|s| !s.owned_by(window)) {
            session.kill();
        }
    }

    pub fn kill_all(&self) {
        for session in self.drain_where(|_| false) {
            session.kill();
        }
    }
}

struct Resolved {
    program: OsString,
    args: Vec<String>,
    env: Vec<(String, String)>,
    cwd: Option<std::path::PathBuf>,
    location: Location,
    mcp: Option<SessionMcp>,
}

/// The MCP spec handed to one agent session plus the scoped token guard that
/// keeps its credential valid; dropping it (with the session) revokes access.
pub struct SessionMcp {
    pub spec: AcpMcpServerSpec,
    pub _token: ScopedControlToken,
}

fn local_mcp_spec(control: &ControlState) -> Option<SessionMcp> {
    let (addr, token, cli_path) = control.mcp_endpoint()?;
    let cli = fs::to_canon(cli_path?);
    let spec = target::build_local_mcp_spec(&cli, &addr, token.token())?;
    Some(SessionMcp { spec, _token: token })
}

fn wsl_mcp_spec(control: &ControlState) -> Option<SessionMcp> {
    let (addr, token, cli_path) = control.mcp_endpoint()?;
    let cli = fs::to_canon(cli_path?);
    let spec = target::build_wsl_mcp_spec(&cli, &addr, token.token())?;
    Some(SessionMcp { spec, _token: token })
}

fn resolve_local(
    registry: &WorkspaceRegistry,
    control: &ControlState,
    command: &str,
    args: Vec<String>,
    env: &HashMap<String, String>,
    cwd: Option<&str>,
) -> Result<Resolved, String> {
    let binary = crate::modules::lsp::env::resolve_binary(command)
        .ok_or_else(|| format!("acp: command not found: {command}"))?;
    let cwd = authorize_spawn_cwd(registry, cwd, &WorkspaceEnv::Local)?;
    let mut merged: Vec<(String, String)> = crate::modules::lsp::env::server_env_overlay()
        .iter()
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    merged.extend(target::sorted_env(env));
    Ok(Resolved {
        program: binary.into_os_string(),
        args,
        env: merged,
        cwd,
        location: Location::Local,
        mcp: local_mcp_spec(control),
    })
}

fn resolve_ssh(
    shared: &SshShared,
    control: &ControlState,
    host_id: &str,
    command: &str,
    args: &[String],
    env: &HashMap<String, String>,
    cwd: Option<&str>,
) -> Result<Resolved, String> {
    let host = crate::modules::ssh::integration::host_by_id(host_id)?;
    let alias = host.alias.clone();
    let cwd = cwd.map(target::validate_remote_cwd).transpose()?;

    let cached = shared.session.get(host_id);
    let (shell, remote_home, known_agent_version) = match (cached.login_shell, cached.home) {
        (Some(shell), Some(home)) => (shell, Some(home), cached.agent_version),
        _ => {
            let facts = crate::modules::ssh::session::probe_remote_facts(&host)
                .map_err(|e| target::connect_error_message(&alias, &e))?;
            let login_shell = if facts.login_shell.is_empty() {
                "/bin/sh".to_string()
            } else {
                facts.login_shell.clone()
            };
            shared.session.update(host_id, |f| {
                f.home = Some(facts.home.clone());
                f.login_shell = Some(login_shell.clone());
                f.agent_version = if facts.agent_version.is_empty() {
                    None
                } else {
                    Some(facts.agent_version.clone())
                };
                f.agent_verified =
                    terax_control_protocol::remote_agent_matches(&facts.agent_version);
            });
            (
                login_shell,
                Some(facts.home),
                Some(facts.agent_version),
            )
        }
    };

    let mut argv = vec![command.to_string()];
    argv.extend(args.iter().cloned());
    let sorted = target::sorted_env(env);

    let ssh_mcp = control.mcp_endpoint().and_then(|(addr, token, _)| {
        let port = match target::parse_control_port(&addr) {
            Ok(port) => port,
            Err(err) => {
                log::warn!("acp ssh mcp skipped for {alias}: {err}");
                return None;
            }
        };
        let remote_bin = match crate::modules::ssh::commands::ensure_remote_agent_with(
            &host,
            Some(&shared.session),
            known_agent_version.as_deref(),
        ) {
            Ok(path) => path,
            Err(err) => {
                log::warn!("acp ssh mcp skipped for {alias}: could not ensure remote agent: {err}");
                return None;
            }
        };
        let remote_socket = match target::generate_remote_control_socket() {
            Ok(sock) => sock,
            Err(err) => {
                log::warn!("acp ssh mcp skipped for {alias}: {err}");
                return None;
            }
        };
        let spec = target::build_ssh_mcp_spec(
            &remote_bin,
            remote_home.as_deref(),
            &remote_socket,
            token.token(),
        )?;
        Some((remote_socket, port, SessionMcp { spec, _token: token }))
    });

    let (ssh_args, mcp) = match ssh_mcp {
        Some((remote_socket, port, spec)) => {
            let remote_cmd = target::remote_command_with_socket_cleanup(
                &shell,
                cwd.as_deref(),
                &sorted,
                &argv,
                Some(&remote_socket),
            )?;
            let ssh_args = crate::modules::ssh::session::rpc_args_with_reverse_forward(
                &host,
                &remote_socket,
                port,
                &remote_cmd,
            );
            (ssh_args, Some(spec))
        }
        None => {
            let remote_cmd = target::remote_command(&shell, cwd.as_deref(), &sorted, &argv)?;
            (
                crate::modules::ssh::session::rpc_args(&host, &remote_cmd),
                None,
            )
        }
    };

    Ok(Resolved {
        program: OsString::from(crate::modules::ssh::ssh_binary()),
        args: ssh_args,
        env: Vec::new(),
        cwd: None,
        location: Location::Ssh { alias },
        mcp,
    })
}

#[cfg(windows)]
fn resolve_wsl(
    control: &ControlState,
    distro: &str,
    command: &str,
    args: &[String],
    env: &HashMap<String, String>,
    cwd: Option<&str>,
) -> Result<Resolved, String> {
    crate::modules::workspace::validate_wsl_distro_name(distro)?;
    let cwd = cwd.map(str::trim).filter(|c| !c.is_empty());
    if cwd.is_some_and(|c| c.chars().any(|ch| ch.is_control())) {
        return Err("acp: the working directory contains control characters".into());
    }
    let shell = crate::modules::workspace::wsl_login_shell(distro.to_string())?;
    let mut argv = vec![command.to_string()];
    argv.extend(args.iter().cloned());
    let wsl_args = target::wsl_args(distro, cwd, &shell, &target::sorted_env(env), &argv)?;
    Ok(Resolved {
        program: OsString::from("wsl.exe"),
        args: wsl_args,
        env: Vec::new(),
        cwd: None,
        location: Location::Wsl {
            distro: distro.to_string(),
        },
        mcp: wsl_mcp_spec(control),
    })
}

#[cfg(not(windows))]
fn resolve_wsl(
    _control: &ControlState,
    _distro: &str,
    _command: &str,
    _args: &[String],
    _env: &HashMap<String, String>,
    _cwd: Option<&str>,
) -> Result<Resolved, String> {
    Err("acp: WSL workspaces exist only on Windows".into())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn acp_spawn(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: tauri::State<'_, AcpState>,
    command: String,
    args: Vec<String>,
    env: Option<HashMap<String, String>>,
    cwd: Option<String>,
    workspace: Option<WorkspaceEnv>,
    on_data: Channel<Response>,
    on_exit: Channel<AcpExit>,
) -> Result<u32, String> {
    let env = env.unwrap_or_default();
    target::validate_spec(&command, &args, &env)?;
    let label = window.label().to_string();
    if state.count_for(&label) >= MAX_SESSIONS_PER_WINDOW {
        return Err(format!(
            "acp: too many running agents (max {MAX_SESSIONS_PER_WINDOW}); close a chat first"
        ));
    }
    let workspace = WorkspaceEnv::from_option(workspace);
    let id = state.next_id.fetch_add(1, Ordering::Relaxed);
    let command_label = command.trim().to_string();

    let session = tauri::async_runtime::spawn_blocking(move || {
        let registry = app.state::<WorkspaceRegistry>();
        let ssh = app.state::<SshShared>();
        let control = app.state::<ControlState>();
        let resolved = match &workspace {
            WorkspaceEnv::Local => {
                resolve_local(&registry, &control, command.trim(), args, &env, cwd.as_deref())?
            }
            WorkspaceEnv::Ssh { host_id } => resolve_ssh(
                &ssh,
                &control,
                host_id,
                command.trim(),
                &args,
                &env,
                cwd.as_deref(),
            )?,
            WorkspaceEnv::Wsl { distro } => {
                resolve_wsl(&control, distro, command.trim(), &args, &env, cwd.as_deref())?
            }
        };
        let log_line = format!(
            "location={} cmd={} cwd={:?}",
            resolved.location.describe(),
            command.trim(),
            cwd
        );
        let plan = LaunchPlan {
            program: &resolved.program,
            args: &resolved.args,
            env: &resolved.env,
            cwd: resolved.cwd.as_deref(),
            location: resolved.location,
            command_label,
            mcp: resolved.mcp,
        };
        let session = session::spawn(id, app, label, plan, on_data, on_exit)?;
        log::info!("acp spawned id={id} {log_line}");
        Ok::<_, String>(session)
    })
    .await
    .map_err(|e| e.to_string())??;

    state.sessions.write().unwrap().insert(id, session);
    Ok(id)
}

#[tauri::command]
pub async fn acp_write(
    window: WebviewWindow,
    state: tauri::State<'_, AcpState>,
    request: Request<'_>,
) -> Result<(), String> {
    let id: u32 = request
        .headers()
        .get("x-terax-acp-id")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .ok_or("acp_write: missing or invalid session id")?;
    let session = state.get_owned(id, window.label())?;
    let bytes = bytes_of(request.body(), MAX_WRITE_BYTES, JSON_FALLBACK_MAX_BYTES)?.into_owned();
    tauri::async_runtime::spawn_blocking(move || session.write(&bytes))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn acp_kill(
    window: WebviewWindow,
    state: tauri::State<'_, AcpState>,
    id: u32,
) -> Result<(), String> {
    let session = state.get_owned(id, window.label())?;
    state.take(id);
    session.kill();
    log::info!("acp killed id={id}");
    Ok(())
}

/// Returns the stdio MCP server spec for the Terax control bridge so the
/// frontend can attach it to `session/new` `mcpServers`.
/// For SSH sessions, pass `session_id` from `acp_spawn` so the returned
/// `--socket` path matches the reverse forward established on that ssh process.
#[tauri::command]
pub fn acp_terax_mcp_spec(
    window: WebviewWindow,
    acp_state: tauri::State<'_, AcpState>,
    control: tauri::State<'_, ControlState>,
    workspace: Option<WorkspaceEnv>,
    session_id: Option<u32>,
) -> Result<Option<AcpMcpServerSpec>, String> {
    // Credentials are minted per spawned session only; a free-standing spec
    // would hold a token nothing ever revokes.
    let _ = (control, workspace);
    let Some(id) = session_id else {
        return Ok(None);
    };
    let session = acp_state.get_owned(id, window.label())?;
    Ok(session.mcp_spec())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_resolution_rejects_unknown_binaries_before_spawning() {
        let registry = WorkspaceRegistry::default();
        let control = ControlState::default();
        let err = resolve_local(
            &registry,
            &control,
            "terax-definitely-not-a-real-binary",
            vec![],
            &HashMap::new(),
            None,
        )
        .err()
        .expect("must fail");
        assert!(err.contains("command not found"));
    }

    #[test]
    fn state_starts_empty_and_resets_cleanly() {
        let state = AcpState::default();
        assert_eq!(state.count_for("main"), 0);
        state.reset_window("main");
        state.kill_all();
        assert!(state.get_owned(1, "main").is_err());
    }
}
