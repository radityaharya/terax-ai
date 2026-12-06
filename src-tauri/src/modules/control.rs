use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{self, SyncSender};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, SystemTime};

use serde_json::{json, Value};
use tauri::{Emitter, Manager};
use terax_control_protocol::{
    ControlDescriptor, ControlRequest, ControlResponse, FrontendRequest, FrontendResponse,
    OpenParams, TerminalKeyParams, TerminalListParams, TerminalOpenParams, TerminalReadParams,
    TerminalRunParams, TerminalWaitParams, TerminalWriteParams, DEFAULT_TERMINAL_RUN_TIMEOUT_MS,
    DEFAULT_TERMINAL_WAIT_TIMEOUT_MS, MAX_MESSAGE_BYTES, MAX_TERMINAL_COMMAND_BYTES,
    MAX_TERMINAL_CWD_BYTES, MAX_TERMINAL_HOST_BYTES, MAX_TERMINAL_KEYS, MAX_TERMINAL_KEY_BYTES,
    MAX_TERMINAL_PATTERN_BYTES, MAX_TERMINAL_READ_LINES, MAX_TERMINAL_TIMEOUT_MS,
    MAX_TERMINAL_TITLE_BYTES, MAX_TERMINAL_WRITE_BYTES, METHODS, METHOD_CAPABILITIES,
    METHOD_IDENTIFY, METHOD_OPEN, METHOD_PING, METHOD_TERMINAL_KEY, METHOD_TERMINAL_LIST,
    METHOD_TERMINAL_OPEN, METHOD_TERMINAL_READ, METHOD_TERMINAL_RUN, METHOD_TERMINAL_WAIT,
    METHOD_TERMINAL_WRITE, PROTOCOL_VERSION, SERVER_RESPONSE_ID,
};

use crate::modules::{fs, workspace};

const CONTROL_EVENT: &str = "terax:control-request";
const FRONTEND_TIMEOUT: Duration = Duration::from_secs(5);
const IO_TIMEOUT: Duration = Duration::from_secs(7);
const MAX_PENDING_REQUESTS: usize = 32;
const MAX_CONNECTIONS: usize = 32;
const LISTENER_STACK_BYTES: usize = 256 * 1024;
const REQUEST_STACK_BYTES: usize = 512 * 1024;
const STALE_LAUNCHER_MAX_AGE: Duration = Duration::from_secs(7 * 24 * 60 * 60);

#[derive(Clone)]
struct RuntimeInfo {
    address: String,
    token: String,
    descriptor_path: PathBuf,
    cli_path: Option<PathBuf>,
    launcher_dir: Option<PathBuf>,
}

struct ControlCore {
    runtime: OnceLock<RuntimeInfo>,
    frontend_ready: AtomicBool,
    shutting_down: AtomicBool,
    active_connections: AtomicUsize,
    pending: Mutex<HashMap<String, SyncSender<FrontendResponse>>>,
    /// Per-agent-session tokens: terminal methods only, revoked when the session ends.
    scoped_tokens: Mutex<Vec<String>>,
}

/// Revokes its scoped control token on drop (owned by the agent session it was minted for).
pub struct ScopedControlToken {
    core: std::sync::Weak<ControlCore>,
    token: String,
}

impl ScopedControlToken {
    pub fn token(&self) -> &str {
        &self.token
    }
}

impl Drop for ScopedControlToken {
    fn drop(&mut self) {
        if let Some(core) = self.core.upgrade() {
            core.scoped_tokens
                .lock()
                .expect("scoped tokens poisoned")
                .retain(|t| t != &self.token);
        }
    }
}

/// Methods a scoped agent token may call. Everything else (open, identify) needs the main token.
fn scoped_method_allowed(method: &str) -> bool {
    method == METHOD_PING || method.starts_with("terminal_")
}

enum TokenScope {
    Full,
    Agent,
}

fn token_scope(main: &str, scoped: &[String], presented: &str) -> Option<TokenScope> {
    if constant_time_eq(presented.as_bytes(), main.as_bytes()) {
        return Some(TokenScope::Full);
    }
    scoped
        .iter()
        .any(|t| constant_time_eq(presented.as_bytes(), t.as_bytes()))
        .then_some(TokenScope::Agent)
}

#[derive(Clone)]
pub struct ControlState(Arc<ControlCore>);

impl Default for ControlState {
    fn default() -> Self {
        Self(Arc::new(ControlCore {
            runtime: OnceLock::new(),
            frontend_ready: AtomicBool::new(false),
            shutting_down: AtomicBool::new(false),
            active_connections: AtomicUsize::new(0),
            pending: Mutex::new(HashMap::new()),
            scoped_tokens: Mutex::new(Vec::new()),
        }))
    }
}

#[derive(Clone)]
pub struct ShellControlEnv {
    pub address: String,
    pub token: String,
    pub pane_id: u32,
    pub cli_path: Option<String>,
    pub cli_bin_dir: Option<PathBuf>,
}

impl ControlState {
    pub fn shell_env(&self, pane_id: u32) -> Option<ShellControlEnv> {
        if self.0.shutting_down.load(Ordering::Acquire) {
            return None;
        }
        let runtime = self.0.runtime.get()?;
        if self.0.shutting_down.load(Ordering::Acquire) {
            return None;
        }
        Some(ShellControlEnv {
            address: runtime.address.clone(),
            token: runtime.token.clone(),
            pane_id,
            cli_path: runtime.cli_path.as_ref().map(fs::to_canon),
            cli_bin_dir: runtime.launcher_dir.clone(),
        })
    }

    pub fn shutdown(&self) {
        self.0.shutting_down.store(true, Ordering::Release);
        self.0.frontend_ready.store(false, Ordering::Release);
        if let Some(runtime) = self.0.runtime.get() {
            remove_own_descriptor(&runtime.descriptor_path, &runtime.token);
            if let Some(dir) = &runtime.launcher_dir {
                remove_launcher_dir(dir);
            }
        }
    }

    fn release_connection(&self) {
        self.0.active_connections.fetch_sub(1, Ordering::AcqRel);
    }

    /// Endpoint for one agent session: a fresh token limited to terminal methods,
    /// revoked when the returned guard drops. Agents never see the main token.
    pub fn mcp_endpoint(&self) -> Option<(String, ScopedControlToken, Option<PathBuf>)> {
        if self.0.shutting_down.load(Ordering::Acquire) {
            return None;
        }
        let runtime = self.0.runtime.get()?;
        let token = generate_token().ok()?;
        self.0
            .scoped_tokens
            .lock()
            .expect("scoped tokens poisoned")
            .push(token.clone());
        Some((
            runtime.address.clone(),
            ScopedControlToken {
                core: Arc::downgrade(&self.0),
                token,
            },
            runtime.cli_path.clone(),
        ))
    }
}

