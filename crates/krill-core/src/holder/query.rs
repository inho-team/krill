// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/holder.rs, Apache-2.0.

#[derive(Default)]
pub(super) enum Queries {
    #[default]
    Ground,
    Escape,
    Csi,
    Cursor,
    Attributes,
}

impl Queries {
    pub(super) fn feed(&mut self, bytes: &[u8]) -> Vec<u8> {
        let mut replies = Vec::new();
        for &byte in bytes {
            *self = match (&*self, byte) {
                (_, 0x1b) => Self::Escape,
                (Self::Escape, b'[') => Self::Csi,
                (Self::Csi, b'6') => Self::Cursor,
                (Self::Csi, b'0') => Self::Attributes,
                (Self::Cursor, b'n') => {
                    replies.extend_from_slice(b"\x1b[1;1R");
                    Self::Ground
                }
                (Self::Csi | Self::Attributes, b'c') => {
                    replies.extend_from_slice(b"\x1b[?62c");
                    Self::Ground
                }
                _ => Self::Ground,
            };
        }
        replies
    }
}
