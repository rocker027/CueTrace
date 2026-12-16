//! Private per-session files for Claude: MCP configurations with credentials and
//! the system prompt. These files live outside the model's working directory.
//! Crash leftovers are cleaned up when the app next starts.

use std::io::{self, Write};
use std::path::{Path, PathBuf};

const MCP_PREFIX: &str = "nexq-mcp-";
const MCP_SUFFIX: &str = ".json";
const PROMPT_PREFIX: &str = "nexq-claude-sp-";
const PROMPT_SUFFIX: &str = ".txt";

/// On Windows the user's local application-data ACL protects this folder.
/// Unix gets a separate directory for each app and effective user.
pub fn private_dir() -> PathBuf {
    #[cfg(unix)]
    {
        let id = crate::app_paths::identifier();
        let uid = effective_user_id();
        let name = if cfg!(test) {
            format!("{id}-agent-private-{uid}-test-{}", std::process::id())
        } else {
            format!("{id}-agent-private-{uid}")
        };
        std::env::temp_dir().join(name)
    }
    #[cfg(not(unix))]
    {
        crate::app_paths::local_root().join("agent-private")
    }
}

/// Store one MCP configuration until Claude finishes loading it.
pub fn write_private_file(dir: &Path, content: &str) -> io::Result<PathBuf> {
    write_session_file(dir, MCP_PREFIX, MCP_SUFFIX, content)
}

/// Store one system prompt for the life of its Claude session.
pub fn write_prompt_file(dir: &Path, content: &str) -> io::Result<PathBuf> {
    write_session_file(dir, PROMPT_PREFIX, PROMPT_SUFFIX, content)
}

fn write_session_file(dir: &Path, prefix: &str, suffix: &str, content: &str) -> io::Result<PathBuf> {
    let dir = checked_dir(dir, true)?;
    let path = dir.join(format!("{prefix}{}-{}{suffix}", std::process::id(), uuid::Uuid::new_v4()));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&path)?;
    if let Err(e) = file.write_all(content.as_bytes()).and_then(|_| file.flush()) {
        drop(file);
        let _ = std::fs::remove_file(&path);
        return Err(e);
    }
    Ok(path)
}

#[cfg(unix)]
fn checked_dir(dir: &Path, create: bool) -> io::Result<PathBuf> {
    use std::os::unix::fs::{DirBuilderExt, MetadataExt};

    let unsafe_dir = || io::Error::new(io::ErrorKind::PermissionDenied, "unsafe private session directory");
    let leaf = dir.file_name().ok_or_else(unsafe_dir)?;
    let parent = dir.parent().filter(|p| p.is_absolute()).ok_or_else(unsafe_dir)?;
    let parent = std::fs::canonicalize(parent)?;
    let uid = effective_user_id();

    // Walk from the filesystem root so other users cannot swap a validated
    // component between checks. A sticky directory (such as /tmp) prevents
    // other users from replacing entries owned by us or root.
    let ancestors: Vec<_> = parent.ancestors().collect();
    for path in ancestors.into_iter().rev() {
        let meta = std::fs::symlink_metadata(path)?;
        let trusted_owner = meta.uid() == uid || meta.uid() == 0;
        let replaceable = meta.mode() & 0o022 != 0 && meta.mode() & 0o1000 == 0;
        if !meta.is_dir() || !trusted_owner || replaceable {
            return Err(unsafe_dir());
        }
    }

    let path = parent.join(leaf);
    if create {
        match std::fs::DirBuilder::new().mode(0o700).create(&path) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    let meta = std::fs::symlink_metadata(&path)?;
    if !meta.is_dir() || meta.uid() != uid || meta.mode() & 0o077 != 0 {
        return Err(unsafe_dir());
    }
    Ok(path)
}

#[cfg(not(unix))]
fn checked_dir(dir: &Path, create: bool) -> io::Result<PathBuf> {
    if create {
        std::fs::create_dir_all(dir)?;
    }
    Ok(dir.to_path_buf())
}

#[cfg(unix)]
fn effective_user_id() -> u32 {
    unsafe extern "C" {
        fn geteuid() -> u32;
    }
    // SAFETY: POSIX geteuid takes no arguments and always succeeds.
    unsafe { geteuid() }
}

/// Delete one private file; a missing file is fine.
pub fn remove_private_file(path: &Path) {
    if let Err(e) = std::fs::remove_file(path) {
        if e.kind() != std::io::ErrorKind::NotFound {
            log::warn!("cannot remove a private session file: {e}");
        }
    }
}

/// App start: delete files whose owning CueTrace process is gone (a crash or a
/// kill left them). Files of this process and of another running CueTrace stay.
/// Returns how many were deleted.
pub fn cleanup_leftovers(dir: &Path) -> usize {
    let Ok(dir) = checked_dir(dir, false) else { return 0 };
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    let me = std::process::id();
    let mut removed = 0;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(pid) = owner_pid(&name) else { continue };
        if pid == me || pid_alive(pid) {
            continue;
        }
        if std::fs::remove_file(entry.path()).is_ok() {
            removed += 1;
        }
    }
    removed
}

