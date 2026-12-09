use serde_json::{Value, json};

use crate::text::{Position, Range, position_of};

use super::Diagnostic;

pub(super) fn apply(items: &mut Vec<Diagnostic>, edited: Range, text: &str) {
    if edited.start == edited.end && text.is_empty() {
        return;
    }
    let inserted = position_of(text, text.len());
    let new_end = Position {
        line: edited.start.line.saturating_add(inserted.line),
        character: if inserted.line == 0 {
            edited.start.character.saturating_add(inserted.character)
        } else {
            inserted.character
        },
    };
    items.retain_mut(|item| {
        if item.range.end <= edited.start {
            return true;
        }
        if item.range.start < edited.end {
            return false;
        }
        let moved = Range {
            start: translate(item.range.start, edited.end, new_end),
            end: translate(item.range.end, edited.end, new_end),
        };
        if moved != item.range {
            replace_range(item, moved);
        }
        true
    });
}

fn translate(position: Position, old_end: Position, new_end: Position) -> Position {
    let line = new_end
        .line
        .saturating_add(position.line.saturating_sub(old_end.line));
    let character = if position.line == old_end.line {
        new_end
            .character
            .saturating_add(position.character.saturating_sub(old_end.character))
    } else {
        position.character
    };
    Position { line, character }
}

fn replace_range(diagnostic: &mut Diagnostic, moved: Range) {
    if let Ok(Value::Object(mut object)) = serde_json::from_str(&diagnostic.raw_json) {
        let _original = object.insert("range".into(), json!(moved));
        diagnostic.raw_json = Value::Object(object).to_string();
    }
    diagnostic.range = moved;
}
