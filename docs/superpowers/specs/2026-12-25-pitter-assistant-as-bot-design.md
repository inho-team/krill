# Treating the assistant like other bots (item 8, stage 2)

Status: B1 is implemented in #194 and B2 in `feat/assistant-work`. The user confirmed the three decisions below (2026-12-25).

Stage 1 (#125) only put the assistant at the top of the Bots list; storage and running are still separate. Stage 2 lets the assistant use settings, teams, tickets and workflows too.

## Current differences

| Item | Bot (`Member`) | Assistant |
| --- | --- | --- |
| Storage | `members` table, has an id | `assistant` (session binding), `assistant_home` (repository name). No id |
| Name, color, engine, model, personality, instructions | The user edits them | Fixed in code. Codex, `gpt-6.2-sol`, effort High |
| Starting | `agent.create` + `memberId`. A worktree is chosen | `agent.assistant`. The main worktree of its own hidden repository |
| Closing the conversation | Works | The server blocks it |
| Teams, ticket assignee, workflows, channels | Work | It has no id, so it cannot be chosen |

The web branches on `tab.assistant` and the phone on `Who.assistant`.

## Decided approach

### 1. Put the assistant in the bot list, but leave out the main conversation's binding

At first the plan was to create a row in the `members` table and move the old session binding. While implementing, this changed to not moving it. A workflow continues in a member's conversation only when there is a `member.session`, so listing the assistant without a `session` makes its work always run in a separately opened session.

- Settings are kept in `assistant.profile` in `settings`. The DB version stays the same, so older apps can open it too.
- The assistant is added at the end of `TeamsSnapshot.members` with the id `assistant`. It has no `session`.
- The main conversation is sent separately as `TeamsSnapshot.assistant` and the settings as `assistantBot`. Older phone apps still find the assistant, but phone apps older than this version show the assistant once more in the bot list.
- Effort goes in `Member.effort?`. Only the assistant sets it for now.

### 2. It cannot be deleted, and the base instructions stay

- The server refuses deletion and the screen shows no button.
- Name, color, role, personality, model and effort can be edited.
- The assistant's base instructions (delegation rules, not approving on the user's behalf) stay in code, and the instructions the user writes are added after them. The screen shows the base instructions read-only.
- Changes to the engine and instructions apply from the next conversation opened. The assistant's main conversation cannot be closed, so `Start a new conversation` is added. The previous conversation is not closed. The assistant's repository is hidden and does not appear in the web's space list, so the latest 20 are remembered and reopened from the settings window.

### 3. Assigned work is not mixed into the main conversation

Today a workflow sends its instructions into a bot's conversation if its session is open (`agent` in `workflow-engine.ts`). If the assistant were added as is, step instructions and answers would cut into the user's main conversation, and `bindSession` could change the main conversation's binding.

- Workflow steps, channel requests and schedules assigned to the assistant always run in a separately opened session. Steps that only talk use the current text-only run, and steps that edit files use an isolated run with a chosen worktree.
- If a step that edits files has no worktree, it is not sent to the assistant's hidden repository and stops with `Choose a worktree to run in`.
- `bindSession` does not change the assistant's binding. Only `Start a new conversation` changes it.
- An `agent.create` opened directly for the assistant, as when starting a ticket, becomes a separately opened session in the chosen worktree, and the main conversation's binding stays.

### 4. Teams, tickets, channels

- It can be chosen as a ticket assignee and team member. Assigning a ticket does not start work by itself. As with bots now, a workflow starts it.
- The assistant is not added automatically when a new team is created.
- It can also be chosen as the lead.
- When called in a channel, it answers in the separately opened session of section 3.
- Its rights do not grow. What it can do through the CLI follows the current device and worktree permission settings.

### 5. Screens

- The bot settings window is used for the assistant too. Delete is hidden, and the base instructions and `Start a new conversation` are added.
- The assistant appears only once, at the top of the Bots list and at the top of DMs. When added to a team, it does not appear again under the team, but it does appear among the members on the team screen.
- The phone's assistant-only branch (`Who.assistant`) remains only for creating the first conversation.

## Order of work

| Bundle | Content | What to try |
| --- | --- | --- |
| B1 | Settings window, `effort`, `Start a new conversation` (web and phone). #194 | Change the name, model and instructions and start a new conversation |
| B2 | Separately opened sessions (section 3), choosing it as ticket assignee, in teams, as lead, in workflows and in channels | Whether work stays out of the main conversation |
| B3 | The assistant owning tools (postponed in item 6 of the `pitter-bot-tools` design) | Decided after using B2 |

## To test

- Running a step or ticket assigned to the assistant sends nothing to the main conversation, and its binding stays.
- Deleting the assistant and closing its main conversation are refused.
- The assistant appears only once in the bot list, and it appears where bots are chosen.

## To be confirmed

All three were built as recommended, and the user confirmed them (2026-12-25).

1. **Separating assigned work from the main conversation (section 3).** Recommended. The main conversation stays clean, but it does not directly remember the content of work assigned to the assistant. When asked, the assistant finds and reads that session with the CLI.
2. **Keeping the base instructions fixed (section 2).** Recommended. If they could be edited, even the rule against approving on the user's behalf could be removed.
3. **Allowing it to be chosen as the lead (section 4).** Recommended. No reason was found to block it.

## Out of scope

- Having two or more assistants.
- The assistant having main conversations on several devices.
- Renaming the stored name `krill-assistant-*`. Handled together with stage D of the internal rename.