/// The pid embedded in an MCP configuration or system prompt filename.
fn owner_pid(file_name: &str) -> Option<u32> {
    let rest = file_name
        .strip_prefix(MCP_PREFIX)
        .and_then(|s| s.strip_suffix(MCP_SUFFIX))
        .or_else(|| file_name.strip_prefix(PROMPT_PREFIX)?.strip_suffix(PROMPT_SUFFIX))?;
    rest.split_once('-')?.0.parse().ok()
}

#[cfg(windows)]
pub(crate) fn pid_alive(pid: u32) -> bool {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    const STILL_ACTIVE: u32 = 259;
    // SAFETY: plain Win32 calls; the handle is closed before returning.
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return false;
        };
        let mut code = 0u32;
        let alive = GetExitCodeProcess(handle, &mut code).is_ok() && code == STILL_ACTIVE;
        let _ = CloseHandle(handle);
        alive
    }
}

#[cfg(unix)]
pub(crate) fn pid_alive(pid: u32) -> bool {
    unsafe extern "C" {
        fn kill(pid: i32, sig: i32) -> i32;
    }
    let Ok(pid) = i32::try_from(pid) else { return false };
    if pid == 0 {
        return false;
    }
    // SAFETY: Signal zero is a POSIX existence check and sends no signal.
    let result = unsafe { kill(pid, 0) };
    result == 0 || io::Error::last_os_error().kind() == io::ErrorKind::PermissionDenied
}

#[cfg(not(any(windows, unix)))]
pub(crate) fn pid_alive(_pid: u32) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("nexq-private-{name}-{}", uuid::Uuid::new_v4()))
    }

    #[test]
    fn private_dir_is_beside_the_sandbox_not_inside_it() {
        let private = private_dir();
        let sandbox = crate::llm::cli_agent::command::sandbox_dir();
        assert!(!private.starts_with(&sandbox), "{private:?} is readable by the model");
    }

    #[test]
    fn write_then_remove() {
        let dir = temp_dir("write");
        let a = write_private_file(&dir, "{\"x\":1}").unwrap();
        let b = write_prompt_file(&dir, "prompt").unwrap();
        assert_ne!(a, b);
        assert_eq!(owner_pid(b.file_name().unwrap().to_str().unwrap()), Some(std::process::id()));
        assert_eq!(std::fs::read_to_string(&a).unwrap(), "{\"x\":1}");
        remove_private_file(&a);
        assert!(!a.exists() && b.exists());
        remove_private_file(&a); // already gone: no panic
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn only_the_owner_can_access_new_private_files() {
        use std::os::unix::fs::PermissionsExt;

        let dir = temp_dir("permissions");
        let file = write_private_file(&dir, "sentinel").unwrap();
        let dir_mode = std::fs::metadata(&dir).unwrap().permissions().mode() & 0o077;
        let file_mode = std::fs::metadata(&file).unwrap().permissions().mode() & 0o077;
        std::fs::remove_dir_all(&dir).unwrap();

        assert_eq!(dir_mode, 0);
        assert_eq!(file_mode, 0);
    }

    #[cfg(unix)]
    #[test]
    fn existing_public_or_redirected_directories_are_refused() {
        use std::os::unix::fs::{symlink, PermissionsExt};

        let target = temp_dir("public");
        let link = temp_dir("link");
        std::fs::create_dir(&target).unwrap();
        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o777)).unwrap();
        let public = write_private_file(&target, "sentinel");
        let public_parent = write_private_file(&target.join("child"), "sentinel");

        // A symlink must also fail when its destination is otherwise safe.
        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o700)).unwrap();
        symlink(&target, &link).unwrap();
        let redirected = write_private_file(&link, "sentinel");
        let dead = target.join(format!("{MCP_PREFIX}{}-abc{MCP_SUFFIX}", u32::MAX));
        std::fs::write(&dead, "sentinel").unwrap();
        let removed = cleanup_leftovers(&link);
        let untouched = dead.exists();
        std::fs::remove_file(&link).unwrap();
        std::fs::remove_dir_all(&target).unwrap();

        assert!(public.is_err());
        assert!(public_parent.is_err());
        assert!(redirected.is_err());
        assert_eq!(removed, 0);
        assert!(untouched);
    }

    #[test]
    fn leftovers_of_dead_processes_are_deleted_and_live_ones_kept() {
        #[cfg(any(unix, windows))]
        assert!(pid_alive(std::process::id()));

        let dir = temp_dir("cleanup");
        let mine = write_private_file(&dir, "mine").unwrap();
        let dead = dir.join(format!("{MCP_PREFIX}{}-abc{MCP_SUFFIX}", u32::MAX));
        std::fs::write(&dead, "stale").unwrap();
        let unrelated = dir.join("notes.txt");
        std::fs::write(&unrelated, "x").unwrap();
        assert_eq!(cleanup_leftovers(&dir), 1);
        assert!(mine.exists() && unrelated.exists() && !dead.exists());
        assert_eq!(cleanup_leftovers(&dir.join("missing")), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn owner_pid_reads_the_file_name() {
        assert_eq!(owner_pid("nexq-mcp-1234-abc-def.json"), Some(1234));
        assert_eq!(owner_pid("nexq-mcp-x-abc.json"), None);
        assert_eq!(owner_pid("other.json"), None);
    }
}
