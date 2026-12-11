//! Read-time terminal replay with no state retained between calls.

use std::num::NonZeroU16;

const MAX_REPLAY_CELLS: usize = 1 << 20;

/// The latest rows visible in a VT replay.
pub struct Rendered {
    /// Text in display order, with right padding removed.
    pub lines: Vec<String>,
    /// Whether the requested row limit omitted rendered rows.
    pub limited: bool,
}

/// Replays the retained terminal bytes at the current geometry.
///
/// Returns `None` if the geometry and requested history exceed the replay cell budget.
pub fn replay(bytes: &[u8], rows: u16, cols: u16, limit: usize) -> Option<Rendered> {
    let rows = NonZeroU16::new(rows).unwrap_or(vt100::Parser::DEFAULT_ROWS);
    let cols = NonZeroU16::new(cols).unwrap_or(vt100::Parser::DEFAULT_COLS);
    let height = usize::from(rows.get());
    // One extra history row lets us distinguish a full result from a truncated one.
    let history = limit.saturating_add(1);
    let cells = (height * 2)
        .saturating_add(history)
        .saturating_mul(usize::from(cols.get()));
    if cells > MAX_REPLAY_CELLS {
        return None;
    }

    let mut parser = vt100::Parser::new(rows, cols, history);
    parser.process(committed_output(bytes));
    let screen = parser.screen_mut();
    let mut lines = Vec::new();
    let mut remaining = if screen.alternate_screen() {
        0
    } else {
        screen.scrollback_len()
    };
    while remaining != 0 {
        screen.set_scrollback(remaining);
        let count = remaining.min(height);
        lines.extend(screen.rows(0, cols.get()).take(count).map(trim_row));
        remaining -= count;
    }

    screen.set_scrollback(0);
    let history_len = lines.len();
    lines.extend(screen.rows(0, cols.get()).map(trim_row));
    // Preserve history and interior blank rows while dropping unused viewport rows.
    while lines.len() > history_len && lines.last().is_some_and(String::is_empty) {
        drop(lines.pop());
    }
    let omitted = lines.len().saturating_sub(limit);
    drop(lines.drain(..omitted));
    Some(Rendered {
        lines,
        limited: omitted != 0,
    })
}

fn trim_row(mut row: String) -> String {
    row.truncate(row.trim_end_matches(' ').len());
    row
}

// vt100 handles the drawing commands inside a synchronized update. Find the last
// committed prefix first so an update still in progress never leaks a partial frame.
fn committed_output(bytes: &[u8]) -> &[u8] {
    let mut parser = vte::Parser::new();
    let mut sync = SyncMarker::default();
    let mut rest = bytes;
    let mut begin = None;
    while !rest.is_empty() {
        let consumed = parser.advance_until_terminated(&mut sync, rest);
        rest = rest.get(consumed..).unwrap_or_default();
        match sync.0.take() {
            Some(true) => {
                let end = bytes.len() - rest.len();
                let _start = begin.get_or_insert_with(|| sequence_start(bytes, end));
            }
            Some(false) => begin = None,
            None => break,
        }
    }
    bytes
        .get(..begin.unwrap_or(bytes.len()))
        .unwrap_or_default()
}

fn sequence_start(bytes: &[u8], end: usize) -> usize {
    bytes
        .get(..end)
        .and_then(|prefix| prefix.iter().rposition(|&byte| matches!(byte, 0x1b | 0x9b)))
        .unwrap_or(end)
}

#[derive(Default)]
struct SyncMarker(Option<bool>);

impl vte::Perform for SyncMarker {
    fn csi_dispatch(
        &mut self,
        params: &vte::Params,
        intermediates: &[u8],
        ignore: bool,
        action: char,
    ) {
        if !ignore && intermediates == b"?" && params.iter().any(|param| param == [2026]) {
            self.0 = match action {
                'h' => Some(true),
                'l' => Some(false),
                _ => None,
            };
        }
    }

    fn terminated(&self) -> bool {
        self.0.is_some()
    }
}

#[cfg(test)]
mod tests;
