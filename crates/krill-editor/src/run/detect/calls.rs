use std::iter::Peekable;
use std::str::Chars;

use tree_sitter::Node;

use super::{ancestors, child, node_text};

pub(super) fn scopes(site: Node<'_>, group: &str, text: &str) -> Vec<String> {
    let mut scopes: Vec<_> = ancestors(site)
        .filter(|node| node.kind() == "call_expression")
        .filter_map(|call| {
            let function = call.child_by_field_name("function")?;
            if function.kind() != "identifier" || node_text(function, text) != group {
                return None;
            }
            let arguments = call.child_by_field_name("arguments")?;
            let first = arguments
                .named_children(&mut arguments.walk())
                .find(|argument| {
                    !matches!(
                        argument.kind(),
                        "comment" | "line_comment" | "block_comment"
                    )
                })?;
            literal(first, text)
        })
        .collect();
    scopes.reverse();
    scopes
}

pub(super) fn literal(node: Node<'_>, text: &str) -> Option<String> {
    if !matches!(node.kind(), "string" | "template_string" | "string_literal") {
        return None;
    }
    let leaf = if node.kind() == "string_literal" {
        if node.named_child_count() != 1 {
            return None;
        }
        node.named_child(0)?
    } else {
        node
    };
    if child(leaf, "template_substitution").is_some() || leaf.has_error() {
        return None;
    }
    let spelling = node_text(leaf, text);
    let (spelling, raw) = spelling
        .strip_prefix('r')
        .map_or((spelling, false), |s| (s, true));
    let inside = ["\"\"\"", "'''", "\"", "'", "\x60"]
        .into_iter()
        .find_map(|quote| spelling.strip_prefix(quote)?.strip_suffix(quote))?;
    if raw || !inside.contains('\\') {
        Some(inside.into())
    } else {
        unescape(inside)
    }
}

fn unescape(contents: &str) -> Option<String> {
    let mut result = String::with_capacity(contents.len());
    let mut chars = contents.chars().peekable();
    while let Some(ch) = chars.next() {
        let decoded = if ch == '\\' {
            match chars.next()? {
                '\n' => continue,
                '\r' => {
                    let _newline = chars.next_if_eq(&'\n');
                    continue;
                }
                'n' => '\n',
                'r' => '\r',
                't' => '\t',
                'b' => '\u{0008}',
                'f' => '\u{000C}',
                'v' => '\u{000B}',
                '0' => '\0',
                'x' => char::from_u32(hex(&mut chars, 2)?)?,
                'u' => unicode(&mut chars)?,
                next => next,
            }
        } else {
            ch
        };
        result.push(decoded);
    }
    Some(result)
}

fn hex(chars: &mut Peekable<Chars<'_>>, digits: usize) -> Option<u32> {
    let mut value = 0;
    for _ in 0..digits {
        value = value * 16 + chars.next()?.to_digit(16)?;
    }
    Some(value)
}

fn unicode(chars: &mut Peekable<Chars<'_>>) -> Option<char> {
    if chars.next_if_eq(&'{').is_some() {
        let mut value = 0_u32;
        for ch in chars.by_ref() {
            if ch == '}' {
                return char::from_u32(value);
            }
            value = value.checked_mul(16)?.checked_add(ch.to_digit(16)?)?;
        }
        return None;
    }
    let value = hex(chars, 4)?;
    if (0xD800..=0xDBFF).contains(&value) {
        let _slash = chars.next_if_eq(&'\\')?;
        let _u = chars.next_if_eq(&'u')?;
        let pair = [
            u16::try_from(value).ok()?,
            u16::try_from(hex(chars, 4)?).ok()?,
        ];
        return char::decode_utf16(pair).next()?.ok();
    }
    char::from_u32(value)
}
