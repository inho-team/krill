//! Snippet text of a completion turned into plain text and a caret place.
//!
//! The editor has no tab stops to cycle through, so placeholders become their
//! default text, choices their first option, and variables their default or
//! nothing. The caret goes to tab stop 1, else 0, else the end, as the Flutter
//! editor does.

use std::iter::Peekable;
use std::str::Chars;

/// Where the first and the final tab stop landed in the output, in bytes.
#[derive(Default)]
struct Stops {
    first: Option<usize>,
    last: Option<usize>,
}

impl Stops {
    fn mark(&mut self, number: &str, at: usize) {
        match number {
            "1" => {
                let _first = self.first.get_or_insert(at);
            }
            "0" => {
                let _last = self.last.get_or_insert(at);
            }
            _ => {}
        }
    }
}

/// Expands `snippet`; returns the text and the caret's byte offset in it.
pub(crate) fn expand(snippet: &str) -> (String, usize) {
    let mut out = String::with_capacity(snippet.len());
    let mut stops = Stops::default();
    let mut chars = snippet.chars().peekable();
    expand_into(&mut chars, &mut out, &mut stops, false);
    let caret = stops.first.or(stops.last).unwrap_or(out.len());
    (out, caret)
}

/// Copies text up to the end, or up to the `}` closing a placeholder when `nested`.
fn expand_into(chars: &mut Peekable<Chars<'_>>, out: &mut String, stops: &mut Stops, nested: bool) {
    while let Some(ch) = chars.next() {
        match ch {
            '}' if nested => return,
            '\\' => match chars.peek() {
                Some(&escaped @ ('$' | '}' | '\\')) => {
                    out.push(escaped);
                    let _escaped = chars.next();
                }
                _ => out.push('\\'),
            },
            '$' => dollar(chars, out, stops),
            other => out.push(other),
        }
    }
}

/// Expands what follows a `$`: a tab stop, a braced placeholder, or a variable.
fn dollar(chars: &mut Peekable<Chars<'_>>, out: &mut String, stops: &mut Stops) {
    match chars.peek() {
        Some(ch) if ch.is_ascii_digit() => {
            let number = take_while(chars, |ch| ch.is_ascii_digit());
            stops.mark(&number, out.len());
        }
        Some('{') => {
            let _brace = chars.next();
            braced(chars, out, stops);
        }
        Some(&ch) if ch.is_ascii_alphabetic() || ch == '_' => {
            // A bare variable such as `$TM_FILENAME` has no value here.
            let _name = take_while(chars, |ch| ch.is_ascii_alphanumeric() || ch == '_');
        }
        _ => out.push('$'),
    }
}

/// Expands `${…}` after its opening brace, through its closing one.
fn braced(chars: &mut Peekable<Chars<'_>>, out: &mut String, stops: &mut Stops) {
    let number = take_while(chars, |ch| ch.is_ascii_digit());
    if number.is_empty() {
        // A variable: its default text, if it has one, stands in for it.
        let _name = take_while(chars, |ch| ch.is_ascii_alphanumeric() || ch == '_');
    } else {
        stops.mark(&number, out.len());
    }
    match chars.next() {
        Some(':') => expand_into(chars, out, stops, true),
        Some('|') if !number.is_empty() => choice(chars, out),
        Some('}') | None => {}
        Some(_) => skip_to_brace(chars),
    }
}

/// Writes the first option of `${n|a,b|}` and skips the rest through `}`.
fn choice(chars: &mut Peekable<Chars<'_>>, out: &mut String) {
    let mut first = true;
    while let Some(ch) = chars.next() {
        match ch {
            '\\' => {
                if let Some(escaped) = chars.next()
                    && first
                {
                    out.push(escaped);
                }
            }
            ',' => first = false,
            '|' if chars.peek() == Some(&'}') => {
                let _brace = chars.next();
                return;
            }
            other if first => out.push(other),
            _ => {}
        }
    }
}

fn skip_to_brace(chars: &mut Peekable<Chars<'_>>) {
    for ch in chars.by_ref() {
        if ch == '}' {
            return;
        }
    }
}

fn take_while(chars: &mut Peekable<Chars<'_>>, keep: impl Fn(char) -> bool) -> String {
    let mut taken = String::new();
    while let Some(&ch) = chars.peek() {
        if !keep(ch) {
            break;
        }
        taken.push(ch);
        let _taken = chars.next();
    }
    taken
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 스니펫은_자리표시_글로_풀고_첫_칸에_캐럿을_둔다() {
        assert_eq!(expand("println!($0)"), ("println!()".to_owned(), 9));
        assert_eq!(
            expand("fn ${1:이름}(${2:x}) {$0}"),
            ("fn 이름(x) {}".to_owned(), 3)
        );
        assert_eq!(expand("foo"), ("foo".to_owned(), 3));
        // Nested placeholders keep their text.
        assert_eq!(expand("${1:a(${2:b})}c"), ("a(b)c".to_owned(), 0));
    }

    #[test]
    fn 이스케이프_선택지_변수를_다룬다() {
        assert_eq!(expand(r"cost \$5 \} \\"), (r"cost $5 } \".to_owned(), 11));
        assert_eq!(expand("${1|one,two|} end"), ("one end".to_owned(), 0));
        assert_eq!(expand(r"${1|a\,b,c|}"), ("a,b".to_owned(), 0));
        assert_eq!(expand("$TM_FILENAME!"), ("!".to_owned(), 1));
        assert_eq!(expand("${TM_X:기본}"), ("기본".to_owned(), 6));
        assert_eq!(expand("a $ b"), ("a $ b".to_owned(), 5));
    }
}
