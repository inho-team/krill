//! Syntax categories recognized by the editor.

/// A theme-independent highlighting category.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// A reserved word or language control form.
    Keyword,
    /// A string or character literal.
    String,
    /// A source comment.
    Comment,
    /// A type or namespace.
    Type,
    /// A function or method.
    Function,
    /// A binding or parameter.
    Variable,
    /// A numeric literal.
    Number,
    /// An operator.
    Operator,
    /// A delimiter or punctuation mark.
    Punctuation,
    /// A constant or boolean.
    Constant,
    /// A named field or property.
    Property,
    /// An annotation or label.
    Attribute,
}

impl Kind {
    /// Returns the wire name of the category.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Keyword => "keyword",
            Self::String => "string",
            Self::Comment => "comment",
            Self::Type => "type",
            Self::Function => "function",
            Self::Variable => "variable",
            Self::Number => "number",
            Self::Operator => "operator",
            Self::Punctuation => "punctuation",
            Self::Constant => "constant",
            Self::Property => "property",
            Self::Attribute => "attribute",
        }
    }
}

/// Maps a grammar capture name to its editor category.
pub fn kind_of_capture(name: &str) -> Option<Kind> {
    let prefix = name.split('.').next()?;
    Some(match (name, prefix) {
        ("keyword.operator", _) | (_, "operator") => Kind::Operator,
        ("variable.builtin", _)
        | (_, "keyword" | "include" | "conditional" | "repeat" | "exception") => Kind::Keyword,
        (_, "string" | "character" | "escape") => Kind::String,
        (_, "comment") => Kind::Comment,
        (_, "type" | "constructor" | "module" | "namespace" | "tag") => Kind::Type,
        (_, "function" | "method") => Kind::Function,
        (_, "variable" | "parameter") => Kind::Variable,
        (_, "number" | "float") => Kind::Number,
        (_, "constant" | "boolean") => Kind::Constant,
        (_, "punctuation" | "delimiter") => Kind::Punctuation,
        (_, "property" | "field") => Kind::Property,
        (_, "attribute" | "label") => Kind::Attribute,
        _ => return None,
    })
}
