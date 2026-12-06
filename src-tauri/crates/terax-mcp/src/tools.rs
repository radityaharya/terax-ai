use serde_json::{json, Map, Value};
use terax_control_protocol::{
    MAX_TERMINAL_READ_LINES, MAX_TERMINAL_TIMEOUT_MS, METHOD_TERMINAL_KEY, METHOD_TERMINAL_LIST,
    METHOD_TERMINAL_OPEN, METHOD_TERMINAL_READ, METHOD_TERMINAL_RUN, METHOD_TERMINAL_WAIT,
    METHOD_TERMINAL_WRITE,
};

pub const TOOL_TERMINAL_LIST: &str = "terminal_list";
pub const TOOL_TERMINAL_READ: &str = "terminal_read";
pub const TOOL_TERMINAL_WRITE: &str = "terminal_write";
pub const TOOL_TERMINAL_SEND_KEYS: &str = "terminal_send_keys";
pub const TOOL_TERMINAL_RUN: &str = "terminal_run";
pub const TOOL_TERMINAL_WAIT: &str = "terminal_wait";
pub const TOOL_TERMINAL_OPEN: &str = "terminal_open";

const MAX_READ_LINES: u64 = MAX_TERMINAL_READ_LINES as u64;
const MAX_TIMEOUT_MS: u64 = MAX_TERMINAL_TIMEOUT_MS;

#[derive(Clone, Debug, PartialEq)]
pub struct MappedCall {
    pub control_method: &'static str,
    pub params: Value,
}

pub fn list_tools_value() -> Value {
    json!([
        {
            "name": TOOL_TERMINAL_LIST,
            "description": "List all open Terax terminals with their terminal_id, tab_id, title, working directory (cwd), SSH host (if remote), kind (local, ssh, or wsl), focus state, whether a command is currently running, and whether the terminal is marked private.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "required": []
            }
        },
        {
            "name": TOOL_TERMINAL_READ,
            "description": "Read the visible screen or scrollback buffer of a Terax terminal, returning text, current stream offset, cursor position, running state, and last exit code. Private terminals refuse reads.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "terminal_id": {
                        "type": "integer",
                        "minimum": 1,
                        "description": "The Terax terminal pane id from terminal_list or terminal_open."
                    },
                    "mode": {
                        "type": "string",
                        "enum": ["screen", "scrollback"],
                        "description": "Whether to read only the visible screen or include scrollback history."
                    },
                    "lines": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 2000,
                        "description": "Maximum number of lines to return (up to 2000)."
                    },
                    "since_offset": {
                        "type": "integer",
                        "minimum": 0,
                        "description": "Offset from a previous terminal_read response to read only newer output."
                    }
                },
                "required": ["terminal_id"]
            }
        },
        {
            "name": TOOL_TERMINAL_WRITE,
            "description": "Type literal text directly into a Terax terminal as if the user typed it. Use this to respond to interactive prompts or send input to a running program; set submit=true to press Enter afterward.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "terminal_id": {
                        "type": "integer",
                        "minimum": 1,
                        "description": "The Terax terminal pane id from terminal_list or terminal_open."
                    },
                    "text": {
                        "type": "string",
                        "description": "Literal text to type into the terminal."
                    },
                    "submit": {
                        "type": "boolean",
                        "description": "If true, press Enter after writing the text."
                    }
                },
                "required": ["terminal_id", "text"]
            }
        },
        {
            "name": TOOL_TERMINAL_SEND_KEYS,
            "description": "Send special keystrokes or control chords (such as ctrl+c, ctrl+d, enter, tab, escape, up, down) to a Terax terminal.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "terminal_id": {
                        "type": "integer",
                        "minimum": 1,
                        "description": "The Terax terminal pane id from terminal_list or terminal_open."
                    },
                    "keys": {
                        "type": "array",
                        "minItems": 1,
                        "items": {
                            "type": "string"
                        },
                        "description": "Ordered key names or chords to send, e.g. [\"ctrl+c\"], [\"enter\"], or [\"up\", \"enter\"]."
                    }
                },
                "required": ["terminal_id", "keys"]
            }
        },
        {
            "name": TOOL_TERMINAL_RUN,
            "description": "Run a shell command in a Terax terminal the user can see, wait for it to finish, and return output and exit code. Prefer this over your own shell when the user wants to watch, for interactive programs, long-running servers, or remote hosts.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "command": {
                        "type": "string",
                        "description": "Shell command to execute."
                    },
                    "terminal_id": {
                        "type": "integer",
                        "minimum": 1,
                        "description": "Existing terminal id to run the command in. Omit or set new=true to open a new terminal."
                    },
                    "timeout_ms": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 600000,
                        "description": "Maximum time in milliseconds to wait for the command to finish (up to 600000)."
                    },
                    "new": {
                        "type": "boolean",
                        "description": "If true, open a new Terax terminal to run this command."
                    },
                    "cwd": {
                        "type": "string",
                        "description": "Working directory for the command or newly opened terminal."
                    }
                },
                "required": ["command"]
            }
        },
        {
            "name": TOOL_TERMINAL_WAIT,
            "description": "Wait for a Terax terminal's output to match a regular expression or become idle, returning whether it matched, the captured text, and whether it timed out.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "terminal_id": {
                        "type": "integer",
                        "minimum": 1,
                        "description": "The Terax terminal pane id from terminal_list or terminal_open."
                    },
                    "pattern": {
                        "type": "string",
                        "description": "Regular expression to wait for in terminal output."
                    },
                    "idle_ms": {
                        "type": "integer",
                        "minimum": 0,
                        "description": "Wait until terminal output has been idle for at least this many milliseconds."
                    },
                    "timeout_ms": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 600000,
                        "description": "Maximum time in milliseconds to wait before timing out (up to 600000)."
                    }
                },
                "required": ["terminal_id"]
            }
        },
        {
            "name": TOOL_TERMINAL_OPEN,
            "description": "Open a new visible Terax terminal tab or pane (locally or on a configured SSH host) and return its terminal_id.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "host": {
                        "type": "string",
                        "description": "SSH host alias or id to open a remote terminal on. Omit for a local terminal."
                    },
                    "cwd": {
                        "type": "string",
                        "description": "Initial working directory."
                    },
                    "title": {
                        "type": "string",
                        "description": "Optional title for the new terminal."
                    }
                },
                "required": []
            }
        }
    ])
}

