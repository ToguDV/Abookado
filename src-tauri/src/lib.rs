//! The desktop app: a window, a menu, and an address.
//!
//! Everything the reader shows — the shelf, the engine, the session, the
//! offline copies — is the server's, loaded from its own origin (ADR-0050).
//! So this runtime owns exactly one thing it must get right: which origin the
//! window is allowed to be, and what happens to everything else.
//!
//! The library window loads **remote** content. Tauri 2 refuses the IPC of a
//! remote origin unless a capability names it, and none does: the page cannot
//! read files, spawn processes or call the commands below. The setup window is
//! a local asset and is the only one `capabilities/default.json` mentions.

mod config;
mod menu;
mod window;

use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use config::{Origin, Resolution, Source};

/// A health check answers a JSON object; anything larger is not one.
const MAX_HEALTH_BYTES: usize = 64 * 1024;

/// The app's memory: the address in force, the probe's client, the zoom.
pub struct Desktop {
    config_path: PathBuf,
    /// `LIBRARY_URL` set the address, so it owns the file's meaning for this
    /// run and nothing may be written back over the saved one.
    env_owned: bool,
    /// Set only when `LIBRARY_URL` was present and refused.
    override_error: Mutex<Option<String>>,
    current: Mutex<Option<(Origin, Source)>>,
    zoom: Mutex<f64>,
}

impl Desktop {
    fn new(config_path: PathBuf, env: Option<&str>) -> Self {
        let (env_owned, override_error, current) = match config::resolve(env, &config_path) {
            Resolution::Ready { origin, source } => {
                (source == Source::Environment, None, Some((origin, source)))
            }
            Resolution::Missing => (false, None, None),
            Resolution::InvalidOverride(message) => (false, Some(message), None),
        };

        Self {
            config_path,
            env_owned,
            override_error: Mutex::new(override_error),
            current: Mutex::new(current),
            zoom: Mutex::new(1.0),
        }
    }

    fn current(&self) -> Option<(Origin, Source)> {
        lock(&self.current).clone()
    }

    fn origin(&self) -> Option<Origin> {
        self.current().map(|(origin, _)| origin)
    }

    fn env_owned(&self) -> bool {
        self.env_owned
    }

    fn override_error(&self) -> Option<String> {
        lock(&self.override_error).clone()
    }

    /// An address is in force, so the reason the setup screen opened is gone.
    fn remember(&self, origin: Origin, source: Source) {
        *lock(&self.current) = Some((origin, source));
        *lock(&self.override_error) = None;
    }

    fn zoom(&self) -> f64 {
        *lock(&self.zoom)
    }

    fn set_zoom(&self, value: f64) {
        *lock(&self.zoom) = value;
    }
}

/// A poisoned lock is a panic in another thread; the app's state is still
/// readable, and refusing to hand out an address would be a worse failure.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/* ----------------------------------------------------------------- state -- */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopState {
    server: Option<String>,
    source: Option<&'static str>,
    override_error: Option<String>,
    config_path: String,
    version: String,
}

/// What the setup window draws itself from.
#[tauri::command]
fn desktop_state(app: AppHandle, desktop: State<'_, Desktop>) -> DesktopState {
    let current = desktop.current();
    DesktopState {
        server: current
            .as_ref()
            .map(|(origin, _)| origin.as_str().to_owned()),
        source: current.as_ref().map(|(_, source)| source.as_str()),
        override_error: desktop.override_error(),
        config_path: desktop.config_path.display().to_string(),
        version: app.package_info().version.to_string(),
    }
}

/* ----------------------------------------------------------------- probe -- */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Probe {
    url: String,
    reachable: bool,
    status: Option<u16>,
    message: String,
}

impl Probe {
    fn unreachable(origin: &Origin, status: Option<u16>, message: impl Into<String>) -> Self {
        Self {
            url: origin.as_str().to_owned(),
            reachable: false,
            status,
            message: message.into(),
        }
    }
}

/// Asks a candidate address whether a library answers on it.
///
/// `Err` is "that is not an address"; `Ok(reachable: false)` is "I asked and it
/// did not answer like a library". The setup window lets the owner through the
/// second one on purpose: a saved book should still open while the server is
/// down, and the worker is what makes that possible (ADR-0031).
#[tauri::command]
async fn probe_server(url: String) -> Result<Probe, String> {
    let origin = config::parse_origin(&url).map_err(|error| error.message())?;
    Ok(probe(&origin).await)
}

