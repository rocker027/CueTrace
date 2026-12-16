//! Where CueTrace keeps its files, from one place. The folder comes from the
//! app's own identifier, so a build with another identifier (a test build)
//! never writes into the real app's folders.
//!
//! Recordings and context documents live in the data folder, beside `nexq.db`.
//! On Windows they always did. On macOS and Linux they used to be kept outside
//! it (`~/.config/com.nexq.app/recordings` and `~/.nexq/context`); those old
//! folders are named by [`legacy_moves`], and `folder_move` brings their files
//! over once.
//!
//! Set once at start from the Tauri identifier ([`init`]). Unit tests get a
//! private temporary folder, so a test can never touch the real ones.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// The identifier of upstream NexQ, whose legacy folders (Windows paths,
/// `~/.config/com.nexq.app`, `~/.nexq`) only that app owns. CueTrace runs
/// under [`APP_IDENTIFIER`], so none of them are used or moved.
pub const DEFAULT_IDENTIFIER: &str = "com.nexq.app";

/// This app's identifier (`tauri.conf.json`), and the fallback before [`init`].
pub const APP_IDENTIFIER: &str = "com.cuetrace.app";

/// The name this app gives itself to other software (HTTP `User-Agent`, OpenRouter's `X-Title`,
/// an agent's `clientInfo`), never upstream NexQ's, so its traffic isn't attributed to NexQ.
pub const APP_NAME: &str = "CueTrace";

/// This fork's public page, sent where a service asks for the app's site (OpenRouter's
/// `HTTP-Referer`). There is no CueTrace website, so it is the repository.
pub const APP_REPO_URL: &str = "https://github.com/rocker027/CueTrace";

struct Resolved {
    /// Tauri's app data folder for this identifier.
    data_dir: PathBuf,
    identifier: String,
}

static RESOLVED: OnceLock<Resolved> = OnceLock::new();

/// Tauri's app data folder for `identifier`, from the environment (the same
/// folder `app_data_dir()` gives once the app runs).
pub fn data_dir_for(identifier: &str) -> PathBuf {
    let base = if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else if cfg!(target_os = "macos") {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library").join("Application Support"))
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("share")))
    };
    base.unwrap_or_else(std::env::temp_dir).join(identifier)
}

/// Remember this run's identifier and data folder. The first call wins.
pub fn init(data_dir: PathBuf, identifier: &str) {
    let _ = RESOLVED.set(Resolved { data_dir, identifier: identifier.to_string() });
}

/// The identifier this run was set up with ([`APP_IDENTIFIER`] before [`init`]).
pub fn identifier() -> &'static str {
    RESOLVED.get().map(|r| r.identifier.as_str()).unwrap_or(APP_IDENTIFIER)
}

/// This run's data folder and identifier ([`APP_IDENTIFIER`]'s before [`init`]).
fn set() -> (PathBuf, &'static str) {
    match RESOLVED.get() {
        Some(r) => (r.data_dir.clone(), r.identifier.as_str()),
        None => (data_dir_for(APP_IDENTIFIER), APP_IDENTIFIER),
    }
}

/// The platform the folder layout is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Os {
    Windows,
    MacOs,
    Linux,
}

impl Os {
    pub fn current() -> Self {
        if cfg!(windows) {
            Os::Windows
        } else if cfg!(target_os = "macos") {
            Os::MacOs
        } else {
            Os::Linux
        }
    }
}

/// The app's data folder (the one holding `nexq.db`). In unit tests, a private
/// temporary folder.
pub fn data_dir() -> PathBuf {
    if cfg!(test) {
        return test_root().join("data");
    }
    RESOLVED.get().map(|r| r.data_dir.clone()).unwrap_or_else(|| data_dir_for(APP_IDENTIFIER))
}

/// Where the recordings go (`.../recordings`).
pub fn recordings_dir() -> PathBuf {
    let (data, id) = set();
    recordings_impl(&data, id, &Env::current(), Os::current(), cfg!(test))
}

/// Where the copied context documents go (`.../context`).
pub fn context_dir() -> PathBuf {
    let (data, id) = set();
    context_impl(&data, id, &Env::current(), Os::current(), cfg!(test))
}

/// The folders the real app used before its files moved into the data folder,
/// each with where its files go now: `(old, new)`. Empty on Windows, for any
/// other identifier and in unit tests.
pub fn legacy_moves() -> Vec<(PathBuf, PathBuf)> {
    if cfg!(test) {
        return Vec::new();
    }
    let (data, id) = set();
    legacy_moves_impl(&data, id, &Env::current(), Os::current())
}

/// The folder the private session folders live in: `%LOCALAPPDATA%\CueTrace` for
/// upstream NexQ (its layout, unchanged), `%LOCALAPPDATA%\<identifier>` for
/// any other identifier, CueTrace included. So CueTrace's folders sit neither
/// inside upstream's install folder nor beside its files, and its uninstaller's
/// "delete app data" (`$LOCALAPPDATA\${BUNDLEID}`) removes them.
pub fn local_root() -> PathBuf {
    local_root_impl(identifier(), &Env::current(), cfg!(test))
}

