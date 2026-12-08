use std::fs::File;
use std::io::{Read, Write};
use std::process::Stdio;

use nix::pty::openpty;
use rustix::event::{PollFd, PollFlags, Timespec, poll};
use rustix::process::{Pid, Signal, kill_process};
use rustix::termios::{LocalModes, Winsize, tcgetattr, tcsetwinsize};

use super::fixture::{ChildGuard, Fixture, Lines, until};

#[test]
fn attach_restores_raw_mode_and_forwards_resize() {
    let f = Fixture::new();
    let id = f.run("exec /bin/cat");
    for end in [
        End::Key(0x1c),
        End::Signal(Signal::INT),
        End::Signal(Signal::TERM),
    ] {
        check_attach(&f, &id, end);
    }
}

#[test]
fn ctrl_c_is_forwarded_not_detached() {
    let f = Fixture::new();
    let id =
        f.run("trap 'echo remote-interrupt; exit' INT; echo ready; while :; do read -r line; done");
    let pty = openpty(None, None).unwrap();
    let mut master = File::from(pty.master);
    let mut cli = ChildGuard(
        f.cli()
            .args(["attach", &id])
            .stdin(Stdio::from(pty.slave))
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let output = Lines::new(cli.0.stdout.take().unwrap());
    output.wait_for("ready");
    master.write_all(b"\x03").unwrap();
    output.wait_for("remote-interrupt");
    assert!(cli.wait().success());
}

#[test]
fn attach_resets_emulator_modes_on_detach() {
    let f = Fixture::new();
    let id = f.run("exec /bin/cat");
    let pty = openpty(None, None).unwrap();
    let mut master = File::from(pty.master);
    let slave = File::from(pty.slave);
    let mut cli = ChildGuard(
        f.cli()
            .args(["attach", &id])
            .stdin(slave.try_clone().unwrap())
            .stdout(slave.try_clone().unwrap())
            .spawn()
            .unwrap(),
    );
    until(|| {
        !tcgetattr(&slave)
            .unwrap()
            .local_modes
            .contains(LocalModes::ICANON)
    });
    master.write_all(b"\x1c").unwrap();
    assert!(cli.wait().success());
    let mut ready = [PollFd::new(&master, PollFlags::IN)];
    assert_eq!(
        poll(
            &mut ready,
            Some(&Timespec {
                tv_sec: 1,
                tv_nsec: 0
            })
        )
        .unwrap(),
        1
    );
    let mut output = [0; 256];
    let count = master.read(&mut output).unwrap();
    assert_eq!(output.get(..count).unwrap(), b"\x1b[0m\x1b[?1049l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[?1l\x1b>\x1b[?25h");
}

#[derive(Clone, Copy)]
enum End {
    Key(u8),
    Signal(Signal),
}

fn check_attach(f: &Fixture, id: &str, end: End) {
    let pty = openpty(None, None).unwrap();
    let mut master = File::from(pty.master);
    let slave = File::from(pty.slave);
    let original = tcgetattr(&slave).unwrap();
    assert!(original.local_modes.contains(LocalModes::ICANON));
    tcsetwinsize(&slave, size(90, 30)).unwrap();
    let mut cli = ChildGuard(
        f.cli()
            .args(["attach", id])
            .stdin(Stdio::from(slave.try_clone().unwrap()))
            .stdout(Stdio::null())
            .spawn()
            .unwrap(),
    );
    until(|| {
        !tcgetattr(&slave)
            .unwrap()
            .local_modes
            .contains(LocalModes::ICANON)
    });
    let pid = Pid::from_raw(i32::try_from(cli.0.id()).unwrap()).unwrap();
    tcsetwinsize(&slave, size(100, 32)).unwrap();
    kill_process(pid, Signal::WINCH).unwrap();
    until(|| {
        let term = f.term();
        (term.cols, term.rows) == (100, 32)
    });
    match end {
        End::Key(byte) => master.write_all(&[byte]).unwrap(),
        End::Signal(signal) => kill_process(pid, signal).unwrap(),
    }
    assert!(cli.wait().success());
    let restored = tcgetattr(&slave).unwrap();
    // The kernel may mark input for reprocessing when canonical mode is restored.
    assert_eq!(
        restored.local_modes - LocalModes::PENDIN,
        original.local_modes - LocalModes::PENDIN
    );
    assert_eq!(restored.input_modes, original.input_modes);
    assert_eq!(restored.output_modes, original.output_modes);
    assert_eq!(restored.control_modes, original.control_modes);
}

fn size(ws_col: u16, ws_row: u16) -> Winsize {
    Winsize {
        ws_col,
        ws_row,
        ws_xpixel: 0,
        ws_ypixel: 0,
    }
}
