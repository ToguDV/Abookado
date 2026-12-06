//! The one piece of state the desktop app owns: which server it opens.
//!
//! The window is a view of the owner's library, not a second copy of it
//! (ADR-0050). That makes this module the whole of the app's data: an origin,
//! validated once, saved as JSON beside the platform's config directory, and
//! overridable with `LIBRARY_URL` for development and for a smoke run.
//!
//! Two rules live here so no caller can forget them:
//!
//! - **http or https, and nothing else.** A `file:`, `javascript:` or `data:`
//!   address in a webview that holds a saved login is an exfiltration path, not
//!   a typo, and `URL` parsing alone accepts all three.
//! - **The origin root.** The client asks for absolute `/api/…` paths and the
//!   worker claims `/` (ADR-0031), so a library served under a sub-path would
//!   half-work. It is refused with a message that says why, because "it loads
//!   and then every request 404s" is worse than "that address has a folder in
//!   it".

use std::fs;
use std::io::{self, Write};
use std::path::Path;

use serde::{Deserialize, Serialize};
use url::Url;

/// Set with a value (`LIBRARY_URL=https://…`) to skip the saved address.
pub const ENV_OVERRIDE: &str = "LIBRARY_URL";
/// The file inside the platform config directory.
pub const CONFIG_FILE: &str = "desktop.json";
/// Bumped when the file's shape changes; an unknown version is "no address".
pub const CONFIG_VERSION: u32 = 1;

/// A validated origin: `https://host[:port]`, or `http://` for a LAN box.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Origin {
    url: Url,
    display: String,
}

impl Origin {
    /// The URL a window can navigate to. Always has the `/` path.
    pub fn url(&self) -> Url {
        self.url.clone()
    }

    /// `https://host[:port]` — no trailing slash, no default port.
    pub fn as_str(&self) -> &str {
        &self.display
    }

    /// Just the host, for a window title.
    pub fn host(&self) -> &str {
        self.url.host_str().unwrap_or(self.display.as_str())
    }
}

/// Why an address was refused. Each variant carries a sentence, not a code:
/// the setup window prints it verbatim.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OriginError {
    Empty,
    Unparsable,
    NoHost,
    UnsupportedScheme(String),
    Credentials,
    Query,
    Fragment,
    SubPath(String),
}

impl OriginError {
    pub fn message(&self) -> String {
        match self {
            Self::Empty => "Enter the address of your library, for example https://library.example, and try again.".to_owned(),
            Self::Unparsable => {
                "That is not an address I can read. Write it as a domain, like library.example.".to_owned()
            }
            Self::NoHost => "That address has no host.".to_owned(),
            Self::UnsupportedScheme(scheme) => format!(
                "Only http and https open a library; “{scheme}:” cannot. Point the app at the server's own address."
            ),
            Self::Credentials => {
                "An address that carries a user and a password is refused. Sign in on the server instead: the session cookie is the door.".to_owned()
            }
            Self::Query => "Drop the query string: the address is an origin, not a page.".to_owned(),
            Self::Fragment => {
                "Drop the #fragment: the address is an origin, not a page.".to_owned()
            }
            Self::SubPath(path) => format!(
                "The library has to be served at the root of its address: “{path}” is a sub-path. Point at the domain, not at a folder."
            ),
        }
    }
}

