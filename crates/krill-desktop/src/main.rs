//! Entry point for the krill desktop app.

// A GUI app on Windows must not open a console window next to it.
#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

use gpui::{
    App, Bounds, TitlebarOptions, WindowBounds, WindowOptions, point, prelude::*, px, size,
};
use krill_desktop::font_size::{self, TerminalFont};
use krill_desktop::workspace::Workspace;

fn main() {
    gpui_platform::application().run(|cx: &mut App| {
        // Every terminal pane reads this; the shortcuts change it for the whole app.
        cx.set_global(TerminalFont(font_size::DEFAULT));
        let bounds = Bounds::centered(None, size(px(1100.0), px(720.0)), cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(bounds)),
            titlebar: Some(TitlebarOptions {
                title: Some("krill".into()),
                // macOS draws the app's own dark bar under the traffic lights;
                // Windows keeps its system caption buttons.
                appears_transparent: cfg!(target_os = "macos"),
                traffic_light_position: Some(point(px(14.0), px(14.0))),
            }),
            ..WindowOptions::default()
        };
        let opened = cx.open_window(options, |window, cx| {
            cx.new(|cx| Workspace::new(window, cx))
        });
        // A window that cannot open leaves nothing to show the error in.
        if opened.is_ok() {
            cx.activate(true);
        } else {
            cx.quit();
        }
    });
}
