use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use serde_json::{json, Value};
use terax_control_protocol::{
    ControlRequest, ControlResponse, REMOTE_METHODS, REMOTE_METHOD_FS_COPY,
    REMOTE_METHOD_FS_CREATE_DIR, REMOTE_METHOD_FS_CREATE_FILE, REMOTE_METHOD_FS_DELETE,
    REMOTE_METHOD_FS_DELETE_BATCH, REMOTE_METHOD_FS_GREP, REMOTE_METHOD_FS_MOVE,
    REMOTE_METHOD_FS_RENAME,
    REMOTE_METHOD_FS_READ_DIR, REMOTE_METHOD_FS_READ_FILE, REMOTE_METHOD_FS_READ_BYTES, REMOTE_METHOD_FS_SEARCH,
    REMOTE_METHOD_FS_STAT, REMOTE_METHOD_FS_WRITE_FILE, REMOTE_METHOD_FS_WRITE_FILES, REMOTE_METHOD_GIT_CHECKOUT_BRANCH,
    REMOTE_METHOD_GIT_COMMIT, REMOTE_METHOD_GIT_COMMIT_FILES, REMOTE_METHOD_GIT_COMMIT_FILE_DIFF,
    REMOTE_METHOD_GIT_DIFF, REMOTE_METHOD_GIT_DIFF_CONTENT, REMOTE_METHOD_GIT_DISCARD,
    REMOTE_METHOD_GIT_FETCH, REMOTE_METHOD_GIT_LIST_BRANCHES, REMOTE_METHOD_GIT_LOG,
    REMOTE_METHOD_GIT_PANEL_SNAPSHOT, REMOTE_METHOD_GIT_PULL_FF_ONLY, REMOTE_METHOD_GIT_PUSH,
    REMOTE_METHOD_GIT_REMOTE_URL, REMOTE_METHOD_GIT_RESOLVE_REPO, REMOTE_METHOD_GIT_SHOW_COMMIT,
    REMOTE_METHOD_GIT_STAGE, REMOTE_METHOD_GIT_STATUS, REMOTE_METHOD_GIT_UNSTAGE,
    REMOTE_METHOD_IROH_BOOTSTRAP,
    REMOTE_METHOD_SHELL_BG_KILL, REMOTE_METHOD_SHELL_BG_LOGS, REMOTE_METHOD_SHELL_BG_SPAWN,
    REMOTE_METHOD_SHELL_RUN, REMOTE_METHOD_SHELL_SESSION_CLOSE, REMOTE_METHOD_SHELL_SESSION_OPEN,
    REMOTE_METHOD_SHELL_SESSION_RUN, REMOTE_PROTOCOL_VERSION,
};
use terax_core::workspace::{WorkspaceEnv, WorkspaceRegistry};

mod auth;
mod docker;
mod iroh_fallback;
mod mcp;

/// One background-handle namespace: an isolated handle map plus its own
/// counter, so two follows in different lanes never share handle ids.
/// Lanes are append-only (created on first use, never removed).
struct LaneBg {
    map: Mutex<HashMap<u32, Arc<terax_core::shell::background::BackgroundProc>>>,
    next: AtomicU32,
}

impl Default for LaneBg {
    fn default() -> Self {
        Self {
            map: Mutex::new(HashMap::new()),
            next: AtomicU32::new(1),
        }
    }
}

impl LaneBg {
    fn spawn(&self, proc: Arc<terax_core::shell::background::BackgroundProc>) -> u32 {
        let handle = self.next.fetch_add(1, Ordering::Relaxed);
        self.map.lock().unwrap().insert(handle, proc);
        handle
    }

    fn get(&self, handle: u32) -> Option<Arc<terax_core::shell::background::BackgroundProc>> {
        self.map.lock().unwrap().get(&handle).cloned()
    }
}

pub(crate) struct Agent {
    registry: WorkspaceRegistry,
    root: PathBuf,
    sessions: Mutex<HashMap<u32, Arc<terax_core::shell::session::ShellSession>>>,
    /// v3 lane namespaces for shell bg procs. Lane 0 is the legacy default:
    /// pre-v3 clients that send no lane resolve here, preserving the old
    /// shared-map behavior exactly.
    bg_lanes: Mutex<HashMap<u8, LaneBg>>,
    next_session: AtomicU32,
    docker: docker::DockerShared,
}

impl Agent {}

