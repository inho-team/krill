# krill commands and skills, stage 6-1: chat visuals and Markdown

- Date: 2026-12-20
- Status: approved (user, 2026-12-20)
- Previous stage: [stage 5 handing out work](2026-12-20-krill-cli-tasks-design.md)
- Next: 6-2 computer control (separate design)

## Intent

See the charts, diagrams, tables and mockups an agent puts in an answer directly in the krill chat. Written answers also show headings, lists, tables and code in a readable way. The same in the Mac window and on the phone.

Neither works today. krill chat shows answers character by character, so `**bold**` and `| table |` appear as symbols, and in place of a visual there is one line, `::orca-visual{file="…"}`.

## Approach

| Method | Verdict |
| --- | --- |
| **A. krill reads and shows the visuals orca already has agents make** | Chosen (user). Agents keep doing what they do, and no new skill is needed. Visuals in older chats also appear if their files remain. Terminal agents cannot use it |
| B. Upload visuals with a krill-only skill and command | Works without orca, and terminal agents can use it. But it needs new storage and commands, and the visuals do not show in the orca app |

If this is widened to B later, the screen part is used as is.

Markdown uses `react-markdown`, `remark-gfm` and `remark-cjk-friendly`, the combination orca also uses. Building it by hand means many edge cases in tables and nested lists. `remark-cjk-friendly` prevents bold from failing in Korean when a particle follows directly, as in `**굵게**는` (the word "bold" plus a topic particle).

## Confirmed facts

- When orca starts a chat agent, it gives it a visuals skill and a folder just for that chat (`ORCA_CHAT_SCRATCH_DIR`). The agent writes HTML in that folder and puts `::orca-visual{file="name.html" title="title"}` on a line of its answer.
- `agentSession.readVisual` takes only a session ID and a file name and returns the HTML in that chat's folder. The limit is 512KB, and paths outside the folder and symbolic links are refused. It can be called over krill's connections on the local Mac, the remote Mac and the Windows host (confirmed up to the refusal by asking for a missing file). A real visual has not been read yet.
- Local images inside a visual are read separately with `agentSession.readVisualImage`. Large images arrive in several parts.
- orca shows a visual in a `sandbox="allow-scripts"` frame and restricts it with a policy (CSP). External resources are allowed only from six fixed addresses, and in visuals that use local images both external resources and the visual's own scripts are blocked.
- krill's screens have no CSP. The desktop app blocks navigation only of the main screen (`will-navigate`) and not of frames inside it.
- The chat scrolls to the bottom only when new text arrives. If a visual loads late and grows in height, it does not follow to the bottom.

## How it looks

```text
 C  Here is last week's latency. Seoul is the fastest.

    Latency by region                         [Reload] [Expand]
    ┌──────────────────────────────────────────────────┐
    │  ███████ Tokyo 82ms                               │
    │  ███ Seoul     31ms                               │
    └──────────────────────────────────────────────────┘

    • The cache is off in Tokyo.
```

### Visuals

- A visual appears where its line was in the answer. Its width matches the answer, and its height fits the content (80–4000px; beyond that it scrolls inside the frame).
- Without a title, the file name is used. Tool buttons sit on the title row.
- **Expand** shows the same visual in a window that covers the screen. Esc or Close returns.
- **Reload** reads the file again. Use it when the agent changed the same file.
- It follows krill's light and dark theme colors and changes in place when the theme changes.
- Pressing a link in a visual opens it the same way as a link in the chat. The frame itself never goes to another address.
- While the answer is still being written, the visual appears after its line is complete.

If it cannot be shown, one line in its place gives the reason.

| Situation | Text |
| --- | --- |
| The file is missing | The visual file is missing. |
| It is too large or not a text file | This visual can't be opened (too large or not HTML). |
| The device is disconnected or it could not be read | Couldn't read the visual. `[Try again]` |
| An answer has more than eight visuals | From the ninth, "Too many visuals, so this one isn't shown." and the file name |
| That device's orca does not know this feature | Update orca on this device to see it. |

### Markdown

