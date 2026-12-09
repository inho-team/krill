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
}

/// Builds the worker's prompt, including a typed lead before the pasted brief.
pub fn worker_preamble(brief: &DispatchPreamble<'_>) -> String {
    let DispatchPreamble {
        task_id,
        dispatch_id,
        task,
    } = brief;
    let task_arg = shell_word(task_id);
    let dispatch_arg = shell_word(dispatch_id);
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

=== TASK ===
{task}"#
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
    use super::{DispatchPreamble, pointer_text, worker_preamble};

    #[test]
    fn worker_preamble_snapshot() {
        let prompt = worker_preamble(&DispatchPreamble {
            task_id: "task-42",
            dispatch_id: "dispatch-7",
            task: "Verify the output.\nReport the result.",
        });
        assert_eq!(prompt, include_str!("preamble.snapshot").trim_end());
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
