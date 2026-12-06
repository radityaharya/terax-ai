use serde_json::{json, Map, Value};

use crate::tools::{format_tool_result, is_known_tool, list_tools_value, map_tool_call, truncate_tail};
use crate::wire::request_timeout_for;
use crate::{ControlTransport, MAX_TOOL_OUTPUT_BYTES, MCP_PROTOCOL_VERSION};

const SUPPORTED_PROTOCOL_VERSIONS: &[&str] = &[MCP_PROTOCOL_VERSION, "2025-03-26", "2024-11-05"];

const ERR_PARSE_ERROR: i64 = -32700;
const ERR_INVALID_REQUEST: i64 = -32600;
const ERR_METHOD_NOT_FOUND: i64 = -32601;
const ERR_INVALID_PARAMS: i64 = -32602;

pub fn handle_message_line<T: ControlTransport>(
    line: &str,
    transport: &T,
    server_version: &str,
    max_output_bytes: usize,
) -> Option<Value> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }

    let message: Value = match serde_json::from_str(trimmed) {
        Ok(value) => value,
        Err(error) => {
            return Some(json_rpc_error(
                Value::Null,
                ERR_PARSE_ERROR,
                format!("Parse error: {error}"),
            ));
        }
    };

    let Some(obj) = message.as_object() else {
        return Some(json_rpc_error(
            Value::Null,
            ERR_INVALID_REQUEST,
            "Invalid Request: expected a JSON object",
        ));
    };

    let id = match obj.get("id") {
        None => None,
        Some(value) if is_valid_id(value) => Some(value.clone()),
        Some(_) => {
            return Some(json_rpc_error(
                Value::Null,
                ERR_INVALID_REQUEST,
                "Invalid Request: id must be a string, number, or null",
            ));
        }
    };

    let jsonrpc = obj.get("jsonrpc").and_then(Value::as_str);
    if jsonrpc != Some("2.0") {
        return id.map(|id| {
            json_rpc_error(
                id,
                ERR_INVALID_REQUEST,
                "Invalid Request: jsonrpc must be \"2.0\"",
            )
        });
    }

    let Some(method) = obj.get("method").and_then(Value::as_str) else {
        return id.map(|id| {
            json_rpc_error(
                id,
                ERR_INVALID_REQUEST,
                "Invalid Request: method must be a string",
            )
        });
    };

    let params = obj.get("params");

    // Notifications carry no id and must never receive a response.
    let Some(id) = id else {
        handle_notification(method);
        return None;
    };

    Some(handle_request(
        id,
        method,
        params,
        transport,
        server_version,
        max_output_bytes,
    ))
}

fn handle_notification(method: &str) {
    match method {
        "notifications/initialized" | "notifications/cancelled" => {}
        _ => {}
    }
}

fn handle_request<T: ControlTransport>(
    id: Value,
    method: &str,
    params: Option<&Value>,
    transport: &T,
    server_version: &str,
    max_output_bytes: usize,
) -> Value {
    match method {
        "initialize" => handle_initialize(id, params, server_version),
        "ping" => json_rpc_result(id, json!({})),
        "tools/list" => json_rpc_result(id, json!({ "tools": list_tools_value() })),
        "tools/call" => handle_tools_call(id, params, transport, max_output_bytes),
        _ => json_rpc_error(
            id,
            ERR_METHOD_NOT_FOUND,
            format!("Method not found: {method}"),
        ),
    }
}

fn handle_initialize(id: Value, params: Option<&Value>, server_version: &str) -> Value {
    let requested = params
        .and_then(Value::as_object)
        .and_then(|obj| obj.get("protocolVersion"))
        .and_then(Value::as_str);
    let protocol_version = requested
        .filter(|v| SUPPORTED_PROTOCOL_VERSIONS.contains(v))
        .unwrap_or(MCP_PROTOCOL_VERSION);

    json_rpc_result(
        id,
        json!({
            "protocolVersion": protocol_version,
            "capabilities": {
                "tools": {
                    "listChanged": false
                }
            },
            "serverInfo": {
                "name": "terax",
                "version": server_version
            }
        }),
    )
}

fn handle_tools_call<T: ControlTransport>(
    id: Value,
    params: Option<&Value>,
    transport: &T,
    max_output_bytes: usize,
) -> Value {
    let Some(obj) = params.and_then(Value::as_object) else {
        return json_rpc_error(
            id,
            ERR_INVALID_PARAMS,
            "Invalid params: tools/call requires a JSON object",
        );
    };

    let Some(name) = obj.get("name").and_then(Value::as_str) else {
        return json_rpc_error(
            id,
            ERR_INVALID_PARAMS,
            "Invalid params: tools/call requires string field \"name\"",
        );
    };

    if !is_known_tool(name) {
        return json_rpc_error(id, ERR_INVALID_PARAMS, format!("Unknown tool: {name}"));
    }

    let empty_map = Map::new();
    let arguments = match obj.get("arguments") {
        None | Some(Value::Null) => &empty_map,
        Some(Value::Object(map)) => map,
        Some(_) => {
            return json_rpc_error(
                id,
                ERR_INVALID_PARAMS,
                "Invalid params: \"arguments\" must be an object",
            );
        }
    };

    let mapped = match map_tool_call(name, arguments) {
        Ok(mapped) => mapped,
        Err(message) => {
            return json_rpc_result(id, tool_error_result(&message, max_output_bytes));
        }
    };

    let timeout = request_timeout_for(mapped.control_method, &mapped.params);
    match transport.call(mapped.control_method, mapped.params, timeout) {
        Ok(value) => {
            let text = format_tool_result(name, &value, max_output_bytes);
            json_rpc_result(
                id,
                json!({
                    "content": [
                        {
                            "type": "text",
                            "text": text
                        }
                    ]
                }),
            )
        }
        Err(error) => {
            let text = format!("Error ({}): {}", error.code, error.message);
            json_rpc_result(id, tool_error_result(&text, max_output_bytes))
        }
    }
}

fn tool_error_result(message: &str, max_output_bytes: usize) -> Value {
    json!({
        "content": [
            {
                "type": "text",
                "text": truncate_tail(message, max_output_bytes)
            }
        ],
        "isError": true
    })
}

pub fn json_rpc_result(id: Value, result: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result
    })
}

pub fn json_rpc_error(id: Value, code: i64, message: impl Into<String>) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": code,
            "message": message.into()
        }
    })
}

fn is_valid_id(value: &Value) -> bool {
    matches!(value, Value::String(_) | Value::Number(_) | Value::Null)
}

pub fn default_max_output_bytes() -> usize {
    MAX_TOOL_OUTPUT_BYTES
}
