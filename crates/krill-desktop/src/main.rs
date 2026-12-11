//! Entry point for the krill desktop app.

use gpui::{App, Bounds, WindowBounds, WindowOptions, prelude::*, px, size};
use krill_desktop::workspace::Workspace;

fn main() {
    gpui_platform::application().run(|cx: &mut App| {
        let bounds = Bounds::centered(None, size(px(1100.0), px(720.0)), cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(bounds)),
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
