use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::str::FromStr;

use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::Error;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Episode {
    pub channel: String,
    pub format: Format,
    #[serde(default)]
    pub timing: Timing,
    pub lines: Vec<Line>,
    pub scenes: Vec<Scene>,
    #[serde(default)]
    pub audio: AudioSpec,
    /// Folder of the sentence WAVs. Relative paths start from this JSON's folder (a derived short points at the full video's audio).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audio_dir: Option<PathBuf>,
    /// Base folder for relative asset paths (clips, chart data, BGM, sound effects, map data). A relative path starts from this JSON's folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_dir: Option<PathBuf>,
    /// Overlays that stay across scene boundaries (such as the question band on shorts). Item syntax is the same as a scene's `overlays` (`vengine-overlay`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub overlays: Vec<serde_json::Value>,
    /// Default board (`style`) for this episode's board scenes (including panels cells). A scene's own `style` takes precedence.
    /// Changing the board per episode keeps the look from repeating (qa warns when it matches the channel's previous episode).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub board_style: Option<String>,
    /// Speakers of a conversation (podcast) episode. Keys are the ids that a sentence's `speaker` refers to (`host`, `guest` and so on).
    /// Empty means one person reads the episode. Otherwise every sentence must have a `speaker` from the list.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub speakers: BTreeMap<String, Speaker>,
}

/// One speaker of a conversation episode. Used by the name tag above subtitles and the per-speaker narration copy (`narration prompt --speaker`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Speaker {
    /// Name tag text above the subtitles (e.g. "Host", "Analyst")
    pub name: String,
    /// TTS voice (e.g. Kore). Defaults to the theme's `[tts].voice`
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub voice: Option<String>,
    /// TTS style instruction. Defaults to the theme's `[tts].style`
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    /// Name tag color `#RRGGBB`. Defaults to the theme's accent and secondary colors in speaker order
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

/// Folders resolved from one episode.json. render, qa, shorts, narration (split/prompt/patch) and the mixer all use this.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EpisodePaths {
    /// Folder that holds episode.json (`.` when only a bare name is given)
    pub json_dir: PathBuf,
    /// Folder of the sentence WAVs (`audio_dir`, or `<json folder>/audio`)
    pub audio_dir: PathBuf,
    /// Base folder for relative asset paths (`base_dir`, or `<json folder>`)
    pub base_dir: PathBuf,
}

/// Folder that holds episode.json. `.` when given without a folder, as in `episode.json`.
pub fn episode_dir(episode_json: &Path) -> PathBuf {
    match episode_json.parent() {
        Some(p) if !p.as_os_str().is_empty() => p.to_path_buf(),
        _ => PathBuf::from("."),
    }
}

impl Episode {
    /// Resolves the WAV and asset folders from the episode.json path. The path rules live only here.
    pub fn paths(&self, episode_json: &Path) -> EpisodePaths {
        let json_dir = episode_dir(episode_json);
        EpisodePaths {
            audio_dir: self.resolve_audio_dir(&json_dir),
            base_dir: self.resolve_base_dir(&json_dir),
            json_dir,
        }
    }

    /// Folder of the sentence WAVs. Defaults to `<json folder>/audio`.
    pub fn resolve_audio_dir(&self, json_dir: &Path) -> PathBuf {
        match &self.audio_dir {
            Some(d) => json_dir.join(d),
            None => json_dir.join("audio"),
        }
    }

