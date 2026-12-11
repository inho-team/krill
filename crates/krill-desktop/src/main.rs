//! Entry point for the krill desktop app.

use gpui::{
    App, Bounds, Context, IntoElement, Render, Window, WindowBounds, WindowOptions, div,
    prelude::*, px, rgb, size,
};

struct Root;

impl Render for Root {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<'_, Self>) -> impl IntoElement {
        div()
            .size_full()
            .bg(rgb(0x001e_1e22))
            .text_color(rgb(0x00d8_d8d8))
            .p_2()
            .child("krill")
    }
}

fn main() {
    gpui_platform::application().run(|cx: &mut App| {
        let bounds = Bounds::centered(None, size(px(1100.0), px(720.0)), cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(bounds)),
            ..WindowOptions::default()
        };
        // A window that cannot open leaves nothing to show the error in; the
        // app then exits through gpui's normal quit path.
        if cx.open_window(options, |_, cx| cx.new(|_| Root)).is_ok() {
            cx.activate(true);
        } else {
            cx.quit();
        }
    });
}
