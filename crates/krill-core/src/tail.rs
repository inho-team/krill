// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/holder.rs, Apache-2.0.
// Sequence boundary handling was designed with crates/herdr-core/src/relay.rs as a reference.
//! Bounded terminal output for replay.

use std::collections::VecDeque;

/// Default output history limit in bytes for each terminal.
pub const TAIL_BYTES: usize = 1 << 20;

/// A contiguous range of terminal output at its original stream offset.
#[derive(Debug, Eq, PartialEq)]
pub struct TailSlice {
    /// Absolute offset of the first returned byte, or the stream end for an empty range.
    pub start: u64,
    /// Retained bytes from [`Self::start`] to the current end of the stream.
    pub bytes: Vec<u8>,
    /// Whether the requested offset preceded the retained output.
    pub lost: bool,
}

/// Raw terminal output with bounded retention and absolute byte offsets.
pub struct Tail {
    bytes: VecDeque<u8>,
    capacity: usize,
    start: u64,
    boundary: Sequence,
}

impl Tail {
    /// Creates an empty tail retaining at most `capacity` bytes.
    ///
    /// A zero capacity tracks offsets without retaining any output.
    pub fn new(capacity: usize) -> Self {
        Self {
            bytes: VecDeque::new(),
            capacity,
            start: 0,
            boundary: Sequence::Ground,
        }
    }

    /// Appends raw terminal output and evicts old bytes to satisfy the size limit.
    ///
    /// Eviction advances past partial escape sequences and UTF-8 continuation bytes.
    /// When a partial sequence outlasts the buffer, later appends still wait for its end.
    ///
    /// # Panics
    ///
    /// Panics if retaining the output would require an allocation larger than `isize::MAX` bytes.
    pub fn append(&mut self, bytes: &[u8]) {
        let (discarded, retained) = bytes.split_at(bytes.len().saturating_sub(self.capacity));
        let spare = self.capacity - retained.len();
        let evicted = self.bytes.len().saturating_sub(spare);

        // Parse only bytes leaving the buffer and preserve the parser state at its front.
        for byte in self.bytes.drain(..evicted).chain(discarded.iter().copied()) {
            self.boundary = self.boundary.advance(byte);
        }
        self.start += evicted as u64 + discarded.len() as u64;

        let needed = self.bytes.len() + retained.len();
        let allocated = self.bytes.capacity();
        if needed > allocated {
            let new_capacity = needed.max(allocated.saturating_mul(2)).min(self.capacity);
            self.bytes.reserve_exact(new_capacity - self.bytes.len());
        }
        self.bytes.extend(retained);

        while let Some(&byte) = self.bytes.front() {
            if self.boundary == Sequence::Ground && !(0x80..=0xbf).contains(&byte) {
                break;
            }
            self.boundary = self.boundary.advance(byte);
            self.start += 1;
            let _ = self.bytes.pop_front();
        }
    }

    /// Returns the total number of bytes appended since construction.
    pub fn end_offset(&self) -> u64 {
        self.start + self.bytes.len() as u64
    }

    /// Releases the retained allocation while preserving the stream's end offset.
    pub fn discard(&mut self) {
        self.start = self.end_offset();
        self.bytes = VecDeque::new();
        self.boundary = Sequence::Ground;
    }

    /// Copies retained output starting at `offset`.
    ///
    /// A stale offset resumes at the first clean boundary and sets [`TailSlice::lost`].
    /// A retained offset resumes at the exact byte, even within a sequence, so a
    /// reader can continue its existing stream. A future offset returns an empty
    /// range at the current end.
    pub fn since(&self, offset: u64) -> TailSlice {
        let start = offset.clamp(self.start, self.end_offset());
        let skip = usize::try_from(start - self.start).unwrap_or(self.bytes.len());
        TailSlice {
            start,
            bytes: self.bytes.iter().skip(skip).copied().collect(),
            lost: offset < self.start,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Sequence {
    Ground,
    Escape,
    EscapeIntermediate,
    Csi,
    Osc,
    ControlString,
}

impl Sequence {
    pub(crate) fn advance(self, byte: u8) -> Self {
        match (self, byte) {
            // ESC also starts the string terminator (ESC followed by a backslash).
            (_, 0x1b) => Self::Escape,
            (Self::Escape, b'[') => Self::Csi,
            (Self::Escape, b']') => Self::Osc,
            (Self::Escape, b'P' | b'X' | b'^' | b'_') => Self::ControlString,
            (Self::Escape | Self::EscapeIntermediate, 0x20..=0x2f) => Self::EscapeIntermediate,
            (_, 0x18 | 0x1a)
            | (Self::Csi, 0x40..=0x7e)
            | (Self::Osc, 0x07)
            | (Self::Escape | Self::EscapeIntermediate, 0x30..=0x7e) => Self::Ground,
            _ => self,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{TAIL_BYTES, Tail};

    #[test]
    fn memory_stays_bounded() {
        let mut tail = Tail::new(TAIL_BYTES);
        let oversized = vec![b'x'; 10 << 20];
        tail.append(b"existing output");
        tail.append(&oversized);

        assert_eq!(tail.bytes.len(), TAIL_BYTES);
        assert!(tail.bytes.capacity() <= 2 * TAIL_BYTES);
    }
}
