use std::env;
use std::path::PathBuf;
#[cfg(unix)]
use std::io::BufReader;
#[cfg(unix)]
use std::os::unix::net::UnixStream;
#[cfg(unix)]
use std::time::Duration;

#[cfg(unix)]
use serde_json::Value;

#[cfg(unix)]
const WRITE_TIMEOUT: Duration = Duration::from_secs(7);

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct McpConfig {
    pub socket_path: PathBuf,
    pub token: String,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum McpCliAction {
    Help,
    Run(McpConfig),
}

pub(crate) fn run_from_args(args: &[String]) {
    let env_socket = env::var("TERAX_CONTROL_SOCKET").ok();
    let env_token = env::var("TERAX_CONTROL_TOKEN").ok();
    let action = match parse_mcp_args(args, env_socket.as_deref(), env_token.as_deref()) {
        Ok(action) => action,
        Err(message) => {
            eprintln!("terax-remote mcp: {message}");
            print_usage();
            std::process::exit(2);
        }
    };
    match action {
        McpCliAction::Help => print_usage(),
        McpCliAction::Run(config) => run_server(config),
    }
}

fn print_usage() {
    eprintln!("Usage: terax-remote mcp [--socket <path>] [--token <hex>]");
    eprintln!("Environment fallbacks: TERAX_CONTROL_SOCKET, TERAX_CONTROL_TOKEN");
}

pub(crate) fn parse_mcp_args(
    args: &[String],
    env_socket: Option<&str>,
    env_token: Option<&str>,
) -> Result<McpCliAction, String> {
    let mut cli_socket: Option<&str> = None;
    let mut cli_token: Option<&str> = None;
    let mut index = 0;
    while index < args.len() {
        let arg = args[index].as_str();
        match arg {
            "--help" | "-h" => return Ok(McpCliAction::Help),
            "--socket" => {
                index += 1;
                let value = args
                    .get(index)
                    .map(String::as_str)
                    .ok_or_else(|| "--socket requires a path".to_string())?;
                cli_socket = Some(value);
            }
            "--token" => {
                index += 1;
                let value = args
                    .get(index)
                    .map(String::as_str)
                    .ok_or_else(|| "--token requires a hex token".to_string())?;
                cli_token = Some(value);
            }
            _ if arg.starts_with("--socket=") => {
                cli_socket = Some(&arg["--socket=".len()..]);
            }
            _ if arg.starts_with("--token=") => {
                cli_token = Some(&arg["--token=".len()..]);
            }
            other => return Err(format!("unknown argument '{other}'")),
        }
        index += 1;
    }

    let socket = cli_socket
        .or(env_socket)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "missing --socket or TERAX_CONTROL_SOCKET".to_string())?;
    if socket.contains('\0') {
        return Err("control socket path must not contain NUL bytes".to_string());
    }

    let token = cli_token
        .or(env_token)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "missing --token or TERAX_CONTROL_TOKEN".to_string())?;
    if token.len() > 256 || !token.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("control token must be 1-256 ASCII hex digits".to_string());
    }

    Ok(McpCliAction::Run(McpConfig {
        socket_path: PathBuf::from(socket),
        token: token.to_string(),
    }))
}

#[cfg(unix)]
struct UnixControlTransport {
    socket_path: PathBuf,
    token: String,
}