pub fn start(app: tauri::AppHandle, state: ControlState) -> Result<(), String> {
    if state.0.runtime.get().is_some() {
        return Err("control server already initialized".to_string());
    }
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|error| format!("bind local control socket: {error}"))?;
    let address = listener
        .local_addr()
        .map_err(|error| format!("read local control address: {error}"))?
        .to_string();
    let token = generate_token()?;
    let descriptor_path = descriptor_path()?;
    sweep_stale_launcher_dirs(&descriptor_path);
    let cli_path = find_bundled_cli();
    let launcher_dir = cli_path.as_deref().and_then(|cli_path| {
        match prepare_cli_launcher(&descriptor_path, cli_path) {
            Ok(dir) => Some(dir),
            Err(error) => {
                log::warn!("could not prepare terax CLI launcher: {error}");
                None
            }
        }
    });

    let descriptor = ControlDescriptor {
        protocol: PROTOCOL_VERSION,
        address: address.clone(),
        token: token.clone(),
        pid: std::process::id(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
    };
    if let Err(error) = write_descriptor(&descriptor_path, &descriptor) {
        if let Some(dir) = &launcher_dir {
            remove_launcher_dir(dir);
        }
        return Err(error);
    }

    if let Err(runtime) = state.0.runtime.set(RuntimeInfo {
        address,
        token,
        descriptor_path,
        cli_path: cli_path.clone(),
        launcher_dir,
    }) {
        remove_own_descriptor(&runtime.descriptor_path, &runtime.token);
        if let Some(dir) = &runtime.launcher_dir {
            remove_launcher_dir(dir);
        }
        return Err("control server already initialized".to_string());
    }

    if cli_path.is_none() {
        log::warn!("bundled terax-cli executable not found; shell alias disabled");
    }

    let listener_state = state.clone();
    if let Err(error) = thread::Builder::new()
        .name("terax-control-listener".into())
        .stack_size(LISTENER_STACK_BYTES)
        .spawn(move || accept_loop(listener, app, listener_state))
    {
        state.shutdown();
        return Err(format!("spawn control listener: {error}"));
    }
    Ok(())
}

fn accept_loop(listener: TcpListener, app: tauri::AppHandle, state: ControlState) {
    for incoming in listener.incoming() {
        if state.0.shutting_down.load(Ordering::Acquire) {
            break;
        }
        let stream = match incoming {
            Ok(stream) => stream,
            Err(error) => {
                if !state.0.shutting_down.load(Ordering::Acquire) {
                    log::warn!("control socket accept failed: {error}");
                }
                continue;
            }
        };

        if state.0.active_connections.fetch_add(1, Ordering::AcqRel) >= MAX_CONNECTIONS {
            state.release_connection();
            let mut stream = stream;
            let response = ControlResponse::failure(
                SERVER_RESPONSE_ID,
                "server_busy",
                "too many concurrent control requests",
            );
            let _ = write_response(&mut stream, &response);
            continue;
        }

        let app = app.clone();
        let request_state = state.clone();
        if let Err(error) = thread::Builder::new()
            .name("terax-control-request".into())
            .stack_size(REQUEST_STACK_BYTES)
            .spawn(move || {
                let _guard = ConnectionGuard(request_state.clone());
                handle_connection(stream, &app, &request_state);
            })
        {
            state.release_connection();
            log::warn!("could not spawn control request thread: {error}");
        }
    }
}

struct ConnectionGuard(ControlState);

impl Drop for ConnectionGuard {
    fn drop(&mut self) {
        self.0.release_connection();
    }
}

fn handle_connection(mut stream: TcpStream, app: &tauri::AppHandle, state: &ControlState) {
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));

    let request = match read_request(&mut BufReader::new(&mut stream)) {
        Ok(request) => request,
        Err(error) => {
            let _ = write_response(
                &mut stream,
                &ControlResponse::failure(error.response_id, error.code, error.message),
            );
            return;
        }
    };
    let response = route_request(request, app, state);
    let _ = write_response(&mut stream, &response);
}

struct ReadRequestError {
    response_id: String,
    code: &'static str,
    message: String,
}

fn read_request(reader: &mut impl BufRead) -> Result<ControlRequest, ReadRequestError> {
    let mut bytes = Vec::new();
    reader
        .by_ref()
        .take((MAX_MESSAGE_BYTES + 1) as u64)
        .read_until(b'\n', &mut bytes)
        .map_err(|error| ReadRequestError {
            response_id: SERVER_RESPONSE_ID.to_string(),
            code: "io_error",
            message: format!("read request: {error}"),
        })?;
    if bytes.len() > MAX_MESSAGE_BYTES {
        return Err(ReadRequestError {
            response_id: SERVER_RESPONSE_ID.to_string(),
            code: "message_too_large",
            message: format!("request exceeds {MAX_MESSAGE_BYTES} bytes"),
        });
    }
    if bytes.last() != Some(&b'\n') {
        return Err(ReadRequestError {
            response_id: SERVER_RESPONSE_ID.to_string(),
            code: "invalid_request",
            message: "request must end with a newline".to_string(),
        });
    }
    let value: Value = serde_json::from_slice(&bytes).map_err(|error| ReadRequestError {
        response_id: SERVER_RESPONSE_ID.to_string(),
        code: "invalid_json",
        message: format!("invalid request JSON: {error}"),
    })?;
    let response_id = value
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| valid_request_id(id))
        .unwrap_or(SERVER_RESPONSE_ID)
        .to_string();
    serde_json::from_value(value).map_err(|error| ReadRequestError {
        response_id,
        code: "invalid_json",
        message: format!("invalid request JSON: {error}"),
    })
}

