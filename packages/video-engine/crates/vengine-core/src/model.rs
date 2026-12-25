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
    /// 문장별 WAV 폴더. 상대 경로는 이 JSON이 있는 폴더 기준(쇼츠 파생본이 본편 오디오를 가리킨다).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audio_dir: Option<PathBuf>,
    /// 상대 에셋 경로(클립·차트 데이터·BGM·효과음·지도 데이터)의 기준 폴더. 상대 경로는 이 JSON이 있는 폴더 기준.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_dir: Option<PathBuf>,
    /// 장면 경계를 넘어 유지되는 오버레이(쇼츠 위 질문 띠 등). 항목 문법은 장면 `overlays`와 같다(`vengine-overlay`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub overlays: Vec<serde_json::Value>,
    /// 이 회차 board 장면(panels 칸 포함)의 기본 판(`style`). 장면에 `style`이 있으면 장면 값을 쓴다.
    /// 회차마다 판을 바꿔 그림 느낌이 반복되지 않게 한다(qa가 같은 채널 직전 회차와 같으면 경고).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub board_style: Option<String>,
    /// 대화형(팟캐스트) 회차의 화자 목록. 키는 문장 `speaker`가 가리키는 id(`host`, `guest` 등).
    /// 비어 있으면 한 사람이 읽는 회차다. 있으면 모든 문장에 목록 안의 `speaker`가 있어야 한다.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub speakers: BTreeMap<String, Speaker>,
}

/// 대화형 회차의 화자 한 명. 자막 위 이름표와 화자별 내레이션 문안(`narration prompt --speaker`)이 쓴다.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Speaker {
    /// 자막 위 이름표 글자(예: "진행", "해설")
    pub name: String,
    /// TTS 보이스(예: Kore). 없으면 테마 `[tts].voice`
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub voice: Option<String>,
    /// TTS Style 지시문. 없으면 테마 `[tts].style`
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    /// 이름표 색 `#RRGGBB`. 없으면 화자 순서대로 테마 강조색·보조색
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

/// episode.json 하나에서 푼 폴더들. render·qa·shorts·narration(split/prompt/patch)·믹서가 모두 이것을 쓴다.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EpisodePaths {
    /// episode.json이 있는 폴더(맨 이름만 주면 `.`)
    pub json_dir: PathBuf,
    /// 문장별 WAV 폴더(`audio_dir`, 없으면 `<json 폴더>/audio`)
    pub audio_dir: PathBuf,
    /// 상대 에셋 경로의 기준 폴더(`base_dir`, 없으면 `<json 폴더>`)
    pub base_dir: PathBuf,
}

/// episode.json이 있는 폴더. `episode.json`처럼 폴더 없이 주면 `.`.
pub fn episode_dir(episode_json: &Path) -> PathBuf {
    match episode_json.parent() {
        Some(p) if !p.as_os_str().is_empty() => p.to_path_buf(),
        _ => PathBuf::from("."),
    }
}

impl Episode {
    /// episode.json 경로에서 WAV·에셋 폴더를 푼다. 경로 규칙은 여기 한 곳에만 둔다.
    pub fn paths(&self, episode_json: &Path) -> EpisodePaths {
        let json_dir = episode_dir(episode_json);
        EpisodePaths {
            audio_dir: self.resolve_audio_dir(&json_dir),
            base_dir: self.resolve_base_dir(&json_dir),
            json_dir,
        }
    }

    /// 문장별 WAV 폴더. 지정이 없으면 `<json 폴더>/audio`.
    pub fn resolve_audio_dir(&self, json_dir: &Path) -> PathBuf {
        match &self.audio_dir {
            Some(d) => json_dir.join(d),
            None => json_dir.join("audio"),
        }
    }

    /// 상대 에셋 경로의 기준 폴더. 지정이 없으면 `<json 폴더>`.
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
    /// 화면 형식에 맞는 픽셀 크기를 반환한다.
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
    /// 기존 회차의 간격은 보관하되 명시적으로 켰을 때만 사용한다.
    pub gap: f32,
    pub add_gap: bool,
    pub outro: f32,
}

impl Timing {
    /// 녹음에 들어 있는 호흡 외에 더할 시간(초). 모든 출력 경로에서 공유한다.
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
    /// 질문-답 구조 표시: 큰 질문(`main`, 첫 문장 하나) 또는 중간 질문(`sub`, 바로 다음 문장이 답).
    /// 하나도 없으면 옛 episode로 보고 구조를 검사하지 않는다.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub question: Option<Question>,
    /// 전개 역할. 없으면 앞 문장에서 이어받는다(`scene_beats`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub beat: Option<Beat>,
    /// 대화형 회차에서 이 문장을 말하는 화자(최상위 `speakers`의 키)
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

    /// 열거형 값에 대응하는 문자열을 반환한다.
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
            .ok_or_else(|| format!("알 수 없는 beat: {s}"))
    }
}

/// 장면마다 첫 문장의 beat. 없으면 대본 순서상 앞 문장에서 이어받고, `title`은 None.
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
    /// 화면 목록 번호(`S-0001`). 본문(flatten)으로 흘러가지 않도록 명시 필드로 둔다.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub screen: Option<String>,
    /// kind·lines·signature 외 나머지 필드. 장면 크레이트가 해석한다.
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
    /// 단어 기준 시각(`n19@여든일곱`). 있으면 `anchor`는 `Start`이고, 시각 = 문장 시작 + 단어 시작 + offset.
    pub word: Option<WordRef>,
}

/// `n19@곳#2`의 `곳#2`: 문장 안에서 찾을 글자와 몇 번째 출현인지(1부터).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WordRef {
    pub text: String,
    pub nth: usize,
}

impl TimeRef {
    /// 숫자 하나(절대 초)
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

/// `여든일곱`, `곳#2`, `여든일곱+0.2`, `곳#2-0.1`을 (단어, 오프셋)으로 푼다.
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

/// 회차의 합성 설정을 선택하며 생략하면 채널 기본 음성을 사용한다.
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
