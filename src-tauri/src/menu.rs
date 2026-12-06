//! The menu bar: what a webview has no UI for.
//!
//! Reload (and reload from the server), zoom, full screen, "which server am I
//! on", and a way out to the system browser. Everything else the reader already
//! has in the page — the shelf, the TOC, the settings — and a second copy in a
//! native menu would be two places to keep in step.

use tauri::menu::{Menu, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Manager};

use crate::{window, Desktop};

const CHANGE_SERVER: &str = "change-server";
const RECONNECT: &str = "reconnect";
const BROWSER: &str = "open-in-browser";
const RELOAD: &str = "reload";
const ZOOM_IN: &str = "zoom-in";
const ZOOM_OUT: &str = "zoom-out";
const ZOOM_RESET: &str = "zoom-reset";
const FULLSCREEN: &str = "fullscreen";

const MIN_ZOOM: f64 = 0.5;
const MAX_ZOOM: f64 = 3.0;
const ZOOM_STEP: f64 = 0.1;

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let change = MenuItemBuilder::with_id(CHANGE_SERVER, "Change server…")
        .accelerator("CmdOrCtrl+Shift+S")
        .build(app)?;
    let reconnect = MenuItemBuilder::with_id(RECONNECT, "Reload from server")
        .accelerator("CmdOrCtrl+Shift+R")
        .build(app)?;
    let browser = MenuItemBuilder::with_id(BROWSER, "Open in browser").build(app)?;
    let reload = MenuItemBuilder::with_id(RELOAD, "Reload")
        .accelerator("CmdOrCtrl+R")
        .build(app)?;
    let zoom_in = MenuItemBuilder::with_id(ZOOM_IN, "Zoom in")
        .accelerator("CmdOrCtrl+Equal")
        .build(app)?;
    let zoom_out = MenuItemBuilder::with_id(ZOOM_OUT, "Zoom out")
        .accelerator("CmdOrCtrl+Minus")
        .build(app)?;
    let zoom_reset = MenuItemBuilder::with_id(ZOOM_RESET, "Actual size")
        .accelerator("CmdOrCtrl+0")
        .build(app)?;
    let fullscreen = MenuItemBuilder::with_id(FULLSCREEN, "Toggle full screen")
        .accelerator("F11")
        .build(app)?;

    let library = SubmenuBuilder::new(app, "Library")
        .items(&[&change, &reconnect, &browser])
        .separator()
        .quit_with_text("Quit Library")
        .build()?;

    let view = SubmenuBuilder::new(app, "View")
        .items(&[&reload])
        .separator()
        .items(&[&zoom_in, &zoom_out, &zoom_reset])
        .separator()
        .items(&[&fullscreen])
        .build()?;

    let menu = Menu::with_items(app, &[&library, &view])?;
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| handle(app, event.id().0.as_str()));
    Ok(())
}

fn handle(app: &AppHandle, id: &str) {
    match id {
        CHANGE_SERVER => {
            if let Err(error) = window::open_setup(app) {
                eprintln!("[library] could not open the setup window: {error}");
            }
        }
        RECONNECT => reconnect(app),
        BROWSER => open_in_browser(app),
        RELOAD => {
            if let Some(target) = window::target(app) {
                let _ = target.reload();
            }
        }
        ZOOM_IN => adjust_zoom(app, ZOOM_STEP),
        ZOOM_OUT => adjust_zoom(app, -ZOOM_STEP),
        ZOOM_RESET => apply_zoom(app, 1.0),
        FULLSCREEN => toggle_fullscreen(app),
        _ => {}
    }
}

fn reconnect(app: &AppHandle) {
    let Some(origin) = app.state::<Desktop>().origin() else {
        return;
    };
    match app.get_webview_window(window::LIBRARY) {
        Some(target) => {
            let _ = target.navigate(origin.url());
        }
        None => {
            if let Err(error) = window::open_library(app, &origin) {
                eprintln!("[library] could not reopen the library window: {error}");
            }
        }
    }
}

fn open_in_browser(app: &AppHandle) {
    let Some(origin) = app.state::<Desktop>().origin() else {
        return;
    };
    if let Err(error) = open::that(origin.as_str()) {
        eprintln!("[library] could not open the system browser: {error}");
    }
}

fn adjust_zoom(app: &AppHandle, delta: f64) {
    let next = app.state::<Desktop>().zoom() + delta;
    /* the step is a tenth: the accumulated float must not drift past it */
    apply_zoom(app, (next * 100.0).round() / 100.0);
}

fn apply_zoom(app: &AppHandle, value: f64) {
    let value = value.clamp(MIN_ZOOM, MAX_ZOOM);
    app.state::<Desktop>().set_zoom(value);
    if let Some(target) = window::target(app) {
        if let Err(error) = target.set_zoom(value) {
            eprintln!("[library] could not zoom to {value}: {error}");
        }
    }
}

fn toggle_fullscreen(app: &AppHandle) {
    let Some(target) = window::target(app) else {
        return;
    };
    let fullscreen = target.is_fullscreen().unwrap_or(false);
    let _ = target.set_fullscreen(!fullscreen);
}