fn route_request(
    request: ControlRequest,
    app: &tauri::AppHandle,
    state: &ControlState,
) -> ControlResponse {
    if !valid_request_id(&request.id) {
        return ControlResponse::failure(
            SERVER_RESPONSE_ID,
            "invalid_request",
            "request id must be 1-128 safe ASCII characters",
        );
    }
    if request.protocol != PROTOCOL_VERSION {
        return ControlResponse::failure(
            request.id,
            "unsupported_protocol",
            format!(
                "protocol {} is unsupported; expected {PROTOCOL_VERSION}",
                request.protocol
            ),
        );
    }
    let Some(runtime) = state.0.runtime.get() else {
        return ControlResponse::failure(
            request.id,
            "server_unavailable",
            "control server is not initialized",
        );
    };
    let scope = {
        let scoped = state.0.scoped_tokens.lock().expect("scoped tokens poisoned");
        token_scope(&runtime.token, &scoped, &request.token)
    };
    match scope {
        None => {
            return ControlResponse::failure(request.id, "unauthorized", "invalid control token")
        }
        Some(TokenScope::Agent) if !scoped_method_allowed(&request.method) => {
            return ControlResponse::failure(
                request.id,
                "forbidden",
                "agent session tokens may only use terminal methods",
            )
        }
        Some(_) => {}
    }

    match request.method.as_str() {
        METHOD_PING => ControlResponse::success(
            request.id,
            json!({
                "pong": true,
                "app_version": env!("CARGO_PKG_VERSION"),
                "protocol": PROTOCOL_VERSION,
            }),
        ),
        METHOD_CAPABILITIES => ControlResponse::success(
            request.id,
            json!({
                "app_version": env!("CARGO_PKG_VERSION"),
                "protocol": PROTOCOL_VERSION,
                "methods": METHODS,
            }),
        ),
        METHOD_IDENTIFY => forward_to_frontend(request, app, state),
        METHOD_OPEN => {
            let params: OpenParams = match serde_json::from_value(request.params.clone()) {
                Ok(params) => params,
                Err(error) => {
                    return ControlResponse::failure(
                        request.id,
                        "invalid_params",
                        format!("invalid open parameters: {error}"),
                    );
                }
            };
            match validate_open_params(params, app) {
                Ok(params) => forward_validated_params(request, params, app, state, FRONTEND_TIMEOUT),
                Err((code, message)) => ControlResponse::failure(request.id, code, message),
            }
        }
        METHOD_TERMINAL_LIST => {
            let raw = if request.params.is_null() {
                json!({})
            } else {
                request.params.clone()
            };
            let params: TerminalListParams = match serde_json::from_value(raw) {
                Ok(params) => params,
                Err(error) => {
                    return ControlResponse::failure(
                        request.id,
                        "invalid_params",
                        format!("invalid terminal_list parameters: {error}"),
                    );
                }
            };
            forward_validated_params(request, params, app, state, FRONTEND_TIMEOUT)
        }
        METHOD_TERMINAL_READ => {
            let params: TerminalReadParams = match serde_json::from_value(request.params.clone()) {
                Ok(params) => params,
                Err(error) => {
                    return ControlResponse::failure(
                        request.id,
                        "invalid_params",
                        format!("invalid terminal_read parameters: {error}"),
                    );
                }
            };
            match validate_terminal_read_params(params) {
                Ok(params) => forward_validated_params(request, params, app, state, FRONTEND_TIMEOUT),
                Err((code, message)) => ControlResponse::failure(request.id, code, message),
            }
        }
        METHOD_TERMINAL_WRITE => {
            let params: TerminalWriteParams = match serde_json::from_value(request.params.clone()) {
                Ok(params) => params,
                Err(error) => {
                    return ControlResponse::failure(
                        request.id,
                        "invalid_params",
                        format!("invalid terminal_write parameters: {error}"),
                    );
                }
            };
            match validate_terminal_write_params(params) {
                Ok(params) => forward_validated_params(request, params, app, state, FRONTEND_TIMEOUT),
                Err((code, message)) => ControlResponse::failure(request.id, code, message),
            }
        }
        METHOD_TERMINAL_KEY => {
            let params: TerminalKeyParams = match serde_json::from_value(request.params.clone()) {
                Ok(params) => params,
                Err(error) => {
                    return ControlResponse::failure(
                        request.id,
                        "invalid_params",
                        format!("invalid terminal_key parameters: {error}"),
                    );
                }
            };
            match validate_terminal_key_params(params) {
                Ok(params) => forward_validated_params(request, params, app, state, FRONTEND_TIMEOUT),
                Err((code, message)) => ControlResponse::failure(request.id, code, message),
            }
        }
        METHOD_TERMINAL_RUN => {
            let params: TerminalRunParams = match serde_json::from_value(request.params.clone()) {
                Ok(params) => params,
                Err(error) => {
                    return ControlResponse::failure(
                        request.id,
                        "invalid_params",
                        format!("invalid terminal_run parameters: {error}"),
                    );
                }
            };
            match validate_terminal_run_params(params) {
                Ok((params, timeout)) => {
                    forward_validated_params(request, params, app, state, timeout)
                }
                Err((code, message)) => ControlResponse::failure(request.id, code, message),
            }
        }
        METHOD_TERMINAL_WAIT => {
            let params: TerminalWaitParams = match serde_json::from_value(request.params.clone()) {
                Ok(params) => params,
                Err(error) => {
                    return ControlResponse::failure(
                        request.id,
                        "invalid_params",
                        format!("invalid terminal_wait parameters: {error}"),
                    );
                }
            };
            match validate_terminal_wait_params(params) {
                Ok((params, timeout)) => {
                    forward_validated_params(request, params, app, state, timeout)
                }
                Err((code, message)) => ControlResponse::failure(request.id, code, message),
            }
        }
        METHOD_TERMINAL_OPEN => {
            let raw = if request.params.is_null() {
                json!({})
            } else {
                request.params.clone()
            };
            let params: TerminalOpenParams = match serde_json::from_value(raw) {
                Ok(params) => params,
                Err(error) => {
                    return ControlResponse::failure(
                        request.id,
                        "invalid_params",
                        format!("invalid terminal_open parameters: {error}"),
                    );
                }
            };
            match validate_terminal_open_params(params) {
                Ok(params) => forward_validated_params(request, params, app, state, FRONTEND_TIMEOUT),
                Err((code, message)) => ControlResponse::failure(request.id, code, message),
            }
        }
        _ => ControlResponse::failure(request.id, "unknown_method", "unknown control method"),
    }
}

fn forward_validated_params<T: serde::Serialize>(
    mut request: ControlRequest,
    params: T,
    app: &tauri::AppHandle,
    state: &ControlState,
    timeout: Duration,
) -> ControlResponse {
    match serde_json::to_value(params) {
        Ok(params) => {
            request.params = params;
            forward_to_frontend_with_timeout(request, app, state, timeout)
        }
        Err(error) => ControlResponse::failure(
            request.id,
            "internal_error",
            format!("serialize {} parameters: {error}", request.method),
        ),
    }
}

fn validate_terminal_id(id: u32) -> Result<(), (&'static str, String)> {
    if id == 0 {
        return Err((
            "invalid_params",
            "terminal_id must be a positive integer".to_string(),
        ));
    }
    Ok(())
}

