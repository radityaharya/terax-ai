use std::io::{self, BufRead, Read, Write};
use std::time::Duration;

use serde_json::Value;

pub mod protocol;
pub mod tools;
pub mod wire;

pub const MCP_PROTOCOL_VERSION: &str = "2025-06-18";
pub const MAX_TOOL_OUTPUT_BYTES: usize = 32 * 1024;
pub const MAX_MCP_LINE_BYTES: usize = 1024 * 1024;
pub const MAX_CONTROL_RESPONSE_BYTES: usize = 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ControlCallError {
    pub code: String,
    pub message: String,
}

impl ControlCallError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}

pub trait ControlTransport {
    fn call(
        &self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<Value, ControlCallError>;
}

pub fn serve_stdio<R: BufRead, W: Write, T: ControlTransport>(
    reader: R,
    writer: W,
    transport: &T,
    server_version: &str,
) -> io::Result<()> {
    serve_stdio_with_limit(
        reader,
        writer,
        transport,
        server_version,
        MAX_TOOL_OUTPUT_BYTES,
    )
}

pub fn serve_stdio_with_limit<R: BufRead, W: Write, T: ControlTransport>(
    mut reader: R,
    mut writer: W,
    transport: &T,
    server_version: &str,
    max_output_bytes: usize,
) -> io::Result<()> {
    let mut raw = Vec::new();
    loop {
        raw.clear();
        let read = reader
            .by_ref()
            .take((MAX_MCP_LINE_BYTES + 1) as u64)
            .read_until(b'\n', &mut raw)?;
        if read == 0 {
            break;
        }
        if raw.len() > MAX_MCP_LINE_BYTES {
            if raw.last() != Some(&b'\n') {
                drain_to_newline(&mut reader)?;
            }
            let response = protocol::json_rpc_error(
                Value::Null,
                -32600,
                format!("Invalid Request: message exceeds {MAX_MCP_LINE_BYTES} bytes"),
            );
            if !write_json_line(&mut writer, &response)? {
                break;
            }
            continue;
        }
        let line = match std::str::from_utf8(&raw) {
            Ok(text) => text,
            Err(error) => {
                let response = protocol::json_rpc_error(
                    Value::Null,
                    -32700,
                    format!("Parse error: invalid UTF-8 ({error})"),
                );
                if !write_json_line(&mut writer, &response)? {
                    break;
                }
                continue;
            }
        };
        if let Some(response) =
            protocol::handle_message_line(line, transport, server_version, max_output_bytes)
        {
            if !write_json_line(&mut writer, &response)? {
                break;
            }
        }
    }
    Ok(())
}

fn drain_to_newline<R: BufRead>(reader: &mut R) -> io::Result<()> {
    let mut discard = Vec::new();
    loop {
        discard.clear();
        let n = reader.read_until(b'\n', &mut discard)?;
        if n == 0 || discard.last() == Some(&b'\n') {
            return Ok(());
        }
    }
}

fn write_json_line<W: Write>(writer: &mut W, value: &Value) -> io::Result<bool> {
    let mut bytes = serde_json::to_vec(value)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
    bytes.push(b'\n');
    match writer.write_all(&bytes).and_then(|()| writer.flush()) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::BrokenPipe => Ok(false),
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::cell::RefCell;
    use std::io::Cursor;

    type FakeHandler = Box<dyn Fn(&str, &Value) -> Result<Value, ControlCallError>>;

    struct FakeCall {
        method: String,
        params: Value,
        timeout: Duration,
    }

    struct FakeTransport {
        calls: RefCell<Vec<FakeCall>>,
        handler: FakeHandler,
    }

    impl FakeTransport {
        fn new(
            handler: impl Fn(&str, &Value) -> Result<Value, ControlCallError> + 'static,
        ) -> Self {
            Self {
                calls: RefCell::new(Vec::new()),
                handler: Box::new(handler),
            }
        }
    }

    impl ControlTransport for FakeTransport {
        fn call(
            &self,
            method: &str,
            params: Value,
            timeout: Duration,
        ) -> Result<Value, ControlCallError> {
            self.calls.borrow_mut().push(FakeCall {
                method: method.to_string(),
                params: params.clone(),
                timeout,
            });
            (self.handler)(method, &params)
        }
    }

    fn run_session(
        requests: &[Value],
        transport: &FakeTransport,
        max_output_bytes: usize,
    ) -> Vec<Value> {
        let mut input = String::new();
        for req in requests {
            input.push_str(&serde_json::to_string(req).unwrap());
            input.push('\n');
        }
        let mut output = Vec::new();
        serve_stdio_with_limit(
            Cursor::new(input.into_bytes()),
            &mut output,
            transport,
            "0.9.0",
            max_output_bytes,
        )
        .expect("serve_stdio succeeded");
        let text = String::from_utf8(output).expect("valid utf8 output");
        text.lines()
            .map(|line| serde_json::from_str(line).expect("valid json line"))
            .collect()
    }

    #[test]
    fn initialize_tools_list_and_tools_call_round_trip() {
        let transport = FakeTransport::new(|method, params| match method {
            "terminal_list" => Ok(json!({
                "terminals": [
                    {
                        "terminal_id": "leaf-1",
                        "tab_id": 1,
                        "title": "zsh",
                        "cwd": "/repo",
                        "host": null,
                        "kind": "local",
                        "focused": true,
                        "running": false,
                        "private": false
                    }
                ]
            })),
            "terminal_key" => {
                assert_eq!(params["terminal_id"], "leaf-1");
                assert_eq!(params["keys"], json!(["ctrl+c"]));
                Ok(json!({}))
            }
            "terminal_run" => {
                assert_eq!(params["command"], "echo hi");
                assert_eq!(params["timeout_ms"], 5000);
                Ok(json!({
                    "terminal_id": "leaf-1",
                    "output": "hi\n",
                    "exit_code": 0,
                    "timed_out": false
                }))
            }
            other => Err(ControlCallError::new("unknown_method", other)),
        });

        let responses = run_session(
            &[
                json!({
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "initialize",
                    "params": {
                        "protocolVersion": "2025-06-18",
                        "capabilities": {},
                        "clientInfo": { "name": "test-client", "version": "1.0" }
                    }
                }),
                json!({
                    "jsonrpc": "2.0",
                    "method": "notifications/initialized"
                }),
                json!({
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "ping"
                }),
                json!({
                    "jsonrpc": "2.0",
                    "id": 3,
                    "method": "tools/list"
                }),
                json!({
                    "jsonrpc": "2.0",
                    "id": "call-list",
                    "method": "tools/call",
                    "params": { "name": "terminal_list", "arguments": {} }
                }),
                json!({
                    "jsonrpc": "2.0",
                    "id": "call-keys",
                    "method": "tools/call",
                    "params": {
                        "name": "terminal_send_keys",
                        "arguments": { "terminal_id": "leaf-1", "keys": ["ctrl+c"] }
                    }
                }),
                json!({
                    "jsonrpc": "2.0",
                    "id": "call-run",
                    "method": "tools/call",
                    "params": {
                        "name": "terminal_run",
                        "arguments": { "terminal_id": "leaf-1", "command": "echo hi", "timeout_ms": 5000 }
                    }
                }),
            ],
            &transport,
            MAX_TOOL_OUTPUT_BYTES,
        );

        // Notification produces no response: 7 messages -> 6 responses.
        assert_eq!(responses.len(), 6);

        // initialize
        assert_eq!(responses[0]["id"], 1);
        assert_eq!(responses[0]["result"]["protocolVersion"], "2025-06-18");
        assert_eq!(responses[0]["result"]["serverInfo"]["name"], "terax");
        assert_eq!(responses[0]["result"]["serverInfo"]["version"], "0.9.0");
        assert!(responses[0]["result"]["capabilities"]["tools"].is_object());

        // ping
        assert_eq!(responses[1]["id"], 2);
        assert_eq!(responses[1]["result"], json!({}));

        // tools/list
        let tools = responses[2]["result"]["tools"].as_array().unwrap();
        let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(
            names,
            vec![
                "terminal_list",
                "terminal_read",
                "terminal_write",
                "terminal_send_keys",
                "terminal_run",
                "terminal_wait",
                "terminal_open",
            ]
        );

        // terminal_list
        assert_eq!(responses[3]["id"], "call-list");
        assert!(responses[3]["result"].get("isError").is_none());
        let list_text = responses[3]["result"]["content"][0]["text"]
            .as_str()
            .unwrap();
        assert!(list_text.contains("leaf-1"));

        // terminal_send_keys -> control method terminal_key
        assert_eq!(responses[4]["id"], "call-keys");
        assert!(responses[4]["result"].get("isError").is_none());

        // terminal_run
        assert_eq!(responses[5]["id"], "call-run");
        let run_text = responses[5]["result"]["content"][0]["text"]
            .as_str()
            .unwrap();
        assert!(run_text.contains("terminal_id: leaf-1"));
        assert!(run_text.contains("exit_code: 0"));
        assert!(run_text.contains("hi\n"));

        // Verify recorded transport calls and dynamic timeout for terminal_run.
        let calls = transport.calls.borrow();
        assert_eq!(calls.len(), 3);
        assert_eq!(calls[0].method, "terminal_list");
        assert_eq!(calls[0].params, json!({}));
        assert_eq!(calls[1].method, "terminal_key");
        assert_eq!(calls[1].params["keys"], json!(["ctrl+c"]));
        assert_eq!(calls[2].method, "terminal_run");
        assert_eq!(calls[2].params["command"], "echo hi");
        assert_eq!(calls[2].timeout, Duration::from_secs(20));
    }

    #[test]
    fn maps_unknown_methods_and_tool_errors() {
        let transport = FakeTransport::new(|method, _| match method {
            "terminal_read" => Err(ControlCallError::new(
                "terminal_private",
                "terminal is marked private",
            )),
            _ => Ok(json!({})),
        });

        let responses = run_session(
            &[
                json!({
                    "jsonrpc": "2.0",
                    "id": 10,
                    "method": "resources/list"
                }),
                json!({
                    "jsonrpc": "2.0",
                    "id": 11,
                    "method": "tools/call",
                    "params": {
                        "name": "terminal_read",
                        "arguments": { "terminal_id": "priv-1" }
                    }
                }),
                json!({
                    "jsonrpc": "2.0",
                    "id": 12,
                    "method": "tools/call",
                    "params": {
                        "name": "terminal_read",
                        "arguments": { "terminal_id": "priv-1", "lines": 5000 }
                    }
                }),
                json!({
                    "jsonrpc": "2.0",
                    "id": 13,
                    "method": "tools/call",
                    "params": {
                        "name": "nonexistent_tool",
                        "arguments": {}
                    }
                }),
            ],
            &transport,
            MAX_TOOL_OUTPUT_BYTES,
        );

        assert_eq!(responses.len(), 4);

        // Unknown method -> -32601
        assert_eq!(responses[0]["id"], 10);
        assert_eq!(responses[0]["error"]["code"], -32601);

        // Control error -> MCP isError content
        assert_eq!(responses[1]["id"], 11);
        assert_eq!(responses[1]["result"]["isError"], true);
        let err_text = responses[1]["result"]["content"][0]["text"]
            .as_str()
            .unwrap();
        assert!(err_text.contains("terminal_private"));

        // Tool argument validation error -> MCP isError content (never hits transport)
        assert_eq!(responses[2]["id"], 12);
        assert_eq!(responses[2]["result"]["isError"], true);
        assert_eq!(transport.calls.borrow().len(), 1);

        // Unknown tool -> JSON-RPC -32602
        assert_eq!(responses[3]["id"], 13);
        assert_eq!(responses[3]["error"]["code"], -32602);
    }

    #[test]
    fn truncates_oversize_tool_output_on_utf8_boundary_with_note() {
        let big_output = "é".repeat(30_000); // 60,000 bytes of 2-byte UTF-8 chars
        let transport = FakeTransport::new(move |method, _| {
            assert_eq!(method, "terminal_read");
            Ok(json!({
                "text": big_output,
                "offset": 60000,
                "running": false,
                "exit_code": 0
            }))
        });

        let responses = run_session(
            &[json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": "terminal_read",
                    "arguments": { "terminal_id": "leaf-1", "mode": "scrollback" }
                }
            })],
            &transport,
            MAX_TOOL_OUTPUT_BYTES,
        );

        let text = responses[0]["result"]["content"][0]["text"]
            .as_str()
            .unwrap();
        assert!(text.len() <= MAX_TOOL_OUTPUT_BYTES);
        assert!(text.starts_with("offset: 60000\nrunning: false\nexit_code: 0\n\n"));
        assert!(text.contains("[output truncated:"));
        assert!(text.contains("bytes omitted"));
    }

    #[test]
    fn wire_exchange_round_trips_control_envelope() {
        struct MockStream {
            written: Vec<u8>,
            read: Cursor<Vec<u8>>,
        }
        impl Read for MockStream {
            fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
                self.read.read(buf)
            }
        }
        impl Write for MockStream {
            fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
                self.written.extend_from_slice(buf);
                Ok(buf.len())
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }

        let request = wire::build_request("a".repeat(64), "terminal_list", json!({}));
        let response = terax_control_protocol::ControlResponse::success(
            request.id.clone(),
            json!({ "terminals": [] }),
        );
        let mut response_bytes = serde_json::to_vec(&response).unwrap();
        response_bytes.push(b'\n');

        let mut stream = MockStream {
            written: Vec::new(),
            read: Cursor::new(response_bytes),
        };
        let value = wire::exchange(&mut stream, &request).expect("exchange");
        assert_eq!(value, json!({ "terminals": [] }));
        assert!(stream.written.ends_with(b"\n"));
    }

    #[test]
    fn parse_error_and_blank_lines_are_handled_cleanly() {
        let transport = FakeTransport::new(|_, _| Ok(json!({})));
        let input = "\n   \nnot-json\n{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n";
        let mut output = Vec::new();
        serve_stdio(Cursor::new(input.as_bytes()), &mut output, &transport, "0.9.0")
            .expect("serve_stdio");
        let lines: Vec<Value> = String::from_utf8(output)
            .unwrap()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0]["error"]["code"], -32700);
        assert_eq!(lines[0]["id"], Value::Null);
        assert_eq!(lines[1]["id"], 1);
        assert_eq!(lines[1]["result"], json!({}));
    }

    #[test]
    fn maps_write_wait_open_and_accepts_numeric_terminal_id() {
        let transport = FakeTransport::new(|method, params| match method {
            "terminal_write" => {
                assert_eq!(params["terminal_id"], 7);
                assert_eq!(params["text"], "ls -la");
                assert_eq!(params["submit"], true);
                Ok(json!({ "written": 7 }))
            }
            "terminal_wait" => {
                assert_eq!(params["terminal_id"], "leaf-7");
                assert_eq!(params["pattern"], "ready");
                assert_eq!(params["idle_ms"], 250);
                assert_eq!(params["timeout_ms"], 10000);
                Ok(json!({
                    "matched": true,
                    "text": "server ready\n",
                    "timed_out": false
                }))
            }
            "terminal_open" => {
                assert_eq!(params["host"], "prod-box");
                assert_eq!(params["cwd"], "/srv/app");
                assert_eq!(params["title"], "deploy");
                Ok(json!({ "terminal_id": "leaf-9" }))
            }
            other => Err(ControlCallError::new("unexpected", other)),
        });

        let responses = run_session(
            &[
                json!({
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {
                        "name": "terminal_write",
                        "arguments": { "terminal_id": 7, "text": "ls -la", "submit": true }
                    }
                }),
                json!({
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "tools/call",
                    "params": {
                        "name": "terminal_wait",
                        "arguments": {
                            "terminal_id": "leaf-7",
                            "pattern": "ready",
                            "idle_ms": 250,
                            "timeout_ms": 10000
                        }
                    }
                }),
                json!({
                    "jsonrpc": "2.0",
                    "id": 3,
                    "method": "tools/call",
                    "params": {
                        "name": "terminal_open",
                        "arguments": {
                            "host": "prod-box",
                            "cwd": "/srv/app",
                            "title": "deploy"
                        }
                    }
                }),
            ],
            &transport,
            MAX_TOOL_OUTPUT_BYTES,
        );

        assert_eq!(responses.len(), 3);
        let write_text = responses[0]["result"]["content"][0]["text"].as_str().unwrap();
        assert!(write_text.contains("\"written\": 7"));
        let wait_text = responses[1]["result"]["content"][0]["text"].as_str().unwrap();
        assert!(wait_text.contains("matched: true"));
        assert!(wait_text.contains("server ready"));
        let open_text = responses[2]["result"]["content"][0]["text"].as_str().unwrap();
        assert!(open_text.contains("leaf-9"));

        let calls = transport.calls.borrow();
        assert_eq!(calls[1].timeout, Duration::from_secs(25));
    }

    #[test]
    fn oversize_stdin_line_recovers_for_subsequent_requests() {
        let transport = FakeTransport::new(|_, _| Ok(json!({})));
        let mut input = vec![b'a'; MAX_MCP_LINE_BYTES + 128];
        input.push(b'\n');
        input.extend_from_slice(b"{\"jsonrpc\":\"2.0\",\"id\":99,\"method\":\"ping\"}\n");
        let mut output = Vec::new();
        serve_stdio(Cursor::new(input), &mut output, &transport, "0.9.0").expect("serve_stdio");
        let lines: Vec<Value> = String::from_utf8(output)
            .unwrap()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0]["error"]["code"], -32600);
        assert_eq!(lines[1]["id"], 99);
        assert_eq!(lines[1]["result"], json!({}));
    }
}