/// Builds an `Agent` rooted at `root`, shared by both transports: the SSH
/// RPC pipe (`serve_root`, stdio) and the iroh fallback daemon
/// (`iroh_fallback::run_foreground`, one accept loop). Only the transport
/// differs; request routing (`Agent::route`) is identical either way.
pub(crate) fn build_agent(root: &str) -> Result<Arc<Agent>, String> {
    let registry = WorkspaceRegistry::default();
    let canonical = registry.authorize(root).map_err(|e| e.to_string())?;
    Ok(Arc::new(Agent {
        registry,
        root: canonical,
        sessions: Mutex::new(HashMap::new()),
        bg_lanes: Mutex::new(HashMap::new()),
        next_session: AtomicU32::new(1),
        docker: docker::DockerShared::default(),
    }))
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--version" || a == "-V") {
        // The `protocol=` token is load-bearing: the desktop compares it
        // before reusing an installed agent, so a contract change re-uploads
        // even when the crate version is unchanged. Keep this in lockstep
        // with `remote_protocol_tag()` — both derive from REMOTE_PROTOCOL_VERSION.
        println!(
            "terax-remote {} {}",
            env!("CARGO_PKG_VERSION"),
            terax_control_protocol::remote_protocol_tag()
        );
        return;
    }
    if args.get(1).map(String::as_str) == Some("mcp") {
        mcp::run_from_args(&args[2..]);
        return;
    }
    let mut root: Option<String> = None;
    let mut token: Option<String> = None;
    let mut iter = args.iter().skip(1).peekable();
    let mut serve = false;
    let mut iroh_serve = false;
    while let Some(a) = iter.next() {
        match a.as_str() {
            "serve" => serve = true,
            "iroh-serve" => iroh_serve = true,
            "--root" => root = iter.next().cloned(),
            "--token" => token = iter.next().cloned(),
            _ => {}
        }
    }
    if iroh_serve {
        let root = root.unwrap_or_else(|| {
            eprintln!("terax-remote iroh-serve requires --root");
            std::process::exit(2);
        });
        // `run_foreground` never returns (`process::exit`); unix-only, since
        // the daemonize step (setsid via pre_exec) is unix-only too.
        #[cfg(unix)]
        iroh_fallback::run_foreground(root);
        #[cfg(not(unix))]
        {
            eprintln!("iroh-serve is only supported on unix remote hosts");
            std::process::exit(2);
        }
    }
    if !serve {
        eprintln!("Usage: terax-remote serve --root <path> --token <hex>");
        eprintln!("       terax-remote iroh-serve --root <path>");
        eprintln!("       terax-remote mcp [--socket <path>] [--token <hex>]");
        eprintln!("Serves Terax remote requests on stdin/stdout (newline-delimited JSON),");
        eprintln!("acts as an MCP stdio server over a forwarded control UNIX socket,");
        eprintln!("or runs as a detached iroh P2P fallback daemon.");
        std::process::exit(2);
    }
    let root = root.unwrap_or_else(|| {
        eprintln!("terax-remote serve requires --root");
        std::process::exit(2);
    });
    let token = token.unwrap_or_else(|| {
        eprintln!("terax-remote serve requires --token");
        std::process::exit(2);
    });
    serve_root(root, token);
}

/// Caps concurrent request handlers so a burst cannot spawn unbounded
/// threads. The reader thread blocks here when full, which backpressures the
/// client over the SSH channel.
const MAX_INFLIGHT: usize = 32;

struct InflightGate {
    limit: usize,
    active: Mutex<usize>,
    cv: Condvar,
}

impl InflightGate {
    fn new(limit: usize) -> Self {
        Self {
            limit,
            active: Mutex::new(0),
            cv: Condvar::new(),
        }
    }

    fn enter(&self) {
        let mut active = self.active.lock().unwrap();
        while *active >= self.limit {
            active = self.cv.wait(active).unwrap();
        }
        *active += 1;
    }

    fn leave(&self) {
        let mut active = self.active.lock().unwrap();
        *active = active.saturating_sub(1);
        self.cv.notify_one();
    }
}

/// Writes one response line under a single lock so concurrent handlers never
/// interleave bytes. The whole line (payload + newline) is one write.
fn write_response(stdout: &Mutex<std::io::Stdout>, response: &ControlResponse) {
    let mut bytes = serde_json::to_vec(response).unwrap_or_else(|_| b"{}".to_vec());
    bytes.push(b'\n');
    if let Ok(mut out) = stdout.lock() {
        let _ = out.write_all(&bytes);
        let _ = out.flush();
    }
}

fn serve_root(root: String, token: String) {
    let agent = build_agent(&root).unwrap_or_else(|e| {
        eprintln!("cannot authorize root {root}: {e}");
        std::process::exit(2);
    });
    auth::expect_token(&token);
    let stdin = std::io::stdin();
    let mut reader = BufReader::new(stdin.lock());
    let stdout = Arc::new(Mutex::new(std::io::stdout()));
    let gate = Arc::new(InflightGate::new(MAX_INFLIGHT));
    let mut line = String::new();
    loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) => break,
            Ok(_) => {}
            Err(_) => break,
        }
        // Each request is served on its own thread so a long operation (a
        // poll sequence, `docker pull`, `shell_run`) does not block unrelated
        // requests on the same pipe. Responses may arrive out of order; the
        // client correlates them by request id. On stdin EOF the process
        // exits, which drops any in-flight work and matches the old
        // single-threaded shutdown behavior.
        let request_line = std::mem::take(&mut line);
        gate.enter();
        let agent = agent.clone();
        let stdout = stdout.clone();
        let gate = gate.clone();
        std::thread::spawn(move || {
            let response = agent.handle_line(&request_line);
            write_response(&stdout, &response);
            gate.leave();
        });
    }
}

fn local_env() -> WorkspaceEnv {
    WorkspaceEnv::Local
}

impl Agent {
    pub(crate) fn handle_line(&self, line: &str) -> ControlResponse {
        let request: ControlRequest = match serde_json::from_str(line) {
            Ok(r) => r,
            Err(e) => {
                return ControlResponse::failure(
                    terax_control_protocol::SERVER_RESPONSE_ID,
                    "invalid_json",
                    format!("invalid request JSON: {e}"),
                );
            }
        };
        if request.protocol != REMOTE_PROTOCOL_VERSION {
            return ControlResponse::failure(
                request.id,
                "unsupported_protocol",
                format!(
                    "protocol {} unsupported; expected {REMOTE_PROTOCOL_VERSION}",
                    request.protocol
                ),
            );
        }
        if !auth::check_token(&request.token) {
            return ControlResponse::failure(request.id, "unauthorized", "invalid token");
        }
        self.route(request)
    }