fn validate_terminal_read_params(
    params: TerminalReadParams,
) -> Result<TerminalReadParams, (&'static str, String)> {
    validate_terminal_id(params.terminal_id)?;
    if let Some(lines) = params.lines {
        if lines == 0 || lines > MAX_TERMINAL_READ_LINES {
            return Err((
                "invalid_params",
                format!("lines must be between 1 and {MAX_TERMINAL_READ_LINES}"),
            ));
        }
    }
    Ok(params)
}

fn validate_terminal_write_params(
    params: TerminalWriteParams,
) -> Result<TerminalWriteParams, (&'static str, String)> {
    validate_terminal_id(params.terminal_id)?;
    if params.text.len() > MAX_TERMINAL_WRITE_BYTES {
        return Err((
            "invalid_params",
            format!("text exceeds {MAX_TERMINAL_WRITE_BYTES} bytes"),
        ));
    }
    Ok(params)
}

fn validate_terminal_key_params(
    params: TerminalKeyParams,
) -> Result<TerminalKeyParams, (&'static str, String)> {
    validate_terminal_id(params.terminal_id)?;
    if params.keys.is_empty() || params.keys.len() > MAX_TERMINAL_KEYS {
        return Err((
            "invalid_params",
            format!("keys must contain 1-{MAX_TERMINAL_KEYS} entries"),
        ));
    }
    for key in &params.keys {
        if key.trim().is_empty() || key.len() > MAX_TERMINAL_KEY_BYTES || key.contains('\0') {
            return Err((
                "invalid_params",
                format!("each key must contain 1-{MAX_TERMINAL_KEY_BYTES} non-NUL bytes"),
            ));
        }
    }
    Ok(params)
}

fn validate_terminal_run_params(
    params: TerminalRunParams,
) -> Result<(TerminalRunParams, Duration), (&'static str, String)> {
    if let Some(id) = params.terminal_id {
        validate_terminal_id(id)?;
    }
    if params.new == Some(true) && params.terminal_id.is_some() {
        return Err((
            "invalid_params",
            "cannot specify both terminal_id and new=true".to_string(),
        ));
    }
    if params.command.trim().is_empty()
        || params.command.len() > MAX_TERMINAL_COMMAND_BYTES
        || params.command.contains('\0')
    {
        return Err((
            "invalid_params",
            format!("command must contain 1-{MAX_TERMINAL_COMMAND_BYTES} non-NUL bytes"),
        ));
    }
    if let Some(timeout_ms) = params.timeout_ms {
        if timeout_ms == 0 || timeout_ms > MAX_TERMINAL_TIMEOUT_MS {
            return Err((
                "invalid_params",
                format!("timeout_ms must be between 1 and {MAX_TERMINAL_TIMEOUT_MS}"),
            ));
        }
    }
    if let Some(cwd) = &params.cwd {
        if cwd.is_empty() || cwd.len() > MAX_TERMINAL_CWD_BYTES || cwd.contains('\0') {
            return Err((
                "invalid_params",
                format!("cwd must contain 1-{MAX_TERMINAL_CWD_BYTES} non-NUL bytes"),
            ));
        }
    }
    let timeout = frontend_timeout_for(params.timeout_ms, DEFAULT_TERMINAL_RUN_TIMEOUT_MS);
    Ok((params, timeout))
}

fn validate_terminal_wait_params(
    params: TerminalWaitParams,
) -> Result<(TerminalWaitParams, Duration), (&'static str, String)> {
    validate_terminal_id(params.terminal_id)?;
    if params.pattern.is_none() && params.idle_ms.is_none() {
        return Err((
            "invalid_params",
            "terminal_wait requires pattern and/or idle_ms".to_string(),
        ));
    }
    if let Some(pattern) = &params.pattern {
        if pattern.is_empty() || pattern.len() > MAX_TERMINAL_PATTERN_BYTES || pattern.contains('\0')
        {
            return Err((
                "invalid_params",
                format!("pattern must contain 1-{MAX_TERMINAL_PATTERN_BYTES} non-NUL bytes"),
            ));
        }
    }
    if let Some(idle_ms) = params.idle_ms {
        if idle_ms > MAX_TERMINAL_TIMEOUT_MS {
            return Err((
                "invalid_params",
                format!("idle_ms must not exceed {MAX_TERMINAL_TIMEOUT_MS}"),
            ));
        }
    }
    if let Some(timeout_ms) = params.timeout_ms {
        if timeout_ms == 0 || timeout_ms > MAX_TERMINAL_TIMEOUT_MS {
            return Err((
                "invalid_params",
                format!("timeout_ms must be between 1 and {MAX_TERMINAL_TIMEOUT_MS}"),
            ));
        }
    }
    let timeout = frontend_timeout_for(params.timeout_ms, DEFAULT_TERMINAL_WAIT_TIMEOUT_MS);
    Ok((params, timeout))
}

fn validate_terminal_open_params(
    params: TerminalOpenParams,
) -> Result<TerminalOpenParams, (&'static str, String)> {
    if let Some(host) = &params.host {
        if host.trim().is_empty() || host.len() > MAX_TERMINAL_HOST_BYTES || host.contains('\0') {
            return Err((
                "invalid_params",
                format!("host must contain 1-{MAX_TERMINAL_HOST_BYTES} non-NUL bytes"),
            ));
        }
    }
    if let Some(cwd) = &params.cwd {
        if cwd.is_empty() || cwd.len() > MAX_TERMINAL_CWD_BYTES || cwd.contains('\0') {
            return Err((
                "invalid_params",
                format!("cwd must contain 1-{MAX_TERMINAL_CWD_BYTES} non-NUL bytes"),
            ));
        }
    }
    if let Some(title) = &params.title {
        if title.is_empty() || title.len() > MAX_TERMINAL_TITLE_BYTES || title.contains('\0') {
            return Err((
                "invalid_params",
                format!("title must contain 1-{MAX_TERMINAL_TITLE_BYTES} non-NUL bytes"),
            ));
        }
    }
    Ok(params)
}

fn frontend_timeout_for(requested_ms: Option<u64>, default_ms: u64) -> Duration {
    Duration::from_millis(requested_ms.unwrap_or(default_ms).min(MAX_TERMINAL_TIMEOUT_MS))
        + FRONTEND_TIMEOUT
}