/// The environment the paths come from.
pub struct Env {
    pub appdata: Option<PathBuf>,
    pub localappdata: Option<PathBuf>,
    pub home: Option<PathBuf>,
}

impl Env {
    fn current() -> Self {
        let var = |name: &str| std::env::var_os(name).map(PathBuf::from);
        Self { appdata: var("APPDATA"), localappdata: var("LOCALAPPDATA"), home: var("HOME").or_else(|| var("USERPROFILE")) }
    }
}

/// A private folder for this unit-test process.
fn test_root() -> PathBuf {
    std::env::temp_dir().join(format!("nexq-test-{}", std::process::id()))
}

/// The recordings folder: `<data>/recordings`. The real app on Windows keeps
/// exactly the path it always had (`%APPDATA%\com.nexq.app\recordings`, the
/// data folder too). `isolate` (unit tests): a private temporary folder
/// whatever the identifier.
pub fn recordings_impl(data: &Path, id: &str, env: &Env, os: Os, isolate: bool) -> PathBuf {
    match () {
        _ if isolate => test_root().join("recordings"),
        _ if os == Os::Windows && id == DEFAULT_IDENTIFIER => {
            let base = env
                .appdata
                .clone()
                .or_else(|| env.home.clone().map(|h| h.join(".config")))
                .or_else(|| env.localappdata.clone())
                .unwrap_or_else(std::env::temp_dir);
            base.join(DEFAULT_IDENTIFIER).join("recordings")
        }
        _ => data.join("recordings"),
    }
}

/// The context folder: `<data>/context`, and on Windows for the real app the
/// path it always had, like [`recordings_impl`].
pub fn context_impl(data: &Path, id: &str, env: &Env, os: Os, isolate: bool) -> PathBuf {
    match () {
        _ if isolate => test_root().join("context"),
        _ if os == Os::Windows && id == DEFAULT_IDENTIFIER => match &env.appdata {
            Some(appdata) => appdata.join(DEFAULT_IDENTIFIER).join("context"),
            None => env.home.clone().unwrap_or_else(|| PathBuf::from(".")).join(".nexq").join("context"),
        },
        _ => data.join("context"),
    }
}

/// See [`legacy_moves`]. Up to 3.6 the real app on macOS and Linux kept its
/// recordings in `~/.config/com.nexq.app/recordings` and its context documents
/// in `~/.nexq/context`.
pub fn legacy_moves_impl(data: &Path, id: &str, env: &Env, os: Os) -> Vec<(PathBuf, PathBuf)> {
    if os == Os::Windows || id != DEFAULT_IDENTIFIER {
        return Vec::new();
    }
    let Some(home) = &env.home else {
        return Vec::new();
    };
    let isolate = false;
    vec![
        (home.join(".config").join(DEFAULT_IDENTIFIER).join("recordings"), recordings_impl(data, id, env, os, isolate)),
        (home.join(".nexq").join("context"), context_impl(data, id, env, os, isolate)),
    ]
}

