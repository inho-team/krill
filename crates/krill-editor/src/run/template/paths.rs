use super::shell_quote;

fn separator(byte: u8) -> bool {
    matches!(byte, b'/' | b'\\')
}

pub(super) fn relative<'a>(path: &'a str, cwd: &str) -> Option<&'a str> {
    if cwd.is_empty() {
        return None;
    }
    let cwd = cwd.trim_end_matches(['/', '\\']);
    let (prefix, suffix) = path.split_at_checked(cwd.len())?;
    let equal = prefix
        .bytes()
        .zip(cwd.bytes())
        .all(|(left, right)| left == right || (separator(left) && separator(right)));
    if equal && suffix.as_bytes().first().copied().is_some_and(separator) {
        return Some(suffix.trim_start_matches(['/', '\\']));
    }
    None
}

pub(super) fn directory(file: &str, relative: bool) -> String {
    let Some(index) = file.rfind(['/', '\\']) else {
        return ".".into();
    };
    let dir = file.get(..index).unwrap_or_default();
    if relative {
        return format!("./{dir}");
    }
    if dir.is_empty() || dir.ends_with(':') {
        return file.get(..=index).unwrap_or_default().into();
    }
    dir.into()
}

pub(super) fn rust_target(path: &str, stem: &str) -> String {
    let mut parts = path.rsplit(['/', '\\']);
    if !parts
        .next()
        .and_then(|file| file.rsplit_once('.'))
        .is_some_and(|(_, ext)| ext.eq_ignore_ascii_case("rs"))
    {
        return String::new();
    }
    match parts.next() {
        Some("tests") => format!("--test {}", shell_quote(stem)),
        Some("bin") if parts.next() == Some("src") => format!("--bin {}", shell_quote(stem)),
        _ => String::new(),
    }
}

pub(super) fn rust_module(path: &str) -> Vec<&str> {
    let mut parts: Vec<_> = path.split(['/', '\\']).collect();
    let Some(file) = parts.pop() else {
        return Vec::new();
    };
    if parts.last().copied() == Some("tests") {
        return Vec::new();
    }
    let Some(src) = parts.iter().rposition(|part| *part == "src") else {
        return Vec::new();
    };
    let mut module = parts.split_off(src + 1);
    if module.first().copied() == Some("bin") || matches!(file, "lib.rs" | "main.rs") {
        return Vec::new();
    }
    if file != "mod.rs" {
        module.extend(
            file.rsplit_once('.')
                .filter(|(_, ext)| ext.eq_ignore_ascii_case("rs"))
                .map(|(stem, _)| stem),
        );
    }
    module
}
