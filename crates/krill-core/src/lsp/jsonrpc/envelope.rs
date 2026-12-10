//! Scans discarded frames for top-level ID and method fields using bounded storage.

use std::io::{self, BufRead};

use serde_json::Value;

use super::Frame;

const MAX_TOKEN: usize = 4096;

pub(super) fn discard(body: &mut impl BufRead) -> io::Result<Frame> {
    let mut scan = Envelope::default();
    while scan.field != Field::Done {
        let chunk = body.fill_buf()?;
        if chunk.is_empty() {
            break;
        }
        for &byte in chunk {
            scan.scan(byte);
            if scan.field == Field::Done {
                break;
            }
        }
        let consumed = chunk.len();
        body.consume(consumed);
    }
    let _discarded = io::copy(body, &mut io::sink())?;
    Ok(Frame::Oversized {
        id: scan.id,
        request: scan.request,
    })
}

#[derive(Default, PartialEq)]
enum Field {
    #[default]
    Start,
    Key,
    Id,
    Other,
    Done,
}

#[derive(Default)]
struct Envelope {
    field: Field,
    token: Vec<u8>,
    // Trailing whitespace is excluded from the token limit.
    non_space_end: usize,
    depth: usize,
    in_string: bool,
    escaped: bool,
    id: Option<Value>,
    request: bool,
}

impl Envelope {
    fn scan(&mut self, byte: u8) {
        if self.in_string {
            self.capture(byte);
            if self.escaped {
                self.escaped = false;
            } else if byte == b'\\' {
                self.escaped = true;
            } else if byte == b'"' {
                self.in_string = false;
            }
            return;
        }
        match (self.depth, byte) {
            (0, b'{') => {
                self.field = Field::Key;
                self.depth = 1;
            }
            (0, byte) if !byte.is_ascii_whitespace() => self.field = Field::Done,
            (1, b':') if self.field == Field::Key => self.key(),
            (1, b',' | b'}') => self.end_field(byte),
            (_, b'"') => {
                self.in_string = true;
                self.capture(byte);
            }
            (_, b'{' | b'[') => {
                self.capture(byte);
                self.depth += 1;
            }
            (_, b'}' | b']') => {
                self.capture(byte);
                self.depth -= 1;
            }
            _ => self.capture(byte),
        }
    }

    fn capture(&mut self, byte: u8) {
        if !matches!(self.field, Field::Key | Field::Id)
            || (self.token.is_empty() && byte.is_ascii_whitespace())
        {
            return;
        }
        if self.token.len() <= MAX_TOKEN {
            self.token.push(byte);
        }
        if !byte.is_ascii_whitespace() {
            self.non_space_end = self.token.len();
        }
    }

    fn key(&mut self) {
        self.field = match self.value() {
            Some(Value::String(key)) if key == "id" => Field::Id,
            Some(Value::String(key)) if key == "method" => {
                self.request = true;
                Field::Other
            }
            _ => Field::Other,
        };
        self.reset_token();
    }

    fn end_field(&mut self, delimiter: u8) {
        if self.field == Field::Id {
            self.id = self
                .value()
                .filter(|id| matches!(id, Value::String(_) | Value::Number(_) | Value::Null));
        }
        self.field = if delimiter == b'}' {
            Field::Done
        } else {
            Field::Key
        };
        self.reset_token();
    }

    fn value(&self) -> Option<Value> {
        if self.non_space_end > MAX_TOKEN {
            return None;
        }
        serde_json::from_slice(self.token.get(..self.non_space_end)?).ok()
    }

    fn reset_token(&mut self) {
        self.token.clear();
        self.non_space_end = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::{Frame, MAX_TOKEN, discard};
    use serde_json::json;
    use std::io::{BufReader, Read as _};

    #[test]
    fn oversized_envelope_skips_long_keys_and_nested_ids() {
        let body = format!(
            r#"{{"{}": [{{"id": "nested", "text": "escaped \" and }}"}}], "method": "workspace/applyEdit", "\u0069d": "real"{}}}"#,
            "x".repeat(MAX_TOKEN + 1),
            " ".repeat(MAX_TOKEN + 1),
        );
        let mut input = BufReader::with_capacity(7, body.as_bytes().chain(&b"next"[..]));
        assert_eq!(
            discard(&mut (&mut input).take(body.len() as u64)).unwrap(),
            Frame::Oversized {
                id: Some(json!("real")),
                request: true
            }
        );
        let mut next = String::new();
        let _read = input.read_to_string(&mut next).unwrap();
        assert_eq!(next, "next");
    }
}
