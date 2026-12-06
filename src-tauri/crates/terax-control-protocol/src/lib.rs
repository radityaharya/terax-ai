use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const PROTOCOL_VERSION: u16 = 1;
/// Protocol version spoken by terax-remote agents. Additive over v1: the
/// local control server stays v1, remote agents advertise v2 capabilities.
///
/// v3 (backwards-compatible framing upgrade, negotiated per connection):
/// - requests may carry `lane` (u8): the agent binds the request's
///   background-handle namespace to that lane, so spawn/poll/kill stay on
///   one agent process even when the desktop round-robins pipes. Lanes are
///   process-local namespaces, not global routing — any pipe serves any
///   lane, and state lazily materializes where first used.
/// - responses to `*_poll` may carry `truncated: true` when the payload was
///   capped to fit `MAX_MESSAGE_BYTES`: the client must re-poll with an
///   explicit `limit`/`sinceOffset` window instead of assuming completeness.
/// - `*_poll` accepts `limit` (max bytes): lets the client bound each
///   chunk under the frame cap without trial and error.
///
/// v4 (additive method):
/// - `fs_write_files` writes a batch of `{path, content}` entries in one
///   request, creating parent directories as needed. Shell-integration
///   install writes four zsh files; doing that as four requests cost four
///   round trips (and, on Windows, could grow the RPC pool to four full SSH
///   handshakes) for what is one logical operation.
///
/// v5 (additive method):
/// - `iroh_bootstrap` asks the agent (still reached over the SSH RPC pipe)
///   to generate-or-load a persistent iroh identity and a fallback-channel
///   token, then ensure a detached `terax-remote iroh-serve` daemon is
///   running for this root. This is the only method that spawns a
///   long-lived process instead of answering inline; the iroh transport it
///   arms speaks the exact same `ControlRequest`/`ControlResponse` envelope,
///   just over an iroh QUIC stream instead of ssh stdio.
pub const REMOTE_PROTOCOL_VERSION: u16 = 5;
/// Token `terax-remote --version` must include and the desktop must match
/// before it may reuse an installed agent. The app version alone is not
/// enough: the wire contract can change (v1 -> v3 lanes) without the crate
/// version moving, so a stale agent on a host would truthfully report the
/// same app version and be reused forever, breaking `*_poll`/lane handling.
/// Emitting the protocol number makes the sentinel track the contract that
/// actually matters, and both sides build this string from this one source.
pub fn remote_protocol_tag() -> String {
    format!("protocol={REMOTE_PROTOCOL_VERSION}")
}

/// True when `terax-remote --version` output is compatible with this build.
///
/// Only the protocol tag is compared, deliberately. It is the actual
/// compatibility contract (method set + framing), and both sides derive it
/// from `REMOTE_PROTOCOL_VERSION`, so it cannot drift. Comparing the crate
/// version too would re-upload on every version bump for no compatibility
/// reason, and is unreliable anyway: the app crate's version is set
/// independently of the workspace version the remote crate inherits.
pub fn remote_agent_matches(version_output: &str) -> bool {
    let want = remote_protocol_tag();
    version_output.split_whitespace().any(|token| token == want)
}
pub const MAX_MESSAGE_BYTES: usize = 64 * 1024;
/// Max log/event bytes returned per poll response. Kept well under
/// MAX_MESSAGE_BYTES so JSON escaping overhead can never blow the frame.
pub const MAX_POLL_BYTES: usize = 32 * 1024;

/// ALPN for the iroh P2P fallback transport. One request per QUIC bidi
/// stream (open, write one JSON `ControlRequest` line, finish; read one
/// JSON `ControlResponse` line to end): unlike the ssh RPC pipe, iroh
/// streams are cheap enough that multiplexing many logical requests over
/// one pipe buys nothing, so there is no id-based dispatch table on this
/// transport. Bumping the trailing version forces both sides to renegotiate
/// if the framing ever changes incompatibly.
pub const IROH_ALPN: &[u8] = b"terax-remote/iroh/1";
/// Cap on a single iroh request/response frame. Matches MAX_MESSAGE_BYTES
/// since both carry the same ControlRequest/ControlResponse JSON envelope.
pub const IROH_MAX_FRAME_BYTES: usize = MAX_MESSAGE_BYTES;
pub const METHOD_PING: &str = "ping";
pub const METHOD_CAPABILITIES: &str = "capabilities";
pub const METHOD_IDENTIFY: &str = "identify";
pub const METHOD_OPEN: &str = "open";
pub const METHOD_TERMINAL_LIST: &str = "terminal_list";
pub const METHOD_TERMINAL_READ: &str = "terminal_read";
pub const METHOD_TERMINAL_WRITE: &str = "terminal_write";
pub const METHOD_TERMINAL_KEY: &str = "terminal_key";
pub const METHOD_TERMINAL_RUN: &str = "terminal_run";
pub const METHOD_TERMINAL_WAIT: &str = "terminal_wait";
pub const METHOD_TERMINAL_OPEN: &str = "terminal_open";
pub const SERVER_RESPONSE_ID: &str = "server";
pub const METHODS: &[&str] = &[
    METHOD_PING,
    METHOD_CAPABILITIES,
    METHOD_IDENTIFY,
    METHOD_OPEN,
    METHOD_TERMINAL_LIST,
    METHOD_TERMINAL_READ,
    METHOD_TERMINAL_WRITE,
    METHOD_TERMINAL_KEY,
    METHOD_TERMINAL_RUN,
    METHOD_TERMINAL_WAIT,
    METHOD_TERMINAL_OPEN,
];

pub const MAX_TERMINAL_READ_LINES: u32 = 2_000;
pub const MAX_TERMINAL_WRITE_BYTES: usize = 32 * 1024;
pub const MAX_TERMINAL_KEYS: usize = 64;
pub const MAX_TERMINAL_KEY_BYTES: usize = 32;
pub const MAX_TERMINAL_COMMAND_BYTES: usize = 16 * 1024;
pub const MAX_TERMINAL_PATTERN_BYTES: usize = 512;
pub const MAX_TERMINAL_TIMEOUT_MS: u64 = 600_000;
pub const DEFAULT_TERMINAL_RUN_TIMEOUT_MS: u64 = 30_000;
pub const DEFAULT_TERMINAL_WAIT_TIMEOUT_MS: u64 = 30_000;
pub const MAX_TERMINAL_CWD_BYTES: usize = 4 * 1024;
pub const MAX_TERMINAL_HOST_BYTES: usize = 256;
pub const MAX_TERMINAL_TITLE_BYTES: usize = 256;

