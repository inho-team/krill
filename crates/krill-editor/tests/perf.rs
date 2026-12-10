//! Release-mode measurements of viewport editing and memory.

use std::fmt::Write;
use std::hint::black_box;
use std::time::{Duration, Instant};

use krill_editor::EditorError;
use krill_editor::highlight::Highlighter;
use krill_editor::highlight::kind::Kind;
use krill_editor::text::{Change, Position, Range};

fn rust_fixture(lines: usize) -> String {
    let mut text = String::new();
    for i in 0..lines / 20 {
        let formatted = writeln!(
            text,
            "/// 항목 {i} 설명. The fixture groups documented functions, expressions and tests.\n\
             pub fn item_{i}(x: u32) -> u32 {{\n\
             \x20   let label = \"문자열 {i} in a representative Rust document\";\n\
             \x20   let value = match x {{\n\
             \x20       0 => 1, // Initial value for an empty accumulator.\n\
             \x20       1..=9 => 3, // Small inputs use a constant baseline.\n\
             \x20       _ => x.wrapping_mul(2).wrapping_add(7),\n\
             \x20   }};\n\
             \x20   let mut total = value;\n\
             \x20   for n in 0..3 {{\n\
             \x20       total = total.wrapping_add(n);\n\
             \x20   }}\n\
             \x20   if label.is_empty() {{ return x; }}\n\
             \x20   total\n\
             }}\n\
             #[cfg(test)]\n\
             mod tests_{i} {{\n\
             \x20   #[test]\n\
             \x20   fn t() {{ assert_eq!(super::item_{i}(0), 4, \"verified fixture item {i}\"); }}\n\
             }}"
        );
        assert!(formatted.is_ok());
    }
    assert_eq!(text.lines().count(), lines);
    assert!(
        (300_000..=400_000).contains(&text.len()),
        "fixture bytes: {}",
        text.len()
    );
    text
}

fn change(line: u32, start: u32, end: u32, text: &str) -> Change {
    Change {
        range: Some(Range {
            start: Position {
                line,
                character: start,
            },
            end: Position {
                line,
                character: end,
            },
        }),
        text: text.into(),
    }
}

fn edit_samples(include_spans: bool) -> Result<(Duration, Vec<Duration>), EditorError> {
    let fixture = rust_fixture(10_000);
    let start = Instant::now();
    let highlighter = Highlighter::new("rust", fixture)?;
    drop(black_box(highlighter.spans(1, 0, 59)));
    let initial = start.elapsed();

    let samples = (1..=200_u32)
        .map(|version| {
            let edit = change(5_000, 32, 32, "x");
            let start = Instant::now();
            highlighter.edit(&[edit], i64::from(version));
            if include_spans {
                drop(black_box(highlighter.spans(
                    u64::from(version) + 1,
                    4_970,
                    5_029,
                )));
            }
            start.elapsed()
        })
        .collect();

    Ok((initial, samples))
}

fn percentile(samples: &[Duration], percent: usize) -> Option<Duration> {
    let mut sorted = samples.to_vec();
    sorted.sort_unstable();
    let index = (sorted.len() * percent).div_ceil(100).checked_sub(1)?;
    sorted.get(index).copied()
}

#[test]
#[ignore = "release-only measurement"]
fn edit_then_visible_spans_fits_frame_budget() {
    let (initial, samples) = edit_samples(true).unwrap();
    let p95 = percentile(&samples, 95).unwrap();
    println!("new + first viewport: {initial:?}");
    println!(
        "edit + viewport: p50={:?}, p95={p95:?}, max={:?}",
        percentile(&samples, 50).unwrap(),
        samples.iter().max().unwrap()
    );
    assert!(p95 <= Duration::from_micros(8_330));
}

#[test]
#[ignore = "release-only measurement"]
fn edit_call_returns_immediately() {
    let (_, samples) = edit_samples(false).unwrap();
    let p95 = percentile(&samples, 95).unwrap();
    println!("synchronous edit: p95={p95:?}");
    assert!(p95 <= Duration::from_micros(500));
}

#[test]
#[ignore = "release-only measurement"]
fn unterminated_comment_at_top_recovers() {
    let highlighter = Highlighter::new("rust", rust_fixture(10_000)).unwrap();
    let original = highlighter.spans(1, 4_970, 5_029);
    let start = Instant::now();
    highlighter.edit(&[change(0, 0, 0, "/*")], 1);
    let commented = highlighter.spans(2, 4_970, 5_029);
    let elapsed = start.elapsed();
    println!("top-level block comment edit + viewport: {elapsed:?}");
    assert!(elapsed <= Duration::from_millis(100));
    let mut spans = commented
        .lines
        .iter()
        .flat_map(|line| &line.spans)
        .peekable();
    assert!(spans.peek().is_some());
    assert!(spans.all(|span| span.kind == Kind::Comment));
    highlighter.edit(&[change(0, 0, 2, "")], 2);
    assert_eq!(highlighter.spans(3, 4_970, 5_029).lines, original.lines);
}

#[cfg(unix)]
#[test]
#[ignore = "release-only measurement"]
fn highlighter_memory_for_10k_lines() {
    use std::process::{self, Command};

    fn rss_kib() -> u64 {
        let output = Command::new("ps")
            .args(["-o", "rss=", "-p", &process::id().to_string()])
            .output()
            .unwrap();
        assert!(output.status.success());
        String::from_utf8(output.stdout)
            .unwrap()
            .trim()
            .parse()
            .unwrap()
    }

    let fixture = rust_fixture(10_000);
    let before = rss_kib();
    let highlighter = Highlighter::new("rust", fixture).unwrap();
    drop(black_box(highlighter.spans(1, 0, 59)));
    let parsed = rss_kib();
    let increase = parsed.saturating_sub(before);
    highlighter.dispose();
    let disposed = rss_kib();
    println!("RSS KiB: before={before}, parsed={parsed}, increase={increase}, disposed={disposed}");
    assert!(increase <= 24 * 1_024);
}
