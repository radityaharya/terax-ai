//! Pure launch planning for ACP agents: validation, remote command assembly
//! and exit diagnostics. Nothing here touches the OS, so it stays testable
//! without a host.

use std::collections::HashMap;
use std::net::SocketAddr;

use crate::modules::ssh::errors::{classify_stderr, SshError};
use crate::modules::ssh::session::shell_quote;

pub const MAX_ARGS: usize = 64;
pub const MAX_ARG_BYTES: usize = 16 * 1024;
pub const MAX_ENV_VARS: usize = 64;
pub const TERAX_MCP_SERVER_NAME: &str = "terax";

const REMOTE_SOCKET_PREFIX: &str = "/tmp/terax-ctl-";
const REMOTE_SOCKET_SUFFIX: &str = ".sock";

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpMcpEnvVar {
    pub name: String,
    pub value: String,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpMcpServerSpec {
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub env: Vec<AcpMcpEnvVar>,
}

/// Appended after the login PATH, never before: per-user installers (cargo,
/// volta, bun, npm prefix) export these from interactive rc files that a
/// non-interactive ssh command never reads.
const FALLBACK_PATH_DIRS: &[&str] = &[
    "$HOME/.local/bin",
    "$HOME/.cargo/bin",
    "$HOME/.volta/bin",
    "$HOME/.bun/bin",
    "$HOME/.npm-global/bin",
    "/usr/local/bin",
];

pub fn valid_env_name(name: &str) -> bool {
    let mut chars = name.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphabetic() || c == '_' => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

pub fn validate_spec(
    command: &str,
    args: &[String],
    env: &HashMap<String, String>,
) -> Result<(), String> {
    if command.trim().is_empty() {
        return Err("acp: the agent command is empty".into());
    }
    if args.len() > MAX_ARGS {
        return Err(format!("acp: too many arguments (max {MAX_ARGS})"));
    }
    for arg in std::iter::once(command).chain(args.iter().map(String::as_str)) {
        if arg.len() > MAX_ARG_BYTES {
            return Err("acp: an argument is too long".into());
        }
        if arg.contains('\0') {
            return Err("acp: arguments must not contain NUL bytes".into());
        }
    }
    if env.len() > MAX_ENV_VARS {
        return Err(format!("acp: too many environment variables (max {MAX_ENV_VARS})"));
    }
    for (key, value) in env {
        if !valid_env_name(key) {
            return Err(format!("acp: invalid environment variable name: {key}"));
        }
        if value.len() > MAX_ARG_BYTES || value.contains('\0') {
            return Err(format!("acp: invalid value for environment variable {key}"));
        }
    }
    Ok(())
}

/// Deterministic order so the assembled command line is stable.
pub fn sorted_env(env: &HashMap<String, String>) -> Vec<(String, String)> {
    let mut pairs: Vec<(String, String)> = env
        .iter()
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    pairs.sort();
    pairs
}

pub fn quote_words(words: &[String]) -> String {
    words
        .iter()
        .map(|w| shell_quote(w))
        .collect::<Vec<_>>()
        .join(" ")
}

/// A remote session starts in a fresh shell on another machine: only POSIX
/// absolute paths and `~` forms are meaningful there. Windows-looking paths
/// are the local tab's cwd leaking through.
pub fn validate_remote_cwd(cwd: &str) -> Result<String, String> {
    let cwd = cwd.trim();
    if cwd.is_empty() {
        return Err("acp: the remote working directory is empty".into());
    }
    if cwd.chars().any(|c| c.is_control()) {
        return Err("acp: the remote working directory contains control characters".into());
    }
    if cwd.contains('\\') || cwd.as_bytes().get(1) == Some(&b':') {
        return Err(format!(
            "acp: {cwd} is not a remote path (expected an absolute path on the host)"
        ));
    }
    if !(cwd.starts_with('/') || cwd == "~" || cwd.starts_with("~/")) {
        return Err(format!(
            "acp: the remote working directory must be absolute, got {cwd}"
        ));
    }
    Ok(cwd.to_string())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShellFlavor {
    Posix,
    Fish,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoginShell {
    pub path: String,
    pub flavor: ShellFlavor,
    /// Whether `-l` is understood together with `-c`.
    pub login: bool,
}

/// Maps the host's login shell to how the agent is wrapped. Unknown shells
/// (tcsh, nu, ...) get plain `sh -c`: no login PATH, but the fallback PATH
/// directories still apply.
pub fn login_shell(path: &str) -> LoginShell {
    let path = path.trim();
    let base = path.rsplit('/').next().unwrap_or(path);
    match base {
        "fish" => LoginShell {
            path: path.to_string(),
            flavor: ShellFlavor::Fish,
            login: true,
        },
        "bash" | "zsh" | "ksh" | "mksh" | "dash" | "ash" | "sh" => LoginShell {
            path: path.to_string(),
            flavor: ShellFlavor::Posix,
            login: true,
        },
        _ => LoginShell {
            path: "/bin/sh".to_string(),
            flavor: ShellFlavor::Posix,
            login: false,
        },
    }
}

/// Extends PATH with the fallback dirs and every nvm node `bin`. The nvm glob
/// is expanded by `sh` inside single quotes: zsh's NOMATCH aborts on an
/// unmatched `*` even inside `$(ls ...)`, which killed the launch on any host
/// without nvm (e.g. `zsh:1: no matches found: .../.nvm/versions/node/*/bin`).
fn posix_path_prelude(dirs: &str) -> String {
    format!(
        "PATH=\"$PATH:{dirs}\"; \
         PATH=\"$PATH$(sh -c 'for d in \"$HOME\"/.nvm/versions/node/*/bin; do [ -d \"$d\" ] && printf :%s \"$d\"; done' 2>/dev/null)\"; \
         export PATH; "
    )
}

/// The program line run inside the login shell: extend PATH, enter `cwd`,
/// then `exec` the agent so no wrapper shell stays between ssh and it.
pub fn exec_script(
    flavor: ShellFlavor,
    cwd: Option<&str>,
    env: &[(String, String)],
    argv: &[String],
) -> String {
    let dirs = FALLBACK_PATH_DIRS.join(":");
    let mut script = String::new();
    match flavor {
        ShellFlavor::Posix => {
            script.push_str(&posix_path_prelude(&dirs));

            if let Some(cwd) = cwd {
                script.push_str(&format!("cd {} && ", shell_quote(cwd)));
            }
            script.push_str("exec ");
            if !env.is_empty() {
                script.push_str("env ");
                for (k, v) in env {
                    script.push_str(&shell_quote(&format!("{k}={v}")));
                    script.push(' ');
                }
            }
        }
        ShellFlavor::Fish => {
            if let Some(cwd) = cwd {
                script.push_str(&format!("cd {} && ", shell_quote(cwd)));
            }
            script.push_str(&format!("exec env PATH=\"$PATH:{dirs}\" "));
            for (k, v) in env {
                script.push_str(&shell_quote(&format!("{k}={v}")));
                script.push(' ');
            }
        }
    }
    script.push_str(&quote_words(argv));
    script
}

/// One string for `ssh ... <host> <string>`: ssh joins its trailing words
/// with spaces and hands them to the remote login shell, so the whole thing
/// is a fixed sequence of POSIX-quoted words (`sh -lc '<script>'`).
pub fn remote_command(
    shell_path: &str,
    cwd: Option<&str>,
    env: &[(String, String)],
    argv: &[String],
) -> Result<String, String> {
    if argv.first().is_some_and(|c| c.contains('=')) {
        return Err("acp: the command must not contain '=' when run on a remote host".into());
    }
    let shell = login_shell(shell_path);
    let script = exec_script(shell.flavor, cwd, env, argv);
    let flag = if shell.login { "-lc" } else { "-c" };
    Ok(format!(
        "{} {} {}",
        shell_quote(&shell.path),
        flag,
        shell_quote(&script)
    ))
}

/// Formats a uid-agnostic remote socket path under `/tmp` with 16 hex chars
/// of caller-supplied entropy. OpenSSH `-R` does not expand `$HOME`, so
/// `/tmp/terax-ctl-<hex>.sock` works without remote shell expansion.
pub fn format_remote_control_socket(random_bytes: [u8; 8]) -> String {
    let mut out = String::with_capacity(
        REMOTE_SOCKET_PREFIX.len() + random_bytes.len() * 2 + REMOTE_SOCKET_SUFFIX.len(),
    );
    out.push_str(REMOTE_SOCKET_PREFIX);
    for byte in random_bytes {
        use std::fmt::Write as _;
        let _ = write!(out, "{byte:02x}");
    }
    out.push_str(REMOTE_SOCKET_SUFFIX);
    out
}

pub fn generate_remote_control_socket() -> Result<String, String> {
    let mut bytes = [0_u8; 8];
    getrandom::fill(&mut bytes)
        .map_err(|e| format!("acp: generate remote control socket path: {e}"))?;
    Ok(format_remote_control_socket(bytes))
}

pub fn is_valid_remote_control_socket(path: &str) -> bool {
    let Some(rest) = path.strip_prefix(REMOTE_SOCKET_PREFIX) else {
        return false;
    };
    let Some(hex) = rest.strip_suffix(REMOTE_SOCKET_SUFFIX) else {
        return false;
    };
    hex.len() == 16
        && hex
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Validates that the control server address is loopback and returns its port.
pub fn parse_control_port(address: &str) -> Result<u16, String> {
    let addr: SocketAddr = address
        .trim()
        .parse()
        .map_err(|e| format!("acp: invalid control server address: {e}"))?;
    if !addr.ip().is_loopback() || addr.port() == 0 {
        return Err("acp: control server address must be a non-zero loopback port".into());
    }
    Ok(addr.port())
}

/// Expands a leading `~` or `~/` against `home` so `McpServerStdio.command`
/// is an absolute path (agents invoke MCP commands directly, not via a shell).
pub fn expand_remote_tilde(path: &str, home: &str) -> String {
    let home = home.trim().trim_end_matches('/');
    if home.is_empty() || !home.starts_with('/') {
        return path.to_string();
    }
    if path == "~" {
        return home.to_string();
    }
    if let Some(rest) = path.strip_prefix("~/") {
        return format!("{home}/{rest}");
    }
    path.to_string()
}

/// Converts a Windows drive path (`C:\...`, `C:/...`, `\\?\C:\...`) to its
/// WSL `/mnt/<drive>/...` equivalent. Returns `None` for non-drive paths.
pub fn windows_path_to_wsl(path: &str) -> Option<String> {
    let raw = path.trim();
    if raw.is_empty() || raw.chars().any(|c| c.is_control()) {
        return None;
    }
    let stripped = raw.strip_prefix(r"\\?\").unwrap_or(raw);
    let bytes = stripped.as_bytes();
    if bytes.len() < 3 || !bytes[0].is_ascii_alphabetic() || bytes[1] != b':' {
        return None;
    }
    if bytes[2] != b'\\' && bytes[2] != b'/' {
        return None;
    }
    let drive = (bytes[0] as char).to_ascii_lowercase();
    let rest = stripped[3..].replace('\\', "/");
    let rest = rest.trim_start_matches('/');
    if rest.is_empty() {
        Some(format!("/mnt/{drive}"))
    } else {
        Some(format!("/mnt/{drive}/{rest}"))
    }
}

pub fn build_local_mcp_spec(
    cli_path: &str,
    address: &str,
    token: &str,
) -> Option<AcpMcpServerSpec> {
    let command = cli_path.trim();
    if command.is_empty() || address.trim().is_empty() || token.trim().is_empty() {
        return None;
    }
    Some(AcpMcpServerSpec {
        name: TERAX_MCP_SERVER_NAME.to_string(),
        command: command.to_string(),
        args: vec!["mcp".to_string()],
        env: vec![
            AcpMcpEnvVar {
                name: "TERAX_CONTROL_ADDR".to_string(),
                value: address.trim().to_string(),
            },
            AcpMcpEnvVar {
                name: "TERAX_CONTROL_TOKEN".to_string(),
                value: token.trim().to_string(),
            },
        ],
    })
}

pub fn build_wsl_mcp_spec(
    cli_path: &str,
    address: &str,
    token: &str,
) -> Option<AcpMcpServerSpec> {
    if address.trim().is_empty() || token.trim().is_empty() {
        return None;
    }
    let command = windows_path_to_wsl(cli_path)?;
    Some(AcpMcpServerSpec {
        name: TERAX_MCP_SERVER_NAME.to_string(),
        command,
        args: vec!["mcp".to_string()],
        env: vec![
            AcpMcpEnvVar {
                name: "TERAX_CONTROL_ADDR".to_string(),
                value: address.trim().to_string(),
            },
            AcpMcpEnvVar {
                name: "TERAX_CONTROL_TOKEN".to_string(),
                value: token.trim().to_string(),
            },
            // WSL only forwards listed Linux env vars into Windows .exe processes.
            AcpMcpEnvVar {
                name: "WSLENV".to_string(),
                value: "TERAX_CONTROL_ADDR:TERAX_CONTROL_TOKEN".to_string(),
            },
        ],
    })
}

pub fn build_ssh_mcp_spec(
    remote_bin: &str,
    remote_home: Option<&str>,
    remote_socket: &str,
    token: &str,
) -> Option<AcpMcpServerSpec> {
    let bin = remote_bin.trim();
    if bin.is_empty() || token.trim().is_empty() || !is_valid_remote_control_socket(remote_socket) {
        return None;
    }
    let command = match remote_home {
        Some(home) => expand_remote_tilde(bin, home),
        None => bin.to_string(),
    };
    if !command.starts_with('/') {
        return None;
    }
    Some(AcpMcpServerSpec {
        name: TERAX_MCP_SERVER_NAME.to_string(),
        command,
        args: vec![
            "mcp".to_string(),
            "--socket".to_string(),
            remote_socket.to_string(),
            "--token".to_string(),
            token.trim().to_string(),
        ],
        env: Vec::new(),
    })
}

/// Like `remote_command`, and when `remote_socket` is present installs a
/// best-effort exit cleanup (`rm -f <socket>`) alongside sshd's unlink.
pub fn remote_command_with_socket_cleanup(
    shell_path: &str,
    cwd: Option<&str>,
    env: &[(String, String)],
    argv: &[String],
    remote_socket: Option<&str>,
) -> Result<String, String> {
    let Some(sock) = remote_socket else {
        return remote_command(shell_path, cwd, env, argv);
    };
    if !is_valid_remote_control_socket(sock) {
        return Err("acp: invalid remote control socket path".into());
    }
    if argv.first().is_some_and(|c| c.contains('=')) {
        return Err("acp: the command must not contain '=' when run on a remote host".into());
    }
    let shell = login_shell(shell_path);
    let dirs = FALLBACK_PATH_DIRS.join(":");
    let mut script = String::new();
    match shell.flavor {
        ShellFlavor::Posix => {
            script.push_str(&posix_path_prelude(&dirs));

            script.push_str(&format!(
                "trap 'rm -f {sock} 2>/dev/null || true' EXIT HUP INT TERM; "
            ));
            if let Some(cwd) = cwd {
                script.push_str(&format!("cd {} && ", shell_quote(cwd)));
            }
            if !env.is_empty() {
                script.push_str("env ");
                for (k, v) in env {
                    script.push_str(&shell_quote(&format!("{k}={v}")));
                    script.push(' ');
                }
            }
            script.push_str(&quote_words(argv));
        }
        ShellFlavor::Fish => {
            if let Some(cwd) = cwd {
                script.push_str(&format!("cd {} && ", shell_quote(cwd)));
            }
            script.push_str(&format!("env PATH=\"$PATH:{dirs}\" "));
            for (k, v) in env {
                script.push_str(&shell_quote(&format!("{k}={v}")));
                script.push(' ');
            }
            script.push_str(&quote_words(argv));
            script.push_str(&format!(
                "; set -l __rc $status; rm -f {sock} 2>/dev/null; exit $__rc"
            ));
        }
    }
    let flag = if shell.login { "-lc" } else { "-c" };
    Ok(format!(
        "{} {} {}",
        shell_quote(&shell.path),
        flag,
        shell_quote(&script)
    ))
}

/// Arguments for `wsl.exe`: the distro, its working directory and the same
/// wrapped program, passed as discrete argv (no outer shell on this path).
pub fn wsl_args(
    distro: &str,
    cwd: Option<&str>,
    shell_path: &str,
    env: &[(String, String)],
    argv: &[String],
) -> Result<Vec<String>, String> {
    if argv.first().is_some_and(|c| c.contains('=')) {
        return Err("acp: the command must not contain '='".into());
    }
    let shell = login_shell(shell_path);
    let script = exec_script(shell.flavor, None, env, argv);
    Ok(vec![
        "-d".into(),
        distro.into(),
        "--cd".into(),
        cwd.filter(|c| !c.trim().is_empty()).unwrap_or("~").into(),
        "--exec".into(),
        shell.path,
        if shell.login { "-lc" } else { "-c" }.into(),
        script,
    ])
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Location {
    Local,
    Wsl { distro: String },
    Ssh { alias: String },
}

impl Location {
    pub fn describe(&self) -> String {
        match self {
            Location::Local => "local".into(),
            Location::Wsl { distro } => format!("wsl:{distro}"),
            Location::Ssh { alias } => format!("ssh:{alias}"),
        }
    }
}

/// Friendly text for a failed non-interactive connection attempt.
pub fn connect_error_message(alias: &str, err: &SshError) -> String {
    match err {
        SshError::AuthRequired { .. } => format!(
            "Cannot sign in to {alias} without a prompt. Connect to {alias} in a terminal tab first, then send again."
        ),
        SshError::HostKey { .. } => format!(
            "The host key for {alias} is not trusted. Connect to {alias} in a terminal tab to accept it, then send again."
        ),
        SshError::TimedOut { .. } => format!("Timed out connecting to {alias}."),
        other => format!("Could not reach {alias}: {}", other.message()),
    }
}

/// Explains an exit the user would otherwise see as a bare code. `None`
/// leaves the generic "exited with code" wording to the frontend.
pub fn exit_reason(
    location: &Location,
    command: &str,
    code: Option<i32>,
    got_output: bool,
    stderr_tail: &str,
) -> Option<String> {
    let Location::Ssh { alias } = location else {
        return None;
    };
    if let Some(err) = classify_stderr(stderr_tail) {
        return Some(connect_error_message(alias, &err));
    }
    let lower = stderr_tail.to_ascii_lowercase();
    if code == Some(127) || lower.contains("command not found") || lower.contains(": not found") {
        return Some(format!(
            "`{command}` was not found on {alias}. The agent command runs on the host: install it there or change the command in Settings."
        ));
    }
    // npm's registry on the host lacks a version the agent package depends on
    // (typically a company mirror lagging npmjs.org).
    if lower.contains("etarget") || lower.contains("no matching version found") {
        let pkg = stderr_tail
            .split("No matching version found for ")
            .nth(1)
            .and_then(|rest| rest.split_whitespace().next())
            .map(|p| p.trim_end_matches('.'))
            .unwrap_or("a dependency");
        return Some(format!(
            "npm on {alias} couldn't install {pkg}: its registry doesn't have that version yet (often a company mirror behind npmjs.org). \
             Point npm on {alias} at a registry that has it, or add `NPM_CONFIG_REGISTRY=https://registry.npmjs.org/` to this agent's environment in Settings → Providers."
        ));
    }
    if code == Some(255) && !got_output {
        return Some(format!(
            "ssh could not open a non-interactive session to {alias}. If it needs a password or 2FA, connect to {alias} in a terminal tab first."
        ));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::ssh::errors::AuthHint;

    fn argv(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn env_names_follow_the_posix_grammar() {
        assert!(valid_env_name("ANTHROPIC_API_KEY"));
        assert!(valid_env_name("_x1"));
        assert!(!valid_env_name(""));
        assert!(!valid_env_name("1A"));
        assert!(!valid_env_name("A-B"));
        assert!(!valid_env_name("A=B"));
        assert!(!valid_env_name("A B"));
    }

    #[test]
    fn spec_validation_rejects_hostile_input() {
        let ok = HashMap::new();
        assert!(validate_spec("npx", &argv(&["-y", "pkg"]), &ok).is_ok());
        assert!(validate_spec("  ", &[], &ok).is_err());
        assert!(validate_spec("npx", &argv(&["a\0b"]), &ok).is_err());
        assert!(validate_spec("npx", &vec!["x".to_string(); MAX_ARGS + 1], &ok).is_err());
        let mut bad_env = HashMap::new();
        bad_env.insert("A;rm".to_string(), "1".to_string());
        assert!(validate_spec("npx", &[], &bad_env).is_err());
        let mut nul_env = HashMap::new();
        nul_env.insert("A".to_string(), "x\0".to_string());
        assert!(validate_spec("npx", &[], &nul_env).is_err());
    }

    #[test]
    fn remote_cwd_accepts_only_posix_absolute_paths() {
        assert_eq!(validate_remote_cwd(" /srv/app "), Ok("/srv/app".into()));
        assert_eq!(validate_remote_cwd("~"), Ok("~".into()));
        assert_eq!(validate_remote_cwd("~/proj"), Ok("~/proj".into()));
        assert!(validate_remote_cwd("").is_err());
        assert!(validate_remote_cwd("relative/dir").is_err());
        assert!(validate_remote_cwd(r"C:\Users\me").is_err());
        assert!(validate_remote_cwd("C:/Users/me").is_err());
        assert!(validate_remote_cwd(r"\\wsl.localhost\Ubuntu\home").is_err());
        assert!(validate_remote_cwd("/a\nb").is_err());
    }

    #[test]
    fn login_shell_selection() {
        let bash = login_shell("/usr/bin/bash");
        assert_eq!((bash.flavor, bash.login), (ShellFlavor::Posix, true));
        assert_eq!(bash.path, "/usr/bin/bash");
        let fish = login_shell("/usr/bin/fish");
        assert_eq!((fish.flavor, fish.login), (ShellFlavor::Fish, true));
        let tcsh = login_shell("/bin/tcsh");
        assert_eq!(
            (tcsh.path.as_str(), tcsh.flavor, tcsh.login),
            ("/bin/sh", ShellFlavor::Posix, false)
        );
        assert_eq!(login_shell("").path, "/bin/sh");
    }

    #[test]
    fn script_quotes_every_word_and_execs_the_agent() {
        let script = exec_script(
            ShellFlavor::Posix,
            Some("/srv/my app"),
            &[],
            &argv(&["npx", "-y", "@zed-industries/claude-code-acp"]),
        );
        assert!(script.contains("cd '/srv/my app' && exec npx -y '@zed-industries/claude-code-acp'"));
        assert!(script.starts_with("PATH=\"$PATH:$HOME/.local/bin"));
        assert!(script.contains(".nvm/versions/node/*/bin"));
        assert!(!script.contains("exec env"));
    }

    // zsh's NOMATCH turned an unmatched nvm glob into a fatal error on hosts
    // without nvm, even inside `$(ls ...)`. The glob must only ever reach `sh`.
    #[test]
    fn nvm_glob_is_only_expanded_by_sh() {
        let script = exec_script(ShellFlavor::Posix, None, &[], &argv(&["opencode", "acp"]));
        assert!(script.contains("sh -c 'for d in \"$HOME\"/.nvm/versions/node/*/bin;"));
        assert!(!script.contains("ls -d"));
    }

    /// Runs the real prelude under zsh and bash with an empty `$HOME`, i.e. no
    /// nvm. Skips where the shell isn't installed (Windows CI, minimal images).
    #[cfg(unix)]
    #[test]
    fn prelude_survives_zsh_and_bash_without_nvm() {
        let home = tempfile::tempdir().expect("tempdir");
        let script = format!("{}echo prelude-ok", posix_path_prelude("/x"));
        for shell in ["zsh", "bash", "sh"] {
            let Ok(out) = std::process::Command::new(shell)
                .args(["-c", &script])
                .env("HOME", home.path())
                .output()
            else {
                continue;
            };
            let stdout = String::from_utf8_lossy(&out.stdout);
            assert!(
                out.status.success() && stdout.contains("prelude-ok"),
                "{shell} failed: {}",
                String::from_utf8_lossy(&out.stderr)
            );
        }
    }

    #[test]
    fn script_handles_spaces_quotes_dollars_and_unicode() {
        let script = exec_script(
            ShellFlavor::Posix,
            Some("/home/üser/it's"),
            &[],
            &argv(&["agent", "--msg", "it's $HOME `x` \"q\"", "héllo wörld", ""]),
        );
        assert!(script.contains(r#"cd '/home/üser/it'\''s' &&"#));
        assert!(script.contains(r#"'it'\''s $HOME `x` "q"'"#));
        assert!(script.contains("'héllo wörld'"));
        assert!(script.ends_with(" ''"));
    }

    #[test]
    fn env_is_applied_through_env_with_quoted_assignments() {
        let env = vec![
            ("API_KEY".to_string(), "a b$c".to_string()),
            ("Z".to_string(), "1".to_string()),
        ];
        let script = exec_script(ShellFlavor::Posix, None, &env, &argv(&["agent"]));
        assert!(script.ends_with("exec env 'API_KEY=a b$c' Z=1 agent"));
        assert!(!script.contains("cd "));
    }

    #[test]
    fn fish_variant_avoids_posix_only_syntax() {
        let script = exec_script(
            ShellFlavor::Fish,
            Some("/srv/app"),
            &[("K".to_string(), "v".to_string())],
            &argv(&["gemini", "--experimental-acp"]),
        );
        assert!(!script.contains("for d in"));
        assert!(!script.contains("export "));
        assert!(script.starts_with("cd /srv/app && exec env PATH=\"$PATH:"));
        assert!(script.ends_with("K=v gemini --experimental-acp"));
    }

    #[test]
    fn remote_command_is_three_quoted_words() {
        let cmd = remote_command(
            "/bin/bash",
            Some("/srv/app"),
            &[],
            &argv(&["opencode", "acp"]),
        )
        .unwrap();
        assert!(cmd.starts_with("/bin/bash -lc '"));
        assert!(cmd.ends_with("exec opencode acp'"));
        // The script contains double quotes but no unescaped single quote.
        let inner = &cmd["/bin/bash -lc ".len()..];
        assert!(inner.starts_with('\'') && inner.ends_with('\''));
        assert!(!inner[1..inner.len() - 1].replace("'\\''", "").contains('\''));
    }

    #[test]
    fn nested_quotes_survive_the_outer_shell() {
        let cmd = remote_command(
            "/bin/zsh",
            Some("/tmp/it's"),
            &[],
            &argv(&["agent", "a'b"]),
        )
        .unwrap();
        // Undo the outer quoting the way a POSIX shell would, then the
        // script must read back exactly as built.
        let script = exec_script(
            ShellFlavor::Posix,
            Some("/tmp/it's"),
            &[],
            &argv(&["agent", "a'b"]),
        );
        assert_eq!(
            cmd,
            format!("/bin/zsh -lc {}", shell_quote(&script)),
        );
        assert!(script.contains(r#"'/tmp/it'\''s'"#));
    }

    #[test]
    fn unknown_shell_falls_back_to_sh_c() {
        let cmd = remote_command("/bin/tcsh", None, &[], &argv(&["agent"])).unwrap();
        assert!(cmd.starts_with("/bin/sh -c '"));
    }

    #[test]
    fn remote_command_rejects_assignment_like_commands() {
        assert!(remote_command("/bin/sh", None, &[], &argv(&["FOO=bar"])).is_err());
        assert!(wsl_args("Ubuntu", None, "/bin/sh", &[], &argv(&["FOO=bar"])).is_err());
    }

    #[test]
    fn wsl_args_carry_distro_cwd_and_wrapped_program() {
        let args = wsl_args(
            "Ubuntu-22.04",
            Some("/home/me/proj dir"),
            "/bin/bash",
            &[],
            &argv(&["opencode", "acp"]),
        )
        .unwrap();
        assert_eq!(
            &args[..7],
            &[
                "-d", "Ubuntu-22.04", "--cd", "/home/me/proj dir", "--exec", "/bin/bash", "-lc"
            ]
        );
        assert!(args[7].ends_with("exec opencode acp"));
        let home = wsl_args("U", None, "/bin/sh", &[], &argv(&["a"])).unwrap();
        assert_eq!(home[3], "~");
    }

    #[test]
    fn auth_failures_ask_the_user_to_connect_first() {
        let loc = Location::Ssh { alias: "ts-contabo".into() };
        let msg = exit_reason(
            &loc,
            "npx",
            Some(255),
            false,
            "user@host: Permission denied (publickey,password).",
        )
        .unwrap();
        assert!(msg.contains("Connect to ts-contabo in a terminal tab first"));
        let direct = connect_error_message(
            "h",
            &SshError::AuthRequired {
                message: "x".into(),
                hint: AuthHint::PasswordRequired,
            },
        );
        assert!(direct.contains("terminal tab"));
    }

    #[test]
    fn npm_registry_missing_a_version_is_explained() {
        let loc = Location::Ssh { alias: "appdev".into() };
        // Verbatim tail from a host whose company npm mirror lags npmjs.org.
        let tail = "npm error code ETARGET\nnpm error notarget No matching version found for @anthropic-ai/claude-agent-sdk@0.3.333.\nnpm error notarget In most cases you or one of your dependencies are requesting";
        let msg = exit_reason(&loc, "npx", Some(1), false, tail).unwrap();
        assert!(msg.contains("@anthropic-ai/claude-agent-sdk@0.3.333"));
        assert!(msg.contains("NPM_CONFIG_REGISTRY=https://registry.npmjs.org/"));
    }

    #[test]
    fn missing_remote_command_and_silent_255_are_explained() {
        let loc = Location::Ssh { alias: "box".into() };
        let missing = exit_reason(&loc, "opencode", Some(127), false, "sh: 1: opencode: not found").unwrap();
        assert!(missing.contains("`opencode` was not found on box"));
        let silent = exit_reason(&loc, "npx", Some(255), false, "").unwrap();
        assert!(silent.contains("non-interactive session to box"));
        assert_eq!(exit_reason(&loc, "npx", Some(255), true, ""), None);
        assert_eq!(exit_reason(&Location::Local, "npx", Some(1), false, ""), None);
    }

    #[test]
    fn locations_describe_themselves() {
        assert_eq!(Location::Local.describe(), "local");
        assert_eq!(Location::Wsl { distro: "U".into() }.describe(), "wsl:U");
        assert_eq!(Location::Ssh { alias: "a".into() }.describe(), "ssh:a");
    }

    #[test]
    fn remote_control_socket_formatting_and_validation() {
        let sock = format_remote_control_socket([0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef]);
        assert_eq!(sock, "/tmp/terax-ctl-0123456789abcdef.sock");
        assert!(is_valid_remote_control_socket(&sock));
        assert!(!is_valid_remote_control_socket("/tmp/terax-ctl-short.sock"));
        assert!(!is_valid_remote_control_socket("/tmp/terax-ctl-0123456789ABCDEF.sock"));
        assert!(!is_valid_remote_control_socket("/tmp/terax-ctl-0123456789abcde;rm.sock"));
        assert!(!is_valid_remote_control_socket("$HOME/.cache/terax/ctl.sock"));
    }

    #[test]
    fn control_port_requires_loopback_nonzero() {
        assert_eq!(parse_control_port("127.0.0.1:45678"), Ok(45678));
        assert_eq!(parse_control_port("[::1]:54321"), Ok(54321));
        assert!(parse_control_port("0.0.0.0:45678").is_err());
        assert!(parse_control_port("192.168.1.5:45678").is_err());
        assert!(parse_control_port("127.0.0.1:0").is_err());
        assert!(parse_control_port("not-an-addr").is_err());
    }

    #[test]
    fn tilde_expansion_and_windows_wsl_conversion() {
        assert_eq!(
            expand_remote_tilde("~/.cache/terax/terax-remote", "/home/alice/"),
            "/home/alice/.cache/terax/terax-remote"
        );
        assert_eq!(
            expand_remote_tilde("/usr/local/bin/terax-remote", "/home/alice"),
            "/usr/local/bin/terax-remote"
        );
        assert_eq!(
            windows_path_to_wsl(r"C:\Program Files\Terax\terax-cli.exe"),
            Some("/mnt/c/Program Files/Terax/terax-cli.exe".into())
        );
        assert_eq!(
            windows_path_to_wsl(r"\\?\V:\terax-ai\src-tauri\binaries\terax-cli.exe"),
            Some("/mnt/v/terax-ai/src-tauri/binaries/terax-cli.exe".into())
        );
        assert_eq!(
            windows_path_to_wsl("D:/tools/terax-cli.exe"),
            Some("/mnt/d/tools/terax-cli.exe".into())
        );
        assert_eq!(windows_path_to_wsl(r"\\server\share\terax.exe"), None);
        assert_eq!(windows_path_to_wsl("relative/terax.exe"), None);
    }

    #[test]
    fn mcp_specs_for_local_wsl_and_ssh() {
        let local = build_local_mcp_spec("/opt/terax/terax-cli", "127.0.0.1:41234", "deadbeef")
            .expect("local spec");
        assert_eq!(local.name, "terax");
        assert_eq!(local.command, "/opt/terax/terax-cli");
        assert_eq!(local.args, vec!["mcp"]);
        assert_eq!(
            local.env,
            vec![
                AcpMcpEnvVar {
                    name: "TERAX_CONTROL_ADDR".into(),
                    value: "127.0.0.1:41234".into(),
                },
                AcpMcpEnvVar {
                    name: "TERAX_CONTROL_TOKEN".into(),
                    value: "deadbeef".into(),
                },
            ]
        );

        let wsl = build_wsl_mcp_spec(r"C:\Terax\terax-cli.exe", "127.0.0.1:41234", "deadbeef")
            .expect("wsl spec");
        assert_eq!(wsl.command, "/mnt/c/Terax/terax-cli.exe");
        assert_eq!(wsl.args, vec!["mcp"]);
        assert!(wsl
            .env
            .iter()
            .any(|e| e.name == "WSLENV" && e.value == "TERAX_CONTROL_ADDR:TERAX_CONTROL_TOKEN"));

        let sock = "/tmp/terax-ctl-0123456789abcdef.sock";
        let ssh = build_ssh_mcp_spec(
            "~/.cache/terax/terax-remote",
            Some("/home/deploy"),
            sock,
            "tok123",
        )
        .expect("ssh spec");
        assert_eq!(ssh.name, "terax");
        assert_eq!(ssh.command, "/home/deploy/.cache/terax/terax-remote");
        assert_eq!(ssh.args, vec!["mcp", "--socket", sock, "--token", "tok123"]);
        assert!(ssh.env.is_empty());

        // Without an absolute path (unexpanded tilde), SSH spec is rejected.
        assert!(build_ssh_mcp_spec("~/.cache/terax/terax-remote", None, sock, "tok123").is_none());
    }

    #[test]
    fn remote_command_with_cleanup_removes_socket_on_exit() {
        let sock = "/tmp/terax-ctl-0123456789abcdef.sock";
        let posix = remote_command_with_socket_cleanup(
            "/bin/bash",
            Some("/srv/app"),
            &[],
            &argv(&["opencode", "acp"]),
            Some(sock),
        )
        .unwrap();
        assert!(posix.contains("trap "));
        assert!(posix.contains("rm -f /tmp/terax-ctl-0123456789abcdef.sock"));
        assert!(!posix.contains("exec opencode"));

        let fish = remote_command_with_socket_cleanup(
            "/usr/bin/fish",
            Some("/srv/app"),
            &[],
            &argv(&["opencode", "acp"]),
            Some(sock),
        )
        .unwrap();
        assert!(fish.contains("rm -f /tmp/terax-ctl-0123456789abcdef.sock"));
        assert!(fish.contains("exit $__rc"));

        assert!(remote_command_with_socket_cleanup(
            "/bin/bash",
            None,
            &[],
            &argv(&["opencode"]),
            Some("/tmp/bad;rm.sock"),
        )
        .is_err());
    }
}