pub const REMOTE_METHOD_FS_READ_DIR: &str = "fs_read_dir";
pub const REMOTE_METHOD_FS_READ_FILE: &str = "fs_read_file";
pub const REMOTE_METHOD_FS_READ_BYTES: &str = "fs_read_bytes";
pub const REMOTE_METHOD_FS_WRITE_FILE: &str = "fs_write_file";
/// Batch atomic-ish write of many `{path, content}` files in one request,
/// creating parent directories. Added in protocol v4.
pub const REMOTE_METHOD_FS_WRITE_FILES: &str = "fs_write_files";
pub const REMOTE_METHOD_FS_STAT: &str = "fs_stat";
pub const REMOTE_METHOD_FS_SEARCH: &str = "fs_search";
pub const REMOTE_METHOD_FS_GREP: &str = "fs_grep";
pub const REMOTE_METHOD_FS_CREATE_FILE: &str = "fs_create_file";
pub const REMOTE_METHOD_FS_CREATE_DIR: &str = "fs_create_dir";
pub const REMOTE_METHOD_FS_RENAME: &str = "fs_rename";
pub const REMOTE_METHOD_FS_DELETE: &str = "fs_delete";
pub const REMOTE_METHOD_FS_DELETE_BATCH: &str = "fs_delete_batch";
pub const REMOTE_METHOD_FS_MOVE: &str = "fs_move";
pub const REMOTE_METHOD_FS_COPY: &str = "fs_copy";
pub const REMOTE_METHOD_GIT_PANEL_SNAPSHOT: &str = "git_panel_snapshot";
pub const REMOTE_METHOD_GIT_STATUS: &str = "git_status";
pub const REMOTE_METHOD_GIT_RESOLVE_REPO: &str = "git_resolve_repo";
pub const REMOTE_METHOD_GIT_DIFF: &str = "git_diff";
pub const REMOTE_METHOD_GIT_DIFF_CONTENT: &str = "git_diff_content";
pub const REMOTE_METHOD_GIT_STAGE: &str = "git_stage";
pub const REMOTE_METHOD_GIT_UNSTAGE: &str = "git_unstage";
pub const REMOTE_METHOD_GIT_DISCARD: &str = "git_discard";
pub const REMOTE_METHOD_GIT_COMMIT: &str = "git_commit";
pub const REMOTE_METHOD_GIT_LOG: &str = "git_log";
pub const REMOTE_METHOD_GIT_SHOW_COMMIT: &str = "git_show_commit";
pub const REMOTE_METHOD_GIT_COMMIT_FILES: &str = "git_commit_files";
pub const REMOTE_METHOD_GIT_COMMIT_FILE_DIFF: &str = "git_commit_file_diff";
pub const REMOTE_METHOD_GIT_REMOTE_URL: &str = "git_remote_url";
pub const REMOTE_METHOD_GIT_FETCH: &str = "git_fetch";
pub const REMOTE_METHOD_GIT_PULL_FF_ONLY: &str = "git_pull_ff_only";
pub const REMOTE_METHOD_GIT_PUSH: &str = "git_push";
pub const REMOTE_METHOD_GIT_LIST_BRANCHES: &str = "git_list_branches";
pub const REMOTE_METHOD_GIT_CHECKOUT_BRANCH: &str = "git_checkout_branch";
pub const REMOTE_METHOD_SHELL_RUN: &str = "shell_run";
pub const REMOTE_METHOD_SHELL_SESSION_OPEN: &str = "shell_session_open";
pub const REMOTE_METHOD_SHELL_SESSION_RUN: &str = "shell_session_run";
pub const REMOTE_METHOD_SHELL_SESSION_CLOSE: &str = "shell_session_close";
pub const REMOTE_METHOD_SHELL_BG_SPAWN: &str = "shell_bg_spawn";
pub const REMOTE_METHOD_SHELL_BG_LOGS: &str = "shell_bg_logs";
pub const REMOTE_METHOD_SHELL_BG_KILL: &str = "shell_bg_kill";

/// v5: ask the agent (over the SSH RPC pipe) to arm the iroh P2P fallback
/// transport for this root — generate/load a persistent identity, generate/
/// load a fallback token, and ensure a detached `iroh-serve` daemon is
/// running. Never itself carries fs/git/shell payload.
pub const REMOTE_METHOD_IROH_BOOTSTRAP: &str = "iroh_bootstrap";

