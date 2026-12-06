// Release builds have no console to write to on Windows, and this binary is a
// window, not a command: the attribute must be the first thing in the file.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    library_desktop_lib::run()
}
