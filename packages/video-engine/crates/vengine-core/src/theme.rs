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

/// `[book]`: 책 전환(`page`·`book`)과 종이 판(board `paper`)의 재료. 상대 경로는 테마 폴더 기준.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct ThemeBook {
    /// 종이 질감 PNG(책장 뒷면·빈 면·board `paper` 바탕)
    pub paper: Option<PathBuf>,
    /// 책상 질감 PNG(책 바꾸기 배경)
    pub desk: Option<PathBuf>,
    /// 가죽 결 PNG(회색, 128이 중간. 표지색은 부마다 엔진이 입힌다)
    pub leather: Option<PathBuf>,
    /// 책장 넘김 소리 WAV들(전환마다 차례로 돌려 쓴다)
    pub page_sounds: Vec<PathBuf>,
    /// 책 바꾸기 소리 WAV(덮기·밀기·놓기·열기를 `book::BOOK_DUR`에 맞춰 한 파일로)
    pub book_sound: Option<PathBuf>,
    /// 효과음 크기(dB)
    pub sound_gain_db: f32,
    /// 장면에 `transition`이 없을 때 쓰는 전환(예: `"page"`). 첫 장면은 빼고 적용한다.
    pub default_transition: Option<String>,
}

/// `[caption]`: 자막 색 선택 키.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct ThemeCaption {
    /// 질문 문장(`question`)의 자막색. 없으면 강조색(`y` = color.accent).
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
    /// 시그니처 움직임. `"dot"`(기본: 점 이동 → 로고), `"rise"`(강조색 상승 선이 그려진 뒤 로고),
    /// `"paper"`(종이 바탕에서 양쪽 책장이 열리고 큰 로고가 자리 잡는다).
    pub style: Option<String>,
    /// 로고 아래 작은 글자(예: 채널 이름). 없으면 그리지 않는다.
    pub tagline: Option<String>,
    /// 시그니처 바탕색. 없으면 `color.bg`. 로고 그림의 바탕(종이색 등)과 맞출 때 쓴다.
    #[serde(deserialize_with = "opt_hex")]
    pub bg: Option<[u8; 4]>,
    /// 태그라인 글자색. 없으면 `color.ink`(style `paper`는 `color.bg`).
    #[serde(deserialize_with = "opt_hex")]
    pub ink: Option<[u8; 4]>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct ThemeTts {
    /// 채널에서 확정한 발음만 실제 합성 문안에도 적용한다.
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
    parse_hex(&s).ok_or_else(|| serde::de::Error::custom(format!("색 값이 #RRGGBB가 아니다: {s}")))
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

/// 테마 파일이 없을 때 쓰는 중립 테마(실행 파일에 내장).
const BUILTIN: &str = include_str!("../themes/default.toml");

/// `<themes_dir>/<channel>.toml`을 읽는다. 폴더를 주지 않았거나 그 파일이 없으면 내장 테마를 쓴다.
/// 경로의 `~/`는 홈 폴더로 바꾼다.
/// `signature.logo`·`signature.sound`의 상대 경로는 `themes_dir` 기준으로 푼다(절대 경로는 그대로).
pub fn load_theme(channel: &str, themes_dir: Option<&Path>) -> Result<Theme> {
    let file = themes_dir
        .map(|dir| dir.join(format!("{channel}.toml")))
        .filter(|path| path.is_file());
    let Some(path) = file else {
        return toml::from_str(BUILTIN).map_err(|e| Error::Theme(format!("내장 테마: {e}")));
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
