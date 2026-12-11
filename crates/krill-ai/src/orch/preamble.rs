//! Worker launch and mailbox pointer text.

use krill_protocol::api::TermId;

/// The brief and its dispatch-scoped identity.
pub struct DispatchPreamble<'a> {
    /// Task being assigned.
    pub task_id: &'a str,
    /// Dispatch that is authorized to complete this task.
    pub dispatch_id: &'a str,
    /// Work to carry out.
    pub task: &'a str,
    /// Effective rules for a fenced task.
    pub contract: Option<ContractText<'a>>,
}

/// Path restrictions and completion commands shown to a fenced worker.
pub struct ContractText<'a> {
    /// Paths the worker may edit.
    pub allow: &'a [String],
    /// Final set of forbidden paths.
    pub deny: &'a [String],
    /// Commands Krill runs to verify completion.
    pub done_cmds: &'a [String],
}

/// Builds the worker's prompt, including a typed lead before the pasted brief.
pub fn worker_preamble(brief: &DispatchPreamble<'_>) -> String {
    let DispatchPreamble {
        task_id,
        dispatch_id,
        task,
        contract,
    } = brief;
    let task_arg = shell_word(task_id);
    let dispatch_arg = shell_word(dispatch_id);
    let contract = contract.as_ref().map(contract_section).unwrap_or_default();
    format!(
        r#"Please carry out this task from my Krill coordinator by following the brief I pasted below.

You are working inside Krill as a dispatched worker.
Your task ID is: {task_id}
Your dispatch ID is: {dispatch_id}

Use Krill to reach your coordinator. It cannot see this terminal's conversation.
If you need a decision, send one question and end your turn. Krill wakes you when the answer arrives.
If you are blocked and the coordinator must act, send an escalation.
Report completion exactly once. State what you did, what you found, and what remains.
Use succeeded if you completed the assigned work, even if you found problems. Use failed if you could not complete it.

=== CLI COMMANDS ===

krill orchestration check
krill orchestration ask --question "<your question>"
krill orchestration send --type escalation --subject "Blocked: <reason>" --body "<details>" --task-id {task_arg} --dispatch-id {dispatch_arg}
krill orchestration send --type worker_done --subject "<short status>" --body "<summary>" --task-id {task_arg} --dispatch-id {dispatch_arg} --outcome succeeded
krill orchestration send --type worker_done --subject "<short status>" --body "<summary>" --task-id {task_arg} --dispatch-id {dispatch_arg} --outcome failed

=== AFTER YOU SEND worker_done ===

End the turn and return to an idle prompt. Do not exit the shell, start other work, or poll with krill orchestration check.
Krill closes this terminal about two minutes after worker_done unless it was started with --keep-open.
Follow a later assignment under the Task and Dispatch IDs in its new preamble.

{contract}=== TASK ===
{task}"#
    )
}

fn contract_section(contract: &ContractText<'_>) -> String {
    let allow = if contract.allow.is_empty() {
        "any path not forbidden below".into()
    } else {
        contract.allow.join(", ")
    };
    let deny = contract.deny.join(", ");
    let commands = if contract.done_cmds.is_empty() {
        String::new()
    } else {
        format!("  {}\n", contract.done_cmds.join("\n  "))
    };
    format!(
        "=== CONTRACT ===
Edit only these paths: {allow}
Never edit: {deny}
Do not delete or disable existing tests. Do not add, remove or upgrade packages or lock files.
Krill checks your diff and runs these commands in your worktree after worker_done:
{commands}Run them yourself before reporting. If a check fails, Krill sends you the failure once so you can fix it.
If the contract blocks the task, send an escalation instead of working around it.

"
    )
}

/// Formats the multiline text inserted into the PTY before Enter is sent.
pub fn pointer_text(terminal: TermId, unread: u64) -> String {
    let noun = if unread == 1 { "message" } else { "messages" };
    format!(
        "\nYou have {unread} krill orchestration {noun}. Run `krill orchestration check --terminal {terminal}`.\n"
    )
}

fn shell_word(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\"'\"'"))
}

#[cfg(test)]
mod tests {
    use super::{ContractText, DispatchPreamble, pointer_text, worker_preamble};

    #[test]
    fn worker_preamble_snapshot() {
        let prompt = worker_preamble(&DispatchPreamble {
            task_id: "task-42",
            dispatch_id: "dispatch-7",
            task: "Verify the output.\nReport the result.",
            contract: None,
        });
        assert_eq!(prompt, include_str!("preamble.snapshot").trim_end());
    }

    #[test]
    fn fenced_preamble_snapshot() {
        let prompt = worker_preamble(&DispatchPreamble {
            task_id: "task-42",
            dispatch_id: "dispatch-7",
            task: "Verify the output.\nReport the result.",
            contract: Some(ContractText {
                allow: &[],
                deny: &["src/types.rs".into(), "schema/".into(), "krill.toml".into()],
                done_cmds: &["cargo fmt --check".into(), "cargo test -p example".into()],
            }),
        });
        assert_eq!(prompt, include_str!("preamble_fenced.snapshot").trim_end());
    }

    #[test]
    fn pointer_text_snapshot() {
        assert_eq!(
            pointer_text(42, 1),
            "\nYou have 1 krill orchestration message. Run `krill orchestration check --terminal 42`.\n"
        );
        assert_eq!(
            pointer_text(42, 2),
            "\nYou have 2 krill orchestration messages. Run `krill orchestration check --terminal 42`.\n"
        );
    }
}