// Docker capabilities / daemon: version, compose v2/v1, swarm state,
// server version, rootless/socket, context.
pub const REMOTE_METHOD_DOCKER_CAPABILITIES: &str = "docker_capabilities";
// Docker disk usage + stats/events via background procs.
pub const REMOTE_METHOD_DOCKER_SYSTEM_DF: &str = "docker_system_df";
pub const REMOTE_METHOD_DOCKER_STATS: &str = "docker_stats";
pub const REMOTE_METHOD_DOCKER_EVENTS_SPAWN: &str = "docker_events_spawn";
pub const REMOTE_METHOD_DOCKER_EVENTS_POLL: &str = "docker_events_poll";
pub const REMOTE_METHOD_DOCKER_EVENTS_KILL: &str = "docker_events_kill";
// Docker containers.
pub const REMOTE_METHOD_DOCKER_PS: &str = "docker_ps";
pub const REMOTE_METHOD_DOCKER_INSPECT: &str = "docker_inspect";
pub const REMOTE_METHOD_DOCKER_START: &str = "docker_start";
pub const REMOTE_METHOD_DOCKER_STOP: &str = "docker_stop";
pub const REMOTE_METHOD_DOCKER_RESTART: &str = "docker_restart";
pub const REMOTE_METHOD_DOCKER_KILL: &str = "docker_kill";
pub const REMOTE_METHOD_DOCKER_RM: &str = "docker_rm";
pub const REMOTE_METHOD_DOCKER_PRUNE: &str = "docker_prune";
pub const REMOTE_METHOD_DOCKER_CONTAINER_SHELL_PROBE: &str = "docker_container_shell_probe";
pub const REMOTE_METHOD_DOCKER_CP_TO: &str = "docker_cp_to";
pub const REMOTE_METHOD_DOCKER_CP_FROM: &str = "docker_cp_from";
// Docker images / registry.
pub const REMOTE_METHOD_DOCKER_IMAGES: &str = "docker_images";
pub const REMOTE_METHOD_DOCKER_PULL: &str = "docker_pull";
pub const REMOTE_METHOD_DOCKER_RMI: &str = "docker_rmi";
pub const REMOTE_METHOD_DOCKER_IMAGE_UPDATE_CHECK: &str = "docker_image_update_check";
pub const REMOTE_METHOD_DOCKER_IMAGE_TAG: &str = "docker_image_tag";
pub const REMOTE_METHOD_DOCKER_IMAGE_PUSH: &str = "docker_image_push";
pub const REMOTE_METHOD_DOCKER_IMAGE_HISTORY: &str = "docker_image_history";
pub const REMOTE_METHOD_DOCKER_IMAGE_DIFF: &str = "docker_image_diff";
pub const REMOTE_METHOD_DOCKER_BUILD: &str = "docker_build";
pub const REMOTE_METHOD_DOCKER_REGISTRY_LOGIN: &str = "docker_registry_login";
pub const REMOTE_METHOD_DOCKER_REGISTRY_LOGOUT: &str = "docker_registry_logout";
pub const REMOTE_METHOD_DOCKER_REGISTRY_LIST: &str = "docker_registry_list";
// Docker volumes / networks.
pub const REMOTE_METHOD_DOCKER_VOLUMES_LS: &str = "docker_volumes_ls";
pub const REMOTE_METHOD_DOCKER_VOLUME_RM: &str = "docker_volume_rm";
pub const REMOTE_METHOD_DOCKER_NETWORKS_LS: &str = "docker_networks_ls";
pub const REMOTE_METHOD_DOCKER_NETWORK_RM: &str = "docker_network_rm";
// Docker logs via background procs.
pub const REMOTE_METHOD_DOCKER_LOGS_SPAWN: &str = "docker_logs_spawn";
pub const REMOTE_METHOD_DOCKER_LOGS_POLL: &str = "docker_logs_poll";
pub const REMOTE_METHOD_DOCKER_LOGS_KILL: &str = "docker_logs_kill";
// Docker compose.
pub const REMOTE_METHOD_DOCKER_COMPOSE_DETECT: &str = "docker_compose_detect";
pub const REMOTE_METHOD_DOCKER_COMPOSE_PS: &str = "docker_compose_ps";
pub const REMOTE_METHOD_DOCKER_COMPOSE_CONFIG: &str = "docker_compose_config";
pub const REMOTE_METHOD_DOCKER_COMPOSE_PROFILES: &str = "docker_compose_profiles";
pub const REMOTE_METHOD_DOCKER_COMPOSE_UP: &str = "docker_compose_up";
pub const REMOTE_METHOD_DOCKER_COMPOSE_DOWN: &str = "docker_compose_down";
pub const REMOTE_METHOD_DOCKER_COMPOSE_RESTART: &str = "docker_compose_restart";
pub const REMOTE_METHOD_DOCKER_COMPOSE_PULL: &str = "docker_compose_pull";
pub const REMOTE_METHOD_DOCKER_COMPOSE_LOGS: &str = "docker_compose_logs";
pub const REMOTE_METHOD_DOCKER_COMPOSE_BUILD: &str = "docker_compose_build";
// Docker swarm / service / stack.
pub const REMOTE_METHOD_DOCKER_SWARM_INFO: &str = "docker_swarm_info";
pub const REMOTE_METHOD_DOCKER_NODE_LS: &str = "docker_node_ls";
pub const REMOTE_METHOD_DOCKER_NODE_UPDATE: &str = "docker_node_update";
pub const REMOTE_METHOD_DOCKER_NODE_PROMOTE: &str = "docker_node_promote";
pub const REMOTE_METHOD_DOCKER_NODE_DEMOTE: &str = "docker_node_demote";
pub const REMOTE_METHOD_DOCKER_SWARM_INIT: &str = "docker_swarm_init";
pub const REMOTE_METHOD_DOCKER_SWARM_JOIN: &str = "docker_swarm_join";
pub const REMOTE_METHOD_DOCKER_SWARM_LEAVE: &str = "docker_swarm_leave";
pub const REMOTE_METHOD_DOCKER_SERVICE_LS: &str = "docker_service_ls";
pub const REMOTE_METHOD_DOCKER_SERVICE_INSPECT: &str = "docker_service_inspect";
pub const REMOTE_METHOD_DOCKER_SERVICE_PS: &str = "docker_service_ps";
pub const REMOTE_METHOD_DOCKER_SERVICE_SCALE: &str = "docker_service_scale";
pub const REMOTE_METHOD_DOCKER_SERVICE_UPDATE: &str = "docker_service_update";
pub const REMOTE_METHOD_DOCKER_SERVICE_RM: &str = "docker_service_rm";
pub const REMOTE_METHOD_DOCKER_SERVICE_ROLLBACK: &str = "docker_service_rollback";
pub const REMOTE_METHOD_DOCKER_SERVICE_LOGS: &str = "docker_service_logs";
pub const REMOTE_METHOD_DOCKER_STACK_LS: &str = "docker_stack_ls";
pub const REMOTE_METHOD_DOCKER_STACK_TASKS: &str = "docker_stack_tasks";
pub const REMOTE_METHOD_DOCKER_STACK_SERVICES: &str = "docker_stack_services";
pub const REMOTE_METHOD_DOCKER_STACK_PS: &str = "docker_stack_ps";
pub const REMOTE_METHOD_DOCKER_STACK_DEPLOY: &str = "docker_stack_deploy";
pub const REMOTE_METHOD_DOCKER_STACK_RM: &str = "docker_stack_rm";
// Docker swarm secrets / configs.
pub const REMOTE_METHOD_DOCKER_SECRET_LS: &str = "docker_secret_ls";
pub const REMOTE_METHOD_DOCKER_SECRET_CREATE: &str = "docker_secret_create";
pub const REMOTE_METHOD_DOCKER_SECRET_RM: &str = "docker_secret_rm";
pub const REMOTE_METHOD_DOCKER_CONFIG_LS: &str = "docker_config_ls";
pub const REMOTE_METHOD_DOCKER_CONFIG_CREATE: &str = "docker_config_create";
pub const REMOTE_METHOD_DOCKER_CONFIG_RM: &str = "docker_config_rm";

