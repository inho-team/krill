//! Registers the cfg used by Flutter Rust Bridge during macro expansion.

use std::io::{self, Write as _};

fn main() -> io::Result<()> {
    writeln!(
        io::stdout().lock(),
        "cargo::rustc-check-cfg=cfg(frb_expand)"
    )
}
