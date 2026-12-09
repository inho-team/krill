use krill_protocol::text::LineIndex;
use tree_sitter::Point;

pub(super) fn point_of(lines: &LineIndex, text: &str, offset: usize) -> Point {
    let line = lines.position(text, offset).line;
    let start = lines.line_span(text, line).map_or(0, |range| range.start);
    Point::new(line as usize, offset.saturating_sub(start))
}

pub(crate) fn normalize_cr(source: String) -> String {
    if !source.as_bytes().contains(&b'\r') {
        return source;
    }
    // Tree-sitter counts only LF as a row break. Replacing bare CR preserves byte offsets.
    let mut bytes = source.into_bytes();
    let mut iter = bytes.iter_mut().peekable();
    while let Some(byte) = iter.next() {
        if *byte == b'\r' && iter.peek().is_none_or(|next| **next != b'\n') {
            *byte = b'\n';
        }
    }
    String::from_utf8(bytes).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use krill_protocol::text::{LineIndex, Position, position_of};
    use tree_sitter::Point;

    use super::{normalize_cr, point_of};

    #[test]
    fn lines_agree_with_protocol_positions() {
        let original = "한\r\n😀\nfoo\r끝\r\n\r!";
        let lines = LineIndex::new(original);
        let normalized = normalize_cr(original.into());
        assert_eq!(
            lines.line_count(),
            position_of(original, original.len()).line + 1
        );
        assert_eq!(LineIndex::new(&normalized), lines);
        for line in 0..lines.line_count() {
            let start = lines.line_span(original, line).unwrap().start;
            assert_eq!(
                position_of(original, start),
                Position { line, character: 0 }
            );
            assert_eq!(
                point_of(&lines, &normalized, start),
                Point::new(line as usize, 0)
            );
        }
    }
}