    fn route(&self, request: ControlRequest) -> ControlResponse {
        let params = request.params.clone();
        if request.method == REMOTE_METHOD_IROH_BOOTSTRAP {
            // `apiSecret`/`relayUrls` are optional and tri-state: absent
            // leaves the remote config untouched, present (even empty)
            // rewrites it. See `iroh_fallback::bootstrap`.
            let api_secret = params
                .get("apiSecret")
                .and_then(Value::as_str)
                .map(str::to_string);
            let relay_urls: Option<Vec<String>> = params
                .get("relayUrls")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect());
            return match iroh_fallback::bootstrap(
                &self.root,
                api_secret.as_deref(),
                relay_urls.as_deref(),
            ) {
                Ok(info) => ControlResponse::success(request.id, serde_json::json!(info)),
                Err(e) => ControlResponse::failure(request.id, "iroh_bootstrap_failed", e),
            };
        }
        // Docker routes live in docker.rs; thin dispatch only here.
        if request.method.starts_with("docker_") {
            let authorized = |p: &PathBuf| self.authorized(p);
            let id = request.id.clone();
            let lane = request.lane;
            if let Some(resp) = docker::handle_docker(&self.docker, &request.method, id, &params, authorized, lane) {
                return resp;
            }
            return ControlResponse::failure(request.id, "unknown_method", "unknown remote method");
        }
        let get = |k: &str| params.get(k).cloned().unwrap_or(Value::Null);
        let str_param = |k: &str| get(k).as_str().unwrap_or("").to_string();
        match request.method.as_str() {
            "ping" => ControlResponse::success(
                request.id,
                json!({ "pong": true, "app_version": env!("CARGO_PKG_VERSION"), "protocol": REMOTE_PROTOCOL_VERSION }),
            ),
            "capabilities" => ControlResponse::success(
                request.id,
                json!({
                    "app_version": env!("CARGO_PKG_VERSION"),
                    "protocol": REMOTE_PROTOCOL_VERSION,
                    "methods": REMOTE_METHODS,
                }),
            ),
            REMOTE_METHOD_FS_READ_DIR => {
                let root = PathBuf::from(str_param("path"));
                if !self.authorized(&root) {
                    return denied(request.id);
                }
                match terax_core::fs::read_dir_entries(&root, bool_param(&params, "showHidden"), bool_param(&params, "gitDecorations")) {
                    Ok(entries) => ControlResponse::success(request.id, json!(entries)),
                    Err(e) => ControlResponse::failure(request.id, "io_error", e),
                }
            }
            REMOTE_METHOD_FS_READ_FILE => {
                let path = PathBuf::from(str_param("path"));
                if !self.authorized(&path) {
                    return denied(request.id);
                }
                match terax_core::fs::file::read_file_sync(&path, bool_param(&params, "force")) {
                    Ok(res) => ControlResponse::success(request.id, json!(res)),
                    Err(e) => ControlResponse::failure(request.id, "io_error", e),
                }
            }
            REMOTE_METHOD_FS_READ_BYTES => {
                let path = PathBuf::from(str_param("path"));
                if !self.authorized(&path) {
                    return denied(request.id);
                }
                match terax_core::fs::file::read_bytes_sync(&path) {
                    Ok(res) => ControlResponse::success(request.id, json!(res)),
                    Err(e) => ControlResponse::failure(request.id, "io_error", e),
                }
            }
            REMOTE_METHOD_FS_WRITE_FILE => {
                let path = PathBuf::from(str_param("path"));
                if !self.authorized(&path) {
                    return denied(request.id);
                }
                let content = str_param("content");
                match terax_core::fs::file::write_file_sync(&path, content.as_bytes()) {
                    Ok(mtime) => ControlResponse::success(request.id, json!(mtime)),
                    Err(e) => ControlResponse::failure(request.id, "io_error", e),
                }
            }
            REMOTE_METHOD_FS_WRITE_FILES => {
                // Batch write. Every path is authorized individually before
                // any bytes land, and parent directories are created (the
                // single-file call requires them to exist, which is what
                // forced shell-integration install into a mkdir-per-write
                // dance of separate round trips).
                let files = params
                    .get("files")
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default();
                let mut planned: Vec<(PathBuf, String)> = Vec::with_capacity(files.len());
                for entry in &files {
                    let path = PathBuf::from(entry.get("path").and_then(Value::as_str).unwrap_or(""));
                    if path.as_os_str().is_empty() || !self.authorized(&path) {
                        return denied(request.id);
                    }
                    planned.push((
                        path,
                        entry
                            .get("content")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string(),
                    ));
                }
                for (path, content) in &planned {
                    if let Some(parent) = path.parent() {
                        if let Err(e) = std::fs::create_dir_all(parent) {
                            return ControlResponse::failure(request.id, "io_error", e.to_string());
                        }
                    }
                    if let Err(e) = terax_core::fs::file::write_file_sync(path, content.as_bytes()) {
                        return ControlResponse::failure(request.id, "io_error", e);
                    }
                }
                ControlResponse::success(request.id, json!({ "written": planned.len() }))
            }
            REMOTE_METHOD_FS_STAT => {
                let path = PathBuf::from(str_param("path"));
                if !self.authorized(&path) {
                    return denied(request.id);
                }
                match terax_core::fs::file::stat_sync(&path) {
                    Ok(stat) => ControlResponse::success(request.id, json!(stat)),
                    Err(e) => ControlResponse::failure(request.id, "io_error", e),
                }
            }
            REMOTE_METHOD_FS_CREATE_FILE | REMOTE_METHOD_FS_CREATE_DIR => {
                let path = PathBuf::from(str_param("path"));
                if !self.authorized(&path) {
                    return denied(request.id);
                }
                let out = if request.method == REMOTE_METHOD_FS_CREATE_FILE {
                    terax_core::fs::mutate::create_file(&path)
                } else {
                    terax_core::fs::mutate::create_dir(&path)
                };
                match out {
                    Ok(_) => ControlResponse::success(request.id, json!(null)),
                    Err(e) => ControlResponse::failure(request.id, "io_error", e),
                }
            }
            REMOTE_METHOD_FS_RENAME => {
                let from = PathBuf::from(str_param("from"));
                let to = PathBuf::from(str_param("to"));
                if !self.authorized(&from) || !self.authorized(&to) {
                    return denied(request.id);
                }
                match terax_core::fs::mutate::rename_path(&from, &to) {
                    Ok(_) => ControlResponse::success(request.id, json!(null)),
                    Err(e) => ControlResponse::failure(request.id, "io_error", e),
                }
            }
            REMOTE_METHOD_FS_DELETE => {
                let path = PathBuf::from(str_param("path"));
                if !self.authorized(&path) {
                    return denied(request.id);
                }
                match terax_core::fs::mutate::delete_path(&path) {
                    Ok(_) => ControlResponse::success(request.id, json!(null)),
                    Err(e) => ControlResponse::failure(request.id, "io_error", e),
                }
            }
            REMOTE_METHOD_FS_DELETE_BATCH => {
                let root = PathBuf::from(str_param("root"));
                if !self.authorized(&root) {
                    return denied(request.id);
                }
                let paths: Vec<String> = params
                    .get("paths")
                    .and_then(|v| v.as_array())
                    .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
                    .unwrap_or_default();
                let resolved: Vec<(String, PathBuf)> = paths
                    .into_iter()
                    .map(|p| {
                        let r = PathBuf::from(&p);
                        (p, r)
                    })
                    .collect();
                if resolved.iter().any(|(_, r)| !self.authorized(r)) {
                    return denied(request.id);
                }
                let res = terax_core::fs::mutate::delete_batch(resolved, &root);
                ControlResponse::success(request.id, json!(res))
            }
            REMOTE_METHOD_FS_MOVE => {
                let root = PathBuf::from(str_param("root"));
                let from = PathBuf::from(str_param("from"));
                let to = PathBuf::from(str_param("to"));
                if !self.authorized(&root) || !self.authorized(&from) || !self.authorized(&to) {
                    return denied(request.id);
                }
                let conflict = opt_str(&params, "expectedConflict");
                match terax_core::fs::mutate::move_paths(&from, &to, &root, conflict.as_deref()) {
                    Ok(v) => ControlResponse::success(request.id, json!(v)),
                    Err(e) => ControlResponse::failure(request.id, "io_error", e),
                }
            }
            REMOTE_METHOD_FS_COPY => {
                let dest = PathBuf::from(str_param("destDir"));
                if !self.authorized(&dest) {
                    return denied(request.id);
                }
                let sources: Vec<String> = params
                    .get("sources")
                    .and_then(|v| v.as_array())
                    .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
                    .unwrap_or_default();
                match terax_core::fs::mutate::copy_into(&sources, &dest) {
                    Ok(_) => ControlResponse::success(request.id, json!(null)),
                    Err(e) => ControlResponse::failure(request.id, "io_error", e),
                }
            }
            REMOTE_METHOD_FS_SEARCH => {
                let root = PathBuf::from(str_param("root"));
                if !self.authorized(&root) {
                    return denied(request.id);
                }
                match terax_core::fs::search::search_files(
                    &root,
                    &root.to_string_lossy(),
                    true,
                    &str_param("query"),
                    num_param(&params, "limit", 200),
                    bool_param(&params, "showHidden"),
                ) {
                    Ok(res) => ControlResponse::success(request.id, json!(res)),
                    Err(e) => ControlResponse::failure(request.id, "io_error", e),
                }
            }
            REMOTE_METHOD_FS_GREP => {
                let root = PathBuf::from(str_param("root"));
                if !self.authorized(&root) {
                    return denied(request.id);
                }
                let globs: Vec<String> = params
                    .get("glob")
                    .and_then(|v| v.as_array())
                    .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
                    .unwrap_or_default();
                match terax_core::fs::grep::grep_files(
                    &root,
                    &root.to_string_lossy(),
                    true,
                    &str_param("pattern"),
                    &globs,
                    bool_param(&params, "caseInsensitive"),
                    num_param(&params, "maxResults", 200),
                    &|| false,
                ) {
                    Ok(res) => ControlResponse::success(request.id, json!(res)),
                    Err(e) => ControlResponse::failure(request.id, "io_error", e),
                }
            }
            REMOTE_METHOD_GIT_PANEL_SNAPSHOT | REMOTE_METHOD_GIT_STATUS => {
                let cwd = str_param(if request.method == REMOTE_METHOD_GIT_STATUS { "repoRoot" } else { "cwd" });
                let cwd_path = PathBuf::from(&cwd);
                if !self.authorized(&cwd_path) {
                    return denied(request.id);
                }
                let env = local_env();
                let out = if request.method == REMOTE_METHOD_GIT_STATUS {
                    terax_core::git::operations::status(&self.registry, &cwd, &env)
                        .map(|s| json!(s))
                        .map_err(|e| e.to_string())
                } else {
                    terax_core::git::operations::panel_snapshot(&self.registry, &cwd, &env)
                        .map(|s| json!(s))
                        .map_err(|e| e.to_string())
                };
                match out {
                    Ok(v) => ControlResponse::success(request.id, v),
                    Err(e) => ControlResponse::failure(request.id, "git_error", e),
                }
            }
            REMOTE_METHOD_GIT_RESOLVE_REPO => {
                let cwd = str_param("cwd");
                if !self.authorized(&PathBuf::from(&cwd)) {
                    return denied(request.id);
                }
                match terax_core::git::operations::resolve_repo(&self.registry, &cwd, &local_env()) {
                    Ok(v) => ControlResponse::success(request.id, json!(v)),
                    Err(e) => ControlResponse::failure(request.id, "git_error", e.to_string()),
                }
            }
            REMOTE_METHOD_GIT_DIFF => {
                let repo_root = str_param("repoRoot");
                if !self.authorized(&PathBuf::from(&repo_root)) {
                    return denied(request.id);
                }
                let path = opt_str(&params, "path");
                let staged = bool_param(&params, "staged");
                match terax_core::git::operations::diff(&self.registry, &repo_root, path.as_deref(), staged, &local_env()) {
                    Ok(v) => ControlResponse::success(request.id, json!(v)),
                    Err(e) => ControlResponse::failure(request.id, "git_error", e.to_string()),
                }
            }
            REMOTE_METHOD_GIT_STAGE | REMOTE_METHOD_GIT_UNSTAGE => {
                let repo_root = str_param("repoRoot");
                if !self.authorized(&PathBuf::from(&repo_root)) {
                    return denied(request.id);
                }
                let paths: Vec<String> = params
                    .get("paths")
                    .and_then(|v| v.as_array())
                    .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
                    .unwrap_or_default();
                let env = local_env();
                let out = if request.method == REMOTE_METHOD_GIT_STAGE {
                    terax_core::git::operations::stage(&self.registry, &repo_root, &paths, &env)
                        .map(|_| json!(null))
                } else {
                    terax_core::git::operations::unstage(&self.registry, &repo_root, &paths, &env)
                        .map(|_| json!(null))
                };
                match out {
                    Ok(v) => ControlResponse::success(request.id, v),
                    Err(e) => ControlResponse::failure(request.id, "git_error", e.to_string()),
                }
            }
            REMOTE_METHOD_GIT_DISCARD => {
                let repo_root = str_param("repoRoot");
                if !self.authorized(&PathBuf::from(&repo_root)) {
                    return denied(request.id);
                }
                let entries: Vec<terax_core::git::types::DiscardEntry> = params
                    .get("entries")
                    .and_then(|v| serde_json::from_value(v.clone()).ok())
                    .unwrap_or_default();
                match terax_core::git::operations::discard(&self.registry, &repo_root, &entries, &local_env()) {
                    Ok(_) => ControlResponse::success(request.id, json!(null)),
                    Err(e) => ControlResponse::failure(request.id, "git_error", e.to_string()),
                }
            }
            REMOTE_METHOD_GIT_COMMIT => {
                let repo_root = str_param("repoRoot");
                if !self.authorized(&PathBuf::from(&repo_root)) {
                    return denied(request.id);
                }
                match terax_core::git::operations::commit(&self.registry, &repo_root, &str_param("message"), &local_env()) {
                    Ok(v) => ControlResponse::success(request.id, json!(v)),
                    Err(e) => ControlResponse::failure(request.id, "git_error", e.to_string()),
                }
            }
            REMOTE_METHOD_GIT_LOG => {
                let repo_root = str_param("repoRoot");
                if !self.authorized(&PathBuf::from(&repo_root)) {
                    return denied(request.id);
                }
                let limit = opt_num(&params, "limit", 100);
                let before = opt_str(&params, "beforeSha");
                match terax_core::git::operations::log(&self.registry, &repo_root, limit, before.as_deref(), &local_env()) {
                    Ok(v) => ControlResponse::success(request.id, json!(v)),
                    Err(e) => ControlResponse::failure(request.id, "git_error", e.to_string()),
                }
            }
            REMOTE_METHOD_SHELL_RUN => {
                let cwd = str_param("cwd");
                if !cwd.is_empty() && !self.authorized(&PathBuf::from(&cwd)) {
                    return denied(request.id);
                }
                let timeout_secs = (num_param(&params, "timeoutSecs", 30) as u64).clamp(1, 300);
                let timeout = Duration::from_secs(timeout_secs);
                let cwd_opt = if cwd.is_empty() { None } else { Some(cwd) };
                match terax_core::shell::run_blocking(str_param("command"), cwd_opt, timeout) {
                    Ok(out) => ControlResponse::success(request.id, json!(out)),
                    Err(e) => ControlResponse::failure(request.id, "shell_error", e),
                }
            }
            REMOTE_METHOD_SHELL_SESSION_OPEN => {
                let cwd = opt_str(&params, "cwd").filter(|s| !s.is_empty());
                if let Some(ref dir) = cwd {
                    if !self.authorized(&PathBuf::from(dir)) {
                        return denied(request.id);
                    }
                }
                let initial = cwd.unwrap_or_else(|| self.root.to_string_lossy().into_owned());
                let session = Arc::new(terax_core::shell::session::ShellSession::new(initial));
                let id = self.next_session.fetch_add(1, Ordering::Relaxed);
                self.sessions.lock().unwrap().insert(id, session);
                ControlResponse::success(request.id, json!(id))
            }
            REMOTE_METHOD_SHELL_SESSION_RUN => {
                let id = num_param(&params, "id", 0) as u32;
                let session = self.sessions.lock().unwrap().get(&id).cloned();
                let Some(session) = session else {
                    return ControlResponse::failure(request.id, "no_session", "no shell session");
                };
                let cwd = opt_str(&params, "cwd").filter(|s| !s.is_empty());
                if let Some(ref dir) = cwd {
                    if !self.authorized(&PathBuf::from(dir)) {
                        return denied(request.id);
                    }
                }
                let timeout = Duration::from_secs((num_param(&params, "timeoutSecs", 30) as u64).clamp(1, 300));
                match session.run(str_param("command"), cwd, timeout) {
                    Ok(out) => ControlResponse::success(request.id, json!(out)),
                    Err(e) => ControlResponse::failure(request.id, "shell_error", e),
                }
            }
            REMOTE_METHOD_SHELL_SESSION_CLOSE => {
                let id = num_param(&params, "id", 0) as u32;
                self.sessions.lock().unwrap().remove(&id);
                ControlResponse::success(request.id, json!(null))
            }
            REMOTE_METHOD_SHELL_BG_SPAWN => {
                let cwd = opt_str(&params, "cwd").filter(|s| !s.is_empty());
                if let Some(ref dir) = cwd {
                    if !self.authorized(&PathBuf::from(dir)) {
                        return denied(request.id);
                    }
                }
                match terax_core::shell::background::spawn(str_param("command"), cwd) {
                    Ok(proc) => {
                        // Hold the lanes lock only for namespace lookup;
                        // spawn inserts under the lane's own map lock.
                        let handle = {
                            let mut lanes = self.bg_lanes.lock().unwrap();
                            lanes.entry(request.lane.unwrap_or(0)).or_default().spawn(proc.clone())
                        };
                        let info = proc.info(handle);
                        ControlResponse::success(request.id, json!(info))
                    }
                    Err(e) => ControlResponse::failure(request.id, "shell_error", e),
                }
            }
            REMOTE_METHOD_SHELL_BG_LOGS => {
                let handle = num_param(&params, "handle", 0) as u32;
                let proc = {
                    let mut lanes = self.bg_lanes.lock().unwrap();
                    lanes
                        .entry(request.lane.unwrap_or(0))
                        .or_default()
                        .get(handle)
                };
                let Some(proc) = proc else {
                    return ControlResponse::failure(request.id, "no_handle", "no background handle");
                };
                let since = params.get("sinceOffset").and_then(Value::as_u64).unwrap_or(0);
                let limit = params
                    .get("limit")
                    .and_then(Value::as_u64)
                    .map(|l| (l as usize).clamp(1024, terax_control_protocol::MAX_POLL_BYTES))
                    .unwrap_or(terax_control_protocol::MAX_POLL_BYTES);
                ControlResponse::success(request.id, json!(proc.read_logs_capped(since, limit)))
            }
            REMOTE_METHOD_SHELL_BG_KILL => {
                let handle = num_param(&params, "handle", 0) as u32;
                let proc = {
                    let mut lanes = self.bg_lanes.lock().unwrap();
                    lanes
                        .entry(request.lane.unwrap_or(0))
                        .or_default()
                        .get(handle)
                };
                if let Some(proc) = proc {
                    proc.kill();
                }
                ControlResponse::success(request.id, json!(null))
            }
            REMOTE_METHOD_GIT_DIFF_CONTENT => {
                let repo_root = str_param("repoRoot");
                if !self.authorized(&PathBuf::from(&repo_root)) {
                    return denied(request.id);
                }
                let orig = opt_str(&params, "originalPath");
                match terax_core::git::operations::diff_content(
                    &self.registry,
                    &repo_root,
                    &str_param("path"),
                    bool_param(&params, "staged"),
                    orig.as_deref(),
                    &local_env(),
                ) {
                    Ok(v) => ControlResponse::success(request.id, json!(v)),
                    Err(e) => ControlResponse::failure(request.id, "git_error", e.to_string()),
                }
            }
            REMOTE_METHOD_GIT_SHOW_COMMIT => {
                let repo_root = str_param("repoRoot");
                if !self.authorized(&PathBuf::from(&repo_root)) {
                    return denied(request.id);
                }
                match terax_core::git::operations::show_commit_diff(
                    &self.registry,
                    &repo_root,
                    &str_param("sha"),
                    &local_env(),
                ) {
                    Ok(v) => ControlResponse::success(request.id, json!(v)),
                    Err(e) => ControlResponse::failure(request.id, "git_error", e.to_string()),
                }
            }
            REMOTE_METHOD_GIT_COMMIT_FILES => {
                let repo_root = str_param("repoRoot");
                if !self.authorized(&PathBuf::from(&repo_root)) {
                    return denied(request.id);
                }
                match terax_core::git::operations::commit_files(
                    &self.registry,
                    &repo_root,
                    &str_param("sha"),
                    &local_env(),
                ) {
                    Ok(v) => ControlResponse::success(request.id, json!(v)),
                    Err(e) => ControlResponse::failure(request.id, "git_error", e.to_string()),
                }
            }
            REMOTE_METHOD_GIT_COMMIT_FILE_DIFF => {
                let repo_root = str_param("repoRoot");
                if !self.authorized(&PathBuf::from(&repo_root)) {
                    return denied(request.id);
                }
                let orig = opt_str(&params, "originalPath");
                match terax_core::git::operations::commit_file_diff(
                    &self.registry,
                    &repo_root,
                    &str_param("sha"),
                    &str_param("path"),
                    orig.as_deref(),
                    &local_env(),
                ) {
                    Ok(v) => ControlResponse::success(request.id, json!(v)),
                    Err(e) => ControlResponse::failure(request.id, "git_error", e.to_string()),
                }
            }
            REMOTE_METHOD_GIT_REMOTE_URL => {
                let repo_root = str_param("repoRoot");
                if !self.authorized(&PathBuf::from(&repo_root)) {
                    return denied(request.id);
                }
                let name = opt_str(&params, "name").unwrap_or_else(|| "origin".to_string());
                match terax_core::git::operations::remote_url(
                    &self.registry,
                    &repo_root,
                    &name,
                    &local_env(),
                ) {
                    Ok(v) => ControlResponse::success(request.id, json!(v)),
                    Err(e) => ControlResponse::failure(request.id, "git_error", e.to_string()),
                }
            }
            REMOTE_METHOD_GIT_FETCH | REMOTE_METHOD_GIT_PULL_FF_ONLY | REMOTE_METHOD_GIT_PUSH => {
                let repo_root = str_param("repoRoot");
                if !self.authorized(&PathBuf::from(&repo_root)) {
                    return denied(request.id);
                }
                let out = if request.method == REMOTE_METHOD_GIT_FETCH {
                    terax_core::git::operations::fetch(&self.registry, &repo_root, &local_env())
                        .map(|_| json!(null))
                } else if request.method == REMOTE_METHOD_GIT_PULL_FF_ONLY {
                    terax_core::git::operations::pull_ff_only(&self.registry, &repo_root, &local_env())
                        .map(|_| json!(null))
                } else {
                    terax_core::git::operations::push(&self.registry, &repo_root, &local_env())
                        .map(|v| json!(v))
                };
                match out {
                    Ok(v) => ControlResponse::success(request.id, v),
                    Err(e) => ControlResponse::failure(request.id, "git_error", e.to_string()),
                }
            }
            REMOTE_METHOD_GIT_LIST_BRANCHES => {
                let repo_root = str_param("repoRoot");
                if !self.authorized(&PathBuf::from(&repo_root)) {
                    return denied(request.id);
                }
                match terax_core::git::operations::list_branches(&self.registry, &repo_root, &local_env()) {
                    Ok(v) => ControlResponse::success(request.id, json!(v)),
                    Err(e) => ControlResponse::failure(request.id, "git_error", e.to_string()),
                }
            }
            REMOTE_METHOD_GIT_CHECKOUT_BRANCH => {
                let repo_root = str_param("repoRoot");
                if !self.authorized(&PathBuf::from(&repo_root)) {
                    return denied(request.id);
                }
                match terax_core::git::operations::checkout_branch(
                    &self.registry,
                    &repo_root,
                    &str_param("branch"),
                    &local_env(),
                ) {
                    Ok(_) => ControlResponse::success(request.id, json!(null)),
                    Err(e) => ControlResponse::failure(request.id, "git_error", e.to_string()),
                }
            }
            _ => ControlResponse::failure(request.id, "unknown_method", "unknown remote method"),
        }
    }

    fn authorized(&self, path: &std::path::Path) -> bool {
        let canonical = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        canonical.starts_with(&self.root) || self.registry.is_authorized(&canonical)
    }
}