/// Parses what the owner typed into an origin.
///
/// A bare host gets `https://`: it is the scheme a personal server has, and the
/// error for a wrong guess is the setup window's own warning, not a dead app.
pub fn parse_origin(raw: &str) -> Result<Origin, OriginError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(OriginError::Empty);
    }

    /* Parse first: `javascript:alert(1)` is a valid URL, and prefixing it with
    `https://` would fail as a typo instead of naming the danger. The one
    ambiguity is `host:port`, which also parses — as the scheme `host` and
    the path `port` — so a scheme without `://`, with a numeric "path" and a
    host-shaped name is a host that lost its scheme. `mailto:1234` is not:
    the token before the colon has to look like a host, which is why a
    single-label name (`nas:8787`) needs its scheme written out. */
    let mut url = match Url::parse(trimmed) {
        Ok(url) if matches!(url.scheme(), "http" | "https") => url,
        Ok(url) => {
            let host_shaped = url.scheme() == "localhost" || url.scheme().contains('.');
            let port_shaped = !trimmed.contains("://")
                && !url.path().is_empty()
                && url.path().chars().all(|c| c.is_ascii_digit());
            if host_shaped && port_shaped {
                Url::parse(&format!("https://{trimmed}")).map_err(|_| OriginError::Unparsable)?
            } else {
                return Err(OriginError::UnsupportedScheme(url.scheme().to_owned()));
            }
        }
        Err(_) => {
            /* it declared a scheme and did not parse: prefixing it would turn
            `https://` into the host `https` and invent a path */
            if trimmed.contains("://") {
                return Err(OriginError::Unparsable);
            }
            Url::parse(&format!("https://{trimmed}")).map_err(|_| OriginError::Unparsable)?
        }
    };

    /* `https://library.example.` is the same name and a different string: a
    server that canonicalises the dot away would then be another origin, and
    every same-origin rule in the shell would refuse it */
    let bare = url
        .host_str()
        .and_then(|host| host.strip_suffix('.'))
        .filter(|bare| !bare.is_empty())
        .map(str::to_owned);
    if let Some(bare) = bare {
        url.set_host(Some(&bare))
            .map_err(|_| OriginError::Unparsable)?;
    }

    match url.scheme() {
        "http" | "https" => {}
        other => return Err(OriginError::UnsupportedScheme(other.to_owned())),
    }
    if url.host_str().map_or(true, str::is_empty) {
        return Err(OriginError::NoHost);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(OriginError::Credentials);
    }
    if url.query().is_some() {
        return Err(OriginError::Query);
    }
    if url.fragment().is_some() {
        return Err(OriginError::Fragment);
    }
    match url.path() {
        "" | "/" => {}
        path => return Err(OriginError::SubPath(path.to_owned())),
    }

    Ok(Origin {
        display: url.origin().ascii_serialization(),
        url,
    })
}

/// Where the address in force came from, so the setup window can say it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    /// `LIBRARY_URL`, read once at boot. Never written back.
    Environment,
    /// The file this module owns.
    Saved,
}

impl Source {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Environment => "environment",
            Self::Saved => "saved",
        }
    }
}

/// The file's shape. `version` is not decoration: a future release may store
/// more than an address, and this one must not read its half.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DesktopConfig {
    pub version: u32,
    pub server: String,
}

/// Reads the saved address.
///
/// An absent, unreadable, foreign or malformed file is **no answer**, not a
/// failure: the setup window opens with an empty field, which the owner can
/// recover from. Refusing to boot is not recovery.
pub fn load(path: &Path) -> Option<Origin> {
    let raw = fs::read_to_string(path).ok()?;
    let stored: DesktopConfig = serde_json::from_str(&raw).ok()?;
    if stored.version != CONFIG_VERSION {
        return None;
    }
    parse_origin(&stored.server).ok()
}

/// Writes the address beside the target and renames it into place: a crash
/// mid-write must not cost the owner the only thing the app remembers.
pub fn save(path: &Path, origin: &Origin) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let stored = DesktopConfig {
        version: CONFIG_VERSION,
        server: origin.as_str().to_owned(),
    };
    let body = serde_json::to_vec_pretty(&stored).map_err(io::Error::other)?;

    let staged = path.with_extension("json.tmp");
    let mut file = fs::File::create(&staged)?;
    file.write_all(&body)?;
    /* a rename is atomic for a reader, not for a power cut: the block has to be
    on the disk before the name points at it, and the rename lives in the
    directory, which needs the same courtesy */
    file.sync_all()?;
    drop(file);
    fs::rename(&staged, path)?;
    if let Some(parent) = path.parent() {
        if let Ok(dir) = fs::File::open(parent) {
            let _ = dir.sync_all();
        }
    }
    Ok(())
}