pub const REMOTE_METHODS: &[&str] = &[
    METHOD_PING,
    METHOD_CAPABILITIES,
    REMOTE_METHOD_FS_READ_DIR,
    REMOTE_METHOD_FS_READ_FILE,
    REMOTE_METHOD_FS_READ_BYTES,
    REMOTE_METHOD_FS_WRITE_FILE,
    REMOTE_METHOD_FS_WRITE_FILES,
    REMOTE_METHOD_FS_STAT,
    REMOTE_METHOD_FS_SEARCH,
    REMOTE_METHOD_FS_GREP,
    REMOTE_METHOD_FS_CREATE_FILE,
    REMOTE_METHOD_FS_CREATE_DIR,
    REMOTE_METHOD_FS_RENAME,
    REMOTE_METHOD_FS_DELETE,
    REMOTE_METHOD_FS_DELETE_BATCH,
    REMOTE_METHOD_FS_MOVE,
    REMOTE_METHOD_FS_COPY,
    REMOTE_METHOD_GIT_PANEL_SNAPSHOT,
    REMOTE_METHOD_GIT_STATUS,
    REMOTE_METHOD_GIT_RESOLVE_REPO,
    REMOTE_METHOD_GIT_DIFF,
    REMOTE_METHOD_GIT_DIFF_CONTENT,
    REMOTE_METHOD_GIT_STAGE,
    REMOTE_METHOD_GIT_UNSTAGE,
    REMOTE_METHOD_GIT_DISCARD,
    REMOTE_METHOD_GIT_COMMIT,
    REMOTE_METHOD_GIT_LOG,
    REMOTE_METHOD_GIT_SHOW_COMMIT,
    REMOTE_METHOD_GIT_COMMIT_FILES,
    REMOTE_METHOD_GIT_COMMIT_FILE_DIFF,
    REMOTE_METHOD_GIT_REMOTE_URL,
    REMOTE_METHOD_GIT_FETCH,
    REMOTE_METHOD_GIT_PULL_FF_ONLY,
    REMOTE_METHOD_GIT_PUSH,
    REMOTE_METHOD_GIT_LIST_BRANCHES,
    REMOTE_METHOD_GIT_CHECKOUT_BRANCH,
    REMOTE_METHOD_SHELL_RUN,
    REMOTE_METHOD_SHELL_SESSION_OPEN,
    REMOTE_METHOD_SHELL_SESSION_RUN,
    REMOTE_METHOD_SHELL_SESSION_CLOSE,
    REMOTE_METHOD_SHELL_BG_SPAWN,
    REMOTE_METHOD_SHELL_BG_LOGS,
    REMOTE_METHOD_SHELL_BG_KILL,
    REMOTE_METHOD_IROH_BOOTSTRAP,
    REMOTE_METHOD_DOCKER_CAPABILITIES,
    REMOTE_METHOD_DOCKER_SYSTEM_DF,
    REMOTE_METHOD_DOCKER_STATS,
    REMOTE_METHOD_DOCKER_EVENTS_SPAWN,
    REMOTE_METHOD_DOCKER_EVENTS_POLL,
    REMOTE_METHOD_DOCKER_EVENTS_KILL,
    REMOTE_METHOD_DOCKER_PS,
    REMOTE_METHOD_DOCKER_INSPECT,
    REMOTE_METHOD_DOCKER_START,
    REMOTE_METHOD_DOCKER_STOP,
    REMOTE_METHOD_DOCKER_RESTART,
    REMOTE_METHOD_DOCKER_KILL,
    REMOTE_METHOD_DOCKER_RM,
    REMOTE_METHOD_DOCKER_PRUNE,
    REMOTE_METHOD_DOCKER_CONTAINER_SHELL_PROBE,
    REMOTE_METHOD_DOCKER_CP_TO,
    REMOTE_METHOD_DOCKER_CP_FROM,
    REMOTE_METHOD_DOCKER_IMAGES,
    REMOTE_METHOD_DOCKER_PULL,
    REMOTE_METHOD_DOCKER_RMI,
    REMOTE_METHOD_DOCKER_IMAGE_UPDATE_CHECK,
    REMOTE_METHOD_DOCKER_IMAGE_TAG,
    REMOTE_METHOD_DOCKER_IMAGE_PUSH,
    REMOTE_METHOD_DOCKER_IMAGE_HISTORY,
    REMOTE_METHOD_DOCKER_IMAGE_DIFF,
    REMOTE_METHOD_DOCKER_BUILD,
    REMOTE_METHOD_DOCKER_REGISTRY_LOGIN,
    REMOTE_METHOD_DOCKER_REGISTRY_LOGOUT,
    REMOTE_METHOD_DOCKER_REGISTRY_LIST,
    REMOTE_METHOD_DOCKER_VOLUMES_LS,
    REMOTE_METHOD_DOCKER_VOLUME_RM,
    REMOTE_METHOD_DOCKER_NETWORKS_LS,
    REMOTE_METHOD_DOCKER_NETWORK_RM,
    REMOTE_METHOD_DOCKER_LOGS_SPAWN,
    REMOTE_METHOD_DOCKER_LOGS_POLL,
    REMOTE_METHOD_DOCKER_LOGS_KILL,
    REMOTE_METHOD_DOCKER_COMPOSE_DETECT,
    REMOTE_METHOD_DOCKER_COMPOSE_PS,
    REMOTE_METHOD_DOCKER_COMPOSE_CONFIG,
    REMOTE_METHOD_DOCKER_COMPOSE_PROFILES,
    REMOTE_METHOD_DOCKER_COMPOSE_UP,
    REMOTE_METHOD_DOCKER_COMPOSE_DOWN,
    REMOTE_METHOD_DOCKER_COMPOSE_RESTART,
    REMOTE_METHOD_DOCKER_COMPOSE_PULL,
    REMOTE_METHOD_DOCKER_COMPOSE_LOGS,
    REMOTE_METHOD_DOCKER_COMPOSE_BUILD,
    REMOTE_METHOD_DOCKER_SWARM_INFO,
    REMOTE_METHOD_DOCKER_NODE_LS,
    REMOTE_METHOD_DOCKER_NODE_UPDATE,
    REMOTE_METHOD_DOCKER_NODE_PROMOTE,
    REMOTE_METHOD_DOCKER_NODE_DEMOTE,
    REMOTE_METHOD_DOCKER_SWARM_INIT,
    REMOTE_METHOD_DOCKER_SWARM_JOIN,
    REMOTE_METHOD_DOCKER_SWARM_LEAVE,
    REMOTE_METHOD_DOCKER_SERVICE_LS,
    REMOTE_METHOD_DOCKER_SERVICE_INSPECT,
    REMOTE_METHOD_DOCKER_SERVICE_PS,
    REMOTE_METHOD_DOCKER_SERVICE_SCALE,
    REMOTE_METHOD_DOCKER_SERVICE_UPDATE,
    REMOTE_METHOD_DOCKER_SERVICE_RM,
    REMOTE_METHOD_DOCKER_SERVICE_ROLLBACK,
    REMOTE_METHOD_DOCKER_SERVICE_LOGS,
    REMOTE_METHOD_DOCKER_STACK_LS,
    REMOTE_METHOD_DOCKER_STACK_SERVICES,
    REMOTE_METHOD_DOCKER_STACK_PS,
    REMOTE_METHOD_DOCKER_STACK_TASKS,
    REMOTE_METHOD_DOCKER_STACK_DEPLOY,
    REMOTE_METHOD_DOCKER_STACK_RM,
    REMOTE_METHOD_DOCKER_SECRET_LS,
    REMOTE_METHOD_DOCKER_SECRET_CREATE,
    REMOTE_METHOD_DOCKER_SECRET_RM,
    REMOTE_METHOD_DOCKER_CONFIG_LS,
    REMOTE_METHOD_DOCKER_CONFIG_CREATE,
    REMOTE_METHOD_DOCKER_CONFIG_RM,
];

