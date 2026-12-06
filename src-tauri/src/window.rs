//! The two windows and what may happen inside them.
//!
//! The library window is a webview on the owner's server. Three policies make
//! it behave like an app rather than a browser tab that wandered in:
//!
//! - **The origin is the app, and it is asked for every time.** The policy reads
//!   the address in force from state, never a copy captured at creation: the
//!   window is reused when the owner changes server, and a frozen address would
//!   veto the very navigation that change exists to perform.
//! - **Leaving the origin leaves the window.** A link to anywhere else is handed
//!   to the system browser; the reader stays where it is. `blob:` and `data:`
//!   pass because they are how the engine hands a chapter to the paginator
//!   (ADR-0021), `about:` is ours, and every other scheme is refused — a
//!   `mailto:` is a link, and a `file:` is not something a page may open.
//! - **A download is a download.** The server names the file in
//!   `Content-Disposition`, and that name is the *server's* choice of a path on
//!   this machine: wry pushes it onto the download directory, and `..` in it
//!   would walk out, so only its last component is kept.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use url::Url;

use crate::config::Origin;
use crate::Desktop;

pub const LIBRARY: &str = "library";
pub const SETUP: &str = "setup";

/// Two navigations of the same address inside this window are one launch of the
/// system browser. `decide` also runs for subframe loads, which is how a page
/// with three cross-origin iframes would otherwise open three tabs.
const ONE_OPEN_PER: Duration = Duration::from_secs(3);

/// The reader's window, or the setup window while there is no address yet.
pub fn any(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(LIBRARY)
        .or_else(|| app.get_webview_window(SETUP))
}

/// The window a menu action talks to: the focused one, else the reader.
pub fn target(app: &AppHandle) -> Option<WebviewWindow> {
    app.webview_windows()
        .into_values()
        .find(|window| window.is_focused().unwrap_or(false))
        .or_else(|| any(app))
}

/// Opens the library, reusing the window if it already exists.
pub fn open_library(app: &AppHandle, origin: &Origin) -> tauri::Result<WebviewWindow> {
    if let Some(window) = app.get_webview_window(LIBRARY) {
        window.navigate(origin.url())?;
        window.show()?;
        window.set_focus()?;
        restore_zoom(app, &window);
        close_setup(app);
        return Ok(window);
    }

    let window = WebviewWindowBuilder::new(app, LIBRARY, WebviewUrl::External(origin.url()))
        .title(format!("Library — {}", origin.host()))
        .inner_size(1180.0, 820.0)
        .min_inner_size(520.0, 560.0)
        .on_navigation({
            let handle = app.clone();
            move |url| decide(&handle, url)
        })
        .on_new_window(|url, _features| {
            open_once(&url);
            NewWindowResponse::Deny
        })
        .on_download({
            let handle = app.clone();
            move |_webview, event| accept_download(&handle, event)
        })
        .build()?;

    restore_zoom(app, &window);
    close_setup(app);
    Ok(window)
}

/// The first-run screen, and the one the menu opens to change the address.
pub fn open_setup(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(window) = app.get_webview_window(SETUP) {
        window.show()?;
        window.set_focus()?;
        return Ok(window);
    }

    WebviewWindowBuilder::new(app, SETUP, WebviewUrl::App("index.html".into()))
        .title("Library — Connect")
        .inner_size(760.0, 720.0)
        .min_inner_size(440.0, 600.0)
        .center()
        .on_new_window(|url, _features| {
            open_once(&url);
            NewWindowResponse::Deny
        })
        .build()
}

fn close_setup(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(SETUP) {
        let _ = window.close();
    }
}

/// Zoom lives in the shell, not in the page: a window that is created or
/// navigated has to be told again, or the menu's number stops being true.
fn restore_zoom(app: &AppHandle, window: &WebviewWindow) {
    if let Some(desktop) = app.try_state::<Desktop>() {
        let _ = window.set_zoom(desktop.zoom());
    }
}

/// Whether this navigation may replace the document in the library window.
fn decide(app: &AppHandle, url: &Url) -> bool {
    let Some(origin) = app.state::<Desktop>().origin() else {
        /* no address in force means no library window; a navigation here has
        nothing legitimate to be */
        return false;
    };
    if allows(url, origin.as_str()) {
        return true;
    }
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        open_once(url);
    }
    false
}

/// The rule, without the side effect, so it can be tested without a display.
fn allows(url: &Url, address: &str) -> bool {
    match url.scheme() {
        "http" | "https" => url.origin().ascii_serialization() == address,
        /* a chapter handed to the engine, and the blank page a new frame
        starts on: not origins */
        "blob" | "data" | "about" => true,
        _ => false,
    }
}

fn open_once(url: &Url) {
    static RECENT: Mutex<Option<(String, Instant)>> = Mutex::new(None);

    let target = url.as_str().to_owned();
    {
        let mut recent = RECENT
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some((last, at)) = recent.as_ref() {
            if *last == target && at.elapsed() < ONE_OPEN_PER {
                return;
            }
        }
        *recent = Some((target, Instant::now()));
    }
    open_externally(url);
}

fn open_externally(url: &Url) {
    if !matches!(url.scheme(), "http" | "https" | "mailto") {
        return;
    }
    if let Err(error) = open::that(url.as_str()) {
        eprintln!("[library] could not hand {url} to the system browser: {error}");
    }
}