pub fn is_known_tool(name: &str) -> bool {
    matches!(
        name,
        TOOL_TERMINAL_LIST
            | TOOL_TERMINAL_READ
            | TOOL_TERMINAL_WRITE
            | TOOL_TERMINAL_SEND_KEYS
            | TOOL_TERMINAL_RUN
            | TOOL_TERMINAL_WAIT
            | TOOL_TERMINAL_OPEN
    )
}

pub fn map_tool_call(name: &str, args: &Map<String, Value>) -> Result<MappedCall, String> {
    match name {
        TOOL_TERMINAL_LIST => Ok(MappedCall {
            control_method: METHOD_TERMINAL_LIST,
            params: Value::Object(Map::new()),
        }),
        TOOL_TERMINAL_READ => {
            let mut params = Map::new();
            params.insert("terminal_id".into(), require_terminal_id(args)?);
            if let Some(mode) = optional_str(args, "mode")? {
                if mode != "screen" && mode != "scrollback" {
                    return Err("mode must be \"screen\" or \"scrollback\"".into());
                }
                params.insert("mode".into(), Value::String(mode.to_string()));
            }
            if let Some(lines) = optional_u64(args, "lines")? {
                if lines == 0 || lines > MAX_READ_LINES {
                    return Err(format!("lines must be between 1 and {MAX_READ_LINES}"));
                }
                params.insert("lines".into(), json!(lines));
            }
            if let Some(since_offset) = optional_u64(args, "since_offset")? {
                params.insert("since_offset".into(), json!(since_offset));
            }
            Ok(MappedCall {
                control_method: METHOD_TERMINAL_READ,
                params: Value::Object(params),
            })
        }
        TOOL_TERMINAL_WRITE => {
            let mut params = Map::new();
            params.insert("terminal_id".into(), require_terminal_id(args)?);
            let text = args
                .get("text")
                .and_then(Value::as_str)
                .ok_or_else(|| "text must be a string".to_string())?;
            params.insert("text".into(), Value::String(text.to_string()));
            if let Some(submit) = optional_bool(args, "submit")? {
                params.insert("submit".into(), Value::Bool(submit));
            }
            Ok(MappedCall {
                control_method: METHOD_TERMINAL_WRITE,
                params: Value::Object(params),
            })
        }
        TOOL_TERMINAL_SEND_KEYS => {
            let mut params = Map::new();
            params.insert("terminal_id".into(), require_terminal_id(args)?);
            let raw_keys = args
                .get("keys")
                .and_then(Value::as_array)
                .ok_or_else(|| "keys must be a non-empty array of strings".to_string())?;
            if raw_keys.is_empty() {
                return Err("keys must be a non-empty array of strings".into());
            }
            let mut keys = Vec::with_capacity(raw_keys.len());
            for item in raw_keys {
                let key = item
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "each entry in keys must be a non-empty string".to_string())?;
                keys.push(Value::String(key.to_string()));
            }
            params.insert("keys".into(), Value::Array(keys));
            Ok(MappedCall {
                control_method: METHOD_TERMINAL_KEY,
                params: Value::Object(params),
            })
        }
        TOOL_TERMINAL_RUN => {
            let mut params = Map::new();
            let command = args
                .get("command")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "command must be a non-empty string".to_string())?;
            params.insert("command".into(), Value::String(command.to_string()));
            if let Some(terminal_id) = optional_terminal_id(args)? {
                params.insert("terminal_id".into(), terminal_id);
            }
            if let Some(timeout_ms) = optional_u64(args, "timeout_ms")? {
                if timeout_ms == 0 || timeout_ms > MAX_TIMEOUT_MS {
                    return Err(format!("timeout_ms must be between 1 and {MAX_TIMEOUT_MS}"));
                }
                params.insert("timeout_ms".into(), json!(timeout_ms));
            }
            if let Some(open_new) = optional_bool(args, "new")? {
                params.insert("new".into(), Value::Bool(open_new));
            }
            if let Some(cwd) = optional_non_empty_str(args, "cwd")? {
                params.insert("cwd".into(), Value::String(cwd.to_string()));
            }
            Ok(MappedCall {
                control_method: METHOD_TERMINAL_RUN,
                params: Value::Object(params),
            })
        }
        TOOL_TERMINAL_WAIT => {
            let mut params = Map::new();
            params.insert("terminal_id".into(), require_terminal_id(args)?);
            if let Some(pattern) = optional_str(args, "pattern")? {
                params.insert("pattern".into(), Value::String(pattern.to_string()));
            }
            if let Some(idle_ms) = optional_u64(args, "idle_ms")? {
                params.insert("idle_ms".into(), json!(idle_ms));
            }
            if let Some(timeout_ms) = optional_u64(args, "timeout_ms")? {
                if timeout_ms == 0 || timeout_ms > MAX_TIMEOUT_MS {
                    return Err(format!("timeout_ms must be between 1 and {MAX_TIMEOUT_MS}"));
                }
                params.insert("timeout_ms".into(), json!(timeout_ms));
            }
            Ok(MappedCall {
                control_method: METHOD_TERMINAL_WAIT,
                params: Value::Object(params),
            })
        }
        TOOL_TERMINAL_OPEN => {
            let mut params = Map::new();
            if let Some(host) = optional_non_empty_str(args, "host")? {
                params.insert("host".into(), Value::String(host.to_string()));
            }
            if let Some(cwd) = optional_non_empty_str(args, "cwd")? {
                params.insert("cwd".into(), Value::String(cwd.to_string()));
            }
            if let Some(title) = optional_str(args, "title")? {
                params.insert("title".into(), Value::String(title.to_string()));
            }
            Ok(MappedCall {
                control_method: METHOD_TERMINAL_OPEN,
                params: Value::Object(params),
            })
        }
        _ => Err(format!("unknown tool: {name}")),
    }
}

