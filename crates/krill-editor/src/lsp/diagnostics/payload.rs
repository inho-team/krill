use std::io::{self, Write};

use serde::Serialize;
use serde_json::{Map, Value, json};

use crate::text::Range;

const FIELD_LIMIT: usize = 4 * 1024;

pub(super) fn cap_text(mut text: String) -> String {
    if text.len() > FIELD_LIMIT {
        text.truncate(text.floor_char_boundary(FIELD_LIMIT));
        text.shrink_to_fit();
    }
    text
}

pub(super) fn raw_json(raw: &Value, range: Range, message: &str) -> String {
    if let Some(original) = bounded_json(raw) {
        return original;
    }

    let mut compact = Map::from_iter([
        ("range".into(), json!(range)),
        ("message".into(), json!("")),
    ]);
    let mut remaining = FIELD_LIMIT - bounded_json(&compact).map_or(FIELD_LIMIT, |base| base.len());
    // Keep complete metadata fields when possible, leaving space for at least one message character.
    for key in [
        "severity",
        "code",
        "source",
        "tags",
        "data",
        "codeDescription",
        "relatedInformation",
    ] {
        let Some(field) = raw.get(key) else { continue };
        if let Some(encoded) = bounded_json(field) {
            let size = key.len() + 4 + encoded.len();
            if size + 6 <= remaining {
                remaining -= size;
                let _previous = compact.insert(key.into(), field.clone());
            }
        }
    }
    let end = message
        .char_indices()
        .find_map(|(index, ch)| {
            let Some(rest) = remaining.checked_sub(escaped_len(ch)) else {
                return Some(index);
            };
            remaining = rest;
            None
        })
        .unwrap_or(message.len());
    let _previous = compact.insert(
        "message".into(),
        json!(message.get(..end).unwrap_or_default()),
    );
    Value::Object(compact).to_string()
}

fn escaped_len(ch: char) -> usize {
    match ch {
        '\u{0008}' | '\t' | '\n' | '\u{000C}' | '\r' | '"' | '\\' => 2,
        '\0'..='\u{001F}' => 6,
        _ => ch.len_utf8(),
    }
}

fn bounded_json(value: &impl Serialize) -> Option<String> {
    let mut output = Bounded(Vec::new());
    serde_json::to_writer(&mut output, value).ok()?;
    String::from_utf8(output.0).ok()
}

struct Bounded(Vec<u8>);

impl Write for Bounded {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > FIELD_LIMIT - self.0.len() {
            return Err(io::ErrorKind::WriteZero.into());
        }
        self.0.extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}