    /// Base folder for relative asset paths. Defaults to `<json folder>`.
    pub fn resolve_base_dir(&self, json_dir: &Path) -> PathBuf {
        match &self.base_dir {
            Some(d) => json_dir.join(d),
            None => json_dir.to_path_buf(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Format {
    pub aspect: Aspect,
    pub fps: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Aspect {
    #[serde(rename = "16:9")]
    Wide,
    #[serde(rename = "9:16")]
    Tall,
}

impl Aspect {
    /// Returns the pixel size for the screen format.
    pub fn size(&self) -> (u32, u32) {
        match self {
            Aspect::Wide => (1920, 1080),
            Aspect::Tall => (1080, 1920),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Timing {
    pub lead_in: f32,
    /// Keeps the gaps of existing episodes but uses them only when explicitly turned on.
    pub gap: f32,
    pub add_gap: bool,
    pub outro: f32,
}

impl Timing {
    /// Time to add (seconds) besides the pauses already in the recording. Shared by every output path.
    pub fn added_gap(&self) -> f32 {
        if self.add_gap { self.gap.max(0.0) } else { 0.0 }
    }
}

impl Default for Timing {
    fn default() -> Self {
        Timing {
            lead_in: 0.6,
            gap: 0.0,
            add_gap: false,
            outro: 2.2,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Line {
    pub id: String,
    pub narration: String,
    #[serde(default)]
    pub caption: Vec<(String, Ink)>,
    /// Marks the question-answer structure: the big question (`main`, only the first sentence) or a mid question (`sub`, answered by the next sentence).
    /// With none at all, it is treated as an old episode and the structure is not checked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub question: Option<Question>,
    /// Role in the story. Inherited from the previous sentence when absent (`scene_beats`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub beat: Option<Beat>,
    /// Speaker of this sentence in a conversation episode (a key of the top-level `speakers`)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speaker: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Beat {
    Hook,
    Context,
    Person,
    Event,
    Issue,
    Evidence,
    Counter,
    Compare,
    Outlook,
    Close,
}

impl Beat {
    pub const ALL: [Beat; 10] = [
        Beat::Hook,
        Beat::Context,
        Beat::Person,
        Beat::Event,
        Beat::Issue,
        Beat::Evidence,
        Beat::Counter,
        Beat::Compare,
        Beat::Outlook,
        Beat::Close,
    ];

    /// Returns the string for the enum value.
    pub fn as_str(&self) -> &'static str {
        match self {
            Beat::Hook => "hook",
            Beat::Context => "context",
            Beat::Person => "person",
            Beat::Event => "event",
            Beat::Issue => "issue",
            Beat::Evidence => "evidence",
            Beat::Counter => "counter",
            Beat::Compare => "compare",
            Beat::Outlook => "outlook",
            Beat::Close => "close",
        }
    }
}

impl FromStr for Beat {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, String> {
        Beat::ALL
            .into_iter()
            .find(|b| b.as_str() == s)
            .ok_or_else(|| format!("unknown beat: {s}"))
    }
}

/// The beat of each scene's first sentence. When absent it is inherited from the previous sentence in script order; `title` is None.
pub fn scene_beats(ep: &Episode) -> Vec<Option<Beat>> {
    let mut cur = None;
    let mut by_id = std::collections::HashMap::new();
    for l in &ep.lines {
        if l.beat.is_some() {
            cur = l.beat;
        }
        by_id.insert(l.id.as_str(), cur);
    }
    ep.scenes
        .iter()
        .map(|s| {
            if s.kind == "title" {
                return None;
            }
            s.lines
                .first()
                .and_then(|id| by_id.get(id.as_str()).copied().flatten())
        })
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Question {
    Main,
    Sub,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Ink {
    #[serde(rename = "w")]
    W,
    #[serde(rename = "y")]
    Y,
    #[serde(rename = "r")]
    R,
    #[serde(rename = "g")]
    G,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Scene {
    pub kind: String,
    #[serde(default)]
    pub lines: Vec<String>,
    #[serde(default)]
    pub signature: bool,
    /// Screen catalog number (`S-0001`). An explicit field so that it does not leak into the body (flatten).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub screen: Option<String>,
    /// Fields other than kind, lines and signature. The scene crate interprets them.
    #[serde(flatten)]
    pub body: serde_json::Value,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Anchor {
    Start,
    End,
    Abs,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TimeRef {
    pub line: Option<String>,
    pub anchor: Anchor,
    pub offset: f32,
    /// Time based on a word (`n19@여든일곱`). When set, `anchor` is `Start` and time = sentence start + word start + offset.
    pub word: Option<WordRef>,
}

/// The `곳#2` in `n19@곳#2`: the text to find in the sentence and which occurrence (from 1).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WordRef {
    pub text: String,
    pub nth: usize,
}

impl TimeRef {
    /// A single number (absolute seconds)
    pub fn abs(secs: f32) -> TimeRef {
        TimeRef {
            line: None,
            anchor: Anchor::Abs,
            offset: secs,
            word: None,
        }
    }

    /// `<id>.start+offset` / `<id>.end+offset`
    pub fn at_line(id: &str, anchor: Anchor, offset: f32) -> TimeRef {
        TimeRef {
            line: Some(id.to_string()),
            anchor,
            offset,
            word: None,
        }
    }
}

/// Parses `여든일곱`, `곳#2`, `여든일곱+0.2` and `곳#2-0.1` into (word, offset).
fn parse_word_part(rest: &str) -> Option<(WordRef, f32)> {
    let mut body = rest;
    let mut offset = 0.0;
    if let Some(i) = rest.rfind(['+', '-']) {
        if let Ok(v) = rest[i..].parse::<f32>() {
            body = &rest[..i];
            offset = v;
        }
    }
    let (text, nth) = match body.rsplit_once('#') {
        Some((t, n)) => (t, n.parse::<usize>().ok().filter(|n| *n >= 1)?),
        None => (body, 1),
    };
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    Some((
        WordRef {
            text: text.to_string(),
            nth,
        },
        offset,
    ))
}

impl FromStr for TimeRef {
    type Err = Error;

    fn from_str(s: &str) -> Result<Self, Error> {
        let bad = || Error::TimeRef(s.to_string());
        let t = s.trim();
        if let Ok(v) = t.parse::<f32>() {
            return Ok(TimeRef::abs(v));
        }
        if let Some((id, rest)) = t.split_once('@') {
            if id.is_empty() || id.chars().any(|c| c.is_whitespace() || c == '.') {
                return Err(bad());
            }
            let (word, offset) = parse_word_part(rest).ok_or_else(bad)?;
            return Ok(TimeRef {
                line: Some(id.to_string()),
                anchor: Anchor::Start,
                offset,
                word: Some(word),
            });
        }
        let (id, rest) = t.split_once('.').ok_or_else(bad)?;
        if id.is_empty() {
            return Err(bad());
        }
        let (anchor, tail) = if let Some(r) = rest.strip_prefix("start") {
            (Anchor::Start, r)
        } else if let Some(r) = rest.strip_prefix("end") {
            (Anchor::End, r)
        } else {
            return Err(bad());
        };
        let offset = if tail.is_empty() {
            0.0
        } else if tail.starts_with('+') || tail.starts_with('-') {
            tail.parse::<f32>().map_err(|_| bad())?
        } else {
            return Err(bad());
        };
        Ok(TimeRef::at_line(id, anchor, offset))
    }
}

impl std::fmt::Display for TimeRef {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match (&self.line, self.anchor, &self.word) {
            (Some(id), _, Some(w)) => {
                write!(f, "{id}@{}", w.text)?;
                if w.nth != 1 {
                    write!(f, "#{}", w.nth)?;
                }
            }
            (Some(id), Anchor::Start, None) => write!(f, "{id}.start")?,
            (Some(id), Anchor::End, None) => write!(f, "{id}.end")?,
            _ => return write!(f, "{}", self.offset),
        }
        if self.offset != 0.0 {
            write!(f, "{:+}", self.offset)?;
        }
        Ok(())
    }
}

impl<'de> Deserialize<'de> for TimeRef {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Raw {
            S(String),
            N(f32),
        }
        match Raw::deserialize(d)? {
            Raw::S(s) => s.parse().map_err(serde::de::Error::custom),
            Raw::N(v) => Ok(TimeRef::abs(v)),
        }
    }
}

impl Serialize for TimeRef {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

/// Selects the episode's synthesis settings; the channel's default voice is used when omitted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum NarrationProfile {
    MapEconomics,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AudioSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<NarrationProfile>,
    #[serde(default)]
    pub bgm: Option<Bgm>,
    #[serde(default)]
    pub sfx: Vec<Sfx>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Bgm {
    pub file: String,
    pub from: TimeRef,
    pub to: TimeRef,
    #[serde(default)]
    pub gain_db: f32,
    #[serde(default)]
    pub duck_db: f32,
    #[serde(default)]
    pub rights: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Sfx {
    pub file: String,
    pub at: TimeRef,
    #[serde(default)]
    pub gain_db: f32,
    #[serde(default)]
    pub rights: String,
}
