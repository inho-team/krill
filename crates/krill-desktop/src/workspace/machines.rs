//! Machine switching: the machine menu, pairing a new machine and forgetting one.

use std::path::PathBuf;

use gpui::{
    AnyElement, Context, Entity, FontWeight, MouseButton, SharedString, Subscription, Window, div,
    prelude::*, px, rgb, rgba,
};
use krill_client::machines::{self, LOCAL_ID, MachineInfo, MachineKind};
use krill_client::watch::Connector;

use super::Workspace;
use crate::daemon::{self, DesktopError};
use crate::fleet;
use crate::text;
use crate::text_field::{FieldEvent, TextField};
use crate::theme;

/// The machines this window can show and which one it shows.
pub(super) struct Fleet {
    app_dir: Option<PathBuf>,
    pub(super) list: Vec<MachineInfo>,
    pub(super) active: Option<String>,
    /// Bumped on every switch so results of the previous machine are ignored.
    pub(super) epoch: u64,
    pub(super) menu: bool,
    pub(super) managing: bool,
    /// Machine whose forget button was pressed once and waits for the second press.
    forgetting: Option<String>,
    pub(super) pairing: Option<PairForm>,
    /// Why the saved machines could not be read.
    pub(super) load_error: Option<String>,
}

/// The open pairing form.
pub(super) struct PairForm {
    uri: Entity<TextField>,
    name: Entity<TextField>,
    device: Entity<TextField>,
    busy: bool,
    error: Option<String>,
    _subscriptions: Vec<Subscription>,
}

impl Fleet {
    /// Reads the saved machines and picks the first one to show.
    pub(super) fn load() -> Self {
        let mut fleet = Self {
            app_dir: fleet::env_app_dir(),
            list: Vec::new(),
            active: None,
            epoch: 0,
            menu: false,
            managing: false,
            forgetting: None,
            pairing: None,
            load_error: None,
        };
        fleet.reload();
        fleet.active = fleet.list.first().map(|machine| machine.id.clone());
        fleet
    }

    fn reload(&mut self) {
        let paired = match &self.app_dir {
            Some(dir) => machines::paired(dir).map_err(|error| error.to_string()),
            None => Ok(Vec::new()),
        };
        let (paired, error) = match paired {
            Ok(paired) => (paired, None),
            Err(error) => (Vec::new(), Some(text::workspace::machines_not_read(&error))),
        };
        self.list = fleet::visible(paired, fleet::REMOTE_ONLY);
        self.load_error = error;
    }

    /// Returns the machine shown now.
    pub(super) fn active_info(&self) -> Option<&MachineInfo> {
        let id = self.active.as_deref()?;
        self.list.iter().find(|machine| machine.id == id)
    }

    /// Returns a connector for the machine shown now.
    pub(super) fn connector(&self) -> Result<Connector, DesktopError> {
        match self.active.as_deref() {
            None => Err(DesktopError::Connect(
                text::workspace::NO_MACHINE_TO_CONNECT.get().to_owned(),
            )),
            Some(LOCAL_ID) => daemon::connector(),
            Some(id) => {
                let dir = self.app_dir.clone().ok_or_else(|| {
                    DesktopError::Paths(text::workspace::NO_MACHINE_DIR.get().to_owned())
                })?;
                Ok(fleet::remote_connector(dir, id.to_owned()))
            }
        }
    }
}

fn field(placeholder: &str, initial: &str, cx: &mut Context<'_, Workspace>) -> Entity<TextField> {
    cx.new(|cx| TextField::new(initial, cx).with_placeholder(placeholder.to_owned()))
}

impl Workspace {
    /// Opens or closes the machine menu.
    pub fn toggle_machine_menu(&mut self, cx: &mut Context<'_, Self>) {
        self.fleet.menu = !self.fleet.menu;
        cx.notify();
    }

    /// Shows machine `id`: closes the current connection and starts watching that one.
    pub(super) fn switch_machine(
        &mut self,
        id: &str,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.fleet.menu = false;
        if self.fleet.active.as_deref() == Some(id) && self.machine.is_some() {
            cx.notify();
            return;
        }
        self.fleet.active = Some(id.to_owned());
        self.fleet.epoch += 1;
        self.forget_machine_state();
        self.start_machine(window, cx);
    }

