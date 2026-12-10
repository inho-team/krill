use super::Placeholders;

/// Quotes one POSIX shell argument while preserving its literal value.
pub fn shell_quote(value: &str) -> String {
    if !value.is_empty()
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"_./:=@%+,-".contains(&byte))
    {
        return value.into();
    }
    format!("'{}'", escape_single(value))
}

/// Substitutes known placeholders and collapses unquoted whitespace.
pub fn render(template: &str, values: &Placeholders<'_>) -> String {
    let mut shell = Shell::default();
    let mut characters = template.chars();
    while let Some(ch) = characters.next() {
        if ch == '{'
            && !shell.escaped
            && let Some((name, rest)) = characters.as_str().split_once('}')
            && let Some(value) = values.value(name)
        {
            let inserted = match shell.quote {
                Some('\'') => escape_single(value),
                Some('"') => escape_double(value),
                _ if name == "target" => value.into(),
                _ => shell_quote(value),
            };
            for ch in inserted.chars() {
                shell.push(ch);
            }
            characters = rest.chars();
        } else {
            shell.push(ch);
        }
    }
    shell.output
}

impl Placeholders<'_> {
    fn value(&self, name: &str) -> Option<&str> {
        Some(match name {
            "name" => self.name,
            "qualified" => &self.qualified,
            "qualified_re" => &self.qualified_re,
            "file" => self.file,
            "dir" => &self.dir,
            "stem" => self.stem,
            "target" => &self.target,
            _ => return None,
        })
    }
}

fn escape_single(value: &str) -> String {
    value.replace('\'', "'\\''")
}

fn escape_double(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for ch in value.chars() {
        if matches!(ch, '"' | '\\' | '$' | '\x60') {
            escaped.push('\\');
        }
        escaped.push(ch);
    }
    escaped
}

#[derive(Default)]
struct Shell {
    output: String,
    quote: Option<char>,
    escaped: bool,
    pending_space: bool,
}

impl Shell {
    fn push(&mut self, ch: char) {
        if self.quote.is_none() && !self.escaped && ch.is_whitespace() {
            self.pending_space = !self.output.is_empty();
            return;
        }
        if self.pending_space {
            self.output.push(' ');
            self.pending_space = false;
        }
        self.output.push(ch);
        if self.escaped {
            self.escaped = false;
        } else if ch == '\\' && self.quote != Some('\'') {
            self.escaped = true;
        } else if self.quote == Some(ch) {
            self.quote = None;
        } else if self.quote.is_none() && matches!(ch, '\'' | '"') {
            self.quote = Some(ch);
        }
    }
}