fn validate_open_params(
    params: OpenParams,
    app: &tauri::AppHandle,
) -> Result<OpenParams, (&'static str, String)> {
    let (mut params, canonical) = normalize_open_target(params)?;
    let registry = app
        .try_state::<workspace::WorkspaceRegistry>()
        .ok_or_else(|| {
            (
                "internal_error",
                "workspace registry is unavailable".to_string(),
            )
        })?;
    require_authorized_open_target(&registry, &canonical)?;
    params.path = fs::to_canon(canonical);
    Ok(params)
}

fn require_authorized_open_target(
    registry: &workspace::WorkspaceRegistry,
    canonical: &Path,
) -> Result<(), (&'static str, String)> {
    if !registry.is_authorized(canonical) {
        return Err((
            "path_not_accessible",
            format!(
                "path is outside the authorized workspace: {}",
                canonical.display()
            ),
        ));
    }
    Ok(())
}

fn normalize_open_target(
    params: OpenParams,
) -> Result<(OpenParams, PathBuf), (&'static str, String)> {
    if params.path.is_empty() || params.path.len() > 16 * 1024 {
        return Err((
            "invalid_params",
            "path must contain 1-16384 bytes".to_string(),
        ));
    }
    if params.line == Some(0) || params.column == Some(0) {
        return Err((
            "invalid_params",
            "line and column are one-based and must be greater than zero".to_string(),
        ));
    }
    let canonical = std::fs::canonicalize(&params.path)
        .map_err(|error| ("path_not_found", format!("cannot open path: {error}")))?;
    let metadata = std::fs::metadata(&canonical)
        .map_err(|error| ("path_not_found", format!("cannot stat path: {error}")))?;
    if !metadata.is_file() {
        return Err((
            "not_a_file",
            format!("path is not a regular file: {}", canonical.display()),
        ));
    }
    Ok((params, canonical))
}

fn forward_to_frontend(
    request: ControlRequest,
    app: &tauri::AppHandle,
    state: &ControlState,
) -> ControlResponse {
    forward_to_frontend_with_timeout(request, app, state, FRONTEND_TIMEOUT)
}

fn forward_to_frontend_with_timeout(
    request: ControlRequest,
    app: &tauri::AppHandle,
    state: &ControlState,
    timeout: Duration,
) -> ControlResponse {
    if !state.0.frontend_ready.load(Ordering::Acquire) {
        return ControlResponse::failure(
            request.id,
            "frontend_not_ready",
            "Terax is still restoring its workspace; try again shortly",
        );
    }

    let id = request.id.clone();
    let (sender, receiver) = mpsc::sync_channel(1);
    {
        let mut pending = state.0.pending.lock().expect("control pending poisoned");
        if pending.len() >= MAX_PENDING_REQUESTS {
            return ControlResponse::failure(
                id,
                "server_busy",
                "too many pending frontend requests",
            );
        }
        if pending.contains_key(&id) {
            return ControlResponse::failure(id, "duplicate_id", "request id is already pending");
        }
        pending.insert(id.clone(), sender);
    }

    let frontend_request = FrontendRequest {
        id: id.clone(),
        method: request.method,
        params: request.params,
        caller: request.caller,
    };
    if let Err(error) = app.emit_to("main", CONTROL_EVENT, frontend_request) {
        state
            .0
            .pending
            .lock()
            .expect("control pending poisoned")
            .remove(&id);
        return ControlResponse::failure(
            id,
            "frontend_unavailable",
            format!("could not reach Terax UI: {error}"),
        );
    }

    match receiver.recv_timeout(timeout) {
        Ok(response) if response.ok => {
            ControlResponse::success(id, response.result.unwrap_or(Value::Null))
        }
        Ok(response) => {
            let error = response.error.unwrap_or_else(|| {
                terax_control_protocol::ControlError::new(
                    "frontend_error",
                    "frontend request failed",
                )
            });
            ControlResponse::failure(id, error.code, error.message)
        }
        Err(mpsc::RecvTimeoutError::Timeout) => {
            state
                .0
                .pending
                .lock()
                .expect("control pending poisoned")
                .remove(&id);
            ControlResponse::failure(id, "frontend_timeout", "Terax UI did not respond in time")
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => ControlResponse::failure(
            id,
            "frontend_unavailable",
            "Terax UI response channel closed",
        ),
    }
}

#[tauri::command]
pub fn control_frontend_ready(state: tauri::State<'_, ControlState>, ready: bool) {
    state.0.frontend_ready.store(ready, Ordering::Release);
}

#[tauri::command]
pub fn control_respond(
    state: tauri::State<'_, ControlState>,
    request_id: String,
    response: FrontendResponse,
) -> bool {
    let sender = state
        .0
        .pending
        .lock()
        .expect("control pending poisoned")
        .remove(&request_id);
    sender.is_some_and(|sender| sender.send(response).is_ok())
}

fn write_response(stream: &mut TcpStream, response: &ControlResponse) -> std::io::Result<()> {
    let mut bytes = serde_json::to_vec(response).map_err(std::io::Error::other)?;
    bytes.push(b'\n');
    stream.write_all(&bytes)
}

fn valid_request_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_.:".contains(&byte))
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    left.iter()
        .zip(right)
        .fold(0_u8, |diff, (a, b)| diff | (a ^ b))
        == 0
}

fn generate_token() -> Result<String, String> {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes).map_err(|error| format!("generate control token: {error}"))?;
    let mut token = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(token, "{byte:02x}");
    }
    Ok(token)
}

fn descriptor_path() -> Result<PathBuf, String> {
    let cache =
        dirs::cache_dir().ok_or_else(|| "could not resolve user cache directory".to_string())?;
    let dir = cache.join("terax");
    std::fs::create_dir_all(&dir)
        .map_err(|error| format!("create control directory {}: {error}", dir.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))
            .map_err(|error| format!("secure control directory {}: {error}", dir.display()))?;
    }
    Ok(dir.join("control.json"))
}

fn write_descriptor(path: &Path, descriptor: &ControlDescriptor) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "control descriptor path has no parent".to_string())?;
    let mut temp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| format!("create control descriptor: {error}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        temp.as_file()
            .set_permissions(std::fs::Permissions::from_mode(0o600))
            .map_err(|error| format!("secure control descriptor: {error}"))?;
    }
    serde_json::to_writer(&mut temp, descriptor)
        .map_err(|error| format!("serialize control descriptor: {error}"))?;
    temp.write_all(b"\n")
        .map_err(|error| format!("write control descriptor: {error}"))?;
    temp.as_file()
        .sync_all()
        .map_err(|error| format!("sync control descriptor: {error}"))?;
    temp.persist(path)
        .map_err(|error| format!("publish control descriptor: {}", error.error))?;
    Ok(())
}