    /// Opens the pairing form; `required` hides Cancel when there is nothing to go back to.
    pub(super) fn open_pairing(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        self.fleet.menu = false;
        let device_name = fleet::default_device_name(
            std::env::var_os("COMPUTERNAME"),
            std::env::var_os("HOSTNAME"),
        );
        let uri = field(text::workspace::PAIRING_URI_PLACEHOLDER.get(), "", cx);
        let name = field(text::workspace::MACHINE_NAME_PLACEHOLDER.get(), "", cx);
        let device = field(text::workspace::DEVICE_NAME.get(), &device_name, cx);
        let mut subscriptions = Vec::with_capacity(3);
        for entity in [&uri, &name, &device] {
            subscriptions.push(cx.subscribe_in(
                entity,
                window,
                |this, _, event: &FieldEvent, window, cx| match event {
                    FieldEvent::Submit(_) => this.submit_pairing(window, cx),
                    FieldEvent::Cancel => this.close_pairing(window, cx),
                },
            ));
        }
        uri.update(cx, |field, cx| field.focus(window, cx));
        self.fleet.pairing = Some(PairForm {
            uri,
            name,
            device,
            busy: false,
            error: None,
            _subscriptions: subscriptions,
        });
        cx.notify();
    }

    fn close_pairing(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        // With no machine at all the form is the only way forward.
        if self.fleet.active.is_none() {
            return;
        }
        if self.fleet.pairing.take().is_some() {
            self.focus_terminal(window, cx);
            cx.notify();
        }
    }

    fn submit_pairing(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let Some(form) = self.fleet.pairing.as_mut() else {
            return;
        };
        if form.busy {
            return;
        }
        let uri = form.uri.read(cx).text().trim().to_owned();
        let name = form.name.read(cx).text().trim().to_owned();
        let device = form.device.read(cx).text().trim().to_owned();
        let missing = if uri.is_empty() {
            Some(text::workspace::PASTE_PAIRING_URI.get())
        } else if name.is_empty() {
            Some(text::workspace::ENTER_MACHINE_NAME.get())
        } else if device.is_empty() {
            Some(text::workspace::ENTER_DEVICE_NAME.get())
        } else {
            None
        };
        let Some(dir) = self.fleet.app_dir.clone() else {
            form.error = Some(text::workspace::NO_MACHINE_DIR_SENTENCE.get().to_owned());
            cx.notify();
            return;
        };
        if let Some(missing) = missing {
            form.error = Some(missing.to_owned());
            cx.notify();
            return;
        }
        form.busy = true;
        form.error = None;
        let task = cx
            .background_executor()
            .spawn(async move { machines::add(&dir, &uri, name, &device, fleet::REMOTE_TIMEOUT) });
        cx.spawn_in(window, async move |this, cx| {
            let added = task.await;
            drop(this.update_in(cx, |this, window, cx| this.paired(added, window, cx)));
        })
        .detach();
        cx.notify();
    }

    fn paired(
        &mut self,
        added: Result<MachineInfo, machines::PairingError>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        match added {
            Ok(info) => {
                self.fleet.pairing = None;
                self.fleet.reload();
                self.switch_machine(&info.id, window, cx);
            }
            Err(error) => {
                if let Some(form) = self.fleet.pairing.as_mut() {
                    form.busy = false;
                    form.error = Some(fleet::pairing_message(error).to_owned());
                }
            }
        }
        cx.notify();
    }

    pub(super) fn open_manage(&mut self, cx: &mut Context<'_, Self>) {
        self.fleet.menu = false;
        self.fleet.managing = true;
        cx.notify();
    }

    fn close_manage(&mut self, cx: &mut Context<'_, Self>) {
        self.fleet.managing = false;
        self.fleet.forgetting = None;
        cx.notify();
    }

    /// Arms the forget button of `id`, or disarms it when `id` is `None`.
    fn arm_forget(&mut self, id: Option<String>, cx: &mut Context<'_, Self>) {
        self.fleet.forgetting = id;
        cx.notify();
    }

    fn forget(&mut self, id: &str, window: &mut Window, cx: &mut Context<'_, Self>) {
        self.fleet.forgetting = None;
        let Some(dir) = self.fleet.app_dir.clone() else {
            return;
        };
        if let Err(error) = machines::remove(&dir, id) {
            self.report_now(Some(text::workspace::machine_not_removed(&error)), cx);
            return;
        }
        self.fleet.reload();
        if self.fleet.active.as_deref() == Some(id) {
            if let Some(next) = self.fleet.list.first().map(|machine| machine.id.clone()) {
                self.switch_machine(&next, window, cx);
            } else {
                self.fleet.active = None;
                self.fleet.epoch += 1;
                self.forget_machine_state();
                self.fleet.managing = false;
                self.open_pairing(window, cx);
            }
        }
        cx.notify();
    }

