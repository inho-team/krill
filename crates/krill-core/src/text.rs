//! Plain-text lines and byte cursors derived from terminal output.

use std::collections::VecDeque;

use crate::tail::Sequence;

/// A page of complete lines decoded from a retained output slice.
pub struct Lines {
    /// Visible text without terminal control sequences.
    pub lines: Vec<String>,
    /// Offset within the original byte slice, after the last returned line.
    pub next: usize,
    /// Whether the page limit omitted any complete lines.
    pub limited: bool,
}

/// Reads up to the requested number of complete lines from an offset in retained output.
///
/// Scans preceding bytes to track escape sequences when a cursor lands inside one.
/// A final carriage return awaits one more byte so a split CRLF stays together.
#[must_use]
pub fn read_lines(bytes: &[u8], start: usize, limit: usize) -> Lines {
    collect_lines(bytes, Some(start), limit)
}

/// Reads the most recent complete lines in stream order.
///
/// The next cursor follows the latest complete line even when older lines were skipped.
#[must_use]
pub fn latest_lines(bytes: &[u8], limit: usize) -> Lines {
    collect_lines(bytes, None, limit)
}

fn collect_lines(bytes: &[u8], cursor: Option<usize>, limit: usize) -> Lines {
    let start = cursor.unwrap_or(0).min(bytes.len());
    let mut next = start;
    let mut limited = false;
    let mut lines = VecDeque::new();
    let mut sequence = Sequence::Ground;
    let mut line = Vec::new();
    let mut bytes = bytes.iter().copied().enumerate().peekable();
    while let Some((offset, byte)) = bytes.next() {
        let visible = sequence == Sequence::Ground;
        sequence = sequence.advance(byte);
        if !visible || sequence != Sequence::Ground || offset < start {
            continue;
        }
        if !matches!(byte, b'\r' | b'\n') {
            if visible_byte(byte, line.is_empty()) {
                line.push(byte);
            }
            continue;
        }
        let mut end = offset + 1;
        if byte == b'\r' {
            match bytes.peek() {
                Some(&(lf, b'\n')) => {
                    let _lf = bytes.next();
                    end = lf + 1;
                }
                Some(_) => {}
                None => break,
            }
        }
        if lines.len() == limit {
            limited = true;
            if cursor.is_some() {
                break;
            }
            drop(lines.pop_front());
        }
        if limit != 0 {
            lines.push_back(String::from_utf8_lossy(&line).into_owned());
        }
        next = end;
        line.clear();
    }
    Lines {
        lines: lines.into(),
        next,
        limited,
    }
}

fn visible_byte(byte: u8, at_start: bool) -> bool {
    match byte {
        b'\t' => true,
        0x00..=0x1f | 0x7f => false,
        0x80..=0xbf => !at_start,
        _ => true,
    }
}

#[cfg(test)]
mod tests {
    use super::read_lines;

    #[test]
    fn strips_ansi_color_and_cursor_motion() {
        let bytes = b"\x1b[31mred\x1b[0m\x1b[2D!\r\nnext\rthird\n";
        let result = read_lines(bytes, 0, 120);
        assert_eq!(result.lines, ["red!", "next", "third"]);
        assert_eq!(result.next, bytes.len());
    }

    #[test]
    fn strips_osc_7501_and_dcs() {
        let bytes = b"before\x1b]7501;state=idle\x07\x1bPsecret\nhidden\x1b\\after\n";
        let result = read_lines(bytes, 0, 120);
        assert_eq!(result.lines, ["beforeafter"]);
    }

    #[test]
    fn fragmented_escape_and_unfinished_line_remain_before_cursor() {
        let prefix = b"ready\r\npartial\x1b]7501;state=idle";
        let result = read_lines(prefix, 0, 120);
        assert_eq!(result.lines, ["ready"]);
        assert_eq!(result.next, b"ready\r\n".len());

        let mut bytes = prefix.to_vec();
        bytes.extend_from_slice(b"\x1b\\complete\r\n");
        let result = read_lines(&bytes, result.next, 120);
        assert_eq!(result.lines, ["partialcomplete"]);
        assert_eq!(result.next, bytes.len());
    }

    #[test]
    fn split_utf8_and_crlf_keep_raw_offsets() {
        let mut bytes = "시작\n한".as_bytes().to_vec();
        let split = bytes.len();
        bytes.extend_from_slice("글\r".as_bytes());
        let result = read_lines(&bytes, 0, 120);
        assert_eq!(result.lines, ["시작"]);
        bytes.push(b'\n');
        assert_eq!(read_lines(&bytes, result.next, 120).lines, ["한글"]);
        assert_eq!(read_lines(&bytes, split + 1, 120).lines, [""]);
    }
}
