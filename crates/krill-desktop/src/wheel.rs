//! Routes mouse wheel input to scrollback, mouse reports, or arrow keys.

/// Largest zero-based coordinate the default encoding can carry (byte = 32 + c + 1 <= 255).
const MAX_DEFAULT_COORD: u16 = 222;
/// Upper bound on lines handled per event, so a bogus delta cannot allocate unboundedly.
const MAX_LINES: f32 = 1000.0;
/// Upper bound on reports or arrows built by one [`route`] call.
const MAX_REPORTS: usize = 1000;

/// Accumulates fractional wheel deltas into whole lines.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct WheelState {
    remainder: f32,
}

impl WheelState {
    /// Adds `delta_lines` (positive is up) and returns the whole lines now due.
    ///
    /// The fractional part is kept for the next call. Pixel deltas must be
    /// divided by the line height by the caller.
    pub fn lines(&mut self, delta_lines: f32) -> i32 {
        if !delta_lines.is_finite() {
            return 0;
        }
        let total = (self.remainder + delta_lines).clamp(-MAX_LINES, MAX_LINES);
        let whole = total.trunc();
        self.remainder = total - whole;
        #[expect(
            clippy::cast_possible_truncation,
            reason = "value is truncated and clamped to +-MAX_LINES above"
        )]
        let whole = whole as i32;
        whole
    }
}

/// Terminal state and pointer cell the wheel event is routed with.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WheelContext {
    /// Mouse reporting mode the program requested.
    pub mode: vt100::MouseProtocolMode,
    /// Coordinate encoding the program requested.
    pub encoding: vt100::MouseProtocolEncoding,
    /// Whether the alternate screen is active.
    pub alternate: bool,
    /// Whether application cursor keys mode is on.
    pub app_cursor: bool,
    /// Zero-based pointer row.
    pub row: u16,
    /// Zero-based pointer column.
    pub col: u16,
}

/// What to do with a wheel event.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WheelOutcome {
    /// Move the scrollback view by this many lines (positive is up).
    Scroll(i32),
    /// Send these bytes to the program.
    Send(Vec<u8>),
}

/// Decides where `lines` of wheel movement (positive is up) should go.
///
/// A program with mouse reporting gets one report per line. Otherwise the
/// alternate screen gets arrow keys, and the normal screen scrolls history.
/// The UTF-8 encoding is sent like the default one, with coordinates clamped.
#[must_use]
pub fn route(lines: i32, cx: &WheelContext) -> WheelOutcome {
    if lines == 0 {
        return WheelOutcome::Scroll(0);
    }
    let up = lines > 0;
    let count = (lines.unsigned_abs() as usize).min(MAX_REPORTS);
    if cx.mode != vt100::MouseProtocolMode::None {
        let report = mouse_report(up, *cx);
        return WheelOutcome::Send(report.repeat(count));
    }
    if cx.alternate {
        let arrow: &[u8] = match (up, cx.app_cursor) {
            (true, true) => b"\x1bOA",
            (false, true) => b"\x1bOB",
            (true, false) => b"\x1b[A",
            (false, false) => b"\x1b[B",
        };
        return WheelOutcome::Send(arrow.repeat(count));
    }
    WheelOutcome::Scroll(lines)
}