    /// Whether the machine menu or a machine window is open.
    pub(super) fn fleet_open(&self) -> bool {
        self.fleet.menu || self.fleet.managing || self.fleet.pairing.is_some()
    }

    /// Draws the machine menu, the pairing form or the manage list over the workspace.
    pub(super) fn render_fleet(&self, cx: &mut Context<'_, Self>) -> Option<AnyElement> {
        if let Some(form) = &self.fleet.pairing {
            return Some(self.render_pairing(form, cx));
        }
        if self.fleet.managing {
            return Some(self.render_manage(cx));
        }
        self.fleet.menu.then(|| self.render_menu(cx))
    }

    fn render_menu(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let active = self.fleet.active.as_deref();
        let rows = self.fleet.list.iter().enumerate().map(|(index, machine)| {
            let id = machine.id.clone();
            let chosen = active == Some(machine.id.as_str());
            menu_row(("machine", index), &fleet::display_name(machine), chosen)
                .on_click(
                    cx.listener(move |this, _, window, cx| this.switch_machine(&id, window, cx)),
                )
                .into_any_element()
        });
        let menu = div()
            .absolute()
            .left(px(8.0))
            .bottom(px(if self.phase == super::Phase::Reconnecting {
                84.0
            } else {
                64.0
            }))
            .w(px(240.0))
            .flex()
            .flex_col()
            .py_1()
            .bg(rgb(theme::MENU))
            .border_1()
            .border_color(rgb(theme::LINE2))
            .rounded_lg()
            .text_sm()
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .children(rows)
            .child(div().my_1().h(px(1.0)).bg(rgb(theme::LINE)))
            .child(
                menu_row(
                    "add-machine",
                    text::workspace::ADD_MACHINE_MENU.get(),
                    false,
                )
                .on_click(cx.listener(|this, _, window, cx| this.open_pairing(window, cx))),
            )
            .child(
                menu_row("manage-machines", text::workspace::MANAGE_MENU.get(), false)
                    .on_click(cx.listener(|this, _, _, cx| this.open_manage(cx))),
            );
        div()
            .absolute()
            .inset_0()
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _, _, cx| {
                    this.fleet.menu = false;
                    cx.notify();
                }),
            )
            .child(menu)
            .into_any_element()
    }

    fn render_pairing(&self, form: &PairForm, cx: &mut Context<'_, Self>) -> AnyElement {
        let required = self.fleet.active.is_none();
        let label = |text: &'static str| div().text_xs().text_color(rgb(theme::MUTED)).child(text);
        let submit = div()
            .id("pair-submit")
            .px_3()
            .py_1()
            .rounded_md()
            .cursor_pointer()
            .bg(rgb(if form.busy {
                theme::LINE2
            } else {
                theme::AMBER_LINE
            }))
            .child(if form.busy {
                text::workspace::PAIRING_BUSY.get()
            } else {
                text::workspace::PAIR.get()
            })
            .when(!form.busy, |button| {
                button.on_click(cx.listener(|this, _, window, cx| this.submit_pairing(window, cx)))
            });
        let cancel = (!required).then(|| {
            div()
                .id("pair-cancel")
                .px_3()
                .py_1()
                .rounded_md()
                .cursor_pointer()
                .bg(rgb(theme::LINE2))
                .child(text::workspace::CANCEL.get())
                .on_click(cx.listener(|this, _, window, cx| this.close_pairing(window, cx)))
        });
        let title = if required {
            text::workspace::PAIR_REQUIRED_TITLE.get()
        } else {
            text::workspace::ADD_MACHINE_TITLE.get()
        };
        let panel = div()
            .flex()
            .flex_col()
            .gap_2()
            .w(px(480.0))
            .p_4()
            .bg(rgb(theme::MENU))
            .border_1()
            .border_color(rgb(theme::LINE2))
            .rounded_lg()
            .text_sm()
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .child(div().font_weight(FontWeight::SEMIBOLD).child(title))
            .child(
                div()
                    .text_xs()
                    .text_color(rgb(theme::MUTED))
                    .child(text::workspace::PAIRING_HELP.get()),
            )
            .child(label(text::workspace::PAIRING_URI_LABEL.get()))
            .child(form.uri.clone())
            .child(label(text::workspace::MACHINE_NAME_LABEL.get()))
            .child(form.name.clone())
            .child(label(text::workspace::DEVICE_NAME.get()))
            .child(form.device.clone())
            .children(form.error.clone().map(|error| {
                div()
                    .text_xs()
                    .text_color(rgb(theme::RED_TEXT))
                    .child(SharedString::from(error))
            }))
            .child(
                div()
                    .flex()
                    .justify_end()
                    .gap_2()
                    .mt_1()
                    .children(cancel)
                    .child(submit),
            );
        modal(panel, cx)
    }

    fn render_manage(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let remotes: Vec<&MachineInfo> = self
            .fleet
            .list
            .iter()
            .filter(|machine| machine.kind == MachineKind::Remote)
            .collect();
        let mut list = div().flex().flex_col().gap_1();
        if remotes.is_empty() {
            list = list.child(
                div()
                    .text_xs()
                    .text_color(rgb(theme::MUTED))
                    .child(text::workspace::NO_REMOTE_MACHINES.get()),
            );
        }
        for (index, machine) in remotes.into_iter().enumerate() {
            let armed = self.fleet.forgetting.as_deref() == Some(machine.id.as_str());
            list = list.child(manage_row(index, machine, armed, cx));
        }
        let panel = div()
            .flex()
            .flex_col()
            .gap_3()
            .w(px(480.0))
            .p_4()
            .bg(rgb(theme::MENU))
            .border_1()
            .border_color(rgb(theme::LINE2))
            .rounded_lg()
            .text_sm()
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .child(
                div()
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(text::workspace::MANAGE_MACHINES_TITLE.get()),
            )
            .child(list)
            .child(
                div().flex().justify_end().child(
                    div()
                        .id("manage-close")
                        .px_3()
                        .py_1()
                        .rounded_md()
                        .cursor_pointer()
                        .bg(rgb(theme::LINE2))
                        .child(text::workspace::CLOSE.get())
                        .on_click(cx.listener(|this, _, _, cx| this.close_manage(cx))),
                ),
            );
        modal(panel, cx)
    }
}