fn remove_own_descriptor(path: &Path, token: &str) {
    let owned = std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<ControlDescriptor>(&bytes).ok())
        .is_some_and(|descriptor| constant_time_eq(descriptor.token.as_bytes(), token.as_bytes()));
    if owned {
        let _ = std::fs::remove_file(path);
    }
}

fn find_bundled_cli() -> Option<PathBuf> {
    let filename = if cfg!(windows) {
        "terax-cli.exe"
    } else {
        "terax-cli"
    };
    if let Some(path) = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|parent| parent.join(filename)))
        .filter(|path| is_cli_candidate(path))
    {
        return Some(path);
    }

    if cfg!(debug_assertions) {
        let binaries = Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries");
        let target = option_env!("TAURI_ENV_TARGET_TRIPLE")?;
        let candidate = binaries.join(format!(
            "terax-cli-{target}{}",
            std::env::consts::EXE_SUFFIX
        ));
        return is_cli_candidate(&candidate).then_some(candidate);
    }
    None
}

fn is_cli_candidate(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|metadata| metadata.is_file() && metadata.len() > 0)
}

fn sweep_stale_launcher_dirs(descriptor: &Path) {
    let Some(control_dir) = descriptor.parent() else {
        return;
    };
    let run_root = control_dir.join("run");
    let Ok(entries) = std::fs::read_dir(&run_root) else {
        return;
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            continue;
        }
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let modified = entry
            .metadata()
            .ok()
            .and_then(|metadata| metadata.modified().ok());
        if launcher_dir_is_stale(&name, modified, now, process_is_alive) {
            if let Err(error) = std::fs::remove_dir_all(entry.path()) {
                log::warn!(
                    "could not remove stale CLI launcher {}: {error}",
                    entry.path().display()
                );
            }
        }
    }
}

fn launcher_dir_is_stale(
    name: &str,
    modified: Option<SystemTime>,
    now: SystemTime,
    is_alive: impl Fn(u32) -> bool,
) -> bool {
    match name.parse::<u32>() {
        Ok(pid) => !is_alive(pid),
        Err(_) => modified
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age >= STALE_LAUNCHER_MAX_AGE),
    }
}

#[cfg(unix)]
fn process_is_alive(pid: u32) -> bool {
    let Ok(pid) = libc::pid_t::try_from(pid) else {
        return false;
    };
    if pid <= 0 {
        return false;
    }
    let result = unsafe { libc::kill(pid, 0) };
    result == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

#[cfg(windows)]
fn process_is_alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ACCESS_DENIED};
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

    if pid == 0 {
        return false;
    }
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if !handle.is_null() {
            CloseHandle(handle);
            true
        } else {
            GetLastError() == ERROR_ACCESS_DENIED
        }
    }
}

