# Requirements for krill team agents

The user talks to team agents and hands them work. A team has several agents, and agents request work from each other and return results.

- krill must have an assistant agent.
- Each agent, including the assistant, has one independent main session.
- Each agent manages work sessions per worktree inside a space. Ending a work session keeps the agent's main session.

First verify that work sessions can be created, messaged, interrupted and reconnected in a space. Then connect the assistant and the other team agents so that they use this feature.

## First implementation of the assistant

There is one assistant per krill server. The same assistant opens from the left sidebar on the Mac and from the team screen on a registered device. Registered devices can also reach the assistant's conversation and the connected work sessions.

When the first message is sent, the server creates a Git repository for the assistant in the local Orca and hides it from the space list. The assistant's main session starts in the main worktree of this repository with Codex's GPT-6.2 Sol model and High reasoning effort. The model can be changed in the model menu after the session is created. The server's SQLite stores the assistant's repository name and the device, worktree and session identifiers. Closing the tab does not end the main session. If the session is deleted in Orca, the conversation cannot be recovered from the stored identifiers alone.

Choosing a device, worktree and work session on the assistant screen passes that target to the assistant with the next request. Choosing a target does not send a message by itself. You can open a work session directly, or ask the assistant to check its status and pass on follow-up work. The actual lookups and delegation use the krill CLI and existing permission settings of the Mac where the assistant runs. The assistant reports after checking the results of the work and does not handle the user's approval requests for them.

Separating the main sessions of other team members from their work sessions comes in the next stage.