/// See [`local_root`].
pub fn local_root_impl(identifier: &str, env: &Env, isolate: bool) -> PathBuf {
    if isolate {
        return test_root().join("local");
    }
    let local = env.localappdata.clone().unwrap_or_else(std::env::temp_dir);
    if identifier == DEFAULT_IDENTIFIER { local.join("NexQ") } else { local.join(identifier) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env() -> Env {
        Env {
            appdata: Some(PathBuf::from("R")),
            localappdata: Some(PathBuf::from("L")),
            home: Some(PathBuf::from("H")),
        }
    }

    fn unix_env() -> Env {
        Env { appdata: None, localappdata: None, home: Some(PathBuf::from("H")) }
    }

    #[test]
    fn the_fork_never_uses_or_moves_upstream_folders() {
        let data = PathBuf::from("H").join("Library").join("Application Support").join(APP_IDENTIFIER);
        for os in [Os::Windows, Os::MacOs, Os::Linux] {
            assert_eq!(recordings_impl(&data, APP_IDENTIFIER, &env(), os, false), data.join("recordings"));
            assert_eq!(context_impl(&data, APP_IDENTIFIER, &env(), os, false), data.join("context"));
            assert!(legacy_moves_impl(&data, APP_IDENTIFIER, &env(), os).is_empty());
        }
        let local = local_root_impl(APP_IDENTIFIER, &env(), false);
        assert_eq!(local, PathBuf::from("L").join(APP_IDENTIFIER));
        assert!(!local.starts_with(local_root_impl(DEFAULT_IDENTIFIER, &env(), false)), "{local:?}");
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], APP_IDENTIFIER);
        assert_eq!(conf["productName"], APP_NAME);
        assert_eq!(conf["plugins"]["updater"]["endpoints"], serde_json::json!([]));
    }

    #[test]
    fn the_updater_loads_without_a_feed_and_trusts_no_upstream_key() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        // Read the way the plugin reads it at start: an empty key is accepted there, and any
        // update would then fail its signature check instead of trusting upstream NexQ's key.
        let updater: tauri_plugin_updater::Config = serde_json::from_value(conf["plugins"]["updater"].clone()).unwrap();
        assert!(updater.endpoints.is_empty());
        assert!(updater.pubkey.is_empty());
    }

    #[test]
    fn another_identifier_never_uses_the_real_apps_folders() {
        let data = PathBuf::from("R").join("com.nexq.test");
        for os in [Os::Windows, Os::MacOs, Os::Linux] {
            assert_eq!(recordings_impl(&data, "com.nexq.test", &env(), os, false), data.join("recordings"));
            assert_eq!(context_impl(&data, "com.nexq.test", &env(), os, false), data.join("context"));
            assert!(legacy_moves_impl(&data, "com.nexq.test", &env(), os).is_empty());
        }
        assert_eq!(local_root_impl("com.nexq.test", &env(), false), PathBuf::from("L").join("com.nexq.test"));
    }

    #[test]
    fn windows_keeps_the_paths_it_always_had() {
        let e = env();
        let data = PathBuf::from("R").join("com.nexq.app");
        assert_eq!(recordings_impl(&data, DEFAULT_IDENTIFIER, &e, Os::Windows, false), data.join("recordings"));
        assert_eq!(context_impl(&data, DEFAULT_IDENTIFIER, &e, Os::Windows, false), data.join("context"));
        assert_eq!(local_root_impl(DEFAULT_IDENTIFIER, &e, false), PathBuf::from("L").join("NexQ"));
        // Without APPDATA: where they always went.
        let none = Env { appdata: None, localappdata: Some(PathBuf::from("L")), home: Some(PathBuf::from("H")) };
        assert_eq!(
            recordings_impl(&data, DEFAULT_IDENTIFIER, &none, Os::Windows, false),
            PathBuf::from("H").join(".config").join("com.nexq.app").join("recordings")
        );
        assert_eq!(context_impl(&data, DEFAULT_IDENTIFIER, &none, Os::Windows, false), PathBuf::from("H").join(".nexq").join("context"));
        // Nothing to move.
        assert!(legacy_moves_impl(&data, DEFAULT_IDENTIFIER, &e, Os::Windows).is_empty());
        // Tauri's own folder is the same one on Windows.
        if cfg!(windows) {
            if let Some(appdata) = std::env::var_os("APPDATA") {
                assert_eq!(data_dir_for(DEFAULT_IDENTIFIER), PathBuf::from(appdata).join(DEFAULT_IDENTIFIER));
            }
        }
    }

    #[test]
    fn macos_and_linux_keep_recordings_and_context_in_the_data_folder() {
        let cases = [
            (Os::Linux, PathBuf::from("H").join(".local").join("share").join("com.nexq.app")),
            (Os::MacOs, PathBuf::from("H").join("Library").join("Application Support").join("com.nexq.app")),
        ];
        for (os, data) in cases {
            let e = unix_env();
            assert_eq!(recordings_impl(&data, DEFAULT_IDENTIFIER, &e, os, false), data.join("recordings"), "{os:?}");
            assert_eq!(context_impl(&data, DEFAULT_IDENTIFIER, &e, os, false), data.join("context"), "{os:?}");
            // The old folders, each with where its files go.
            assert_eq!(
                legacy_moves_impl(&data, DEFAULT_IDENTIFIER, &e, os),
                vec![
                    (PathBuf::from("H").join(".config").join("com.nexq.app").join("recordings"), data.join("recordings")),
                    (PathBuf::from("H").join(".nexq").join("context"), data.join("context")),
                ],
                "{os:?}"
            );
        }
        // No home, nothing to look for.
        let homeless = Env { appdata: None, localappdata: None, home: None };
        assert!(legacy_moves_impl(Path::new("D"), DEFAULT_IDENTIFIER, &homeless, Os::Linux).is_empty());
    }

    #[test]
    fn a_unit_test_never_reaches_the_real_folders_even_with_the_real_identifier() {
        let data = PathBuf::from("R").join("com.nexq.app");
        for os in [Os::Windows, Os::MacOs, Os::Linux] {
            for path in [
                recordings_impl(&data, DEFAULT_IDENTIFIER, &env(), os, true),
                context_impl(&data, DEFAULT_IDENTIFIER, &env(), os, true),
                local_root_impl(DEFAULT_IDENTIFIER, &env(), true),
            ] {
                assert!(path.starts_with(std::env::temp_dir()), "{path:?}");
                assert!(!path.to_string_lossy().contains("com.nexq.app"), "{path:?}");
            }
        }
        // And the functions the app calls are those isolated ones under cargo test.
        for path in [recordings_dir(), context_dir(), local_root()] {
            assert!(path.starts_with(std::env::temp_dir()), "{path:?}");
        }
        assert!(legacy_moves().is_empty());
    }
}
