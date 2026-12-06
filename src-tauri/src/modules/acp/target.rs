//! Pure launch planning for ACP agents: validation, remote command assembly
//! and exit diagnostics. Nothing here touches the OS, so it stays testable
//! without a host.

use std::collections::HashMap;

use crate::modules::ssh::errors::{classify_stderr, SshError};
use crate::modules::ssh::session::shell_quote;

pub const MAX_ARGS: usize = 64;
pub const MAX_ARG_BYTES: usize = 16 * 1024;
pub const MAX_ENV_VARS: usize = 64;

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
            script.push_str(&format!(
                // zsh aborts on an unmatched glob (NOMATCH); `ls -d` keeps it a no-op in every POSIX shell.
                "PATH=\"$PATH:{dirs}\"; for d in $(ls -d \"$HOME\"/.nvm/versions/node/*/bin 2>/dev/null); do PATH=\"$PATH:$d\"; done; export PATH; "
            ));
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

    // zsh's NOMATCH turned an unmatched nvm glob into a fatal error on hosts without nvm.
    #[test]
    fn nvm_glob_cannot_abort_zsh_when_unmatched() {
        let script = exec_script(ShellFlavor::Posix, None, &[], &argv(&["opencode", "acp"]));
        assert!(script.contains("$(ls -d \"$HOME\"/.nvm/versions/node/*/bin 2>/dev/null)"));
        assert!(!script.contains("in \"$HOME\"/.nvm"));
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
}