#[cfg(test)]
mod docker_registry_tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn docker_method_names_are_unique() {
        let docker: Vec<&str> = REMOTE_METHODS
            .iter()
            .copied()
            .filter(|m| m.starts_with("docker_"))
            .collect();
        assert!(!docker.is_empty(), "expected docker methods in registry");
        let set: HashSet<&str> = docker.iter().copied().collect();
        assert_eq!(set.len(), docker.len(), "duplicate docker method name");
    }

    #[test]
    fn registry_contains_all_docker_consts() {
        let expected = [
            REMOTE_METHOD_DOCKER_CAPABILITIES,
            REMOTE_METHOD_DOCKER_SYSTEM_DF,
            REMOTE_METHOD_DOCKER_STATS,
            REMOTE_METHOD_DOCKER_EVENTS_SPAWN,
            REMOTE_METHOD_DOCKER_EVENTS_POLL,
            REMOTE_METHOD_DOCKER_EVENTS_KILL,
            REMOTE_METHOD_DOCKER_PS,
            REMOTE_METHOD_DOCKER_INSPECT,
            REMOTE_METHOD_DOCKER_START,
            REMOTE_METHOD_DOCKER_STOP,
            REMOTE_METHOD_DOCKER_RESTART,
            REMOTE_METHOD_DOCKER_KILL,
            REMOTE_METHOD_DOCKER_RM,
            REMOTE_METHOD_DOCKER_PRUNE,
            REMOTE_METHOD_DOCKER_CONTAINER_SHELL_PROBE,
            REMOTE_METHOD_DOCKER_CP_TO,
            REMOTE_METHOD_DOCKER_CP_FROM,
            REMOTE_METHOD_DOCKER_IMAGES,
            REMOTE_METHOD_DOCKER_PULL,
            REMOTE_METHOD_DOCKER_RMI,
            REMOTE_METHOD_DOCKER_IMAGE_UPDATE_CHECK,
            REMOTE_METHOD_DOCKER_IMAGE_TAG,
            REMOTE_METHOD_DOCKER_IMAGE_PUSH,
            REMOTE_METHOD_DOCKER_IMAGE_HISTORY,
            REMOTE_METHOD_DOCKER_IMAGE_DIFF,
            REMOTE_METHOD_DOCKER_BUILD,
            REMOTE_METHOD_DOCKER_REGISTRY_LOGIN,
            REMOTE_METHOD_DOCKER_REGISTRY_LOGOUT,
            REMOTE_METHOD_DOCKER_REGISTRY_LIST,
            REMOTE_METHOD_DOCKER_VOLUMES_LS,
            REMOTE_METHOD_DOCKER_VOLUME_RM,
            REMOTE_METHOD_DOCKER_NETWORKS_LS,
            REMOTE_METHOD_DOCKER_NETWORK_RM,
            REMOTE_METHOD_DOCKER_LOGS_SPAWN,
            REMOTE_METHOD_DOCKER_LOGS_POLL,
            REMOTE_METHOD_DOCKER_LOGS_KILL,
            REMOTE_METHOD_DOCKER_COMPOSE_DETECT,
            REMOTE_METHOD_DOCKER_COMPOSE_PS,
            REMOTE_METHOD_DOCKER_COMPOSE_CONFIG,
            REMOTE_METHOD_DOCKER_COMPOSE_PROFILES,
            REMOTE_METHOD_DOCKER_COMPOSE_UP,
            REMOTE_METHOD_DOCKER_COMPOSE_DOWN,
            REMOTE_METHOD_DOCKER_COMPOSE_RESTART,
            REMOTE_METHOD_DOCKER_COMPOSE_PULL,
            REMOTE_METHOD_DOCKER_COMPOSE_LOGS,
            REMOTE_METHOD_DOCKER_COMPOSE_BUILD,
            REMOTE_METHOD_DOCKER_SWARM_INFO,
            REMOTE_METHOD_DOCKER_NODE_LS,
            REMOTE_METHOD_DOCKER_NODE_UPDATE,
            REMOTE_METHOD_DOCKER_NODE_PROMOTE,
            REMOTE_METHOD_DOCKER_NODE_DEMOTE,
            REMOTE_METHOD_DOCKER_SWARM_INIT,
            REMOTE_METHOD_DOCKER_SWARM_JOIN,
            REMOTE_METHOD_DOCKER_SWARM_LEAVE,
            REMOTE_METHOD_DOCKER_SERVICE_LS,
            REMOTE_METHOD_DOCKER_SERVICE_INSPECT,
            REMOTE_METHOD_DOCKER_SERVICE_PS,
            REMOTE_METHOD_DOCKER_SERVICE_SCALE,
            REMOTE_METHOD_DOCKER_SERVICE_UPDATE,
            REMOTE_METHOD_DOCKER_SERVICE_RM,
            REMOTE_METHOD_DOCKER_SERVICE_ROLLBACK,
            REMOTE_METHOD_DOCKER_SERVICE_LOGS,
            REMOTE_METHOD_DOCKER_STACK_LS,
            REMOTE_METHOD_DOCKER_STACK_SERVICES,
            REMOTE_METHOD_DOCKER_STACK_PS,
            REMOTE_METHOD_DOCKER_STACK_TASKS,
            REMOTE_METHOD_DOCKER_STACK_DEPLOY,
            REMOTE_METHOD_DOCKER_STACK_RM,
            REMOTE_METHOD_DOCKER_SECRET_LS,
            REMOTE_METHOD_DOCKER_SECRET_CREATE,
            REMOTE_METHOD_DOCKER_SECRET_RM,
            REMOTE_METHOD_DOCKER_CONFIG_LS,
            REMOTE_METHOD_DOCKER_CONFIG_CREATE,
            REMOTE_METHOD_DOCKER_CONFIG_RM,
        ];
        for name in expected {
            assert!(
                REMOTE_METHODS.contains(&name),
                "registry missing docker method {name}"
            );
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
pub struct CallerContext {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pane_id: Option<u32>,
}

#[derive(Clone, Deserialize, PartialEq, Serialize)]
pub struct ControlRequest {
    pub protocol: u16,
    pub id: String,
    pub token: String,
    pub method: String,
    #[serde(default)]
    pub params: Value,
    #[serde(default)]
    pub caller: CallerContext,
    /// v3 lane affinity: background-handle namespace for this request.
    /// Absent = default lane 0. Agents that predate v3 ignore it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lane: Option<u8>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct ControlError {
    pub code: String,
    pub message: String,
}

impl ControlError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct ControlResponse {
    pub protocol: u16,
    pub id: String,
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<ControlError>,
}

impl ControlResponse {
    pub fn success(id: impl Into<String>, result: Value) -> Self {
        Self {
            protocol: PROTOCOL_VERSION,
            id: id.into(),
            ok: true,
            result: Some(result),
            error: None,
        }
    }

    pub fn failure(
        id: impl Into<String>,
        code: impl Into<String>,
        message: impl Into<String>,
    ) -> Self {
        Self {
            protocol: PROTOCOL_VERSION,
            id: id.into(),
            ok: false,
            result: None,
            error: Some(ControlError::new(code, message)),
        }
    }
}

#[derive(Clone, Deserialize, PartialEq, Serialize)]
pub struct ControlDescriptor {
    pub protocol: u16,
    pub address: String,
    pub token: String,
    pub pid: u32,
    pub app_version: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct FrontendRequest {
    pub id: String,
    pub method: String,
    pub params: Value,
    pub caller: CallerContext,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct FrontendResponse {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<ControlError>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct OpenParams {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub column: Option<u32>,
    #[serde(default = "default_focus")]
    pub focus: bool,
}

fn default_focus() -> bool {
    true
}

fn deserialize_terminal_id<'de, D>(deserializer: D) -> Result<u32, D::Error>
where
    D: serde::Deserializer<'de>,
{
    struct TerminalIdVisitor;

    impl serde::de::Visitor<'_> for TerminalIdVisitor {
        type Value = u32;

        fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            formatter.write_str("a positive integer or numeric string terminal_id")
        }

        fn visit_u64<E>(self, value: u64) -> Result<Self::Value, E>
        where
            E: serde::de::Error,
        {
            u32::try_from(value).map_err(|_| E::custom("terminal_id is out of u32 range"))
        }

        fn visit_str<E>(self, value: &str) -> Result<Self::Value, E>
        where
            E: serde::de::Error,
        {
            if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
                return Err(E::custom("terminal_id string must contain ASCII digits"));
            }
            value
                .parse::<u32>()
                .map_err(|_| E::custom("terminal_id is out of u32 range"))
        }
    }

    deserializer.deserialize_any(TerminalIdVisitor)
}

fn deserialize_optional_terminal_id<'de, D>(deserializer: D) -> Result<Option<u32>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    #[derive(Deserialize)]
    struct Wrapper(#[serde(deserialize_with = "deserialize_terminal_id")] u32);

    Option::<Wrapper>::deserialize(deserializer).map(|value| value.map(|wrapper| wrapper.0))
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TerminalKind {
    Local,
    Ssh,
    Wsl,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TerminalReadMode {
    #[default]
    Screen,
    Scrollback,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
pub struct TerminalListParams {}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TerminalInfo {
    #[serde(deserialize_with = "deserialize_terminal_id")]
    pub terminal_id: u32,
    pub tab_id: u32,
    pub title: String,
    pub cwd: Option<String>,
    pub host: Option<String>,
    pub kind: TerminalKind,
    pub focused: bool,
    pub running: bool,
    pub private: bool,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
pub struct TerminalListResult {
    pub terminals: Vec<TerminalInfo>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TerminalReadParams {
    #[serde(deserialize_with = "deserialize_terminal_id")]
    pub terminal_id: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<TerminalReadMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lines: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub since_offset: Option<u64>,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct TerminalCursorPosition {
    pub row: u32,
    pub col: u32,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TerminalReadResult {
    pub text: String,
    pub offset: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor: Option<TerminalCursorPosition>,
    pub running: bool,
    pub exit_code: Option<i32>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TerminalWriteParams {
    #[serde(deserialize_with = "deserialize_terminal_id")]
    pub terminal_id: u32,
    pub text: String,
    #[serde(default)]
    pub submit: bool,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct TerminalWriteResult {
    pub written: usize,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TerminalKeyParams {
    #[serde(deserialize_with = "deserialize_terminal_id")]
    pub terminal_id: u32,
    pub keys: Vec<String>,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct TerminalKeyResult {}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TerminalRunParams {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_optional_terminal_id"
    )]
    pub terminal_id: Option<u32>,
    pub command: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub new: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TerminalRunResult {
    #[serde(deserialize_with = "deserialize_terminal_id")]
    pub terminal_id: u32,
    pub output: String,
    pub exit_code: Option<i32>,
    pub timed_out: bool,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TerminalWaitParams {
    #[serde(deserialize_with = "deserialize_terminal_id")]
    pub terminal_id: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pattern: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idle_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_ms: Option<u64>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TerminalWaitResult {
    pub matched: bool,
    pub text: String,
    pub timed_out: bool,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
pub struct TerminalOpenParams {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct TerminalOpenResult {
    #[serde(deserialize_with = "deserialize_terminal_id")]
    pub terminal_id: u32,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn request_round_trips_without_caller_context() {
        let raw = json!({
            "protocol": PROTOCOL_VERSION,
            "id": "42",
            "token": "secret",
            "method": METHOD_PING,
            "params": {}
        });
        let request: ControlRequest = serde_json::from_value(raw).expect("deserialize request");
        assert_eq!(request.caller, CallerContext::default());
        assert_eq!(request.method, METHOD_PING);
    }

    #[test]
    fn response_shapes_are_unambiguous() {
        let success = ControlResponse::success("1", json!({ "pong": true }));
        assert!(success.ok);
        assert!(success.result.is_some());
        assert!(success.error.is_none());

        let failure = ControlResponse::failure("2", "invalid_request", "bad request");
        assert!(!failure.ok);
        assert!(failure.result.is_none());
        assert_eq!(failure.error.expect("error").code, "invalid_request");
    }

    #[test]
    fn open_defaults_to_focusing_the_target() {
        let params: OpenParams =
            serde_json::from_value(json!({ "path": "/tmp/a" })).expect("deserialize open params");
        assert!(params.focus);
    }

    #[test]
    fn agent_version_tag_matches_current_protocol() {
        let output = format!("terax-remote 0.9.0-beta {}", remote_protocol_tag());
        assert!(remote_agent_matches(&output));
    }

    #[test]
    fn agent_version_tag_rejects_same_app_version_older_protocol() {
        // The regression this sentinel exists for: a pre-v3 agent reports
        // the same crate version, so only the protocol token can tell them
        // apart. It must NOT be treated as current.
        let stale = format!("terax-remote 0.9.0-beta protocol={}", REMOTE_PROTOCOL_VERSION - 1);
        assert!(!remote_agent_matches(&stale));
    }

    #[test]
    fn agent_version_tag_rejects_empty_and_missing_probe() {
        assert!(!remote_agent_matches(""));
        assert!(!remote_agent_matches("terax-remote 0.9.0-beta"));
        // Substring must not satisfy a token-prefix collision.
        assert!(!remote_agent_matches("terax-remote 0.9.0-beta protocol=30"));
    }

    #[test]
    fn protocol_version_is_locked_at_one() {
        assert_eq!(PROTOCOL_VERSION, 1);
        assert_eq!(MAX_MESSAGE_BYTES, 64 * 1024);
    }

    #[test]
    fn methods_catalog_matches_the_wire_literals() {
        assert_eq!(
            METHODS,
            &[
                "ping",
                "capabilities",
                "identify",
                "open",
                "terminal_list",
                "terminal_read",
                "terminal_write",
                "terminal_key",
                "terminal_run",
                "terminal_wait",
                "terminal_open",
            ]
        );
    }

    #[test]
    fn terminal_list_round_trips() {
        let params: TerminalListParams = serde_json::from_value(json!({})).unwrap();
        assert_eq!(params, TerminalListParams {});

        let result = TerminalListResult {
            terminals: vec![TerminalInfo {
                terminal_id: 2,
                tab_id: 1,
                title: "shell".into(),
                cwd: Some("/workspace".into()),
                host: Some("prod".into()),
                kind: TerminalKind::Ssh,
                focused: true,
                running: false,
                private: false,
            }],
        };
        let value = serde_json::to_value(&result).unwrap();
        assert_eq!(
            value,
            json!({
                "terminals": [{
                    "terminal_id": 2,
                    "tab_id": 1,
                    "title": "shell",
                    "cwd": "/workspace",
                    "host": "prod",
                    "kind": "ssh",
                    "focused": true,
                    "running": false,
                    "private": false,
                }]
            })
        );
        let back: TerminalListResult = serde_json::from_value(value).unwrap();
        assert_eq!(back, result);
    }

    #[test]
    fn terminal_read_round_trips_and_accepts_string_terminal_id() {
        let from_str: TerminalReadParams = serde_json::from_value(json!({
            "terminal_id": "42",
            "mode": "scrollback",
            "lines": 200,
            "since_offset": 100
        }))
        .unwrap();
        assert_eq!(
            from_str,
            TerminalReadParams {
                terminal_id: 42,
                mode: Some(TerminalReadMode::Scrollback),
                lines: Some(200),
                since_offset: Some(100),
            }
        );

        let minimal: TerminalReadParams =
            serde_json::from_value(json!({ "terminal_id": 7 })).unwrap();
        assert_eq!(serde_json::to_value(&minimal).unwrap(), json!({ "terminal_id": 7 }));

        let result = TerminalReadResult {
            text: "hello".into(),
            offset: 12,
            cursor: Some(TerminalCursorPosition { row: 3, col: 5 }),
            running: false,
            exit_code: Some(0),
        };
        let value = serde_json::to_value(&result).unwrap();
        let back: TerminalReadResult = serde_json::from_value(value).unwrap();
        assert_eq!(back, result);
    }

    #[test]
    fn terminal_write_and_key_round_trip() {
        let write_params: TerminalWriteParams = serde_json::from_value(json!({
            "terminal_id": "5",
            "text": "ls -la"
        }))
        .unwrap();
        assert!(!write_params.submit);
        assert_eq!(write_params.terminal_id, 5);

        let write_result = TerminalWriteResult { written: 6 };
        assert_eq!(
            serde_json::from_value::<TerminalWriteResult>(
                serde_json::to_value(write_result).unwrap()
            )
            .unwrap(),
            write_result
        );

        let key_params = TerminalKeyParams {
            terminal_id: 5,
            keys: vec!["ctrl+c".into(), "enter".into()],
        };
        assert_eq!(
            serde_json::from_value::<TerminalKeyParams>(
                serde_json::to_value(&key_params).unwrap()
            )
            .unwrap(),
            key_params
        );
        assert_eq!(
            serde_json::to_value(TerminalKeyResult::default()).unwrap(),
            json!({})
        );
    }

    #[test]
    fn terminal_run_wait_and_open_round_trip() {
        let run_params: TerminalRunParams = serde_json::from_value(json!({
            "terminal_id": "9",
            "command": "echo hi",
            "timeout_ms": 5000,
            "cwd": "/tmp"
        }))
        .unwrap();
        assert_eq!(run_params.terminal_id, Some(9));
        let run_result = TerminalRunResult {
            terminal_id: 9,
            output: "hi".into(),
            exit_code: Some(0),
            timed_out: false,
        };
        assert_eq!(
            serde_json::from_value::<TerminalRunResult>(
                serde_json::to_value(&run_result).unwrap()
            )
            .unwrap(),
            run_result
        );

        let wait_params: TerminalWaitParams = serde_json::from_value(json!({
            "terminal_id": 9,
            "pattern": "ready",
            "idle_ms": 500,
            "timeout_ms": 10000
        }))
        .unwrap();
        assert_eq!(wait_params.pattern.as_deref(), Some("ready"));
        let wait_result = TerminalWaitResult {
            matched: true,
            text: "server ready".into(),
            timed_out: false,
        };
        assert_eq!(
            serde_json::from_value::<TerminalWaitResult>(
                serde_json::to_value(&wait_result).unwrap()
            )
            .unwrap(),
            wait_result
        );

        let open_params: TerminalOpenParams = serde_json::from_value(json!({
            "host": "prod",
            "cwd": "/srv/app",
            "title": "deploy"
        }))
        .unwrap();
        assert_eq!(open_params.host.as_deref(), Some("prod"));
        let open_result = TerminalOpenResult { terminal_id: 14 };
        assert_eq!(
            serde_json::from_value::<TerminalOpenResult>(
                serde_json::to_value(open_result).unwrap()
            )
            .unwrap(),
            open_result
        );
    }

    #[test]
    fn terminal_id_deserializer_rejects_invalid_strings() {
        assert!(serde_json::from_value::<TerminalReadParams>(json!({
            "terminal_id": ""
        }))
        .is_err());
        assert!(serde_json::from_value::<TerminalReadParams>(json!({
            "terminal_id": "-1"
        }))
        .is_err());
        assert!(serde_json::from_value::<TerminalReadParams>(json!({
            "terminal_id": "abc"
        }))
        .is_err());
    }

    #[test]
    fn open_params_omit_absent_optionals_from_the_wire() {
        let minimal = OpenParams {
            path: "/tmp/a".into(),
            line: None,
            column: None,
            focus: true,
        };
        assert_eq!(
            serde_json::to_value(&minimal).unwrap(),
            json!({ "path": "/tmp/a", "focus": true })
        );

        let located = OpenParams {
            path: "/tmp/a".into(),
            line: Some(12),
            column: Some(34),
            focus: false,
        };
        assert_eq!(
            serde_json::to_value(&located).unwrap(),
            json!({
                "path": "/tmp/a",
                "line": 12,
                "column": 34,
                "focus": false,
            })
        );
    }

    #[test]
    fn success_responses_omit_null_fields_and_failures_omit_results() {
        let success = ControlResponse::success("7", json!({ "version": "0.8.6" }));
        let value = serde_json::to_value(&success).unwrap();
        assert!(value.get("result").is_some());
        assert!(value.get("error").is_none());

        let failure = ControlResponse::failure("8", "unauthorized", "bad token");
        let value = serde_json::to_value(&failure).unwrap();
        assert!(value.get("result").is_none());
        assert!(value.get("error").is_some());
    }

    #[test]
    fn caller_context_round_trips_with_and_without_a_pane() {
        let with_pane = CallerContext {
            pane_id: Some(3),
        };
        let value = serde_json::to_value(&with_pane).unwrap();
        assert_eq!(value, json!({ "pane_id": 3 }));
        let back: CallerContext = serde_json::from_value(value).unwrap();
        assert_eq!(back, with_pane);

        let value = serde_json::to_value(CallerContext::default()).unwrap();
        assert_eq!(value, json!({}));
    }

    #[test]
    fn frontend_exchange_shapes_survive_a_round_trip() {
        let request = FrontendRequest {
            id: "9".into(),
            method: METHOD_OPEN.into(),
            params: json!({ "path": "/tmp/a", "line": 1 }),
            caller: CallerContext { pane_id: Some(5) },
        };
        let value = serde_json::to_value(&request).unwrap();
        let back: FrontendRequest = serde_json::from_value(value).unwrap();
        assert_eq!(back, request);

        let response = FrontendResponse {
            ok: true,
            result: Some(json!({ "opened": true })),
            error: None,
        };
        let value = serde_json::to_value(&response).unwrap();
        assert!(value.get("error").is_none());
        let back: FrontendResponse = serde_json::from_value(value).unwrap();
        assert_eq!(back, response);
    }

    #[test]
    fn descriptor_carries_the_discovery_fields() {
        let descriptor = ControlDescriptor {
            protocol: PROTOCOL_VERSION,
            address: "127.0.0.1:54321".into(),
            token: "tok".into(),
            pid: 4242,
            app_version: "0.8.6".into(),
        };
        let back: ControlDescriptor =
            serde_json::from_str(&serde_json::to_string(&descriptor).unwrap()).unwrap();
        assert_eq!(back.protocol, 1);
        assert_eq!(back.address, "127.0.0.1:54321");
        assert_eq!(back.token, "tok");
        assert_eq!(back.pid, 4242);
        assert_eq!(back.app_version, "0.8.6");
    }
}