/// Builds one wheel report for the pointer cell in `cx`.
fn mouse_report(up: bool, cx: WheelContext) -> Vec<u8> {
    let button: u8 = if up { 64 } else { 65 };
    if cx.encoding == vt100::MouseProtocolEncoding::Sgr {
        return format!(
            "\x1b[<{button};{};{}M",
            u32::from(cx.col) + 1,
            u32::from(cx.row) + 1
        )
        .into_bytes();
    }
    // Both coordinates are clamped to 222, so 32 + c + 1 always fits in a byte.
    let coord = |c: u16| u8::try_from(c.min(MAX_DEFAULT_COORD) + 33).unwrap_or(u8::MAX);
    vec![0x1b, b'[', b'M', 32 + button, coord(cx.col), coord(cx.row)]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cx(mode: vt100::MouseProtocolMode, encoding: vt100::MouseProtocolEncoding) -> WheelContext {
        WheelContext {
            mode,
            encoding,
            alternate: false,
            app_cursor: false,
            row: 4,
            col: 9,
        }
    }

    fn plain() -> WheelContext {
        cx(
            vt100::MouseProtocolMode::None,
            vt100::MouseProtocolEncoding::Default,
        )
    }

    #[test]
    fn wheel_scrolls_history_on_normal_screen() {
        assert_eq!(route(3, &plain()), WheelOutcome::Scroll(3));
    }

    #[test]
    fn zero_lines_scroll_nothing_even_in_mouse_mode() {
        let c = cx(
            vt100::MouseProtocolMode::AnyMotion,
            vt100::MouseProtocolEncoding::Sgr,
        );
        assert_eq!(route(0, &c), WheelOutcome::Scroll(0));
    }

    #[test]
    fn wheel_goes_to_program_in_mouse_mode() {
        let c = cx(
            vt100::MouseProtocolMode::ButtonMotion,
            vt100::MouseProtocolEncoding::Sgr,
        );
        assert_eq!(route(1, &c), WheelOutcome::Send(b"\x1b[<64;10;5M".to_vec()));
    }

    #[test]
    fn mouse_mode_sends_one_report_per_line_and_down_is_65() {
        let c = cx(
            vt100::MouseProtocolMode::Press,
            vt100::MouseProtocolEncoding::Sgr,
        );
        assert_eq!(
            route(-2, &c),
            WheelOutcome::Send(b"\x1b[<65;10;5M\x1b[<65;10;5M".to_vec())
        );
    }

    #[test]
    fn mouse_mode_wins_over_alternate_screen() {
        let mut c = cx(
            vt100::MouseProtocolMode::Press,
            vt100::MouseProtocolEncoding::Sgr,
        );
        c.alternate = true;
        assert_eq!(route(1, &c), WheelOutcome::Send(b"\x1b[<64;10;5M".to_vec()));
    }

    #[test]
    fn default_encoding_reports_bytes() {
        let c = cx(
            vt100::MouseProtocolMode::Press,
            vt100::MouseProtocolEncoding::Default,
        );
        assert_eq!(
            route(1, &c),
            WheelOutcome::Send(vec![0x1b, b'[', b'M', 32 + 64, 32 + 10, 32 + 5])
        );
    }

    #[test]
    fn default_encoding_clamps_coordinates() {
        let mut c = cx(
            vt100::MouseProtocolMode::Press,
            vt100::MouseProtocolEncoding::Default,
        );
        c.col = 500;
        c.row = 600;
        let WheelOutcome::Send(bytes) = route(1, &c) else {
            panic!("expected a report");
        };
        assert_eq!(bytes.len(), 6);
        assert_eq!(bytes.get(4), Some(&255));
        assert_eq!(bytes.get(5), Some(&255));
    }

    #[test]
    fn utf8_encoding_uses_default_bytes() {
        let a = cx(
            vt100::MouseProtocolMode::Press,
            vt100::MouseProtocolEncoding::Utf8,
        );
        let b = cx(
            vt100::MouseProtocolMode::Press,
            vt100::MouseProtocolEncoding::Default,
        );
        assert_eq!(route(1, &a), route(1, &b));
    }

    #[test]
    fn wheel_sends_arrows_on_alternate_screen() {
        let mut c = plain();
        c.alternate = true;
        c.app_cursor = true;
        assert_eq!(route(-2, &c), WheelOutcome::Send(b"\x1bOB\x1bOB".to_vec()));
    }

    #[test]
    fn alternate_screen_up_arrow_without_app_cursor() {
        let mut c = plain();
        c.alternate = true;
        assert_eq!(route(2, &c), WheelOutcome::Send(b"\x1b[A\x1b[A".to_vec()));
    }

    #[test]
    fn fractional_deltas_accumulate() {
        let mut w = WheelState::default();
        assert_eq!(w.lines(0.4), 0);
        assert_eq!(w.lines(0.4), 0);
        assert_eq!(w.lines(0.4), 1);
    }

    #[test]
    fn negative_fractional_deltas_accumulate() {
        let mut w = WheelState::default();
        assert_eq!(w.lines(-0.6), 0);
        assert_eq!(w.lines(-0.6), -1);
        assert_eq!(w.lines(-0.6), 0);
        assert_eq!(w.lines(-0.6), -1);
    }
}