async fn probe(origin: &Origin) -> Probe {
    let endpoint = format!("{}/api/health", origin.as_str());
    /* One request per address the owner tries: a client pool bought nothing.
    Redirects are off, so an address cannot aim this request at a third one —
    a redirect is reported instead of followed. */
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("LibraryDesktop/", env!("CARGO_PKG_VERSION")))
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            return Probe::unreachable(
                origin,
                None,
                format!("Could not prepare a request: {error}"),
            )
        }
    };

    let mut response = match client
        .get(&endpoint)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
    {
        Ok(response) => response,
        Err(error) => {
            eprintln!("[library] probe {endpoint} failed: {error:?}");
            return Probe::unreachable(origin, None, network_message(&error));
        }
    };

    let status = response.status();
    if status.is_redirection() {
        let location = response
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        return Probe::unreachable(
            origin,
            Some(status.as_u16()),
            match location {
                Some(location) => {
                    format!("It answers with a redirect to {location}. Use that address instead.")
                }
                None => "It answers with a redirect. Use the address it sends you to.".to_owned(),
            },
        );
    }
    if !status.is_success() {
        return Probe::unreachable(
            origin,
            Some(status.as_u16()),
            format!(
                "The server answered {status}. A library answers /api/health, so this address is not one."
            ),
        );
    }

    /* read with a ceiling: a server that is not a library must not be able to
    stream into this process's memory */
    let mut body = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                if body.len() + chunk.len() > MAX_HEALTH_BYTES {
                    return Probe::unreachable(
                        origin,
                        Some(status.as_u16()),
                        "It answered with more than a health check. This address is another server.",
                    );
                }
                body.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            Err(error) => {
                eprintln!("[library] probe {endpoint} body failed: {error:?}");
                return Probe::unreachable(origin, Some(status.as_u16()), network_message(&error));
            }
        }
    }

    match serde_json::from_slice::<serde_json::Value>(&body) {
        Ok(value) if value.get("ok").and_then(serde_json::Value::as_bool) == Some(true) => Probe {
            url: origin.as_str().to_owned(),
            reachable: true,
            status: Some(status.as_u16()),
            message: "The library answered.".to_owned(),
        },
        _ => Probe::unreachable(
            origin,
            Some(status.as_u16()),
            "Something answered, but not the library's health check. This address is another server.",
        ),
    }
}

fn network_message(error: &reqwest::Error) -> String {
    if error.is_timeout() {
        "The server did not answer within 6 seconds.".to_owned()
    } else if error.is_connect() {
        "Could not reach that address — check the host, the port and the certificate.".to_owned()
    } else {
        format!("The request failed: {error}")
    }
}

/* --------------------------------------------------------------- connect -- */

/// Saves the address and opens the library in its own window.
///
/// The save happens before the window exists so a refused write is reported
/// while the setup window can still show it; the window is what replaces it.
/// With `LIBRARY_URL` in force nothing is written: an override is for a run,
/// and a development address must not replace the server the owner saved.
#[tauri::command]
async fn connect_server(
    app: AppHandle,
    desktop: State<'_, Desktop>,
    url: String,
) -> Result<String, String> {
    let origin = config::parse_origin(&url).map_err(|error| error.message())?;

    let source = if desktop.env_owned() {
        Source::Environment
    } else {
        let path = desktop.config_path.clone();
        let address = origin.clone();
        /* the write and its fsync are disk work: not on the IPC thread */
        tauri::async_runtime::spawn_blocking(move || config::save(&path, &address))
            .await
            .map_err(|error| format!("The address could not be written: {error}"))?
            .map_err(|error| {
                format!(
                    "The address works, but it could not be saved to {}: {error}",
                    desktop.config_path.display()
                )
            })?;
        Source::Saved
    };

    desktop.remember(origin.clone(), source);

    window::open_library(&app, &origin).map_err(|error| {
        format!("The address was accepted, but the window could not open: {error}")
    })?;

    Ok(origin.as_str().to_owned())
}

/* ------------------------------------------------------------------ boot -- */

pub fn run() {
    tauri::Builder::default()
        /* a second launch focuses the window this one already has, rather than
        opening a second copy of the reader against the same session */
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            let Some(window) = window::any(app) else {
                return;
            };
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
            /* `set_focus` is a no-op while the minimize flag is still set, and
            GTK only clears it on the queued deiconify: ask again, once */
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(150));
                let _ = window.set_focus();
            });
        }))
        /* the window's size and place outlive a quit; the zoom does not (ADR-0050) */
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            desktop_state,
            probe_server,
            connect_server
        ])
        .setup(|app| {
            let config_path = app.path().app_config_dir()?.join(config::CONFIG_FILE);
            let env = std::env::var(config::ENV_OVERRIDE).ok();
            let desktop = Desktop::new(config_path, env.as_deref());
            let ready = desktop.origin();
            app.manage(desktop);

            menu::install(app.handle())?;
            match ready {
                Some(origin) => {
                    window::open_library(app.handle(), &origin)?;
                }
                None => {
                    window::open_setup(app.handle())?;
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the desktop app could not start");
}