/// Draws one remote machine in the manage list; `armed` asks before forgetting.
fn manage_row(
    index: usize,
    machine: &MachineInfo,
    armed: bool,
    cx: &mut Context<'_, Workspace>,
) -> gpui::Div {
    let id = machine.id.clone();
    let forget = div()
        .id(("forget-machine", index))
        .px_2()
        .rounded_md()
        .cursor_pointer()
        .text_color(rgb(theme::RED_TEXT))
        .hover(|button| button.bg(rgb(theme::RED_BG)))
        .child(if armed {
            text::workspace::CONFIRM_FORGET.get()
        } else {
            text::workspace::FORGET.get()
        })
        .on_click(cx.listener(move |this, _, window, cx| {
            if this.fleet.forgetting.as_deref() == Some(id.as_str()) {
                this.forget(&id, window, cx);
            } else {
                this.arm_forget(Some(id.clone()), cx);
            }
        }));
    let detail = if armed {
        text::workspace::FORGET_DETAIL.get().to_owned()
    } else {
        machine.addresses.join(", ")
    };
    div()
        .flex()
        .items_center()
        .gap_2()
        .h(px(30.0))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .whitespace_nowrap()
                .text_ellipsis()
                .child(SharedString::from(machine.name.clone())),
        )
        .child(
            div()
                .text_xs()
                .text_color(rgb(if armed { theme::RED_TEXT } else { theme::MUTED }))
                .child(SharedString::from(detail)),
        )
        .children(armed.then(|| {
            div()
                .id(("keep-machine", index))
                .px_2()
                .rounded_md()
                .cursor_pointer()
                .hover(|button| button.bg(rgb(theme::HOVER)))
                .child(text::workspace::CANCEL.get())
                .on_click(cx.listener(|this, _, _, cx| this.arm_forget(None, cx)))
        }))
        .child(forget)
}

fn menu_row(id: impl Into<gpui::ElementId>, text: &str, chosen: bool) -> gpui::Stateful<gpui::Div> {
    div()
        .id(id)
        .flex()
        .items_center()
        .gap_2()
        .mx_1()
        .px_2()
        .h(px(28.0))
        .rounded_md()
        .cursor_pointer()
        .hover(|row| row.bg(rgb(theme::HOVER)))
        .child(
            div()
                .w(px(12.0))
                .text_color(rgb(theme::AMBER))
                .child(if chosen { "✓" } else { "" }),
        )
        .child(SharedString::from(text.to_owned()))
}

pub(super) fn modal(panel: gpui::Div, cx: &mut Context<'_, Workspace>) -> AnyElement {
    div()
        .absolute()
        .inset_0()
        .flex()
        .items_start()
        .justify_center()
        .pt(px(96.0))
        .bg(rgba(0x0000_0066))
        .on_mouse_down(
            MouseButton::Left,
            cx.listener(|_, _, _, cx| cx.stop_propagation()),
        )
        .child(panel)
        .into_any_element()
}
