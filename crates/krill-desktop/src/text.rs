//! Every string the desktop shows, in Korean and English.
//!
//! The language is presentation state of this client, so it lives in the app
//! directory rather than on the daemon. Submodules hold the strings of one area;
//! a string with arguments is a function that formats for the current language.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU8, Ordering};

use serde_json::{Map, Value};

pub mod browser;
pub mod chat;
pub mod editor;
pub mod inbox;
pub mod panel;
pub mod search;
pub mod shell;
pub mod wiki;
pub mod workspace;

/// A language the desktop can show.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lang {
    /// Korean, the language the app was written in.
    Ko,
    /// English.
    En,
}

/// The language the user picked in settings.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Choice {
    /// Follow the operating system's preferred language.
    System,
    /// Always Korean.
    Ko,
    /// Always English.
    En,
}

impl Choice {
    /// Every choice, in the order settings lists them.
    pub const ALL: [Self; 3] = [Self::System, Self::Ko, Self::En];

    /// Returns the value stored in the desktop settings file.
    #[must_use]
    pub const fn key(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::Ko => "ko",
            Self::En => "en",
        }
    }

    /// Parses a stored value; anything unknown means [`Choice::System`].
    #[must_use]
    pub fn from_key(key: &str) -> Self {
        match key {
            "ko" => Self::Ko,
            "en" => Self::En,
            _ => Self::System,
        }
    }

    /// Returns the language this choice shows, given the system's language tag.
    #[must_use]
    pub fn resolve(self, system: Option<&str>) -> Lang {
        match self {
            Self::Ko => Lang::Ko,
            Self::En => Lang::En,
            Self::System => system_lang(system),
        }
    }
}

/// Maps a BCP 47 tag such as `ko-KR` to a language; anything but Korean is English.
#[must_use]
pub fn system_lang(tag: Option<&str>) -> Lang {
    match tag {
        Some(tag)
            if tag
                .get(..2)
                .is_some_and(|code| code.eq_ignore_ascii_case("ko")) =>
        {
            Lang::Ko
        }
        Some(_) => Lang::En,
        // Without any hint keep the language the app was written in.
        None => Lang::Ko,
    }
}

const KO: u8 = 0;
const EN: u8 = 1;

// One process shows one language at a time, and every render reads it, so a
// global avoids threading a context into the pure formatting helpers.
static CURRENT: AtomicU8 = AtomicU8::new(KO);

/// Returns the language currently shown.
#[must_use]
pub fn lang() -> Lang {
    if CURRENT.load(Ordering::Relaxed) == EN {
        Lang::En
    } else {
        Lang::Ko
    }
}

/// Switches the language every later render shows.
pub fn set_lang(lang: Lang) {
    let value = match lang {
        Lang::Ko => KO,
        Lang::En => EN,
    };
    CURRENT.store(value, Ordering::Relaxed);
}

/// Returns the system's preferred language tag, if the OS reports one.
#[must_use]
pub fn system_tag() -> Option<String> {
    sys_locale::get_locale()
}

/// A fixed string in both languages.
#[derive(Clone, Copy, Debug)]
pub struct T {
    /// The Korean text.
    pub ko: &'static str,
    /// The English text.
    pub en: &'static str,
}

impl T {
    /// Returns the text in the current language.
    #[must_use]
    pub fn get(self) -> &'static str {
        self.pick(lang())
    }

    /// Returns the text in `lang`.
    #[must_use]
    pub const fn pick(self, lang: Lang) -> &'static str {
        match lang {
            Lang::Ko => self.ko,
            Lang::En => self.en,
        }
    }
}

/// Returns `ko` or `en` for the current language; used by formatting functions.
#[must_use]
pub fn pick<V>(ko: V, en: V) -> V {
    match lang() {
        Lang::Ko => ko,
        Lang::En => en,
    }
}

/// Settings label for a language choice.
#[must_use]
pub fn choice_label(choice: Choice) -> &'static str {
    match choice {
        Choice::System => SYSTEM_LANGUAGE.get(),
        // A language's own name reads the same in either interface language.
        Choice::Ko => "한국어",
        Choice::En => "English",
    }
}