fn prepare_cli_launcher(descriptor: &Path, cli_path: &Path) -> Result<PathBuf, String> {
    let control_dir = descriptor
        .parent()
        .ok_or_else(|| "control descriptor path has no parent".to_string())?;
    let run_dir = control_dir.join("run").join(std::process::id().to_string());
    let bin_dir = run_dir.join("bin");
    std::fs::create_dir_all(&bin_dir)
        .map_err(|error| format!("create CLI launcher directory: {error}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&run_dir, std::fs::Permissions::from_mode(0o700))
            .map_err(|error| format!("secure CLI run directory: {error}"))?;
        std::fs::set_permissions(&bin_dir, std::fs::Permissions::from_mode(0o700))
            .map_err(|error| format!("secure CLI bin directory: {error}"))?;
    }

    let launcher = bin_dir.join(if cfg!(windows) { "terax.exe" } else { "terax" });
    if std::fs::symlink_metadata(&launcher).is_ok() {
        std::fs::remove_file(&launcher)
            .map_err(|error| format!("replace stale CLI launcher: {error}"))?;
    }
    if std::fs::hard_link(cli_path, &launcher).is_err() {
        #[cfg(unix)]
        std::os::unix::fs::symlink(cli_path, &launcher)
            .map_err(|error| format!("link CLI launcher: {error}"))?;
        #[cfg(windows)]
        {
            std::fs::copy(cli_path, &launcher)
                .map_err(|error| format!("copy CLI launcher: {error}"))?;
        }
    }
    Ok(bin_dir)
}

fn remove_launcher_dir(bin_dir: &Path) {
    let launcher = bin_dir.join(if cfg!(windows) { "terax.exe" } else { "terax" });
    let _ = std::fs::remove_file(launcher);
    let _ = std::fs::remove_dir(bin_dir);
    if let Some(run_dir) = bin_dir.parent() {
        let _ = std::fs::remove_dir(run_dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scoped_tokens_are_terminal_only_and_revoked_on_drop() {
        let state = ControlState::default();
        let guard = ScopedControlToken {
            core: Arc::downgrade(&state.0),
            token: "scoped-abc".into(),
        };
        state.0.scoped_tokens.lock().unwrap().push(guard.token().to_string());
        let scoped = state.0.scoped_tokens.lock().unwrap().clone();

        assert!(matches!(token_scope("main", &scoped, "main"), Some(TokenScope::Full)));
        assert!(matches!(token_scope("main", &scoped, "scoped-abc"), Some(TokenScope::Agent)));
        assert!(token_scope("main", &scoped, "other").is_none());
        assert!(scoped_method_allowed("terminal_run"));
        assert!(scoped_method_allowed(METHOD_PING));
        assert!(!scoped_method_allowed(METHOD_OPEN));
        assert!(!scoped_method_allowed(METHOD_IDENTIFY));

        drop(guard);
        let scoped = state.0.scoped_tokens.lock().unwrap().clone();
        assert!(token_scope("main", &scoped, "scoped-abc").is_none());
    }
    use std::io::Cursor;

    fn open_params(path: String) -> OpenParams {
        OpenParams {
            path,
            line: None,
            column: None,
            focus: true,
        }
    }

    fn read_error(bytes: Vec<u8>) -> ReadRequestError {
        match read_request(&mut Cursor::new(bytes)) {
            Ok(_) => panic!("request was unexpectedly accepted"),
            Err(error) => error,
        }
    }

    #[test]
    fn request_ids_are_bounded_and_log_safe() {
        assert!(valid_request_id("1234-55_test.ok"));
        assert!(!valid_request_id(""));
        assert!(!valid_request_id("has a space"));
        assert!(!valid_request_id("line\nbreak"));
        assert!(!valid_request_id(&"x".repeat(129)));
    }

    #[test]
    fn token_comparison_checks_every_byte() {
        assert!(constant_time_eq(b"abcdef", b"abcdef"));
        assert!(!constant_time_eq(b"abcdef", b"abcdeg"));
        assert!(!constant_time_eq(b"short", b"longer"));
    }

    #[test]
    fn request_reader_enforces_framing_and_size_boundaries() {
        let mut exact = vec![b' '; MAX_MESSAGE_BYTES];
        exact[MAX_MESSAGE_BYTES - 1] = b'\n';
        let error = read_error(exact);
        assert_eq!(error.code, "invalid_json");

        let mut oversized = vec![b' '; MAX_MESSAGE_BYTES];
        oversized.push(b'\n');
        let error = read_error(oversized);
        assert_eq!(error.code, "message_too_large");

        let error = read_error(b"{}".to_vec());
        assert_eq!(error.code, "invalid_request");
    }

    #[test]
    fn request_reader_preserves_a_safe_id_for_shape_errors() {
        let bytes = br#"{"id":"shape-test","protocol":"bad"}
"#;
        let error = read_error(bytes.to_vec());
        assert_eq!(error.code, "invalid_json");
        assert_eq!(error.response_id, "shape-test");
    }

    #[test]
    fn open_target_validation_rejects_invalid_bounds_and_directories() {
        let error = normalize_open_target(open_params(String::new())).expect_err("reject empty");
        assert_eq!(error.0, "invalid_params");

        let error = normalize_open_target(open_params("x".repeat(16 * 1024 + 1)))
            .expect_err("reject oversized path");
        assert_eq!(error.0, "invalid_params");

        let mut params = open_params("unused".into());
        params.line = Some(0);
        let error = normalize_open_target(params).expect_err("reject zero line");
        assert_eq!(error.0, "invalid_params");

        let temp = tempfile::tempdir().expect("temp directory");
        let error = normalize_open_target(open_params(temp.path().to_string_lossy().into_owned()))
            .expect_err("reject directory");
        assert_eq!(error.0, "not_a_file");
    }

    #[test]
    fn open_authorization_is_read_only() {
        let authorized = tempfile::tempdir().expect("authorized directory");
        let outside = tempfile::tempdir().expect("outside directory");
        let outside_file = outside.path().join("outside.rs");
        std::fs::write(&outside_file, b"fn main() {}\n").expect("write outside file");
        let outside_file = std::fs::canonicalize(outside_file).expect("canonical outside file");
        let registry = workspace::WorkspaceRegistry::default();
        registry
            .authorize(authorized.path())
            .expect("authorize workspace");

        let error = require_authorized_open_target(&registry, &outside_file)
            .expect_err("reject outside file");

        assert_eq!(error.0, "path_not_accessible");
        assert!(!registry.is_authorized(&outside_file));
    }

    #[test]
    fn shutdown_stops_advertising_shell_credentials() {
        let state = ControlState::default();
        assert!(state
            .0
            .runtime
            .set(RuntimeInfo {
                address: "127.0.0.1:4312".into(),
                token: "a".repeat(64),
                descriptor_path: PathBuf::from("unused-control.json"),
                cli_path: None,
                launcher_dir: None,
            })
            .is_ok());
        assert!(state.shell_env(7).is_some());
        state.shutdown();
        assert!(state.shell_env(7).is_none());
    }

    #[test]
    fn launcher_cleanup_preserves_live_pids_and_expires_other_stale_entries() {
        let now = SystemTime::UNIX_EPOCH + STALE_LAUNCHER_MAX_AGE * 2;
        assert!(!launcher_dir_is_stale(
            "42",
            Some(SystemTime::UNIX_EPOCH),
            now,
            |pid| pid == 42
        ));
        assert!(launcher_dir_is_stale("43", Some(now), now, |_| false));
        assert!(launcher_dir_is_stale(
            "invalid",
            Some(SystemTime::UNIX_EPOCH),
            now,
            |_| true
        ));
        assert!(!launcher_dir_is_stale("invalid", Some(now), now, |_| true));
    }

    #[test]
    fn stale_pid_launcher_directories_are_removed() {
        let temp = tempfile::tempdir().expect("temp directory");
        let descriptor = temp.path().join("control.json");
        let stale = temp.path().join("run").join(u32::MAX.to_string());
        std::fs::create_dir_all(stale.join("bin")).expect("create stale launcher");

        sweep_stale_launcher_dirs(&descriptor);

        assert!(!stale.exists());
    }

    #[test]
    fn launcher_exposes_the_public_command() {
        let temp = tempfile::tempdir().expect("temp directory");
        let cli = temp.path().join(if cfg!(windows) {
            "terax-cli.exe"
        } else {
            "terax-cli"
        });
        std::fs::write(&cli, b"cli").expect("write fake CLI");
        let descriptor = temp.path().join("control.json");

        let bin_dir = prepare_cli_launcher(&descriptor, &cli).expect("prepare launcher");
        let launcher = bin_dir.join(if cfg!(windows) { "terax.exe" } else { "terax" });
        assert_eq!(std::fs::read(&launcher).expect("read launcher"), b"cli");

        remove_launcher_dir(&bin_dir);
        assert!(!launcher.exists());
    }

    #[test]
    fn descriptor_cleanup_preserves_a_newer_instance() {
        let temp = tempfile::tempdir().expect("temp directory");
        let path = temp.path().join("control.json");
        let descriptor = ControlDescriptor {
            protocol: PROTOCOL_VERSION,
            address: "127.0.0.1:4312".into(),
            token: "b".repeat(64),
            pid: 22,
            app_version: "test".into(),
        };
        write_descriptor(&path, &descriptor).expect("write descriptor");

        remove_own_descriptor(&path, &"a".repeat(64));
        assert!(path.exists());

        remove_own_descriptor(&path, &descriptor.token);
        assert!(!path.exists());
    }

    #[cfg(unix)]
    #[test]
    fn descriptor_is_private_to_the_current_user() {
        use std::os::unix::fs::PermissionsExt;

        let temp = tempfile::tempdir().expect("temp directory");
        let path = temp.path().join("control.json");
        let descriptor = ControlDescriptor {
            protocol: PROTOCOL_VERSION,
            address: "127.0.0.1:4312".into(),
            token: "a".repeat(64),
            pid: 11,
            app_version: "test".into(),
        };
        write_descriptor(&path, &descriptor).expect("write descriptor");

        let mode = std::fs::metadata(path)
            .expect("descriptor metadata")
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(mode, 0o600);
    }

    #[test]
    fn terminal_read_validation_enforces_id_and_line_cap() {
        let err = validate_terminal_read_params(TerminalReadParams {
            terminal_id: 0,
            mode: None,
            lines: None,
            since_offset: None,
        })
        .expect_err("reject zero terminal_id");
        assert_eq!(err.0, "invalid_params");

        let err = validate_terminal_read_params(TerminalReadParams {
            terminal_id: 2,
            mode: None,
            lines: Some(0),
            since_offset: None,
        })
        .expect_err("reject zero lines");
        assert_eq!(err.0, "invalid_params");

        let err = validate_terminal_read_params(TerminalReadParams {
            terminal_id: 2,
            mode: None,
            lines: Some(MAX_TERMINAL_READ_LINES + 1),
            since_offset: None,
        })
        .expect_err("reject lines above cap");
        assert_eq!(err.0, "invalid_params");

        assert!(validate_terminal_read_params(TerminalReadParams {
            terminal_id: 2,
            mode: None,
            lines: Some(MAX_TERMINAL_READ_LINES),
            since_offset: Some(0),
        })
        .is_ok());
    }

    #[test]
    fn terminal_write_and_key_validation_enforces_bounds() {
        let err = validate_terminal_write_params(TerminalWriteParams {
            terminal_id: 2,
            text: "a".repeat(MAX_TERMINAL_WRITE_BYTES + 1),
            submit: false,
        })
        .expect_err("reject oversized write");
        assert_eq!(err.0, "invalid_params");

        let err = validate_terminal_key_params(TerminalKeyParams {
            terminal_id: 2,
            keys: vec![],
        })
        .expect_err("reject empty keys");
        assert_eq!(err.0, "invalid_params");

        let err = validate_terminal_key_params(TerminalKeyParams {
            terminal_id: 2,
            keys: vec!["enter".into(); MAX_TERMINAL_KEYS + 1],
        })
        .expect_err("reject too many keys");
        assert_eq!(err.0, "invalid_params");

        let err = validate_terminal_key_params(TerminalKeyParams {
            terminal_id: 2,
            keys: vec!["x".repeat(MAX_TERMINAL_KEY_BYTES + 1)],
        })
        .expect_err("reject oversized key token");
        assert_eq!(err.0, "invalid_params");

        assert!(validate_terminal_key_params(TerminalKeyParams {
            terminal_id: 2,
            keys: vec!["ctrl+c".into(), "enter".into()],
        })
        .is_ok());
    }

    #[test]
    fn terminal_run_validation_enforces_limits_and_timeout_budget() {
        let err = validate_terminal_run_params(TerminalRunParams {
            terminal_id: Some(2),
            command: "echo hi".into(),
            timeout_ms: None,
            new: Some(true),
            cwd: None,
        })
        .expect_err("reject terminal_id + new");
        assert_eq!(err.0, "invalid_params");

        let err = validate_terminal_run_params(TerminalRunParams {
            terminal_id: None,
            command: "   ".into(),
            timeout_ms: None,
            new: None,
            cwd: None,
        })
        .expect_err("reject blank command");
        assert_eq!(err.0, "invalid_params");

        let err = validate_terminal_run_params(TerminalRunParams {
            terminal_id: Some(2),
            command: "echo hi".into(),
            timeout_ms: Some(MAX_TERMINAL_TIMEOUT_MS + 1),
            new: None,
            cwd: None,
        })
        .expect_err("reject timeout above cap");
        assert_eq!(err.0, "invalid_params");

        let (_, timeout) = validate_terminal_run_params(TerminalRunParams {
            terminal_id: Some(2),
            command: "echo hi".into(),
            timeout_ms: Some(12_000),
            new: None,
            cwd: None,
        })
        .expect("accept valid run");
        assert_eq!(timeout, Duration::from_secs(17));

        let (_, default_timeout) = validate_terminal_run_params(TerminalRunParams {
            terminal_id: None,
            command: "echo hi".into(),
            timeout_ms: None,
            new: None,
            cwd: None,
        })
        .expect("accept default timeout");
        assert_eq!(
            default_timeout,
            Duration::from_millis(DEFAULT_TERMINAL_RUN_TIMEOUT_MS) + FRONTEND_TIMEOUT
        );
    }

    #[test]
    fn terminal_wait_validation_enforces_pattern_length_and_timeout() {
        let err = validate_terminal_wait_params(TerminalWaitParams {
            terminal_id: 2,
            pattern: None,
            idle_ms: None,
            timeout_ms: None,
        })
        .expect_err("reject missing pattern and idle_ms");
        assert_eq!(err.0, "invalid_params");

        let err = validate_terminal_wait_params(TerminalWaitParams {
            terminal_id: 2,
            pattern: Some("a".repeat(MAX_TERMINAL_PATTERN_BYTES + 1)),
            idle_ms: None,
            timeout_ms: None,
        })
        .expect_err("reject oversized regex pattern");
        assert_eq!(err.0, "invalid_params");

        let err = validate_terminal_wait_params(TerminalWaitParams {
            terminal_id: 2,
            pattern: Some("ready".into()),
            idle_ms: None,
            timeout_ms: Some(0),
        })
        .expect_err("reject zero timeout");
        assert_eq!(err.0, "invalid_params");

        let (_, timeout) = validate_terminal_wait_params(TerminalWaitParams {
            terminal_id: 2,
            pattern: Some("a".repeat(MAX_TERMINAL_PATTERN_BYTES)),
            idle_ms: Some(500),
            timeout_ms: Some(10_000),
        })
        .expect("accept valid wait");
        assert_eq!(timeout, Duration::from_secs(15));
    }

    #[test]
    fn terminal_open_validation_rejects_empty_and_oversized_fields() {
        let err = validate_terminal_open_params(TerminalOpenParams {
            host: Some("  ".into()),
            cwd: None,
            title: None,
        })
        .expect_err("reject blank host");
        assert_eq!(err.0, "invalid_params");

        let err = validate_terminal_open_params(TerminalOpenParams {
            host: None,
            cwd: Some("x".repeat(MAX_TERMINAL_CWD_BYTES + 1)),
            title: None,
        })
        .expect_err("reject oversized cwd");
        assert_eq!(err.0, "invalid_params");

        let err = validate_terminal_open_params(TerminalOpenParams {
            host: None,
            cwd: None,
            title: Some("t".repeat(MAX_TERMINAL_TITLE_BYTES + 1)),
        })
        .expect_err("reject oversized title");
        assert_eq!(err.0, "invalid_params");

        assert!(validate_terminal_open_params(TerminalOpenParams::default()).is_ok());
    }
}
