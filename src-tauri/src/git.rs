use crate::workspace::Workspace;
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    process::{Output, Stdio},
    time::Duration,
};
use tauri::State;
use tokio::{io::AsyncReadExt, process::Command, sync::Mutex, time::timeout};

const OUTPUT_LIMIT: u64 = 8 * 1024 * 1024;
const DIFF_LIMIT: u64 = 2 * 1024 * 1024;
#[derive(Default)]
pub struct GitOperations(Mutex<()>);
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Repository {
    path: String,
    name: String,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    path: String,
    original_path: Option<String>,
    index: String,
    worktree: String,
    conflict: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    branch: String,
    detached: bool,
    unborn: bool,
    upstream: Option<String>,
    ahead: u32,
    behind: u32,
    branches: Vec<String>,
    changes: Vec<Change>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diff {
    original: String,
    modified: String,
    original_label: String,
    modified_label: String,
    message: Option<String>,
}

async fn command(root: &Path, args: &[&str]) -> Result<Output, String> {
    let mut command = Command::new("git");
    command
        .args([
            "--literal-pathspecs",
            "-c",
            "color.ui=false",
            "-c",
            "core.quotepath=false",
        ])
        .args(args)
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    // The selected repository, not inherited shell overrides, defines the operation scope.
    for (key, _) in std::env::vars_os() {
        if key.to_string_lossy().starts_with("GIT_") {
            command.env_remove(key);
        }
    }
    command
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GCM_INTERACTIVE", "never")
        .env("LC_ALL", "C");
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    let mut child = command.spawn().map_err(|e| {
        format!("Could not start Git. Install Git and make sure it is on PATH. {e}")
    })?;
    let stdout = child.stdout.take().ok_or("Git stdout unavailable")?;
    let stderr = child.stderr.take().ok_or("Git stderr unavailable")?;
    let result = timeout(Duration::from_secs(90), async {
        let out = async {
            let mut bytes = Vec::new();
            stdout
                .take(OUTPUT_LIMIT + 1)
                .read_to_end(&mut bytes)
                .await?;
            Ok::<_, std::io::Error>(bytes)
        };
        let err = async {
            let mut bytes = Vec::new();
            stderr
                .take(OUTPUT_LIMIT + 1)
                .read_to_end(&mut bytes)
                .await?;
            Ok::<_, std::io::Error>(bytes)
        };
        let (status, stdout, stderr) = tokio::join!(child.wait(), out, err);
        Ok::<_, std::io::Error>(Output {
            status: status?,
            stdout: stdout?,
            stderr: stderr?,
        })
    })
    .await
    .map_err(|_| {
        "Git timed out. Check your network or credential helper, then refresh repository status."
            .to_string()
    })?
    .map_err(|e| e.to_string())?;
    if result.stdout.len() as u64 > OUTPUT_LIMIT || result.stderr.len() as u64 > OUTPUT_LIMIT {
        return Err(
            "Git output is too large. Narrow the repository or ignore generated files.".into(),
        );
    }
    Ok(result)
}
async fn git(root: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let output = command(root, args).await?;
    if output.status.success() {
        Ok(output.stdout)
    } else {
        let detail = String::from_utf8_lossy(&output.stderr);
        let detail = if detail.trim().is_empty() {
            String::from_utf8_lossy(&output.stdout)
        } else {
            detail
        };
        Err(detail
            .chars()
            .take(4000)
            .collect::<String>()
            .trim()
            .to_owned())
    }
}
fn text(bytes: Vec<u8>) -> Result<String, String> {
    String::from_utf8(bytes).map_err(|_| "Git returned a filename that is not valid UTF-8.".into())
}
async fn repo_root(path: &Path) -> Result<Option<PathBuf>, String> {
    let output = command(path, &["rev-parse", "--show-toplevel"]).await?;
    if !output.status.success() {
        if String::from_utf8_lossy(&output.stderr).contains("not a git repository") {
            return Ok(None);
        }
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
    }
    let path = text(output.stdout)?;
    Ok(Some(
        PathBuf::from(path.trim_end_matches(['\r', '\n']))
            .canonicalize()
            .map_err(|e| e.to_string())?,
    ))
}
fn workspace_root(workspace: &str, state: &Workspace) -> Result<PathBuf, String> {
    state.with_root(workspace, |_| Ok(()))?;
    PathBuf::from(workspace)
        .canonicalize()
        .map_err(|e| e.to_string())
}
async fn validated_repo(
    workspace: &str,
    repository: &str,
    state: &Workspace,
) -> Result<PathBuf, String> {
    let root = workspace_root(workspace, state)?;
    let repo = PathBuf::from(repository)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let parent_repo = repo_root(&root).await?;
    if !repo.starts_with(&root) && parent_repo.as_ref() != Some(&repo) {
        return Err("Repository is outside the active workspace.".into());
    }
    if repo_root(&repo).await?.as_ref() != Some(&repo) {
        return Err("Select a repository root.".into());
    }
    Ok(repo)
}
fn candidates(root: &Path) -> Vec<PathBuf> {
    let mut result = vec![root.to_owned()];
    let mut queue = vec![(root.to_owned(), 0)];
    let mut visited = 0;
    while let Some((folder, depth)) = queue.pop() {
        visited += 1;
        if visited > 5000 || result.len() >= 50 {
            break;
        }
        let Ok(entries) = std::fs::read_dir(folder) else {
            continue;
        };
        for entry in entries.flatten() {
            if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                continue;
            }
            let name = entry.file_name();
            if matches!(
                name.to_str(),
                Some(
                    ".git"
                        | "node_modules"
                        | "target"
                        | "dist"
                        | "build"
                        | ".next"
                        | ".oneminute"
                        | ".venv"
                )
            ) {
                continue;
            }
            let path = entry.path();
            if path.join(".git").exists() {
                result.push(path.clone());
            }
            if depth < 8 {
                queue.push((path, depth + 1));
            }
        }
    }
    result
}
#[tauri::command]
pub async fn git_repositories(
    workspace: String,
    state: crate::window_state::WindowState<Workspace>,
) -> Result<Vec<Repository>, String> {
    let root = workspace_root(&workspace, &state)?;
    let scan_root = root.clone();
    let paths = tauri::async_runtime::spawn_blocking(move || candidates(&scan_root))
        .await
        .map_err(|e| e.to_string())?;
    let mut repositories = Vec::new();
    for path in paths {
        if let Some(repo) = repo_root(&path).await? {
            let value = repo.to_string_lossy().into_owned();
            if repositories
                .iter()
                .any(|item: &Repository| item.path == value)
            {
                continue;
            }
            let name = repo
                .strip_prefix(&root)
                .ok()
                .filter(|p| !p.as_os_str().is_empty())
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_else(|| {
                    repo.file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned()
                });
            repositories.push(Repository { path: value, name });
        }
    }
    Ok(repositories)
}
fn parse_changes(bytes: &[u8]) -> Result<Vec<Change>, String> {
    let records: Vec<&[u8]> = bytes.split(|b| *b == 0).collect();
    let mut result = Vec::new();
    let mut i = 0;
    while i < records.len() {
        let record = records[i];
        i += 1;
        if record.is_empty() {
            continue;
        }
        if record.len() < 4 {
            return Err("Invalid Git status response.".into());
        }
        let x = record[0] as char;
        let y = record[1] as char;
        let path = std::str::from_utf8(&record[3..])
            .map_err(|_| "Unsupported non-UTF-8 filename")?
            .to_owned();
        let original_path = if x == 'R' || x == 'C' || y == 'R' || y == 'C' {
            let source = records.get(i).ok_or("Missing rename source")?;
            i += 1;
            Some(
                std::str::from_utf8(source)
                    .map_err(|_| "Unsupported non-UTF-8 filename")?
                    .to_owned(),
            )
        } else {
            None
        };
        let conflict = x == 'U' || y == 'U' || (x == 'A' && y == 'A') || (x == 'D' && y == 'D');
        result.push(Change {
            path,
            original_path,
            index: x.to_string(),
            worktree: y.to_string(),
            conflict,
        });
    }
    Ok(result)
}
async fn changes(root: &Path) -> Result<Vec<Change>, String> {
    parse_changes(
        &git(
            root,
            &["status", "--porcelain=v1", "-z", "--untracked-files=all"],
        )
        .await?,
    )
}
async fn status(root: &Path) -> Result<Status, String> {
    let branch_result = command(root, &["symbolic-ref", "--quiet", "--short", "HEAD"]).await?;
    let detached = !branch_result.status.success();
    let branch = if detached {
        text(git(root, &["rev-parse", "--short", "HEAD"]).await?)?
            .trim()
            .to_owned()
    } else {
        text(branch_result.stdout)?.trim().to_owned()
    };
    let unborn = !command(root, &["rev-parse", "--verify", "HEAD"])
        .await?
        .status
        .success();
    let upstream_result = command(
        root,
        &[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
        ],
    )
    .await?;
    let upstream = if upstream_result.status.success() {
        Some(text(upstream_result.stdout)?.trim().to_owned())
    } else {
        None
    };
    let (mut ahead, mut behind) = (0, 0);
    if upstream.is_some() {
        let counts = text(
            git(
                root,
                &["rev-list", "--left-right", "--count", "HEAD...@{upstream}"],
            )
            .await?,
        )?;
        let mut counts = counts.split_whitespace();
        ahead = counts.next().and_then(|x| x.parse().ok()).unwrap_or(0);
        behind = counts.next().and_then(|x| x.parse().ok()).unwrap_or(0);
    }
    let branches = text(
        git(
            root,
            &["for-each-ref", "--format=%(refname:short)", "refs/heads/"],
        )
        .await?,
    )?
    .lines()
    .map(str::to_owned)
    .collect();
    Ok(Status {
        branch,
        detached,
        unborn,
        upstream,
        ahead,
        behind,
        branches,
        changes: changes(root).await?,
    })
}
#[tauri::command]
pub async fn git_status(
    workspace: String,
    repository: String,
    state: crate::window_state::WindowState<Workspace>,
) -> Result<Status, String> {
    status(&validated_repo(&workspace, &repository, &state).await?).await
}
#[tauri::command]
pub async fn git_action(
    workspace: String,
    repository: Option<String>,
    action: String,
    paths: Vec<String>,
    message: Option<String>,
    branch: Option<String>,
    state: crate::window_state::WindowState<Workspace>,
    operations: State<'_, GitOperations>,
) -> Result<(), String> {
    let _lock = operations
        .0
        .try_lock()
        .map_err(|_| "Another Git operation is running.")?;
    let root = if action == "init" {
        workspace_root(&workspace, &state)?
    } else {
        validated_repo(
            &workspace,
            repository.as_deref().ok_or("Select a repository")?,
            &state,
        )
        .await?
    };
    state.with_root(&workspace, |_| Ok(()))?;
    if action == "init" {
        if repo_root(&root).await?.is_some() {
            return Err("This folder is already inside a Git repository.".into());
        }
        git(&root, &["init"]).await?;
        return Ok(());
    }
    perform_action(
        &root,
        &action,
        &paths,
        message.as_deref(),
        branch.as_deref(),
    )
    .await
}
async fn perform_action(
    root: &Path,
    action: &str,
    paths: &[String],
    message: Option<&str>,
    branch: Option<&str>,
) -> Result<(), String> {
    match action {
        "stage" | "unstage" => {
            let current = changes(&root).await?;
            if paths.is_empty() {
                return Err("Select files to stage or unstage.".into());
            }
            let mut selected = Vec::new();
            for path in paths {
                crate::workspace::relative(path, false)?;
                let change = current
                    .iter()
                    .find(|c| &c.path == path)
                    .ok_or("File status changed. Refresh Source Control.")?;
                selected.push(path.as_str());
                if let Some(original) = &change.original_path {
                    if action == "unstage" || change.worktree == "R" || change.worktree == "C" {
                        selected.push(original.as_str());
                    }
                }
            }
            let head = command(&root, &["rev-parse", "--verify", "HEAD"])
                .await?
                .status
                .success();
            let mut args = if action == "stage" {
                vec!["add", "--all", "--"]
            } else if head {
                vec!["reset", "--quiet", "HEAD", "--"]
            } else {
                vec!["rm", "--cached", "-r", "--ignore-unmatch", "--"]
            };
            args.extend(selected);
            git(&root, &args).await?;
        }
        "commit" => {
            let message = message
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("Enter a commit message.")?;
            if message.len() > 100_000 {
                return Err("Commit message is too long.".into());
            }
            let current = changes(&root).await?;
            if current.iter().any(|c| c.conflict) {
                return Err("Resolve merge conflicts before committing.".into());
            }
            if !current.iter().any(|c| c.index != " " && c.index != "?") {
                return Err("Stage changes before committing.".into());
            }
            git(&root, &["commit", "-m", message]).await?;
        }
        "push" => {
            let current = status(&root).await?;
            if current.detached || current.unborn {
                return Err("Create a commit on a branch before pushing.".into());
            }
            if current.upstream.is_some() {
                let remote = text(
                    git(
                        &root,
                        &[
                            "config",
                            "--get",
                            &format!("branch.{}.remote", current.branch),
                        ],
                    )
                    .await?,
                )?;
                let destination = text(
                    git(
                        &root,
                        &[
                            "config",
                            "--get",
                            &format!("branch.{}.merge", current.branch),
                        ],
                    )
                    .await?,
                )?;
                let refspec = format!("HEAD:{}", destination.trim());
                git(&root, &["push", "--", remote.trim(), &refspec]).await?;
            } else {
                let remotes = text(git(&root, &["remote"]).await?)?;
                let remotes: Vec<_> = remotes.lines().collect();
                if remotes.len() != 1 {
                    return Err("Configure a single remote or set this branch's upstream with Git before pushing.".into());
                }
                git(
                    &root,
                    &[
                        "push",
                        "--set-upstream",
                        "--",
                        remotes[0],
                        &format!("HEAD:refs/heads/{}", current.branch),
                    ],
                )
                .await?;
            }
        }
        "pull" => {
            if status(&root).await?.upstream.is_none() {
                return Err(
                    "This branch has no upstream. Push it first or configure an upstream with Git."
                        .into(),
                );
            }
            git(&root, &["pull", "--ff-only", "--no-rebase"]).await?;
        }
        "switch" => {
            let branch = branch.ok_or("Select a branch.")?;
            if !status(&root)
                .await?
                .branches
                .iter()
                .any(|item| item == branch)
            {
                return Err("Select an existing local branch.".into());
            }
            git(&root, &["switch", "--", branch]).await?;
        }
        _ => return Err("Unsupported Git operation.".into()),
    }
    Ok(())
}
fn content(bytes: Vec<u8>) -> Result<String, String> {
    if bytes.len() as u64 > DIFF_LIMIT {
        return Err("This file is too large for an inline diff (2 MB limit).".into());
    }
    if bytes.contains(&0) {
        return Err("Binary file changed. Text diff is unavailable.".into());
    }
    String::from_utf8(bytes)
        .map_err(|_| "This file is not UTF-8 text. Text diff is unavailable.".into())
}
async fn blob(root: &Path, spec: &str) -> Result<String, String> {
    content(git(root, &["show", spec]).await?)
}
#[tauri::command]
pub async fn git_diff(
    workspace: String,
    repository: String,
    path: String,
    staged: bool,
    state: crate::window_state::WindowState<Workspace>,
) -> Result<Diff, String> {
    let root = validated_repo(&workspace, &repository, &state).await?;
    crate::workspace::relative(&path, false)?;
    let change = changes(&root)
        .await?
        .into_iter()
        .find(|c| c.path == path)
        .ok_or("This file no longer has changes. Refresh Source Control.")?;
    let (original_label, modified_label) = if staged {
        ("HEAD", "Index")
    } else {
        ("Index", "Working tree")
    };
    let data = async {
        if change.conflict {
            return Err(
                "This file has merge conflicts. Resolve it in the file editor, then stage it."
                    .into(),
            );
        }
        let original = if staged {
            if change.index == "A" {
                String::new()
            } else {
                blob(
                    &root,
                    &format!("HEAD:{}", change.original_path.as_deref().unwrap_or(&path)),
                )
                .await?
            }
        } else if change.index == "?" {
            String::new()
        } else {
            blob(&root, &format!(":{path}")).await?
        };
        let modified = if staged {
            if change.index == "D" {
                String::new()
            } else {
                blob(&root, &format!(":{path}")).await?
            }
        } else if change.worktree == "D" {
            String::new()
        } else {
            let file = root.join(&path);
            let metadata = std::fs::symlink_metadata(&file).map_err(|e| e.to_string())?;
            if !metadata.file_type().is_file() {
                return Err("Submodule or symbolic link changed. Text diff is unavailable.".into());
            }
            if metadata.len() > DIFF_LIMIT {
                return Err("This file is too large for an inline diff (2 MB limit).".into());
            }
            let canonical = file.canonicalize().map_err(|e| e.to_string())?;
            if !canonical.starts_with(&root) {
                return Err("File is outside the repository.".into());
            }
            content(std::fs::read(canonical).map_err(|e| e.to_string())?)?
        };
        Ok::<_, String>((original, modified))
    }
    .await;
    let (original, modified, message) = match data {
        Ok((a, b)) => (a, b, None),
        Err(error) => (String::new(), String::new(), Some(error)),
    };
    Ok(Diff {
        original,
        modified,
        original_label: original_label.into(),
        modified_label: modified_label.into(),
        message,
    })
}
