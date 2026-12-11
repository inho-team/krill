//! Entry point for the krill desktop app.

use gpui::{
    App, Bounds, Context, Entity, IntoElement, Render, SharedString, Window, WindowBounds,
    WindowOptions, div, prelude::*, px, rgb, size,
};
use krill_client::Client;
use krill_desktop::daemon::{self, DesktopError};
use krill_desktop::terminal_view::{self, TerminalView};

enum Root {
    Terminal {
        view: Entity<TerminalView>,
        _client: Client,
    },
    Error(SharedString),
}

impl Render for Root {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<'_, Self>) -> impl IntoElement {
        let body = div()
            .size_full()
            .bg(rgb(0x001e_1e22))
            .text_color(rgb(0x00d8_d8d8));
        match self {
            Self::Terminal { view, .. } => body.child(view.clone()),
            Self::Error(message) => body.p_4().child(message.clone()),
        }
    }
}

fn open_first(window: &mut Window, cx: &mut Context<'_, Root>) -> Result<Root, DesktopError> {
    let client = daemon::connect()?;
    let existing = daemon::terminals(&client)?
        .into_iter()
        .find(|entry| entry.running);
    let id = match existing {
        Some(entry) => entry.id,
        None => daemon::spawn_shell(&client, 80, 24)?,
    };
    let attachment = terminal_view::attach(&client, id)?;
    let view = cx.new(|cx| TerminalView::new(attachment, cx));
    view.update(cx, |view, cx| view.focus(window, cx));
    Ok(Root::Terminal {
        view,
        _client: client,
    })
}

fn main() {
    gpui_platform::application().run(|cx: &mut App| {
        let bounds = Bounds::centered(None, size(px(1100.0), px(720.0)), cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(bounds)),
            ..WindowOptions::default()
        };
        let opened = cx.open_window(options, |window, cx| {
            cx.new(|cx| {
                open_first(window, cx).unwrap_or_else(|error| Root::Error(error.to_string().into()))
            })
        });
        // A window that cannot open leaves nothing to show the error in.
        if opened.is_ok() {
            cx.activate(true);
        } else {
            cx.quit();
        }
    });
}
