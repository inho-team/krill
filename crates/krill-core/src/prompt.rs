//! Conservative response card parsing from a rendered terminal screen.

use std::fmt::Write as _;

use krill_protocol::agent::{Prompt, PromptKind, PromptOption};
use krill_protocol::api::AgentKind;
use sha2::{Digest, Sha256};

const LINES: usize = 30;
const BODY_LINES: usize = 12;
const BODY_CHARS: usize = 200;
const LABEL_BYTES: usize = 1024;

/// Reads a recognized dialog from the latest screen rows.
///
/// Unknown dialogs return `None`. An ambiguous option list produces a card with no options.
#[must_use]
pub fn read(agent: AgentKind, screen: &str) -> Option<Prompt> {
    let mut lines: Vec<_> = screen.lines().rev().take(LINES).map(str::trim).collect();
    lines.reverse();
    let (index, kind) = lines
        .iter()
        .enumerate()
        .rev()
        .find_map(|(index, _)| heading(agent, &lines, index).map(|kind| (index, kind)))?;
    let title: String = lines.get(index)?.chars().take(BODY_CHARS).collect();
    let following = lines.get(index + 1..)?;
    let option_start = following.iter().position(|line| number_like(line));
    let start = body_start(agent, kind, lines.get(..index)?);
    let preceding = lines.get(start..index)?.iter();
    let body: Vec<String> = preceding
        .chain(
            following
                .iter()
                .take(option_start.unwrap_or(following.len())),
        )
        .take_while(|line| !footer(line))
        .filter(|line| !line.is_empty() && !divider(line))
        .take(BODY_LINES)
        .map(|line| line.chars().take(BODY_CHARS).collect())
        .collect();
    let options = option_start
        .and_then(|start| following.get(start..))
        .and_then(|rows| options(rows, kind))
        .unwrap_or_default();
    let dialog = serde_json::to_vec(&(kind, &title, &body, &options)).ok()?;
    let mut fingerprint = String::with_capacity(16);
    for byte in Sha256::digest(dialog).iter().take(8) {
        write!(fingerprint, "{byte:02x}").ok()?;
    }
    Some(Prompt {
        kind,
        title,
        body,
        options,
        fingerprint,
    })
}

fn heading(agent: AgentKind, lines: &[&str], index: usize) -> Option<PromptKind> {
    let line = *lines.get(index)?;
    let question =
        match agent {
            AgentKind::Claude if line == "Do you want to proceed?" => {
                return Some(PromptKind::Permission);
            }
            AgentKind::Codex if line == "Would you like to run the following command?" => {
                return Some(PromptKind::Permission);
            }
            AgentKind::Claude => lines.get(..index)?.iter().rev().take(3).any(|row| {
                row.starts_with(['☐', '☑']) || row.starts_with('←') && row.contains('☐')
            }),
            AgentKind::Codex => lines
                .get(index.checked_sub(1)?)?
                .strip_prefix("Question ")
                .is_some_and(|text| {
                    text.as_bytes().first().is_some_and(u8::is_ascii_digit) && text.contains('/')
                }),
        };
    (question && line.ends_with('?')).then_some(PromptKind::Question)
}

fn body_start(agent: AgentKind, kind: PromptKind, prior: &[&str]) -> usize {
    if agent == AgentKind::Claude && kind == PromptKind::Permission {
        let first = prior.len().saturating_sub(BODY_LINES);
        if let Some(relative) = prior.get(first..).and_then(|rows| {
            rows.iter().rposition(|row| {
                matches!(
                    *row,
                    "Bash command" | "Edit file" | "Write file" | "Read file"
                )
            })
        }) {
            return first + relative;
        }
    }
    prior.len()
}

fn divider(line: &str) -> bool {
    line.chars().all(|c| matches!(c, '─' | '╌' | '━' | ' '))
}

fn footer(line: &str) -> bool {
    [
        "Esc to cancel",
        "Press enter to confirm",
        "Enter to select",
        "tab to add notes",
    ]
    .iter()
    .any(|prefix| line.starts_with(prefix))
}

fn deselect(line: &str) -> &str {
    line.strip_prefix(['❯', '›', '>'])
        .map_or(line, str::trim_start)
}

fn number_like(line: &str) -> bool {
    deselect(line)
        .as_bytes()
        .first()
        .is_some_and(u8::is_ascii_digit)
}

fn options(rows: &[&str], kind: PromptKind) -> Option<Vec<PromptOption>> {
    let rows = rows.iter().take_while(|line| !footer(line));
    let options: Vec<_> = rows
        .filter_map(|line| {
            if number_like(line) {
                Some(option(line))
            } else if kind == PromptKind::Permission && !divider(line) {
                // A wrapped permission label cannot be compared faithfully to an earlier screen.
                Some(None)
            } else {
                None
            }
        })
        .collect::<Option<_>>()?;
    ((2..=9).contains(&options.len())
        && options
            .iter()
            .enumerate()
            .all(|(offset, option)| usize::from(option.index) == offset + 1))
    .then_some(options)
}

fn option(line: &str) -> Option<PromptOption> {
    let (index, label) = deselect(line).split_once('.')?;
    let [index] = *index.as_bytes() else {
        return None;
    };
    let index = index
        .checked_sub(b'0')
        .filter(|index| (1..=9).contains(index))?;
    if !label.starts_with(char::is_whitespace) {
        return None;
    }
    let label = label.trim();
    if label.is_empty() || label.len() > LABEL_BYTES {
        return None;
    }
    Some(PromptOption {
        index,
        label: label.to_owned(),
    })
}