#[cfg(unix)]
impl terax_mcp::ControlTransport for UnixControlTransport {
    fn call(
        &self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<Value, terax_mcp::ControlCallError> {
        let mut stream = UnixStream::connect(&self.socket_path).map_err(|error| {
            terax_mcp::ControlCallError::new(
                "socket_unavailable",
                format!(
                    "could not connect to Terax control socket {}: {error}",
                    self.socket_path.display()
                ),
            )
        })?;
        stream.set_read_timeout(Some(timeout)).ok();
        stream.set_write_timeout(Some(WRITE_TIMEOUT)).ok();
        let request = terax_mcp::wire::build_request(self.token.clone(), method, params);
        terax_mcp::wire::exchange(&mut stream, &request)
    }
}

#[cfg(unix)]
fn run_server(config: McpConfig) {
    let transport = UnixControlTransport {
        socket_path: config.socket_path,
        token: config.token,
    };
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    if let Err(error) = terax_mcp::serve_stdio(
        BufReader::new(stdin.lock()),
        stdout.lock(),
        &transport,
        env!("CARGO_PKG_VERSION"),
    ) {
        eprintln!("terax-remote mcp: {error}");
        std::process::exit(1);
    }
}

#[cfg(not(unix))]
fn run_server(_config: McpConfig) {
    eprintln!("terax-remote mcp over UNIX sockets is only supported on unix hosts");
    std::process::exit(2);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(values: &[&str]) -> Vec<String> {
        values.iter().map(|s| (*s).to_string()).collect()
    }

    #[test]
    fn parses_cli_flags_and_prefers_them_over_env() {
        let tok_cli = "a".repeat(64);
        let tok_env = "b".repeat(64);
        let parsed = parse_mcp_args(
            &args(&["--socket", "/tmp/cli.sock", "--token", &tok_cli]),
            Some("/tmp/env.sock"),
            Some(&tok_env),
        )
        .expect("parse cli flags");
        assert_eq!(
            parsed,
            McpCliAction::Run(McpConfig {
                socket_path: PathBuf::from("/tmp/cli.sock"),
                token: tok_cli,
            })
        );
    }

    #[test]
    fn falls_back_to_env_vars_and_supports_equals_syntax() {
        let tok = "deadbeef".repeat(8);
        let parsed = parse_mcp_args(&args(&[]), Some("/run/user/1000/terax.sock"), Some(&tok))
            .expect("parse env fallback");
        assert_eq!(
            parsed,
            McpCliAction::Run(McpConfig {
                socket_path: PathBuf::from("/run/user/1000/terax.sock"),
                token: tok.clone(),
            })
        );

        let eq_parsed = parse_mcp_args(
            &args(&[&format!("--socket=/tmp/eq.sock"), &format!("--token={tok}")]),
            None,
            None,
        )
        .expect("parse equals syntax");
        assert_eq!(
            eq_parsed,
            McpCliAction::Run(McpConfig {
                socket_path: PathBuf::from("/tmp/eq.sock"),
                token: tok,
            })
        );
    }

    #[test]
    fn rejects_missing_or_malformed_mcp_options() {
        assert!(parse_mcp_args(&args(&[]), None, None).is_err());
        assert!(parse_mcp_args(&args(&["--socket", "/tmp/a.sock"]), None, Some("not-hex!")).is_err());
        assert!(parse_mcp_args(&args(&["--unknown"]), Some("/tmp/a.sock"), Some("abcd")).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn unix_transport_round_trips_control_protocol() {
        use std::io::{BufRead, Cursor, Write};
        use std::os::unix::net::UnixListener;
        use terax_control_protocol::{ControlRequest, ControlResponse, PROTOCOL_VERSION};

        let dir = tempfile::tempdir().expect("tempdir");
        let sock_path = dir.path().join("control.sock");
        let listener = UnixListener::bind(&sock_path).expect("bind unix socket");
        let token = "c".repeat(64);
        let expected_token = token.clone();

        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            let mut reader = BufReader::new(stream.try_clone().expect("clone stream"));
            let mut line = String::new();
            reader.read_line(&mut line).expect("read request");
            let req: ControlRequest = serde_json::from_str(&line).expect("decode request");
            assert_eq!(req.protocol, PROTOCOL_VERSION);
            assert_eq!(req.token, expected_token);
            assert_eq!(req.method, "terminal_list");
            let resp = ControlResponse::success(req.id, serde_json::json!({ "terminals": [] }));
            let mut out = serde_json::to_vec(&resp).expect("encode response");
            out.push(b'\n');
            stream.write_all(&out).expect("write response");
            stream.flush().expect("flush");
        });

        let transport = UnixControlTransport {
            socket_path: sock_path,
            token,
        };
        let input = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"terminal_list\",\"arguments\":{}}}\n";
        let mut output = Vec::new();
        terax_mcp::serve_stdio(Cursor::new(input.as_bytes()), &mut output, &transport, "0.9.0")
            .expect("serve_stdio");
        server.join().expect("server thread");

        let resp: Value = serde_json::from_slice(&output).expect("parse mcp response");
        assert_eq!(resp["id"], 1);
        assert!(resp["result"].get("isError").is_none());
        let text = resp["result"]["content"][0]["text"].as_str().unwrap();
        assert!(text.contains("\"terminals\""));
    }
}
