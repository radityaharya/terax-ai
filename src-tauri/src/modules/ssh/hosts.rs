use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};

use super::config::ImportedHost;
use crate::modules::workspace::is_safe_ssh_host_id;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshHost {
    pub id: String,
    pub alias: String,
    pub user: String,
    pub hostname: String,
    pub port: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub identity_file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_root: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bound_space_id: Option<String>,
    /// `#rrggbb` accent shown on the host's rows and tabs. `None` means
    /// "auto": the UI derives a stable color from the host id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default)]
    pub agent_forward: bool,
    /// Sidebar folder as a `/`-separated path (`Work/Production`); `None` is the root.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    /// Pinned iroh EndpointId (64 lowercase hex chars) for the P2P fallback
    /// transport. `None` means the host has no fallback armed: `ssh_rpc`
    /// only ever tries SSH for it. Unlike SSH host keys (which the real
    /// `ssh` binary pins to `~/.ssh/known_hosts`), Terax itself owns this
    /// pin - there is no OS-level trust store for iroh identities.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub iroh_endpoint_id: Option<String>,
    #[serde(default)]
    pub created_at_ms: u64,
    #[serde(default)]
    pub updated_at_ms: u64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshHostInput {
    pub id: Option<String>,
    pub alias: String,
    pub user: String,
    pub hostname: String,
    pub port: Option<u16>,
    pub identity_file: Option<String>,
    pub remote_root: Option<String>,
    pub color: Option<String>,
    pub agent_forward: Option<bool>,
    pub folder: Option<String>,
}

/// Folders are display-only: a `/` path of non-empty segments, bounded so a
/// crafted value can't build an absurd tree. Empty means "no folder".
pub fn normalize_folder(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(raw) = raw else { return Ok(None) };
    let segments: Vec<&str> = raw
        .split('/')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    if segments.is_empty() {
        return Ok(None);
    }
    if segments.len() > 6 {
        return Err("folders can be at most 6 levels deep".into());
    }
    for s in &segments {
        if s.chars().count() > 64 || s.chars().any(char::is_control) {
            return Err("folder names must be 1-64 characters".into());
        }
    }
    Ok(Some(segments.join("/")))
}

/// A host accent is stored as `#rrggbb` only. The value ends up in an inline
/// style, so anything outside that shape is rejected rather than escaped —
/// closing the door on a crafted value smuggling arbitrary CSS.
pub fn normalize_host_color(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(value) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let hex = value.strip_prefix('#').unwrap_or(value);
    let expanded = match hex.len() {
        3 => hex.chars().flat_map(|c| [c, c]).collect::<String>(),
        6 => hex.to_string(),
        _ => return Err("color must be a hex value like #4f8ff7".into()),
    };
    if !expanded.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("color must be a hex value like #4f8ff7".into());
    }
    Ok(Some(format!("#{}", expanded.to_lowercase())))
}

/// An iroh `EndpointId` displays as 64 lowercase hex characters (the
/// Ed25519 public key). Rejecting anything else before it is ever persisted
/// means a malformed or crafted value can never reach `EndpointId::from_str`
/// downstream in the iroh RPC dial path.
pub fn validate_iroh_endpoint_id(id: &str) -> Result<(), String> {
    if id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("iroh endpoint id must be 64 hex characters".into());
    }
    Ok(())
}

pub fn normalize_host_input(input: &SshHostInput) -> Result<SshHostFields, String> {
    let alias = input.alias.trim().to_string();
    if alias.is_empty() || alias.len() > 128 {
        return Err("host alias must be 1-128 characters".into());
    }
    let user = input.user.trim().to_string();
    if user.is_empty() || user.len() > 128 {
        return Err("user must be 1-128 characters".into());
    }
    if user.contains([' ', '\t', '\n', '\r', '@', ':']) {
        return Err("user contains invalid characters".into());
    }
    let hostname = input.hostname.trim().to_string();
    if hostname.is_empty() || hostname.len() > 253 {
        return Err("hostname must be 1-253 characters".into());
    }
    if hostname.contains([' ', '\t', '\n', '\r']) {
        return Err("hostname contains invalid characters".into());
    }
    let port = input.port.unwrap_or(22);
    if port == 0 {
        return Err("port must be 1-65535".into());
    }
    let identity_file = input
        .identity_file
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if let Some(ref path) = identity_file {
        if path.len() > 1024 || path.contains('\0') {
            return Err("identity file path is invalid".into());
        }
    }
    let remote_root = input
        .remote_root
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if let Some(ref root) = remote_root {
        if !root.starts_with('/') || root.len() > 1024 || root.contains('\0') {
            return Err("remote root must be an absolute path".into());
        }
    }
    let color = normalize_host_color(input.color.as_deref())?;
    let folder = normalize_folder(input.folder.as_deref())?;
    Ok(SshHostFields {
        folder,
        alias,
        user,
        hostname,
        port,
        identity_file,
        remote_root,
        color,
        agent_forward: input.agent_forward.unwrap_or(false),
    })
}

