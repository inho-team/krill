//! Executable that links all editor grammars for size measurement.

use std::hint::black_box;

use krill_editor::highlight::Highlighter;

fn main() {
    for path in [
        "a.rs", "a.ts", "a.tsx", "a.js", "a.dart", "a.java", "a.kt", "a.cs", "a.c", "a.py", "a.go",
    ] {
        if let Some(highlighter) = Highlighter::for_path(path, String::from("42")) {
            drop(black_box(highlighter.spans(1, 0, 0)));
        }
    }
}