fn denied(id: String) -> ControlResponse {
    ControlResponse::failure(id, "path_not_accessible", "path is outside the authorized workspace")
}

fn bool_param(params: &Value, key: &str) -> bool {
    params.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn num_param(params: &Value, key: &str, default: usize) -> usize {
    params.get(key).and_then(Value::as_u64).map(|v| v as usize).unwrap_or(default)
}

fn opt_str(params: &Value, key: &str) -> Option<String> {
    params.get(key).and_then(Value::as_str).map(str::to_string)
}

fn opt_num(params: &Value, key: &str, default: u32) -> u32 {
    params.get(key).and_then(Value::as_u64).map(|v| v as u32).unwrap_or(default)
}

#[cfg(test)]
mod lane_harness_tests {
    use super::*;
    use serde_json::{json, Value};

    /// Build an agent rooted at the OS temp dir (shell bg needs no
    /// authorized paths when cwd is absent).
    fn test_agent() -> Agent {
        let dir = std::env::temp_dir();
        let registry = WorkspaceRegistry::default();
        let root = registry.authorize(&dir).expect("temp dir authorizable");
        Agent {
            registry,
            root,
            sessions: Mutex::new(HashMap::new()),
            bg_lanes: Mutex::new(HashMap::new()),
            next_session: AtomicU32::new(1),
            docker: docker::DockerShared::default(),
        }
    }

    fn req(method: &str, params: Value, lane: Option<u8>) -> ControlRequest {
        ControlRequest {
            protocol: REMOTE_PROTOCOL_VERSION,
            id: "t".into(),
            token: "unused-in-route".into(),
            method: method.into(),
            params,
            caller: Default::default(),
            lane,
        }
    }

    /// Spawn a shell bg proc, bypassing the shell: insert a pre-filled
    /// test proc directly into the agent's lane namespace. The agent is
    /// Linux-only in production but harness tests run on Windows CI too,
    /// and terax-core's shell spawn is `/bin/sh` (unix-only) — so routing
    /// through `shell_bg_spawn` would fail on Windows for reasons that
    /// have nothing to do with lane isolation.
    fn spawn_bg(agent: &Agent, lane: Option<u8>) -> u32 {
        let proc = terax_core::shell::background::BackgroundProc::for_test(b"lane-probe");
        let mut lanes = agent.bg_lanes.lock().unwrap();
        lanes.entry(lane.unwrap_or(0)).or_default().spawn(proc)
    }

    fn poll_bg(agent: &Agent, handle: u32, lane: Option<u8>) -> ControlResponse {
        agent.route(req(
            "shell_bg_logs",
            json!({ "handle": handle, "sinceOffset": 0 }),
            lane,
        ))
    }

    #[test]
    fn lanes_isolate_shell_bg_namespaces() {
        let agent = test_agent();
        let h3 = spawn_bg(&agent, Some(3));
        // Same numeric handle in another lane does not exist...
        let miss = poll_bg(&agent, h3, Some(4));
        assert!(!miss.ok);
        assert_eq!(miss.error.map(|e| e.code), Some("no_handle".to_string()));
        // ...nor in the legacy default lane.
        let miss0 = poll_bg(&agent, h3, None);
        assert!(!miss0.ok);
        // ...but the owning lane reads fine.
        let hit = poll_bg(&agent, h3, Some(3));
        assert!(hit.ok, "owning lane poll failed: {:?}", hit.error);
    }

    #[test]
    fn fs_write_files_creates_parents_and_writes_each_file() {
        let agent = test_agent();
        let root = agent.root.clone();
        let one = root.join("nested/dir/one.txt");
        let two = root.join("two.txt");
        let resp = agent.route(req(
            "fs_write_files",
            json!({
                "files": [
                    { "path": one.to_string_lossy(), "content": "first" },
                    { "path": two.to_string_lossy(), "content": "second" },
                ]
            }),
            None,
        ));
        assert!(resp.ok, "batch write failed: {:?}", resp.error);
        assert_eq!(std::fs::read_to_string(&one).unwrap(), "first");
        assert_eq!(std::fs::read_to_string(&two).unwrap(), "second");
    }

    #[test]
    fn fs_write_files_denies_unauthorized_before_writing_any() {
        let agent = test_agent();
        let outside = PathBuf::from("/etc/terax-should-not-exist");
        let resp = agent.route(req(
            "fs_write_files",
            json!({ "files": [{ "path": outside.to_string_lossy(), "content": "x" }] }),
            None,
        ));
        assert!(!resp.ok);
        assert_eq!(
            resp.error.map(|e| e.code),
            Some("path_not_accessible".to_string())
        );
        assert!(!outside.exists());
    }

    #[test]
    fn agent_route_is_safe_under_concurrent_lanes() {
        // The serve loop now dispatches each request on its own thread, so
        // route must be Sync and lane namespaces must stay isolated while
        // many requests interleave. This exercises both without a live ssh.
        let agent = Arc::new(test_agent());
        let mut handles = Vec::new();
        for lane in 0..8u8 {
            let agent = agent.clone();
            handles.push(std::thread::spawn(move || {
                let handle = spawn_bg(&agent, Some(lane));
                for _ in 0..100 {
                    let resp = poll_bg(&agent, handle, Some(lane));
                    assert!(resp.ok, "concurrent poll failed: {:?}", resp.error);
                }
            }));
        }
        for handle in handles {
            handle.join().expect("worker thread panicked");
        }
    }

    #[test]
    fn legacy_lane_keeps_shared_behavior() {
        let agent = test_agent();
        // Pre-v3 client: no lane on either call — spawn and poll meet in
        // the shared default namespace exactly like before v3.
        let h = spawn_bg(&agent, None);
        let hit = poll_bg(&agent, h, None);
        assert!(hit.ok, "legacy poll failed: {:?}", hit.error);
        // Explicit lane 0 is the same namespace as absent.
        let hit0 = poll_bg(&agent, h, Some(0));
        assert!(hit0.ok, "lane-0 poll failed: {:?}", hit0.error);
    }

    #[test]
    fn capped_poll_truncates_and_chains() {
        use terax_core::shell::background::BackgroundProc;
        // Bypass the agent: unit-cover the exact chaining contract the
        // frontend drain loops depend on (offsets advance past kept bytes
        // only; truncated flags until the tail chunk).
        let proc = BackgroundProc::for_test(b"0123456789abcdef");
        let a = proc.read_logs_capped(0, 6);
        assert_eq!(a.bytes, "012345");
        assert_eq!(a.next_offset, 6);
        assert!(a.truncated);
        let b = proc.read_logs_capped(a.next_offset, 6);
        assert_eq!(b.bytes, "6789ab");
        assert_eq!(b.next_offset, 12);
        assert!(b.truncated);
        let c = proc.read_logs_capped(b.next_offset, 6);
        assert_eq!(c.bytes, "cdef");
        assert_eq!(c.next_offset, 16);
        assert!(!c.truncated);
    }

    /// Insert a pre-filled test proc into the docker events map of a lane
    /// (same Windows-CI rationale as spawn_bg: no docker daemon needed).
    fn spawn_docker_events(agent: &Agent, lane: Option<u8>) -> u32 {
        let proc = terax_core::shell::background::BackgroundProc::for_test(
            b"{\"Type\":\"container\",\"Action\":\"die\"}\n",
        );
        agent.docker.lane_insert(lane, false, proc)
    }

    #[test]
    fn docker_lanes_isolate_by_tag() {
        let agent = test_agent();
        // Proc in the events map under tag 4...
        let handle = spawn_docker_events(&agent, Some(4));
        // ...is invisible to the logs tag's namespace (different map)...
        let miss = agent.route(req(
            "docker_logs_poll",
            json!({ "handle": handle, "sinceOffset": 0 }),
            Some(3),
        ));
        assert!(!miss.ok);
        // ...and to the legacy namespace...
        let miss0 = agent.route(req(
            "docker_events_poll",
            json!({ "handle": handle, "sinceOffset": 0 }),
            None,
        ));
        assert!(!miss0.ok);
        // ...but polls fine under its own tag (and yields the seeded line).
        let hit = agent.route(req(
            "docker_events_poll",
            json!({ "handle": handle, "sinceOffset": 0 }),
            Some(4),
        ));
        assert!(hit.ok, "owning tag poll failed: {:?}", hit.error);
        let bytes = hit
            .result
            .as_ref()
            .and_then(|r| r.get("bytes"))
            .and_then(Value::as_str)
            .unwrap_or("");
        assert!(bytes.contains("\"Action\":\"die\""), "unexpected bytes: {bytes}");
    }

    #[test]
    fn docker_kill_is_lane_scoped() {
        let agent = test_agent();
        let handle = spawn_docker_events(&agent, Some(4));
        // Kill under the WRONG tag is a silent no-op (kill never errors)...
        let kill = agent.route(req(
            "docker_events_kill",
            json!({ "handle": handle }),
            Some(3),
        ));
        assert!(kill.ok);
        // ...so the proc is still pollable under the right tag.
        let hit = agent.route(req(
            "docker_events_poll",
            json!({ "handle": handle, "sinceOffset": 0 }),
            Some(4),
        ));
        assert!(hit.ok, "proc died from cross-lane kill: {:?}", hit.error);
    }
}