pub struct SshHostFields {
    pub alias: String,
    pub user: String,
    pub hostname: String,
    pub port: u16,
    pub identity_file: Option<String>,
    pub remote_root: Option<String>,
    pub color: Option<String>,
    pub agent_forward: bool,
    pub folder: Option<String>,
}

pub fn host_id_for(alias: &str) -> String {
    let mut id: String = alias
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ' ') {
                c
            } else {
                '-'
            }
        })
        .collect();
    while id.contains("..") {
        id = id.replace("..", "-");
    }
    id.trim_matches(|c| c == '.' || c == '-' || c == '_')
        .to_string()
}

pub fn imported_to_fields(imported: &ImportedHost, default_user: &str) -> SshHostFields {
    SshHostFields {
        alias: imported.alias.clone(),
        user: imported
            .user
            .clone()
            .unwrap_or_else(|| default_user.to_string()),
        hostname: imported
            .hostname
            .clone()
            .unwrap_or_else(|| imported.alias.clone()),
        port: imported.port.unwrap_or(22),
        identity_file: imported.identity_file.clone(),
        remote_root: None,
        color: None,
        agent_forward: false,
        folder: None,
    }
}

pub struct HostStore {
    hosts: Mutex<HashMap<String, SshHost>>,
}

impl Default for HostStore {
    fn default() -> Self {
        Self {
            hosts: Mutex::new(HashMap::new()),
        }
    }
}

fn store_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("terax-ssh-hosts.json"))
}

fn store_path_fallback() -> Option<std::path::PathBuf> {
    dirs::data_dir().map(|d| d.join("terax").join("terax-ssh-hosts.json"))
}

fn read_store(app: &tauri::AppHandle) -> Vec<SshHost> {
    let Ok(path) = store_path(app) else {
        return Vec::new();
    };
    if !path.exists() {
        return Vec::new();
    }
    let Ok(bytes) = std::fs::read(&path) else {
        return Vec::new();
    };
    serde_json::from_slice::<Vec<SshHost>>(&bytes).unwrap_or_default()
}

fn write_store(app: &tauri::AppHandle, hosts: &[SshHost]) -> Result<(), String> {
    let path = store_path(app)?;
    let tmp = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec(hosts).map_err(|e| e.to_string())?;
    {
        use std::io::Write;
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(&tmp)
            .map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            f.set_permissions(std::fs::Permissions::from_mode(0o600)).map_err(|e| e.to_string())?;
        }
        f.write_all(&bytes).map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
    }
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(())
}

static HOST_CACHE: OnceLock<HostStore> = OnceLock::new();

pub fn host_store() -> &'static HostStore {
    HOST_CACHE.get_or_init(HostStore::default)
}

impl HostStore {
    pub fn list(&self) -> Vec<SshHost> {
        let mut hosts: Vec<SshHost> = self.hosts.lock().unwrap().values().cloned().collect();
        hosts.sort_by_key(|a| a.alias.to_lowercase());
        hosts
    }

    pub fn get(&self, id: &str) -> Option<SshHost> {
        self.hosts.lock().unwrap().get(id).cloned()
    }

    pub fn upsert(&self, host: SshHost) {
        self.hosts.lock().unwrap().insert(host.id.clone(), host);
    }

    pub fn remove(&self, id: &str) -> bool {
        self.hosts.lock().unwrap().remove(id).is_some()
    }

    pub fn save_all(&self, hosts: Vec<SshHost>) {
        let mut map = self.hosts.lock().unwrap();
        map.clear();
        for host in hosts {
            map.insert(host.id.clone(), host);
        }
    }

    /// Loads persisted hosts into memory. Called once at startup and on
    /// first access; in-memory writes always persist via persist().
    pub fn load(&self, app: &tauri::AppHandle) {
        let stored = read_store(app);
        if stored.is_empty() {
            return;
        }
        let mut map = self.hosts.lock().unwrap();
        for host in stored {
            map.entry(host.id.clone()).or_insert(host);
        }
    }

    /// Loads persisted hosts without an AppHandle (PTY spawn path). Falls
    /// back to the platform data dir layout Tauri uses.
    pub fn load_fallback(&self) {
        if !self.hosts.lock().unwrap().is_empty() {
            return;
        }
        let Some(path) = store_path_fallback() else {
            return;
        };
        if !path.exists() {
            return;
        }
        let Ok(bytes) = std::fs::read(&path) else {
            return;
        };
        let stored: Vec<SshHost> = serde_json::from_slice(&bytes).unwrap_or_default();
        if stored.is_empty() {
            return;
        }
        let mut map = self.hosts.lock().unwrap();
        for host in stored {
            map.entry(host.id.clone()).or_insert(host);
        }
    }

