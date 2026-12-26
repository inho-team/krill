use std::path::{Path, PathBuf};

use serde::{Deserialize, Deserializer};

use crate::draw::parse_hex;
use crate::{Error, Result};

#[derive(Debug, Clone, Deserialize)]
#[serde(default)]
pub struct Theme {
    pub name: String,
    pub color: ThemeColors,
    pub font: ThemeFonts,
    pub signature: ThemeSignature,
    pub tts: ThemeTts,
    pub caption: ThemeCaption,
    pub book: ThemeBook,
}

/// `[book]`: materials for book transitions (`page`, `book`) and the paper board (board `paper`). Relative paths start from the theme folder.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct ThemeBook {
    /// Paper texture PNG (page backs, blank pages, the board `paper` background)
    pub paper: Option<PathBuf>,
    /// Desk texture PNG (background of a book swap)
    pub desk: Option<PathBuf>,
    /// Leather grain PNG (gray, 128 is the middle; the engine applies the cover color per part)
    pub leather: Option<PathBuf>,
    /// Page turn sound WAVs (used in rotation, one per transition)
    pub page_sounds: Vec<PathBuf>,
    /// Book swap sound WAV (closing, sliding, placing and opening in one file timed to `book::BOOK_DUR`)
    pub book_sound: Option<PathBuf>,
    /// Sound effect volume (dB)
    pub sound_gain_db: f32,
    /// Transition for scenes without `transition` (e.g. `"page"`). Not applied to the first scene.
    pub default_transition: Option<String>,
}

/// `[caption]`: optional subtitle color keys.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct ThemeCaption {
    /// Subtitle color of question sentences (`question`). Defaults to the accent color (`y` = color.accent).
    #[serde(deserialize_with = "opt_hex")]
    pub question: Option<[u8; 4]>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default)]
pub struct ThemeColors {
    #[serde(deserialize_with = "hex")]
    pub bg: [u8; 4],
    #[serde(deserialize_with = "hex")]
    pub ink: [u8; 4],
    #[serde(deserialize_with = "hex")]
    pub accent: [u8; 4],
    #[serde(deserialize_with = "hex")]
    pub highlight: [u8; 4],
    #[serde(deserialize_with = "hex")]
    pub muted: [u8; 4],
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default)]
pub struct ThemeFonts {
    pub medium: PathBuf,
    pub bold: PathBuf,
    pub extrabold: PathBuf,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct ThemeSignature {
    pub logo: Option<PathBuf>,
    pub sound: Option<PathBuf>,
    /// Signature animation. `"dot"` (default: a dot moves → logo), `"rise"` (logo after an accent-colored rising line is drawn),
    /// `"paper"` (on a paper background, pages open on both sides and a large logo settles in).
    pub style: Option<String>,
    /// Small text under the logo (e.g. the channel name). Not drawn when absent.
    pub tagline: Option<String>,
    /// Signature background color. Defaults to `color.bg`. Used to match the background of the logo image (paper color and so on).
    #[serde(deserialize_with = "opt_hex")]
    pub bg: Option<[u8; 4]>,
    /// Tagline text color. Defaults to `color.ink` (`color.bg` for style `paper`).
    #[serde(deserialize_with = "opt_hex")]
    pub ink: Option<[u8; 4]>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct ThemeTts {
    /// Only pronunciations confirmed by the channel are also applied to the actual synthesis text.
    pub approved_readings: std::collections::BTreeMap<String, String>,
    pub candidate_style: String,
    pub voice: String,
    pub model: String,
    pub style: String,
}

impl Default for Theme {
    fn default() -> Self {
        Theme {
            name: "default".into(),
            color: ThemeColors::default(),
            font: ThemeFonts::default(),
            signature: ThemeSignature::default(),
            tts: ThemeTts::default(),
            caption: ThemeCaption::default(),
            book: ThemeBook::default(),
        }
    }
}

impl Default for ThemeColors {
    fn default() -> Self {
        ThemeColors {
            bg: [0x0C, 0x12, 0x1B, 255],
            ink: [255, 255, 255, 255],
            accent: [0xFF, 0xD2, 0x3F, 255],
            highlight: [0xB0, 0x28, 0x30, 255],
            muted: [0x96, 0xA2, 0xB2, 255],
        }
    }
}

impl Default for ThemeFonts {
    fn default() -> Self {
        let home = std::env::var("HOME").unwrap_or_default();
        let f = |n: &str| {
            PathBuf::from(&home)
                .join("Library/Fonts")
                .join(format!("Pretendard-{n}.otf"))
        };
        ThemeFonts {
            medium: f("Medium"),
            bold: f("Bold"),
            extrabold: f("ExtraBold"),
        }
    }
}

fn hex<'de, D: Deserializer<'de>>(d: D) -> std::result::Result<[u8; 4], D::Error> {
    let s = String::deserialize(d)?;
    parse_hex(&s).ok_or_else(|| serde::de::Error::custom(format!("color is not #RRGGBB: {s}")))
}

fn opt_hex<'de, D: Deserializer<'de>>(d: D) -> std::result::Result<Option<[u8; 4]>, D::Error> {
    hex(d).map(Some)
}

fn expand(p: &Path) -> PathBuf {
    match p.strip_prefix("~") {
        Ok(rest) => PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(rest),
        Err(_) => p.to_path_buf(),
    }
}

/// Neutral theme used when there is no theme file (built into the executable).
const BUILTIN: &str = include_str!("../themes/default.toml");

/// Reads `<themes_dir>/<channel>.toml`. Uses the built-in theme when no folder is given or the file does not exist.
/// `~/` in paths becomes the home folder.
/// Relative paths in `signature.logo` and `signature.sound` are resolved from `themes_dir` (absolute paths stay as they are).
pub fn load_theme(channel: &str, themes_dir: Option<&Path>) -> Result<Theme> {
    let file = themes_dir
        .map(|dir| dir.join(format!("{channel}.toml")))
        .filter(|path| path.is_file());
    let Some(path) = file else {
        return toml::from_str(BUILTIN).map_err(|e| Error::Theme(format!("built-in theme: {e}")));
    };
    let themes_dir = path.parent().unwrap_or(Path::new("."));
    let text = std::fs::read_to_string(&path)
        .map_err(|e| Error::Theme(format!("{}: {e}", path.display())))?;
    let mut t: Theme =
        toml::from_str(&text).map_err(|e| Error::Theme(format!("{}: {e}", path.display())))?;
    t.font.medium = expand(&t.font.medium);
    t.font.bold = expand(&t.font.bold);
    t.font.extrabold = expand(&t.font.extrabold);
    let asset = |p: &Path| themes_dir.join(expand(p));
    t.signature.logo = t.signature.logo.as_deref().map(asset);
    t.signature.sound = t.signature.sound.as_deref().map(asset);
    t.book.paper = t.book.paper.as_deref().map(asset);
    t.book.desk = t.book.desk.as_deref().map(asset);
    t.book.leather = t.book.leather.as_deref().map(asset);
    t.book.book_sound = t.book.book_sound.as_deref().map(asset);
    t.book.page_sounds = t.book.page_sounds.iter().map(|p| asset(p)).collect();
    Ok(t)
}