pub fn format_tool_result(tool_name: &str, result: &Value, max_bytes: usize) -> String {
    let raw = match tool_name {
        TOOL_TERMINAL_READ => format_with_body(
            result,
            "text",
            &["offset", "running", "exit_code", "cursor"],
        ),
        TOOL_TERMINAL_RUN => format_with_body(
            result,
            "output",
            &["terminal_id", "exit_code", "timed_out"],
        ),
        TOOL_TERMINAL_WAIT => format_with_body(result, "text", &["matched", "timed_out"]),
        _ => serde_json::to_string_pretty(result).unwrap_or_else(|_| result.to_string()),
    };
    truncate_tail(&raw, max_bytes)
}

fn format_with_body(result: &Value, body_key: &str, preferred_meta_keys: &[&str]) -> String {
    let Some(obj) = result.as_object() else {
        return serde_json::to_string_pretty(result).unwrap_or_else(|_| result.to_string());
    };
    let Some(body) = obj.get(body_key).and_then(Value::as_str) else {
        return serde_json::to_string_pretty(result).unwrap_or_else(|_| result.to_string());
    };

    let mut header_lines = Vec::new();
    for &key in preferred_meta_keys {
        if let Some(val) = obj.get(key) {
            header_lines.push(format!("{key}: {}", format_meta_value(val)));
        }
    }
    let mut extra_keys: Vec<&String> = obj
        .keys()
        .filter(|k| k.as_str() != body_key && !preferred_meta_keys.contains(&k.as_str()))
        .collect();
    extra_keys.sort();
    for key in extra_keys {
        if let Some(val) = obj.get(key) {
            header_lines.push(format!("{key}: {}", format_meta_value(val)));
        }
    }

    if header_lines.is_empty() {
        body.to_string()
    } else if body.is_empty() {
        header_lines.join("\n")
    } else {
        format!("{}\n\n{body}", header_lines.join("\n"))
    }
}