    pub fn persist(&self, app: &tauri::AppHandle) -> Result<(), String> {
        let hosts: Vec<SshHost> = self.hosts.lock().unwrap().values().cloned().collect();
        write_store(app, &hosts)
    }
}

pub fn validate_host_id(id: &str) -> Result<(), String> {
    if is_safe_ssh_host_id(id) {
        Ok(())
    } else {
        Err(format!("unsafe SSH host id: {id}"))
    }
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(alias: &str) -> SshHostInput {
        SshHostInput {
            id: None,
            alias: alias.into(),
            user: "deploy".into(),
            hostname: "10.0.0.5".into(),
            port: Some(22),
            identity_file: None,
            remote_root: None,
            color: None,
            agent_forward: None,
            folder: None,
        }
    }

    #[test]
    fn folder_paths_are_trimmed_and_bounded() {
        assert_eq!(normalize_folder(None).unwrap(), None);
        assert_eq!(normalize_folder(Some(" / ")).unwrap(), None);
        assert_eq!(
            normalize_folder(Some(" Work / /Production/ ")).unwrap().as_deref(),
            Some("Work/Production")
        );
        assert!(normalize_folder(Some("a/b/c/d/e/f/g")).is_err());
        assert!(normalize_folder(Some(&"x".repeat(65))).is_err());
        assert!(normalize_folder(Some("a\u{7}b")).is_err());
    }

    #[test]
    fn rejects_empty_alias_and_bad_user() {
        assert!(normalize_host_input(&input("")).is_err());
        let mut bad = input("ok");
        bad.user = "a b".into();
        assert!(normalize_host_input(&bad).is_err());
    }

    #[test]
    fn normalizes_host_colors_and_keeps_auto_empty() {
        assert_eq!(normalize_host_color(None).unwrap(), None);
        assert_eq!(normalize_host_color(Some("  ")).unwrap(), None);
        assert_eq!(
            normalize_host_color(Some("#4F8FF7")).unwrap().as_deref(),
            Some("#4f8ff7")
        );
        assert_eq!(
            normalize_host_color(Some("abc")).unwrap().as_deref(),
            Some("#aabbcc")
        );
        assert_eq!(
            normalize_host_color(Some("#0A0")).unwrap().as_deref(),
            Some("#00aa00")
        );
    }

    #[test]
    fn rejects_colors_that_are_not_hex() {
        for bad in ["red", "#12345", "rgb(1,2,3)", "#zzzzzz", "url(x)"] {
            assert!(
                normalize_host_color(Some(bad)).is_err(),
                "expected {bad:?} to be rejected"
            );
        }
        let mut host = input("ok");
        host.color = Some("javascript:alert(1)".into());
        assert!(normalize_host_input(&host).is_err());
    }

    #[test]
    fn saved_color_survives_normalize() {
        let mut host = input("ok");
        host.color = Some("#4f8ff7".into());
        assert_eq!(
            normalize_host_input(&host).unwrap().color.as_deref(),
            Some("#4f8ff7")
        );
    }

    #[test]
    fn rejects_relative_remote_root() {
        let mut bad = input("ok");
        bad.remote_root = Some("relative/path".into());
        assert!(normalize_host_input(&bad).is_err());
    }

    #[test]
    fn iroh_endpoint_id_validator_accepts_only_64_hex() {
        let good = "a".repeat(64);
        assert!(validate_iroh_endpoint_id(&good).is_ok());
        assert!(validate_iroh_endpoint_id("").is_err());
        assert!(validate_iroh_endpoint_id(&"a".repeat(63)).is_err());
        assert!(validate_iroh_endpoint_id(&"a".repeat(65)).is_err());
        assert!(validate_iroh_endpoint_id(&"z".repeat(64)).is_err());
        assert!(validate_iroh_endpoint_id("javascript:alert(1)").is_err());
    }

    #[test]
    fn host_id_slug_is_filesafe() {
        assert_eq!(host_id_for("Prod Web 01!"), "prod web 01");
        assert_eq!(host_id_for("..evil.."), "evil");
        assert!(is_safe_ssh_host_id(&host_id_for("db.primary")));
    }

    #[test]
    fn store_round_trips_sorted() {
        let store = HostStore::default();
        for alias in ["zeta", "alpha"] {
            let fields = normalize_host_input(&input(alias)).unwrap();
            store.upsert(SshHost {
                id: host_id_for(alias),
                alias: fields.alias,
                user: fields.user,
                hostname: fields.hostname,
                port: fields.port,
                identity_file: None,
                remote_root: None,
                bound_space_id: None,
                color: None,
                agent_forward: false,
                folder: None,
                iroh_endpoint_id: None,
                created_at_ms: 0,
                updated_at_ms: 0,
            });
        }
        let listed = store.list();
        assert_eq!(listed[0].alias, "alpha");
        assert!(store.remove("alpha"));
        assert!(store.get("alpha").is_none());
    }
}
