use std::collections::VecDeque;
use std::ffi::OsStr;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use shared_child::SharedChild;
use tauri::ipc::{Channel, Response};
use tauri::Manager;

use super::target::{exit_reason, AcpMcpServerSpec, Location};

const READ_BUF: usize = 32 * 1024;
const STDERR_LINE_CAP: usize = 512;
const STDERR_TAIL_LINES: usize = 12;
const THREAD_STACK: usize = 256 * 1024;

fn spawn_thread(
    name: String,
    work: impl FnOnce() + Send + 'static,
) -> Result<thread::JoinHandle<()>, String> {
    thread::Builder::new()
        .name(name)
        .stack_size(THREAD_STACK)
        .spawn(work)
        .map_err(|e| e.to_string())
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpExit {
    pub code: Option<i32>,
    pub stderr_tail: String,
    pub reason: Option<String>,
}

pub struct AcpSession {
    #[cfg(windows)]
    _job: Option<crate::modules::proc::job::ProcessJob>,
    child: Arc<SharedChild>,
    stdin: Mutex<Option<ChildStdin>>,
    window: String,
    mcp: Option<super::SessionMcp>,
}

impl AcpSession {
    pub fn owned_by(&self, window: &str) -> bool {
        self.window == window
    }

    pub fn mcp_spec(&self) -> Option<AcpMcpServerSpec> {
        self.mcp.as_ref().map(|m| m.spec.clone())
    }

    pub fn write(&self, bytes: &[u8]) -> Result<(), String> {
        let mut guard = self.stdin.lock().unwrap();
        let stdin = guard.as_mut().ok_or("acp: agent stdin is closed")?;
        stdin
            .write_all(bytes)
            .and_then(|_| stdin.flush())
            .map_err(|e| format!("acp: write failed: {e}"))
    }

    /// Closing stdin first lets a well-behaved agent exit on EOF; the kill
    /// then covers the rest of the tree (group on Unix, job object on
    /// Windows, remote side dies with the ssh channel).
    pub fn kill(&self) {
        *self.stdin.lock().unwrap() = None;
        #[cfg(unix)]
        unsafe {
            libc::kill(-(self.child.id() as libc::pid_t), libc::SIGKILL);
        }
        let _ = self.child.kill();
    }
}

impl Drop for AcpSession {
    fn drop(&mut self) {
        self.kill();
    }
}

pub struct LaunchPlan<'a> {
    pub program: &'a OsStr,
    pub args: &'a [String],
    pub env: &'a [(String, String)],
    pub cwd: Option<&'a Path>,
    pub location: Location,
    pub command_label: String,
    pub mcp: Option<super::SessionMcp>,
}