/// What the app should do at boot.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Resolution {
    Ready {
        origin: Origin,
        source: Source,
    },
    Missing,
    /// `LIBRARY_URL` was set but is not an origin. Reported, never swallowed:
    /// a developer who mistypes it should see the message, not a mystery.
    InvalidOverride(String),
}

/// `LIBRARY_URL` wins over the file; an invalid override does not fall back,
/// because opening someone else's address while a typo sits in the environment
/// is how a debugging session becomes a data-entry mistake.
pub fn resolve(env: Option<&str>, path: &Path) -> Resolution {
    match env.map(str::trim).filter(|value| !value.is_empty()) {
        Some(raw) => match parse_origin(raw) {
            Ok(origin) => Resolution::Ready {
                origin,
                source: Source::Environment,
            },
            Err(error) => Resolution::InvalidOverride(error.message()),
        },
        None => match load(path) {
            Some(origin) => Resolution::Ready {
                origin,
                source: Source::Saved,
            },
            None => Resolution::Missing,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn origin(raw: &str) -> String {
        parse_origin(raw)
            .unwrap_or_else(|error| panic!("{raw:?} should parse: {}", error.message()))
            .as_str()
            .to_owned()
    }

    fn refusal(raw: &str) -> OriginError {
        parse_origin(raw).expect_err(&format!("{raw:?} must be refused"))
    }

    #[test]
    fn normalises_what_an_owner_types() {
        assert_eq!(origin("https://library.example"), "https://library.example");
        assert_eq!(
            origin("  https://library.example  "),
            "https://library.example"
        );
        assert_eq!(origin("library.example"), "https://library.example");
        assert_eq!(
            origin("https://library.example/"),
            "https://library.example"
        );
        assert_eq!(origin("https://Library.Example"), "https://library.example");
        /* the default port is not part of an origin */
        assert_eq!(
            origin("https://library.example:443"),
            "https://library.example"
        );
        assert_eq!(
            origin("http://library.example:80"),
            "http://library.example"
        );
        /* a LAN box keeps its port, and IPv6 keeps its brackets */
        assert_eq!(
            origin("http://192.168.1.10:8787"),
            "http://192.168.1.10:8787"
        );
        assert_eq!(origin("http://[::1]:8787"), "http://[::1]:8787");
        /* a trailing dot is the same name, and a different string */
        assert_eq!(
            origin("https://library.example."),
            "https://library.example"
        );
        /* a host that lost its scheme also parses, as the scheme `localhost`:
        the numeric path is what tells the two apart */
        assert_eq!(origin("localhost:8787"), "https://localhost:8787");
        assert_eq!(origin("192.168.1.10:8787"), "https://192.168.1.10:8787");
    }

    #[test]
    fn refuses_what_is_not_an_origin() {
        assert_eq!(refusal(""), OriginError::Empty);
        assert_eq!(refusal("   "), OriginError::Empty);
        assert_eq!(refusal("not a url"), OriginError::Unparsable);
        assert_eq!(refusal("https://"), OriginError::Unparsable);
        assert_eq!(
            refusal("javascript:alert(1)"),
            OriginError::UnsupportedScheme("javascript".to_owned())
        );
        assert_eq!(
            refusal("file:///etc/passwd"),
            OriginError::UnsupportedScheme("file".to_owned())
        );
        assert_eq!(
            refusal("mailto:owner@library.example"),
            OriginError::UnsupportedScheme("mailto".to_owned())
        );
        /* a scheme followed by only digits is still a scheme: the token before
        the colon has to look like a host to be read as a lost `https://` */
        assert_eq!(
            refusal("mailto:1234"),
            OriginError::UnsupportedScheme("mailto".to_owned())
        );
        assert_eq!(
            refusal("nas:8787"),
            OriginError::UnsupportedScheme("nas".to_owned())
        );
        /* …so a bare single-label name is written with its scheme */
        assert_eq!(origin("http://nas:8787"), "http://nas:8787");
        assert_eq!(origin("my.host:8787"), "https://my.host:8787");
        assert_eq!(
            refusal("data:text/html,<h1>hi</h1>"),
            OriginError::UnsupportedScheme("data".to_owned())
        );
        assert_eq!(
            refusal("https://owner:secret@library.example"),
            OriginError::Credentials
        );
        assert_eq!(refusal("https://library.example/?q=1"), OriginError::Query);
        assert_eq!(
            refusal("https://library.example/#top"),
            OriginError::Fragment
        );
        assert_eq!(
            refusal("https://library.example/library"),
            OriginError::SubPath("/library".to_owned())
        );
    }

    #[test]
    fn every_refusal_has_a_sentence() {
        for raw in [
            "",
            "not a url",
            "ftp://library.example",
            "https://owner:secret@library.example",
            "https://library.example/?q=1",
            "https://library.example/#top",
            "https://library.example/library",
        ] {
            let message = refusal(raw).message();
            assert!(message.len() > 20, "{raw:?} → {message:?}");
            assert!(message.ends_with('.'), "{raw:?} → {message:?}");
        }
    }

    #[test]
    fn a_saved_address_round_trips() {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join("nested").join(CONFIG_FILE);
        let parsed = parse_origin("http://192.168.1.10:8787").expect("valid");

        save(&path, &parsed).expect("save");
        assert_eq!(load(&path), Some(parsed));
        /* the staged file is renamed, not left behind */
        assert!(!path.with_extension("json.tmp").exists());
    }

    #[test]
    fn a_broken_file_is_no_answer() {
        let dir = tempfile::tempdir().expect("temp dir");

        let missing = dir.path().join("absent.json");
        assert_eq!(load(&missing), None);

        let junk = dir.path().join("junk.json");
        fs::write(&junk, b"not json").expect("write");
        assert_eq!(load(&junk), None);

        /* a version this build does not read stays untouched */
        let future = dir.path().join("future.json");
        fs::write(
            &future,
            br#"{"version":99,"server":"https://library.example"}"#,
        )
        .expect("write");
        assert_eq!(load(&future), None);

        /* the file is a boundary: it can be edited by hand, so it is validated */
        let hostile = dir.path().join("hostile.json");
        fs::write(&hostile, br#"{"version":1,"server":"javascript:alert(1)"}"#).expect("write");
        assert_eq!(load(&hostile), None);
    }

    #[test]
    fn the_environment_wins_over_the_file() {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join(CONFIG_FILE);
        save(
            &path,
            &parse_origin("https://saved.example").expect("valid"),
        )
        .expect("save");

        match resolve(Some("https://override.example"), &path) {
            Resolution::Ready { origin, source } => {
                assert_eq!(origin.as_str(), "https://override.example");
                assert_eq!(source, Source::Environment);
            }
            other => panic!("unexpected {other:?}"),
        }

        /* an empty override is not an override */
        match resolve(Some("   "), &path) {
            Resolution::Ready { origin, source } => {
                assert_eq!(origin.as_str(), "https://saved.example");
                assert_eq!(source, Source::Saved);
            }
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn an_invalid_override_does_not_fall_back_silently() {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join(CONFIG_FILE);
        save(
            &path,
            &parse_origin("https://saved.example").expect("valid"),
        )
        .expect("save");

        match resolve(Some("javascript:alert(1)"), &path) {
            Resolution::InvalidOverride(message) => assert!(message.contains("http and https")),
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn nothing_saved_and_no_override_is_missing() {
        let dir = tempfile::tempdir().expect("temp dir");
        assert_eq!(
            resolve(None, &dir.path().join(CONFIG_FILE)),
            Resolution::Missing
        );
    }
}