fn accept_download(app: &AppHandle, event: DownloadEvent<'_>) -> bool {
    match event {
        DownloadEvent::Requested { url, destination } => {
            *destination = place(app, &url, destination);
            eprintln!("[library] downloading {url} to {}", destination.display());
            true
        }
        DownloadEvent::Finished { url, path, success } => {
            match (success, path) {
                (true, Some(path)) => eprintln!("[library] saved {url} to {}", path.display()),
                _ => eprintln!("[library] download did not finish: {url}"),
            }
            true
        }
        /* `DownloadEvent` is non-exhaustive: a future variant is not a reason to
        silently drop a book */
        _ => true,
    }
}

/// Where a download lands: the platform's download directory, under the name
/// the server suggested reduced to one path component.
fn place(app: &AppHandle, url: &Url, suggested: &Path) -> PathBuf {
    let dir = match app.path().download_dir() {
        Ok(dir) => dir,
        Err(_) => std::env::temp_dir(),
    };
    unique(dir.join(file_name_for(suggested, url)))
}

/// The server's name for a file, reduced to one path component.
///
/// wry has already run its `Content-Disposition` name onto the download
/// directory, so `file_name()` is what refuses a `../` in it — and what a name
/// of `..`, `.` or nothing reduces to no answer at all. The URL's own last
/// segment is the fallback, and the control-character scrub keeps a name from
/// rewriting a terminal or a shell history when it is printed.
fn file_name_for(suggested: &Path, url: &Url) -> String {
    let clean = |name: &str| {
        name.chars()
            .map(|c| if c.is_control() { '_' } else { c })
            .collect::<String>()
    };

    suggested
        .file_name()
        .and_then(|name| name.to_str())
        .map(clean)
        .filter(|name| !name.trim().is_empty())
        .or_else(|| {
            url.path_segments()
                .and_then(|mut segments| segments.next_back())
                .map(clean)
        })
        .filter(|name| !name.trim().is_empty())
        .unwrap_or_else(|| "download".to_owned())
        .trim()
        .to_owned()
}

/// wry counts `(1)`, `(2)`… for the destination it chose; one we chose needs
/// the same courtesy, or the second copy of a book overwrites the first.
fn unique(path: PathBuf) -> PathBuf {
    if !path.exists() {
        return path;
    }
    let stem = path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("download")
        .to_owned();
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| format!(".{extension}"))
        .unwrap_or_default();
    let dir = match path.parent() {
        Some(parent) => parent.to_path_buf(),
        None => std::env::temp_dir(),
    };

    (1..1000)
        .map(|count| dir.join(format!("{stem} ({count}){extension}")))
        .find(|candidate| !candidate.exists())
        .unwrap_or(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(raw: &str) -> Url {
        Url::parse(raw).expect("test url")
    }

    #[test]
    fn the_origin_itself_is_the_app() {
        assert!(allows(
            &url("https://library.example/"),
            "https://library.example"
        ));
        assert!(allows(
            &url("https://library.example/reader?book=7"),
            "https://library.example"
        ));
        assert!(allows(
            &url("http://127.0.0.1:8787/"),
            "http://127.0.0.1:8787"
        ));
    }

    #[test]
    fn another_origin_is_not() {
        assert!(!allows(
            &url("https://elsewhere.example/"),
            "https://library.example"
        ));
        /* a prefix is not an origin */
        assert!(!allows(
            &url("https://library.example.evil/"),
            "https://library.example"
        ));
        assert!(!allows(
            &url("https://library.example:8443/"),
            "https://library.example"
        ));
        assert!(!allows(
            &url("http://library.example/"),
            "https://library.example"
        ));
    }

    #[test]
    fn a_chapter_is_not_an_origin() {
        assert!(allows(
            &url("blob:https://library.example/1f2e"),
            "https://library.example"
        ));
        assert!(allows(
            &url("data:text/html,<p>x</p>"),
            "https://library.example"
        ));
        assert!(allows(&url("about:blank"), "https://library.example"));
    }

    #[test]
    fn a_local_file_and_a_mail_link_are_refused() {
        assert!(!allows(
            &url("file:///etc/passwd"),
            "https://library.example"
        ));
        assert!(!allows(
            &url("mailto:owner@library.example"),
            "https://library.example"
        ));
        assert!(!allows(
            &url("javascript:alert(1)"),
            "https://library.example"
        ));
    }

    #[test]
    fn a_download_keeps_one_component_of_the_name_it_was_given() {
        let download = Path::new("/home/owner/Downloads");
        let name =
            |suggested: &str| file_name_for(&download.join(suggested), &url("https://x/file"));

        /* what wry proposes is the directory it chose plus the server's name */
        assert_eq!(name("kafka.epub"), "kafka.epub");
        assert_eq!(name("Murphy grammar.pdf"), "Murphy grammar.pdf");
        /* a hostile `Content-Disposition` is a path only until it is a name */
        assert_eq!(name("../../.config/autostart/x.desktop"), "x.desktop");
        /* `..` has no file name, so the URL's last segment answers */
        assert_eq!(name(".."), "file");
        /* a path with no file name of its own: the URL's last segment answers */
        assert_eq!(
            file_name_for(
                Path::new("/"),
                &url("https://library.example/api/books/7/file")
            ),
            "file"
        );
        /* nothing at all anywhere: the window still needs a name */
        assert_eq!(
            file_name_for(Path::new("/"), &url("https://library.example/")),
            "download"
        );
    }

    #[test]
    fn a_control_character_does_not_survive_into_a_file_name() {
        let download = Path::new("/home/owner/Downloads");
        assert_eq!(
            file_name_for(&download.join("evil\u{1b}[31m.epub"), &url("https://x/y")),
            "evil_[31m.epub"
        );
    }
}
