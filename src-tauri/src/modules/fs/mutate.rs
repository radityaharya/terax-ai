use super::blocking;
use super::index::FileIndexState;
use crate::modules::workspace::{
    require_local_workspace, resolve_path, WorkspaceEnv, WorkspaceRegistry,
};
use std::path::Path;
use tauri::{AppHandle, Manager, State};

pub(super) use terax_core::fs::mutate::rename_no_replace;
pub use terax_core::fs::mutate::{FsDeleteBatchResult, FsMoveResult};

/// Tells the file-list cache that something under `path` changed. The watcher
/// only covers expanded directories, so our own mutations report themselves.
pub(super) fn note_changed(index: &FileIndexState, entry: &Path) {
    note_dir_changed(index, entry.parent().unwrap_or(entry));
}

pub(super) fn note_dir_changed(index: &FileIndexState, dir: &Path) {
    let canonical = std::fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    index.note_change(&super::to_canon(canonical));
}

fn resolve_authorized_root(
    root: &str,
    workspace: &WorkspaceEnv,
    registry: &WorkspaceRegistry,
) -> Result<std::path::PathBuf, String> {
    let resolved = resolve_path(root, workspace);
    let canonical = registry
        .canonicalize_cached(&resolved)
        .map_err(|error| format!("workspace root is not accessible: {error}"))?;
    if registry.is_authorized(&canonical) {
        Ok(canonical)
    } else {
        Err(format!(
            "workspace root is not authorized: {}",
            canonical.display()
        ))
    }
}

/// Creates a new empty file. Fails if the file already exists.
#[tauri::command]
pub async fn fs_create_file(
    index: State<'_, FileIndexState>,
    path: String,
    workspace: Option<WorkspaceEnv>,
) -> Result<(), String> {
    let index = index.inner().clone();
    blocking(move || {
        let workspace = WorkspaceEnv::from_option(workspace);
        require_local_workspace(&workspace)?;
        let p = resolve_path(&path, &workspace);
        terax_core::fs::mutate::create_file(&p)?;
        note_changed(&index, &p);
        Ok(())
    })
    .await
}

/// Creates a new directory. Fails if the directory already exists.
/// Parents are created as needed — matches the common "new folder" UX
/// where typing "a/b/c" creates the full chain.
#[tauri::command]
pub async fn fs_create_dir(
    index: State<'_, FileIndexState>,
    path: String,
    workspace: Option<WorkspaceEnv>,
) -> Result<(), String> {
    let index = index.inner().clone();
    blocking(move || {
        let workspace = WorkspaceEnv::from_option(workspace);
        require_local_workspace(&workspace)?;
        let p = resolve_path(&path, &workspace);
        terax_core::fs::mutate::create_dir(&p)?;
        note_changed(&index, &p);
        Ok(())
    })
    .await
}

/// Renames (or moves) a path. Refuses to overwrite an existing target.
#[tauri::command]
pub async fn fs_rename(
    index: State<'_, FileIndexState>,
    from: String,
    to: String,
    workspace: Option<WorkspaceEnv>,
) -> Result<(), String> {
    let index = index.inner().clone();
    blocking(move || {
        let workspace = WorkspaceEnv::from_option(workspace);
        require_local_workspace(&workspace)?;
        let from_p = resolve_path(&from, &workspace);
        let to_p = resolve_path(&to, &workspace);
        terax_core::fs::mutate::rename_path(&from_p, &to_p)?;
        note_changed(&index, &from_p);
        note_changed(&index, &to_p);
        Ok(())
    })
    .await
}

/// Moves a path without clobbering unless replacement was explicitly approved.
#[tauri::command]
pub async fn fs_move(
    app: AppHandle,
    from: String,
    to: String,
    root: String,
    expected_conflict: Option<String>,
    workspace: Option<WorkspaceEnv>,
) -> Result<FsMoveResult, String> {
    blocking(move || {
        let workspace = WorkspaceEnv::from_option(workspace);
        require_local_workspace(&workspace)?;
        let root = resolve_authorized_root(&root, &workspace, &app.state::<WorkspaceRegistry>())?;
        let from_p = resolve_path(&from, &workspace);
        let to_p = resolve_path(&to, &workspace);
        let moved = terax_core::fs::mutate::move_paths(
            &from_p,
            &to_p,
            &root,
            expected_conflict.as_deref(),
        )?;
        if moved == FsMoveResult::Moved {
            let index = app.state::<FileIndexState>();
            note_changed(&index, &from_p);
            note_changed(&index, &to_p);
        }
        Ok(moved)
    })
    .await
}

/// Deletes a file or directory (recursively for dirs). Callers are
/// responsible for confirming destructive operations with the user.
#[tauri::command]
pub async fn fs_delete(
    index: State<'_, FileIndexState>,
    path: String,
    workspace: Option<WorkspaceEnv>,
) -> Result<(), String> {
    let index = index.inner().clone();
    blocking(move || {
        let workspace = WorkspaceEnv::from_option(workspace);
        require_local_workspace(&workspace)?;
        let p = resolve_path(&path, &workspace);
        terax_core::fs::mutate::delete_path(&p)?;
        note_changed(&index, &p);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn fs_delete_batch(
    app: AppHandle,
    paths: Vec<String>,
    root: String,
    workspace: Option<WorkspaceEnv>,
) -> FsDeleteBatchResult {
    let count = paths.len();
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = WorkspaceEnv::from_option(workspace);
        if require_local_workspace(&workspace).is_err() {
            return FsDeleteBatchResult {
                deleted: Vec::new(),
                failed: paths.len(),
            };
        }
        let Ok(root) =
            resolve_authorized_root(&root, &workspace, &app.state::<WorkspaceRegistry>())
        else {
            return FsDeleteBatchResult {
                deleted: Vec::new(),
                failed: paths.len(),
            };
        };
        let resolved: Vec<(String, std::path::PathBuf)> = paths
            .into_iter()
            .map(|p| {
                let r = resolve_path(&p, &workspace);
                (p, r)
            })
            .collect();
        let result = terax_core::fs::mutate::delete_batch(resolved, &root);
        let index = app.state::<FileIndexState>();
        for deleted in &result.deleted {
            note_changed(&index, &resolve_path(deleted, &workspace));
        }
        result
    })
    .await
    .unwrap_or(FsDeleteBatchResult {
        deleted: Vec::new(),
        failed: count,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ssh_workspace_is_rejected_before_mutation() {
        let ssh = WorkspaceEnv::Ssh {
            host_id: "h".into(),
        };
        assert!(require_local_workspace(&ssh).is_err());
    }
}