/// Settings heading for the language choice.
pub const LANGUAGE: T = T {
    ko: "언어",
    en: "Language",
};
/// Choice that follows the operating system.
pub const SYSTEM_LANGUAGE: T = T {
    ko: "시스템 언어",
    en: "System language",
};
/// Explains where the language choice is kept.
pub const LANGUAGE_NOTE: T = T {
    ko: "이 컴퓨터의 krill 데스크톱에만 적용됩니다.",
    en: "Applies only to krill desktop on this computer.",
};

/// Shown when no app directory can be found to save into.
pub const NO_APP_DIR: T = T {
    ko: "앱 폴더를 찾지 못했습니다",
    en: "Could not find the app folder",
};

/// Explains why the language choice was not saved.
#[must_use]
pub fn language_not_saved(error: &io::Error) -> String {
    pick(
        format!("언어 선택을 저장하지 못했습니다. 이번 실행에만 적용됩니다: {error}"),
        format!("Could not save the language; it applies to this run only: {error}"),
    )
}

const FILE: &str = "desktop.json";
const KEY: &str = "language";

/// Returns the desktop settings file inside `app_dir`.
#[must_use]
pub fn settings_path(app_dir: &Path) -> PathBuf {
    app_dir.join(FILE)
}

/// Reads the saved choice; a missing or unreadable file means [`Choice::System`].
#[must_use]
pub fn load_choice(path: &Path) -> Choice {
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .and_then(|value| value.get(KEY).and_then(Value::as_str).map(Choice::from_key))
        .unwrap_or(Choice::System)
}

/// Saves `choice`, keeping any other keys already in the file.
///
/// # Errors
///
/// Returns the I/O error when the directory or file cannot be written.
pub fn save_choice(path: &Path, choice: Choice) -> io::Result<()> {
    let mut map = fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Map<String, Value>>(&bytes).ok())
        .unwrap_or_default();
    let _previous = map.insert(KEY.to_owned(), Value::from(choice.key()));
    let bytes = serde_json::to_vec_pretty(&map).map_err(io::Error::other)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let pending = path.with_extension("json.pending");
    fs::write(&pending, bytes)?;
    fs::rename(&pending, path)
}

#[cfg(test)]
mod tests {
    use super::{Choice, Lang, T, load_choice, save_choice, system_lang};

    #[test]
    fn system_tags_pick_korean_only_for_korean() {
        assert_eq!(system_lang(Some("ko-KR")), Lang::Ko);
        assert_eq!(system_lang(Some("KO")), Lang::Ko);
        assert_eq!(system_lang(Some("en-US")), Lang::En);
        assert_eq!(system_lang(Some("ja-JP")), Lang::En);
        assert_eq!(system_lang(Some("k")), Lang::En);
        assert_eq!(system_lang(None), Lang::Ko);
        assert_eq!(Choice::En.resolve(Some("ko-KR")), Lang::En);
        assert_eq!(Choice::System.resolve(Some("en-GB")), Lang::En);
    }

    #[test]
    fn a_string_picks_its_language() {
        let text = T {
            ko: "설정",
            en: "Settings",
        };
        assert_eq!(text.pick(Lang::Ko), "설정");
        assert_eq!(text.pick(Lang::En), "Settings");
    }

    #[test]
    fn choice_survives_a_round_trip_and_keeps_other_keys() {
        let dir = std::env::temp_dir().join(format!("krill-text-{}", std::process::id()));
        let path = dir.join("desktop.json");
        assert_eq!(load_choice(&path), Choice::System);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&path, br#"{"other":1}"#).unwrap();
        save_choice(&path, Choice::En).unwrap();
        assert_eq!(load_choice(&path), Choice::En);
        let raw: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(raw["other"], 1);
        std::fs::write(&path, b"not json").unwrap();
        assert_eq!(load_choice(&path), Choice::System);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