- Applied only to agent answers. Text written by the user, tool output and approval text appear as plain characters, as now.
- Formats headings, bold, italics, strikethrough, lists and task lists, quotes, tables, dividers, links, inline code and code blocks.
- Headings in an answer are shown small to fit the chat. A single line break appears as a line break, as now.
- Wide tables and code blocks scroll sideways inside themselves. The whole chat does not shift sideways.
- Code blocks have the language name and a **Copy** button.
- Only `http` and `https` links can be pressed, and they open in the system browser or a new tab. The rest appear as text.
- HTML in an answer is not run and appears as text. `![](address)` images are not loaded and appear as links. Just viewing an answer must not send any request outside.

## How it is built

```text
orca ──answer text──▶ orca-client: splits into text and visuals ──▶ server ──▶ web: text as Markdown, visuals in an isolated frame
     ◀─readVisual, readVisualImage── server ◀──GET visual── web
```

- **orca-client:** the only place that knows the `::orca-visual` line. It splits an answer into a list of `{text}` and `{visual: file, title}`. Lines inside code blocks and malformed lines stay as text. The rules come from orca's MIT code and are noted in `NOTICE.md`.
- **protocol:** adds `parts` to `AgentItem`. `text` stays as it is, so notifications and other screens keep using it.
- **Server:** adds a path that reads one visual. It fills local images into the HTML and also reports whether images were used. Only screens that can view the chat (the Mac window and registered phones) use this path. It is not in `/cli/v1` for agents.
- **Web:** builds the frame, Markdown and expanded view. Only visuals near the screen are loaded; far ones are unloaded, keeping just their height. This stops visuals from piling up in a long chat.
- When the view is at the bottom and a visual grows, it stays at the bottom. While reading further up, it does not move.
- While an answer is being written, only changed items are redrawn.

## Safety

A visual is code written by an agent. The design assumes the agent may be tricked by a web page or repository text into writing bad code, and blocks it.

- Only `sandbox="allow-scripts"` is given. It cannot reach krill's cookies, storage, screens or command paths.
- Network requests, forms, new windows and nested frames are blocked. External scripts, fonts and images are allowed only from the same six addresses as in orca.
- Visuals that use local images have both external addresses and their own scripts blocked. Image content cannot leave.
- The frame cannot navigate itself to another address. On desktop the app blocks it, and on phones and browsers the CSP of the krill screen (`frame-src`) does.
- From frame messages, only height and opening links are accepted, and only when the sending frame and a per-visual mark both match. Only links a person pressed are opened, as `http` or `https`.
- HTML, file paths and titles are not logged.

Remaining risk: a short text could be carried in the request that fetches a script from an allowed address. This is the same level as orca, and such a visual cannot read local images or krill information, so it is accepted.

## My calls

- No new skill is created. The skill orca provides is enough.
- Syntax coloring, math and Mermaid code blocks are not included. Diagrams can be drawn as visuals, and coloring makes the screen bundle much larger.
- `krill session read` keeps printing the original line. The file name is more useful to an agent.
- Visuals are not stored separately in krill. They disappear with the chat when it is deleted.

## Not in this round

Sharing and downloading visuals, sending values from a visual to the chat, visuals from terminal agents, previews of external images in answers, opening files by pressing a path, Markdown in user text.

## To check in the first implementation task

If any of these fails, stop and decide again.

1. Read a visual made by a test chat, and a local image inside it, on the local Mac and the remote Mac. The Windows host has its agent signed out, so do as much as possible there.
2. In a chat that ran `/clear`, read all visuals from before and after. If that fails, show only the readable side and give the reason for the rest.
3. In Electron, Safari on the Mac, iOS Safari and Android Chrome, the isolated frame still loads with `frame-src` blocking, and the frame's navigation is blocked.

## Done when

- Just telling the agent of a test chat "show it as a chart" makes a chart appear in place in the Mac window and on the phone.
- Changing the theme changes the visual. Expand, Reload and links work.
- The same holds in a chat on the remote Mac.
- Test visuals that try to read cookies, call krill paths, make external requests or go to another address are all blocked.
- An answer with tables, nested lists, code blocks and bold text with Korean particles displays correctly in the Mac window and on the phone, and the chat does not shift sideways.
- Scrolling up and down through a chat with 20 visuals does not freeze the screen. The increase in the screen bundle size is recorded in the results document.
