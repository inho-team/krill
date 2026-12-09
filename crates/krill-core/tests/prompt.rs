//! Response card parsing against sanitized live screens.

use krill_core::prompt::read;
use krill_protocol::agent::PromptKind;
use krill_protocol::api::AgentKind;

#[test]
fn claude_permission_options_parsed() {
    let screen = include_str!("fixtures/prompt/claude-2.1.332-permission.txt");
    let card = read(AgentKind::Claude, screen).unwrap();
    assert_eq!(card.kind, PromptKind::Permission);
    assert!(card.body.iter().any(|line| line == "[command]"));
    assert_eq!(
        card.options
            .iter()
            .map(|option| (option.index, option.label.as_str()))
            .collect::<Vec<_>>(),
        [(1, "Yes"), (2, "No")]
    );
}

#[test]
fn codex_approval_options_parsed() {
    let screen = include_str!("fixtures/prompt/codex-0.174.0-approval.txt");
    let card = read(AgentKind::Codex, screen).unwrap();
    assert_eq!(card.kind, PromptKind::Permission);
    assert!(card.body.iter().any(|line| line == "$ [command]"));
    assert_eq!(
        card.options
            .iter()
            .map(|option| (option.index, option.label.as_str()))
            .collect::<Vec<_>>(),
        [
            (1, "Yes, proceed (y)"),
            (
                2,
                "Yes, and don't ask again for commands that start with `[command]` (p)"
            ),
            (3, "No, and tell Codex what to do differently (esc)"),
        ]
    );
}

#[test]
fn unrecognized_dialog_has_no_options() {
    for options in [
        "2. Yes\n3. No",
        "1. Yes\n3. No",
        "Yes\nNo",
        "1. Yes\n2. No\n10. Maybe",
    ] {
        let screen = format!("Do you want to proceed?\n{options}");
        assert!(read(AgentKind::Claude, &screen).unwrap().options.is_empty());
    }
    assert!(read(AgentKind::Codex, "Arbitrary output\n1. Yes\n2. No").is_none());
}

#[test]
fn captured_question_forms_have_numbered_options() {
    let claude = include_str!("fixtures/prompt/claude-2.1.332-question.txt");
    let codex = include_str!("fixtures/prompt/codex-0.174.0-question.txt");
    for (agent, screen, count) in [(AgentKind::Claude, claude, 5), (AgentKind::Codex, codex, 4)] {
        let card = read(agent, screen).unwrap();
        assert_eq!(card.kind, PromptKind::Question);
        assert_eq!(card.options.len(), count);
        assert_eq!(card.title, "Which [option] should I choose?");
    }
}