pub fn spawn(
    id: u32,
    app: tauri::AppHandle,
    window: String,
    plan: LaunchPlan<'_>,
    on_data: Channel<Response>,
    on_exit: Channel<AcpExit>,
) -> Result<Arc<AcpSession>, String> {
    let mut cmd = Command::new(plan.program);
    cmd.args(plan.args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(cwd) = plan.cwd {
        cmd.current_dir(cwd);
    }
    for (k, v) in plan.env {
        cmd.env(k, v);
    }
    crate::modules::proc::hide_console(&mut cmd);
    #[cfg(unix)]
    unsafe {
        use std::os::unix::process::CommandExt;
        cmd.pre_exec(|| {
            libc::setpgid(0, 0);
            Ok(())
        });
    }

    let child = Arc::new(
        SharedChild::spawn(&mut cmd)
            .map_err(|e| format!("acp: could not start {}: {e}", plan.command_label))?,
    );
    let kill_on_fail = || {
        let _ = child.kill();
    };
    let stdin = child.take_stdin().ok_or_else(|| {
        kill_on_fail();
        "acp: no stdin pipe".to_string()
    })?;
    let mut stdout = child.take_stdout().ok_or_else(|| {
        kill_on_fail();
        "acp: no stdout pipe".to_string()
    })?;
    let mut stderr = child.take_stderr().ok_or_else(|| {
        kill_on_fail();
        "acp: no stderr pipe".to_string()
    })?;

    #[cfg(windows)]
    let job = match crate::modules::proc::job::ProcessJob::create_for(child.id()) {
        Ok(j) => Some(j),
        Err(e) => {
            log::warn!("acp job-object setup failed for pid={}: {e}", child.id());
            None
        }
    };

    let session = Arc::new(AcpSession {
        #[cfg(windows)]
        _job: job,
        child: child.clone(),
        stdin: Mutex::new(Some(stdin)),
        window,
        mcp: plan.mcp,
    });

    let got_output = Arc::new(AtomicBool::new(false));
    let got_output_r = got_output.clone();
    let session_reader = session.clone();
    let reader_thread = spawn_thread(format!("terax-acp-reader-{id}"), move || {
        let mut buf = [0u8; READ_BUF];
        loop {
            match stdout.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    got_output_r.store(true, Ordering::Release);
                    if on_data.send(Response::new(buf[..n].to_vec())).is_err() {
                        log::info!("acp id={id}: channel closed; killing agent");
                        session_reader.kill();
                        return;
                    }
                }
                Err(e) => {
                    log::debug!("acp id={id} stdout ended: {e}");
                    break;
                }
            }
        }
    })?;

    let stderr_tail: Arc<Mutex<VecDeque<String>>> = Arc::new(Mutex::new(VecDeque::new()));
    let stderr_tail_w = stderr_tail.clone();
    let stderr_thread = spawn_thread(format!("terax-acp-stderr-{id}"), move || {
        let mut buf = [0u8; 4096];
        let mut line: Vec<u8> = Vec::new();
        let push_line = |line: &mut Vec<u8>| {
            if line.is_empty() {
                return;
            }
            let text = String::from_utf8_lossy(line).trim_end().to_string();
            line.clear();
            if text.is_empty() {
                return;
            }
            log::debug!("acp id={id} stderr: {text}");
            let mut tail = stderr_tail_w.lock().unwrap();
            if tail.len() >= STDERR_TAIL_LINES {
                tail.pop_front();
            }
            tail.push_back(text);
        };
        while let Ok(n) = stderr.read(&mut buf) {
            if n == 0 {
                break;
            }
            for &b in &buf[..n] {
                if b == b'\n' {
                    push_line(&mut line);
                } else if line.len() < STDERR_LINE_CAP {
                    line.push(b);
                }
            }
        }
        push_line(&mut line);
    })?;

    let location = plan.location;
    let command_label = plan.command_label;
    spawn_thread(format!("terax-acp-waiter-{id}"), move || {
        let code = match child.wait() {
            Ok(status) => status.code(),
            Err(e) => {
                log::warn!("acp id={id} wait failed: {e}");
                None
            }
        };
        // Bounded: a grandchild inheriting the pipes keeps them open past
        // the leader's exit.
        let deadline = Instant::now() + Duration::from_millis(500);
        while Instant::now() < deadline
            && !(reader_thread.is_finished() && stderr_thread.is_finished())
        {
            thread::sleep(Duration::from_millis(10));
        }
        if let Some(state) = app.try_state::<super::AcpState>() {
            state.take(id);
        }
        let tail: Vec<String> = stderr_tail.lock().unwrap().iter().cloned().collect();
        let tail = tail.join("\n");
        log::info!("acp id={id} exited code={code:?}");
        let reason = exit_reason(
            &location,
            &command_label,
            code,
            got_output.load(Ordering::Acquire),
            &tail,
        );
        if on_exit
            .send(AcpExit {
                code,
                stderr_tail: tail,
                reason,
            })
            .is_err()
        {
            log::debug!("acp id={id} exit send failed (channel closed)");
        }
    })?;

    Ok(session)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn write_after_kill_errors() {
        let mut cmd = Command::new("/bin/cat");
        cmd.stdin(Stdio::piped()).stdout(Stdio::null());
        let child = Arc::new(SharedChild::spawn(&mut cmd).expect("spawn"));
        let stdin = child.take_stdin();
        let session = AcpSession {
            child,
            stdin: Mutex::new(stdin),
            window: "main".into(),
            mcp: None,
        };
        session.kill();
        assert!(session.write(b"{}\n").is_err());
    }

    #[test]
    fn ownership_is_per_window() {
        let mut cmd = Command::new("/bin/sleep");
        cmd.arg("30").stdin(Stdio::piped());
        let child = Arc::new(SharedChild::spawn(&mut cmd).expect("spawn"));
        let session = AcpSession {
            stdin: Mutex::new(child.take_stdin()),
            child,
            window: "main".into(),
            mcp: None,
        };
        assert!(session.owned_by("main"));
        assert!(!session.owned_by("settings"));
    }
}
