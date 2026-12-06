use tauri::State;

pub use terax_core::fs::grep::{
    escape_literal, GlobHit, GlobResponse, GrepHit, GrepResponse, DEFAULT_MAX_RESULTS,
};

use super::blocking;
use super::supersede::Supersede;
use crate::modules::workspace::{require_local_workspace, resolve_path, WorkspaceEnv};

/// Supersession key for the command palette's live content search: each new
/// query cancels the previous walk on its worker threads.
const INTERACTIVE_KEY: &str = "grep-interactive";

#[tauri::command]
pub async fn fs_grep(
    pattern: String,
    root: String,
    glob: Option<Vec<String>>,
    case_insensitive: Option<bool>,
    max_results: Option<usize>,
    workspace: Option<WorkspaceEnv>,
) -> Result<GrepResponse, String> {
    blocking(move || {
        run_grep(
            pattern,
            root,
            glob,
            case_insensitive,
            max_results,
            workspace,
        )
    })
    .await
}

pub fn run_grep(
    pattern: String,
    root: String,
    glob: Option<Vec<String>>,
    case_insensitive: Option<bool>,
    max_results: Option<usize>,
    workspace: Option<WorkspaceEnv>,
) -> Result<GrepResponse, String> {
    let workspace = WorkspaceEnv::from_option(workspace);
    require_local_workspace(&workspace)?;
    let root_path = resolve_path(&root, &workspace);
    terax_core::fs::grep::grep_files(
        &root_path,
        &root,
        workspace.is_wsl(),
        &pattern,
        glob.as_deref().unwrap_or(&[]),
        case_insensitive.unwrap_or(false),
        max_results.unwrap_or(DEFAULT_MAX_RESULTS),
        &|| false,
    )
}

/// Interactive content search for the command palette. Treats the query as a
/// literal (smart-case), and self-cancels when a newer query arrives. The
/// generation is bumped when the command is dispatched, so the previous walk
/// stops even though it is still occupying a blocking thread.
#[tauri::command]
pub async fn fs_grep_interactive(
    supersede: State<'_, Supersede>,
    pattern: String,
    root: String,
    max_results: Option<usize>,
    workspace: Option<WorkspaceEnv>,
) -> Result<GrepResponse, String> {
    let ticket = supersede.begin(INTERACTIVE_KEY);
    blocking(move || {
        run_grep_interactive(pattern, root, max_results, workspace, &|| {
            ticket.is_superseded()
        })
    })
    .await
}

pub fn run_grep_interactive(
    pattern: String,
    root: String,
    max_results: Option<usize>,
    workspace: Option<WorkspaceEnv>,
    cancel: &(dyn Fn() -> bool + Sync),
) -> Result<GrepResponse, String> {
    let workspace = WorkspaceEnv::from_option(workspace);
    require_local_workspace(&workspace)?;
    let root_path = resolve_path(&root, &workspace);
    terax_core::fs::grep::grep_interactive(
        &root_path,
        &root,
        workspace.is_wsl(),
        &pattern,
        max_results.unwrap_or(DEFAULT_MAX_RESULTS),
        cancel,
    )
}

#[tauri::command]
pub async fn fs_glob(
    pattern: String,
    root: String,
    max_results: Option<usize>,
    workspace: Option<WorkspaceEnv>,
) -> Result<GlobResponse, String> {
    blocking(move || run_glob(pattern, root, max_results, workspace)).await
}

pub fn run_glob(
    pattern: String,
    root: String,
    max_results: Option<usize>,
    workspace: Option<WorkspaceEnv>,
) -> Result<GlobResponse, String> {
    let workspace = WorkspaceEnv::from_option(workspace);
    require_local_workspace(&workspace)?;
    let root_path = resolve_path(&root, &workspace);
    terax_core::fs::grep::glob_files(
        &root_path,
        &root,
        workspace.is_wsl(),
        &pattern,
        max_results.unwrap_or(500),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn rejects_ssh_before_grep() {
        let ssh = WorkspaceEnv::Ssh {
            host_id: "h".into(),
        };
        let out = run_grep("x".into(), "/".into(), None, None, None, Some(ssh));
        assert!(out.is_err());
    }

    #[test]
    fn escape_literal_escapes_regex_meta() {
        assert_eq!(escape_literal("a.b(c)"), "a\\.b\\(c\\)");
        assert_eq!(escape_literal("plain text"), "plain text");
    }

    #[test]
    fn a_walk_stops_soon_after_it_is_superseded_and_says_so() {
        let dir = tempfile::tempdir().unwrap();
        for i in 0..400 {
            std::fs::write(dir.path().join(format!("f{i}.txt")), "needle\n").unwrap();
        }
        let polls = AtomicUsize::new(0);
        let cancel = || polls.fetch_add(1, Ordering::SeqCst) >= 20;

        let out = run_grep_interactive(
            "needle".into(),
            dir.path().to_string_lossy().into_owned(),
            Some(2000),
            None,
            &cancel,
        )
        .unwrap();
        assert!(out.cancelled);
        assert!(
            out.files_scanned < 100,
            "kept scanning after cancellation: {}",
            out.files_scanned
        );
    }

    #[test]
    fn interactive_search_reports_not_cancelled_when_it_runs_to_completion() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.txt"), "Find Me\n").unwrap();
        let out = run_grep_interactive(
            "find me".into(),
            dir.path().to_string_lossy().into_owned(),
            None,
            None,
            &|| false,
        )
        .unwrap();
        assert!(!out.cancelled);
        assert_eq!(
            out.hits.len(),
            1,
            "smart-case: lowercase query matches any case"
        );
    }
}