fn format_meta_value(value: &Value) -> String {
    match value {
        Value::Null => "null".to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

pub fn truncate_tail(text: &str, max_bytes: usize) -> String {
    if text.len() <= max_bytes {
        return text.to_string();
    }
    let worst_note = format!(
        "\n\n[output truncated: {} bytes omitted (limit {} bytes)]",
        text.len(),
        max_bytes
    );
    if max_bytes <= worst_note.len() {
        let cut = floor_char_boundary(text, max_bytes);
        return text[..cut].to_string();
    }
    let budget = max_bytes - worst_note.len();
    let cut = floor_char_boundary(text, budget);
    let omitted = text.len() - cut;
    let note = format!(
        "\n\n[output truncated: {omitted} bytes omitted (limit {max_bytes} bytes)]"
    );
    let mut out = String::with_capacity(cut + note.len());
    out.push_str(&text[..cut]);
    out.push_str(&note);
    out
}

fn floor_char_boundary(s: &str, mut index: usize) -> usize {
    if index >= s.len() {
        return s.len();
    }
    while index > 0 && !s.is_char_boundary(index) {
        index -= 1;
    }
    index
}

fn require_terminal_id(args: &Map<String, Value>) -> Result<Value, String> {
    optional_terminal_id(args)?.ok_or_else(|| "terminal_id is required".to_string())
}

fn optional_terminal_id(args: &Map<String, Value>) -> Result<Option<Value>, String> {
    let Some(value) = args.get("terminal_id") else {
        return Ok(None);
    };
    if value.is_null() {
        return Ok(None);
    }
    // Accept non-empty string or non-negative integer so the wire format
    // stays compatible regardless of how the frontend formats pane leaf ids.
    match value {
        Value::String(s) if !s.is_empty() => Ok(Some(Value::String(s.clone()))),
        Value::Number(n) if n.as_u64().is_some() => Ok(Some(value.clone())),
        _ => Err("terminal_id must be a non-empty string or non-negative integer".into()),
    }
}

fn optional_str<'a>(args: &'a Map<String, Value>, key: &str) -> Result<Option<&'a str>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.as_str())),
        Some(_) => Err(format!("{key} must be a string")),
    }
}

fn optional_non_empty_str<'a>(
    args: &'a Map<String, Value>,
    key: &str,
) -> Result<Option<&'a str>, String> {
    match optional_str(args, key)? {
        None => Ok(None),
        Some("") => Err(format!("{key} must be a non-empty string")),
        Some(s) => Ok(Some(s)),
    }
}

fn optional_u64(args: &Map<String, Value>, key: &str) -> Result<Option<u64>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(n)) => n
            .as_u64()
            .map(Some)
            .ok_or_else(|| format!("{key} must be a non-negative integer")),
        Some(_) => Err(format!("{key} must be a non-negative integer")),
    }
}

fn optional_bool(args: &Map<String, Value>, key: &str) -> Result<Option<bool>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Bool(b)) => Ok(Some(*b)),
        Some(_) => Err(format!("{key} must be a boolean")),
    }
}
