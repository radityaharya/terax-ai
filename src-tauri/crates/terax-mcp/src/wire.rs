use std::io::{BufRead, BufReader, Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::Value;
use terax_control_protocol::{
    CallerContext, ControlRequest, ControlResponse, DEFAULT_TERMINAL_RUN_TIMEOUT_MS,
    DEFAULT_TERMINAL_WAIT_TIMEOUT_MS, MAX_TERMINAL_TIMEOUT_MS, METHOD_TERMINAL_RUN,
    METHOD_TERMINAL_WAIT, PROTOCOL_VERSION, SERVER_RESPONSE_ID,
};

use crate::{ControlCallError, MAX_CONTROL_RESPONSE_BYTES};

const QUICK_IO_TIMEOUT: Duration = Duration::from_secs(15);
const LONG_OP_SERVER_GRACE: Duration = Duration::from_secs(15);

static REQUEST_COUNTER: AtomicU64 = AtomicU64::new(1);

pub fn generate_request_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let seq = REQUEST_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("mcp-{}-{nanos}-{seq}", std::process::id())
}

pub fn caller_from_env() -> CallerContext {
    let pane_id = std::env::var("TERAX_PANE_ID")
        .ok()
        .and_then(|value| value.parse::<u32>().ok());
    CallerContext { pane_id }
}

pub fn build_request(token: String, method: &str, params: Value) -> ControlRequest {
    ControlRequest {
        protocol: PROTOCOL_VERSION,
        id: generate_request_id(),
        token,
        method: method.to_string(),
        params,
        caller: caller_from_env(),
        lane: None,
    }
}

pub fn request_timeout_for(method: &str, params: &Value) -> Duration {
    match method {
        METHOD_TERMINAL_RUN => {
            let wait_ms = params
                .get("timeout_ms")
                .and_then(Value::as_u64)
                .map(|ms| ms.min(MAX_TERMINAL_TIMEOUT_MS))
                .unwrap_or(DEFAULT_TERMINAL_RUN_TIMEOUT_MS);
            Duration::from_millis(wait_ms) + LONG_OP_SERVER_GRACE
        }
        METHOD_TERMINAL_WAIT => {
            let wait_ms = params
                .get("timeout_ms")
                .and_then(Value::as_u64)
                .map(|ms| ms.min(MAX_TERMINAL_TIMEOUT_MS))
                .unwrap_or(DEFAULT_TERMINAL_WAIT_TIMEOUT_MS);
            Duration::from_millis(wait_ms) + LONG_OP_SERVER_GRACE
        }
        _ => QUICK_IO_TIMEOUT,
    }
}

pub fn exchange<S: Read + Write>(
    stream: &mut S,
    request: &ControlRequest,
) -> Result<Value, ControlCallError> {
    write_control_request(stream, request)?;
    let mut reader = BufReader::new(stream);
    let response = read_control_response(&mut reader, request)?;
    if !response.ok {
        let err = response.error.unwrap_or_else(|| {
            terax_control_protocol::ControlError::new(
                "request_failed",
                "Terax rejected the control request",
            )
        });
        return Err(ControlCallError::new(err.code, err.message));
    }
    Ok(response.result.unwrap_or(Value::Null))
}

pub fn write_control_request(
    writer: &mut impl Write,
    request: &ControlRequest,
) -> Result<(), ControlCallError> {
    let mut bytes = serde_json::to_vec(request).map_err(|error| {
        ControlCallError::new(
            "serialization_error",
            format!("could not encode control request: {error}"),
        )
    })?;
    bytes.push(b'\n');
    writer.write_all(&bytes).map_err(io_error)?;
    writer.flush().map_err(io_error)
}

pub fn read_control_response(
    reader: &mut impl BufRead,
    request: &ControlRequest,
) -> Result<ControlResponse, ControlCallError> {
    let mut bytes = Vec::new();
    reader
        .by_ref()
        .take((MAX_CONTROL_RESPONSE_BYTES + 1) as u64)
        .read_until(b'\n', &mut bytes)
        .map_err(io_error)?;
    if bytes.len() > MAX_CONTROL_RESPONSE_BYTES {
        return Err(ControlCallError::new(
            "message_too_large",
            "Terax control response exceeded the maximum allowed size",
        ));
    }
    if bytes.last() != Some(&b'\n') {
        return Err(ControlCallError::new(
            "invalid_response",
            "Terax returned an incomplete control response",
        ));
    }
    let response: ControlResponse = serde_json::from_slice(&bytes).map_err(|error| {
        ControlCallError::new(
            "invalid_response",
            format!("Terax returned invalid JSON: {error}"),
        )
    })?;
    let matched_id =
        response.id == request.id || (!response.ok && response.id == SERVER_RESPONSE_ID);
    if response.protocol != PROTOCOL_VERSION || !matched_id {
        return Err(ControlCallError::new(
            "invalid_response",
            "Terax returned a mismatched protocol version or request id",
        ));
    }
    Ok(response)
}

fn io_error(error: std::io::Error) -> ControlCallError {
    ControlCallError::new("io_error", format!("control connection failed: {error}"))
}
