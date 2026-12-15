//! Caret blinking that stops once typing pauses, so an idle editor draws no frames.

use std::time::{Duration, Instant};

/// Time between caret blinks.
pub(crate) const INTERVAL: Duration = Duration::from_millis(500);
/// Blinking stops, with the caret shown, after this long without input.
const IDLE: Duration = Duration::from_secs(5);

/// What a blink tick asks of the view.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Tick {
    /// The caret flipped; draw again and keep ticking.
    Redraw,
    /// Stop ticking; draw once more only when `redraw` is set.
    Stop { redraw: bool },
}

/// Whether the caret is shown and whether the blink timer runs.
#[derive(Debug)]
pub(crate) struct Blink {
    last_input: Option<Instant>,
    visible: bool,
    running: bool,
}

impl Default for Blink {
    fn default() -> Self {
        Self {
            last_input: None,
            visible: true,
            running: false,
        }
    }
}

impl Blink {
    /// Whether the caret is drawn now.
    pub(crate) fn visible(&self) -> bool {
        self.visible
    }

    /// Shows the caret after input; returns whether the blink timer must be started.
    pub(crate) fn input(&mut self, now: Instant) -> bool {
        self.last_input = Some(now);
        self.visible = true;
        !std::mem::replace(&mut self.running, true)
    }

    /// Advances one blink at `now`; blinking stops when the view lost focus or input paused.
    pub(crate) fn tick(&mut self, now: Instant, focused: bool) -> Tick {
        let idle = self
            .last_input
            .is_none_or(|at| now.saturating_duration_since(at) >= IDLE);
        if !focused || idle {
            self.running = false;
            let redraw = focused && !self.visible;
            self.visible = true;
            return Tick::Stop { redraw };
        }
        self.visible = !self.visible;
        Tick::Redraw
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blinking_stops_visible_five_seconds_after_input() {
        let start = Instant::now();
        let mut blink = Blink::default();
        assert!(blink.visible());
        assert!(blink.input(start));
        // A timer already runs; more input only resets the idle time.
        assert!(!blink.input(start));
        assert_eq!(blink.tick(start + INTERVAL, true), Tick::Redraw);
        assert!(!blink.visible());
        assert!(!blink.input(start + INTERVAL));
        assert!(blink.visible());
        let mut now = start + INTERVAL;
        let mut redraws = 0;
        loop {
            now += INTERVAL;
            match blink.tick(now, true) {
                Tick::Redraw => redraws += 1,
                Tick::Stop { redraw } => {
                    // The last flip left the caret hidden, so one more frame shows it.
                    assert_eq!(redraw, redraws % 2 == 1);
                    break;
                }
            }
        }
        assert_eq!(redraws, 9);
        assert!(blink.visible());
        // The timer stopped, so the next input starts it again.
        assert!(blink.input(now));
    }

    #[test]
    fn losing_focus_stops_blinking_without_a_frame() {
        let start = Instant::now();
        let mut blink = Blink::default();
        assert!(blink.input(start));
        assert_eq!(blink.tick(start + INTERVAL, true), Tick::Redraw);
        assert_eq!(
            blink.tick(start + INTERVAL * 2, false),
            Tick::Stop { redraw: false }
        );
        assert!(blink.visible());
    }
}
