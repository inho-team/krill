//! Line diffs shown when the user reviews a wiki change batch.

use std::fmt::Write as _;

/// Above this many line pairs the diff skips matching and shows a full replacement.
const MAX_CELLS: usize = 1_000_000;

/// Renders a unified diff from `old` to `new` as one hunk covering the whole file.
///
/// `None` stands for a missing file (`/dev/null`). Identical texts yield an empty string.
pub(crate) fn unified(path: &str, old: Option<&str>, new: Option<&str>) -> String {
    if old == new {
        return String::new();
    }
    let before: Vec<&str> = old.map(|text| text.lines().collect()).unwrap_or_default();
    let after: Vec<&str> = new.map(|text| text.lines().collect()).unwrap_or_default();
    let from = old.map_or_else(|| "/dev/null".to_owned(), |_| format!("a/{path}"));
    let to = new.map_or_else(|| "/dev/null".to_owned(), |_| format!("b/{path}"));
    let mut out = format!("--- {from}\n+++ {to}\n");
    let _ = writeln!(
        out,
        "@@ -{} +{} @@",
        range(before.len()),
        range(after.len())
    );
    for (mark, line) in script(&before, &after) {
        out.push(mark);
        out.push_str(line);
        out.push('\n');
    }
    out
}

fn range(count: usize) -> String {
    if count == 0 {
        "0,0".to_owned()
    } else {
        format!("1,{count}")
    }
}

/// Returns each line marked ` ` (kept), `-` (removed) or `+` (added), in file order.
fn script<'a>(before: &[&'a str], after: &[&'a str]) -> Vec<(char, &'a str)> {
    let width = after.len() + 1;
    let cells = (before.len() + 1).saturating_mul(width);
    if cells > MAX_CELLS {
        let removed = before.iter().map(|line| ('-', *line));
        return removed
            .chain(after.iter().map(|line| ('+', *line)))
            .collect();
    }
    let table = suffix_lcs(before, after);
    let at = |i: usize, j: usize| table.get(i * width + j).copied().unwrap_or(0);
    let mut out = Vec::with_capacity(before.len() + after.len());
    let (mut i, mut j) = (0, 0);
    loop {
        match (before.get(i), after.get(j)) {
            (Some(a), Some(b)) if a == b => {
                out.push((' ', *a));
                i += 1;
                j += 1;
            }
            (Some(a), Some(_)) if at(i + 1, j) >= at(i, j + 1) => {
                out.push(('-', *a));
                i += 1;
            }
            (_, Some(b)) => {
                out.push(('+', *b));
                j += 1;
            }
            (Some(a), None) => {
                out.push(('-', *a));
                i += 1;
            }
            (None, None) => return out,
        }
    }
}

/// Builds the table of longest common subsequence lengths of every pair of suffixes.
fn suffix_lcs(before: &[&str], after: &[&str]) -> Vec<u32> {
    let width = after.len() + 1;
    let mut table = vec![0_u32; (before.len() + 1) * width];
    for (i, a) in before.iter().enumerate().rev() {
        for (j, b) in after.iter().enumerate().rev() {
            let value = if a == b {
                table.get((i + 1) * width + j + 1).copied().unwrap_or(0) + 1
            } else {
                let down = table.get((i + 1) * width + j).copied().unwrap_or(0);
                let right = table.get(i * width + j + 1).copied().unwrap_or(0);
                down.max(right)
            };
            if let Some(cell) = table.get_mut(i * width + j) {
                *cell = value;
            }
        }
    }
    table
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn update_keeps_common_lines() {
        let diff = unified(
            "pages/a.md",
            Some("one\ntwo\nthree\n"),
            Some("one\n2\nthree\n"),
        );
        assert_eq!(
            diff,
            "--- a/pages/a.md\n+++ b/pages/a.md\n@@ -1,3 +1,3 @@\n one\n-two\n+2\n three\n"
        );
    }

    #[test]
    fn create_and_delete_use_dev_null() {
        assert_eq!(
            unified("pages/a.md", None, Some("x\n")),
            "--- /dev/null\n+++ b/pages/a.md\n@@ -0,0 +1,1 @@\n+x\n"
        );
        assert_eq!(
            unified("pages/a.md", Some("x\n"), None),
            "--- a/pages/a.md\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-x\n"
        );
        assert_eq!(unified("pages/a.md", Some("x"), Some("x")), "");
    }
}
