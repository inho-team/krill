//! Color tokens of the desktop design, as `0xRRGGBB` values.
//!
//! Screen modules use these names instead of their own color literals, so the whole app
//! follows one palette.

use krill_editor::highlight::kind::Kind;
use krill_protocol::api::AgentState;

/// App and terminal background.
pub const BG: u32 = 0x000e_0f12;
/// Sidebar, tab row and side panel background.
pub const PANEL: u32 = 0x0012_1419;
/// Raised surfaces such as cards and input fields.
pub const SURFACE: u32 = 0x0015_171c;
/// Background under the pointer.
pub const HOVER: u32 = 0x001c_1f26;
/// Background of the selected row.
pub const ACTIVE: u32 = 0x001f_2330;
/// Menus and popovers.
pub const MENU: u32 = 0x001a_1d23;
/// Default divider and border.
pub const LINE: u32 = 0x0023_262d;
/// Border of buttons and fields.
pub const LINE2: u32 = 0x002a_2e36;
/// Border of hovered buttons and fields.
pub const LINE3: u32 = 0x002e_323b;
/// Strong border, such as a dragged divider.
pub const LINE4: u32 = 0x003a_3f49;
/// Primary text.
pub const TEXT: u32 = 0x00e6_e8ec;
/// Secondary text.
pub const TEXT2: u32 = 0x00d4_d7dd;
/// Body text in lists.
pub const TEXT3: u32 = 0x00c9_cdd4;
/// Dim body text.
pub const TEXT4: u32 = 0x00a9_afba;
/// Labels and inactive titles.
pub const MUTED: u32 = 0x008a_909c;
/// Hints and counts.
pub const MUTED2: u32 = 0x006b_717c;
/// Faint marks such as tree guides.
pub const MUTED3: u32 = 0x005e_636d;
/// Success and running.
pub const GREEN: u32 = 0x007f_d1a0;
/// Information and links.
pub const BLUE: u32 = 0x008f_b4ff;
/// Secondary accent.
pub const PURPLE: u32 = 0x00c9_a2f2;
/// Main accent: selected tab line, primary buttons, work in progress.
pub const AMBER: u32 = 0x00e8_c468;
/// Border of the pane with keyboard focus.
pub const AMBER_LINE: u32 = 0x004a_3a22;
/// Background of selected text in fields.
pub const SELECTION: u32 = 0x0035_4a6b;
/// Git references.
pub const REF: u32 = 0x00f0_8c7e;
/// Text that needs the user.
pub const RED_TEXT: u32 = 0x00f5_9a92;
/// Background of a notice that needs the user.
pub const RED_BG: u32 = 0x002a_1a1a;
/// Badge background for blue labels.
pub const TAG_BLUE: u32 = 0x001e_2638;
/// Badge background for green labels.
pub const TAG_GREEN: u32 = 0x0022_302a;
/// Badge background for amber labels.
pub const TAG_AMBER: u32 = 0x002d_2418;
/// Badge background for gray labels.
pub const TAG_GRAY: u32 = 0x002a_2a2a;
/// Color of the Claude engine mark.
pub const ENGINE_CLAUDE: u32 = 0x00e3_9a6b;

/// Text of file lines without a syntax color.
pub const CODE: u32 = TEXT3;
/// Line numbers beside file lines.
pub const GUTTER: u32 = MUTED3;

/// Returns the color of a syntax category in the file viewer.
#[must_use]
pub const fn syntax(kind: Kind) -> u32 {
    match kind {
        Kind::Keyword => PURPLE,
        Kind::String => GREEN,
        Kind::Comment => MUTED2,
        Kind::Type | Kind::Attribute => AMBER,
        Kind::Function => BLUE,
        Kind::Number | Kind::Constant => REF,
        Kind::Variable => CODE,
        Kind::Property => TEXT2,
        Kind::Operator => TEXT4,
        Kind::Punctuation => MUTED,
    }
}

/// Avatar backgrounds, picked per agent; the initial is drawn in [`TEXT`].
pub const AVATARS: [u32; 6] = [
    0x00d9_7550,
    0x0050_82e0,
    0x0038_9a62,
    0x0090_62d0,
    0x00c8_5078,
    0x005e_6878,
];

/// A text color on a tinted background, used for status badges.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Badge {
    /// Text and dot color.
    pub text: u32,
    /// Background color.
    pub background: u32,
}

/// Returns the badge colors of an agent `state`; `None` is a plain shell.
#[must_use]
pub const fn agent_badge(state: Option<AgentState>) -> Badge {
    match state {
        Some(AgentState::Working) => Badge {
            text: AMBER,
            background: TAG_AMBER,
        },
        Some(AgentState::Blocked) => Badge {
            text: RED_TEXT,
            background: RED_BG,
        },
        Some(AgentState::Done) => Badge {
            text: BLUE,
            background: TAG_BLUE,
        },
        Some(AgentState::Idle) => Badge {
            text: MUTED,
            background: TAG_GRAY,
        },
        None => Badge {
            text: GREEN,
            background: TAG_GREEN,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_match_the_design() {
        let hex = |text: &str| u32::from_str_radix(text, 16).unwrap();
        assert_eq!(BG, hex("0E0F12"));
        assert_eq!(PANEL, hex("121419"));
        assert_eq!(ACTIVE, hex("1F2330"));
        assert_eq!(LINE, hex("23262D"));
        assert_eq!(TEXT, hex("E6E8EC"));
        assert_eq!(MUTED, hex("8A909C"));
        assert_eq!(AMBER, hex("E8C468"));
        assert_eq!(RED_TEXT, hex("F59A92"));
    }

    #[test]
    fn comments_recede_and_keywords_stand_out() {
        assert_eq!(syntax(Kind::Comment), MUTED2);
        assert_ne!(syntax(Kind::Keyword), CODE);
        assert_ne!(syntax(Kind::String), syntax(Kind::Keyword));
    }

    #[test]
    fn blocked_agents_use_the_attention_colors() {
        let badge = agent_badge(Some(AgentState::Blocked));
        assert_eq!(badge.text, RED_TEXT);
        assert_eq!(badge.background, RED_BG);
        assert_ne!(agent_badge(Some(AgentState::Working)), badge);
    }
}
