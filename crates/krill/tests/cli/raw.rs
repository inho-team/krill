use std::fs::File;
use std::io::Write;
use std::process::Stdio;

use nix::pty::openpty;
use rustix::process::{Pid, Signal, kill_process};
use rustix::termios::{LocalModes, Winsize, tcgetattr, tcsetwinsize};

use super::fixture::{ChildGuard, Fixture, until};

#[test]
fn attach_restores_raw_mode_and_forwards_resize() {
    let f = Fixture::new();
    let id = f.run("exec /bin/cat");
    for end in [
        End::Key(0x1c),
        End::Key(0x03),
        End::Signal(Signal::INT),
        End::Signal(Signal::TERM),
    ] {
        check_attach(&f, &id, end);
    }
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
