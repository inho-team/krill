# krill design mockup specification

Source: "krill ADE layout improvements" in Drive (krill.html, 2026-12-14)

This document turns the krill UI mockup made by the user into a specification that serves as the basis for implementation and review. The earlier native (gpui) implementation drifted from the mockup, so the next implementation follows the numbers, colors, texts and states of this document as they are. The numbers were taken directly from the inline styles and CSS variables of the mockup HTML. Content that is not in the source and was inferred from the screen or the context is marked "(assumption)".

## Summary

1. The mockup has 29 screens: 12 desktop (1440×900), 16 mobile (390×844) and 1 logo sheet. All desktop screens draw the same single component (`Main`) with only a different initial state, and the mobile screens draw one component (`Mobile`) in the same way. The chrome shared between screens is therefore identical down to the numbers.
2. The desktop frame is a 48px header at the top, a 260px left panel (Agents and Spaces tabs), the work area in the center (40px tab row), a 340px right panel (Tickets, Files and Git tabs) and a 30px status bar at the bottom. The mobile frame is a large title header and a floating pill of 3 bottom tabs (Teams, Tickets, Spaces), and session screens use a header with a back button and a horizontal tab strip.
3. The product concept is a "team of agents". Members with Korean names (서하 Seoha, 태오 Taeo, 하린 Harin, 민재 Minjae, 도윤 Doyun, 지안 Jian) belong to teams (Release, Platform, Docs), and each has an engine (Claude Code, Codex, Gemini CLI) and a status (Needs you, In progress, Done, Idle). Work is passed around as tickets (`KRL-xx`), and each team and agent has a node-based workflow.
4. The colors are 36 CSS variables (two sets, dark and light) and a few hard-coded colors. The default accent color is `#E8B86B` (amber), and it does not change in light mode. The fonts are Inter + Noto Sans KR (UI) and JetBrains Mono (code).
5. Nearly all UI text on screen is English, and only the member names are Korean. Items that the mockup alone cannot settle, such as whether to change the text to Korean or use the web fonts as they are, are collected as open questions in section 7.2.

---

## 1. Source and how to read it

### 1.1 List of screens

Each screen of the mockup draws the same component with different initial properties (props). For implementation, read these properties as "the state that enters that screen".

| ID | Title | Size | Component and initial props |
|---|---|---|---|
| `ce2d926c` | Desktop · Terminal | 1440×900 | `Main` defaults (`initialTab="term"`, Tickets on the right) |
| `dfa57a3b` | Desktop · Agent | 1440×900 | `initial-tab="chat"` |
| `e592074b` | Desktop · Browser | 1440×900 | `initial-tab="browser"` |
| `ec1dd073` | Desktop · Git panel | 1440×900 | `initial-tab="term"`, `initial-rtab="git"` |
| `cf1d2519` | Desktop · + New tab menu | 1440×900 | `initial-menu=true`, `initial-tab="term"` |
| `124a1d0a` | Desktop · Member (bot) settings | 1440×900 | `initial-bot=true` (Seoha) |
| `444687ac` | Desktop · Kanban board | 1440×900 | `initial-kanban=true` |
| `7416a9cc` | Desktop · Light mode | 1440×900 | `initial-theme="light"` |
| `ad0fbf1d` | Desktop · Settings | 1440×900 | `initial-settings=true` (Connected AI tab) |
| `ac391614` | Desktop · New team | 1440×900 | `initial-team-new=true` |
| `82a60330` | Desktop · Team workflow | 1440×900 | `initial-wf="team"` (Release) |
| `e9b8c9f4` | Desktop · Agent workflow | 1440×900 | `initial-wf="agent"` (Seoha) |
| `9a2f3c60` | Mobile · Team | 390×844 | `Mobile` defaults (`screen="agents"`) |
| `4edadf07` | Mobile · Session terminal | 390×844 | `screen="term"` |
| `f3ee5817` | Mobile · Session agent | 390×844 | `screen="chat"` |
| `44c230af` | Mobile · Session browser | 390×844 | `screen="browser"` |
| `2789fd62` | Mobile · Tickets | 390×844 | `screen="tickets"` |
| `61bba142` | Mobile · Spaces | 390×844 | `screen="spaces"` |
| `8de3a719` | Mobile · Changes | 390×844 | `screen="git"` |
| `72c075a8` | Mobile · + New tab sheet | 390×844 | `screen="term"`, `sheet=true` |
| `1345f409` | Mobile · Member settings | 390×844 | `bot-edit=true` (Seoha) |
| `99fbb3f5` | Mobile · Kanban board | 390×844 | `screen="tickets"`, `kanban=true` |
| `f7b04e16` | Mobile · Light mode | 390×844 | `theme="light"` (team screen) |
| `1261ec55` | Mobile · Light session | 390×844 | `theme="light"`, `screen="chat"` |
| `f5eae59e` | Mobile · Settings | 390×844 | `settings=true` |
| `1c815543` | Mobile · New team | 390×844 | `team-new=true` |
| `3870d656` | Mobile · Team workflow | 390×844 | `wf="team"` |
| `c5f57014` | Mobile · Agent workflow | 390×844 | `wf="agent"` |
| `b7f637b2` | Logo | 1440×640 | Separate sheet |

Both components also have an `accent` prop. The default is `#E8B86B`, and the choices are `#E8B86B`, `#8FB4FF`, `#7FD1A0` and `#C9A2F2`. Every screen of the mockup was drawn with the default.

### 1.2 Notation in this document

- `var(--x)` is a color token from chapter 2. For the dark and light values, see the table in section 2.1.
- `accent` is the accent color prop (`#E8B86B` by default).
- Sizes are CSS px. "h36" is a height of 36px, "r8" a corner radius of 8px, and "p 12 14" padding (12 top and bottom, 14 left and right). "12/600" is a font size of 12px with weight 600.
- Texts are carried over from the mockup unchanged, in quotes or code formatting. The middle dot (`·`), ellipsis (`…`) and arrows (`→`, `↑`, `↓`) are also as in the original.
- Real accounts, host names and internal IPs that were in the mockup are personal information, so they were replaced with placeholders such as `<host>`, `<account>` and `100.x.x.x`. The implementation uses the real values given by the daemon.

---

## 2. Overview

### 2.1 Information architecture

```
Desktop
┌ Header 48 ─ logo·krill ─────────────────────── Needs you 2 · ⚙ ┐
├ Left 260 ──────┬ Center (the rest) ──────────┬ Right 340 ──────┤
│ Agents | Spaces│ Tab row 40: tabs + ＋ … ⧉ ⋯ │ Tickets|Files|Git│
│  Team > Members│ Tab body: terminal/agent/browser│ List·panel    │
├────────────────┴─────────────────────────────┴─────────────────┤
└ Status bar 30 ─ version · usage C/X/G · ↻ ──── ☕ · servers · terminals · daemons ┘

Mobile
Tab screens: large title (Teams/Tickets/Spaces/Changes) + Git·⚙·🔍 → body → floating bottom tabs (Teams·Tickets·Spaces)
Session screens: ‹ name/path ⋮ → horizontal tab strip + ＋ → terminal/agent/browser
Full screen overlays: settings, kanban, workflow / bottom sheets: new tab, member settings, new team
```

| Area | Desktop | Mobile |
|---|---|---|
| List of teams and members | Agents tab of the left panel | Teams bottom tab |
| Spaces (repositories and worktrees) | Spaces tab of the left panel | Spaces bottom tab |
| Session tabs (terminal, agent, browser) | Tab row in the center | Horizontal tab strip of the session screen |
| Tickets | Tickets tab of the right panel, kanban dialog | Tickets bottom tab, full screen kanban |
| Files | Files tab of the right panel | None |
| Git | Git tab of the right panel | Git icon in the header → Changes screen |
| Usage | C/X/G chips in the status bar, Connected AI in settings | Usage card at the top of the team screen, settings |
| Settings | Header ⚙ → dialog (4 sections) | Header ⚙ → full screen |
| Workflow | Workflow button on team and member rows → full screen node editor | "Workflow" in the team header → list of steps |

### 2.2 Concepts the mockup assumes

| Concept | How it appears in the mockup |
|---|---|
| Team | `Release` (3 people), `Platform` (2), `Docs` (1). Teams collapse and expand, and each has a workflow. A new team has a color (purple, blue, green, orange) and a one-letter icon. |
| Member (bot) | Has a Korean name, an avatar with the first character of the name, a role, an engine, a status, a one-line message and assigned tickets. One person can belong to several teams, and the team lead is marked with ★ ("A member can be on several teams. The star marks the team lead."). |
| Engine | `Claude Code` (C, Anthropic), `Codex` (X, OpenAI), `Gemini CLI` (G, Google). Told apart by a square letter mark. |
| Status | `Needs you` (red), `In progress` (amber), `Done` (blue), `Idle` (gray), `Abort` (gray, does not appear on any screen). |
| Needs you | The state in which a person has to check or approve. It connects to the header pill "Needs you 2", the red dot on tabs, red messages, the kanban filter and the Human check node of workflows. |
| Ticket | `KRL-37` to `KRL-46`. Has a title, a key, a tag (GUI, Editor, Windows, Wiki, Release) and an assignee. The columns are To do, In progress, Review and Done. |
| Space | One repository (`krill`, `inho-team/krill`) and the tree of worktrees under it. Each worktree has the avatar of the member in charge. |
| Session tab | Terminal (`zsh · st`, `cargo build`), agent (`서하`, `도윤`), browser (`localhost:5173`). Agent tabs have a status dot. |
| Workflow | A graph of Trigger, Agent, Flow, Human and Action nodes. Variables (`$vars.*`, `$team.*`, `$env.*`, `$trigger.*`, `$node[...]`) are inserted with `{{ }}`. It has a run history ("Recent runs"). |
| Usage meters C/X/G | The % of the first limit per engine (C 62%, X 28%, G 34%). Red at 80% or more, the accent color at 60% or more, and green below that (for the bars). |
| caffeinate | A toggle with a cup icon in the status bar. It has the accent color when on (on by default). |
| Remote daemons | "3" in the status bar (plug icon), "Daemons · remote" in settings. This computer + 3 remote ones. |
| Phone-size sessions | First line of the mobile terminal "Phone size · restores 5 min after you leave", desktop setting "Restore phone-size sessions". |

### 2.3 Mockup data

Several screens use the same data. When comparing screens, use the values below as the reference.

**Members**

| Team | Name | First character | Avatar color | Role | Engine | Status | Message | Ticket |
|---|---|---|---|---|---|---|---|---|
| Release | 서하 (Seoha) | 서 | `#D0694A` | Release manager | claude | work | `Writing 0.3.1 release notes…` | KRL-40 |
| Release | 태오 (Taeo) | 태 | `#4B76D1` | Build engineer | claude | done | `Fixed recursive MSVC runtime DLL search` | KRL-37 |
| Release | 하린 (Harin) | 하 | `#348F63` | QA | gemini | idle | `Waiting for the next ticket` | KRL-38 |
| Platform | 민재 (Minjae) | 민 | `#8455C9` | Backend developer | claude | work | `Cleaning up crate dependencies` | KRL-42 |
| Platform | 도윤 (Doyun) | 도 | `#5B6675` | Windows engineer | codex | need | `Needs permission for a hands-on check` | KRL-44 |
| Docs | 지안 (Jian) | 지 | `#B8507A` | Docs reviewer | claude | need | `Which of the 3 wiki branches should I merge into?` | KRL-46 |

Seoha is the "currently selected member", so the row background is `var(--hover)`.

**Tickets**

| Key | Title | Tag | Assignee | Kanban column | Note |
|---|---|---|---|---|---|
| KRL-40 | Record 0.3.1 release notes and remote Mac · Windows host install results | Release | Seoha (C) | In progress | |
| KRL-42 | Clean up crate dependencies | GUI | Minjae (C) | In progress | Not in the list on the right |
| KRL-44 | Hands-on Windows check for orchestration tier slots | Windows | Doyun (X) | In progress | `Needs you` |
| KRL-41 | Verify open hands-on items in GUI plans 1·3–7 | GUI | Unassigned | To do | |
| KRL-45 | Editor plan 5 — hands-on check of repo search · replace | Editor | Unassigned | To do | Not in the mobile list |
| KRL-46 | Review and tidy wiki branches · bundles | Wiki | Jian (C) | To do | `Needs you` |
| KRL-43 | Review desktop 3b results | GUI | Harin (G) | Review | `PR #52` |
| KRL-37 | Find MSVC runtime DLLs recursively | Windows | Taeo (C) | Done | |
| KRL-38 | Record desktop 3b results | GUI | Harin (G) | Done | Only in the kanban |

**Session tabs** (in desktop order; mobile has no number 5)

| # | Kind | Name | Dot |
|---|---|---|---|
| 1 | term | `zsh · st` | None |
| 2 | chat | `서하` | work (accent color) |
| 3 | browser | `localhost:5173` | None |
| 4 | chat | `도윤` | need (`#F2685E`) |
| 5 | term | `cargo build` | None |

---

## 3. Design tokens

### 3.1 Color tokens

Both components use the same table. The root element gets the class `.kr`, or `.kr.light` in light mode. The role column lists where the token is actually used in the mockup.

| Token | Dark | Light | Role |
|---|---|---|---|
| `--engc` | `#E39A6B` | `#B4592C` | Text color of the Claude engine mark |
| `--bg` | `#0E0F12` | `#FAFAF8` | App background, center work area, active tab background, input background, kanban columns |
| `--panel` | `#121419` | `#F3F3F0` | Header, left and right panels, tab row, status bar, kanban and settings dialogs, top, left and right panels of the workflow |
| `--surface` | `#15171C` | `#FFFFFF` | Cards, composer, tool call cards, browser address bar, workflow nodes, segment background |
| `--hover` | `#1C1F26` | `#E9E9E5` | `.row` hover, selected member and worktree rows, stop button, remote ref chip |
| `--active` | `#1F2330` | `#E4E8F3` | Selected segment, settings menu and filter pill, user bubble, selected chips and cards, caffeinate on, selected commit |
| `--line` | `#23262D` | `#E2E2DE` | Default borders and dividers, progress bar background |
| `--line2` | `#2A2E36` | `#D5D5D0` | Button and input borders, menu dividers, dashed buttons, vertical tree guide lines, canvas dots |
| `--line3` | `#2E323B` | `#CFCFC9` | Menu, dialog and sheet borders, stop button border, remote ref border |
| `--line4` | `#3A3F49` | `#BDBDB6` | Tree guide characters (`├ └ │`), workflow edges and ports, sheet handle |
| `--text` | `#E6E8EC` | `#17181B` | Default text |
| `--text2` | `#D4D7DD` | `#2A2C31` | Terminal output, agent answers, cursor block |
| `--text3` | `#C9CDD4` | `#3A3D44` | Secondary titles, icon buttons, team names, labels |
| `--text4` | `#A9AFBA` | `#565B64` | Member messages (normal), chips that are off, secondary button text |
| `--muted` | `#8A909C` | `#6A6F79` | Counts, meta, inactive tabs, placeholder-like text |
| `--muted2` | `#6B717C` | `#8D9199` | Idle dot, merged branches, To do column dot |
| `--muted3` | `#5E636D` | `#A3A6AC` | Close × of inactive tabs (the faintest) |
| `--green` | `#7FD1A0` | `#1E8049` | Done (tools), Connected and Running, added (A), branch icon, Trigger |
| `--blue` | `#8FB4FF` | `#2D5BC9` | Done status, links, GUI tag, terminal shortcut text, Action |
| `--purple` | `#C9A2F2` | `#7442B8` | Review column, Wiki tag, variables, Flow, team icon |
| `--hash` | `#E8C468` | `#956800` | Commit hashes, `In progress` badge text, modified (M) |
| `--ref` | `#F08C7E` | `#B4432F` | Ref parentheses in the terminal log |
| `--redtext` | `#F59A92` | `#B3261E` | Needs you text, warning messages, dangerous actions |
| `--redbg` | `#2A1A1A` | `#FBE8E6` | Needs you badge and pill background, Human icon background |
| `--redrow` | `#1A1516` | `#FDF1F0` | Red row background (not used on any mockup screen) |
| `--redline` | `#5A2E2B` | `#F0C2BD` | Borders of dangerous buttons and the Not pushed chip |
| `--tagblue` | `#1E2638` | `#E5ECFB` | GUI tag, Done badge, Gemini mark background, Action icon background |
| `--taggreen` | `#22302A` | `#E2F3E8` | Editor tag, Trigger icon background |
| `--tagamber` | `#2D2418` | `#F9EDD8` | Windows tag, In progress badge, Claude mark background, tag ref chip |
| `--tagpurple` | `#2A2236` | `#EFE6F9` | Wiki tag, Flow icon background, variable chips, new team icon |
| `--taggray` | `#2A2A2A` | `#ECECE8` | Release tag, Idle badge, Codex mark background, unassigned mark, node type pill |
| `--amberline` | `#4A3A22` | `#E8CF9F` | Border of the mobile permission request card, border of the tag ref chip |
| `--amberbg` | `#2A2318` | `#F9EDD8` | Background of the desktop agent answer avatar |
| `--amberrow` | `#1F1A12` | `#FDF7EC` | Background of the mobile permission request card |
| `--menu` | `#1A1D23` | `#FFFFFF` | Popover menus, dialogs (member settings, new team), bottom sheets, mobile bottom tabs |

**Fixed colors that are not variables** (the same in light mode)

| Value | Use |
|---|---|
| `accent` `#E8B86B` | Top line and underline of active tabs, primary button background, work dot, selection border, active text of the bottom tabs, caffeinate on, slider, Git badge background |
| `#F2685E` | need dot (tabs, menus, ticket assignees), dot of the "Needs you" pill, usage of 80% or more, workflow failure edges and labels, Human palette color |
| `#1A1408` | Text on accent buttons and the Git badge |
| `#FFFFFF` | Avatar text |
| `#E8B86B` | Windows tag text, tag ref chip text, lane 4 of the Git graph (same value as the accent color but hard-coded separately) |
| `#8FB4FF`, `#7FD1A0`, `#C9A2F2` | Lane lines 1–3 of the Git graph (hard-coded in the SVG) |
| `#F07454` | Shrimp color of the logo, accent color swatch 2 in settings, color swatch 4 for a new team |
| `#B9D0FF` | Link hover (`a:hover`) |
| `#F4F4F2`, `#1B1C1F`, `#55595F`, `#E4E4E0` | Example web page in the browser tab (background, title, body, placeholder blocks) |
| Member avatar colors | Table in section 2.3 |

**Shadows and scrims**

| Target | Value |
|---|---|
| New tab menu (desktop) | `0 12px 32px rgba(0,0,0,.5)` |
| Other popovers (branch menu, running servers, engine list) | `0 12px 32px rgba(0,0,0,.35)` |
| Dialogs (member settings, kanban, settings, new team) | `0 24px 60px rgba(0,0,0,.45)` |
| Composer | `0 1px 0 rgba(0,0,0,.08)` |
| Workflow node | Default `0 1px 2px rgba(0,0,0,.15)`, selected `0 0 0 3px rgba(232,184,107,.25)` |
| Mobile bottom tabs | `0 10px 28px rgba(0,0,0,.28)` |
| Scrim | Desktop `rgba(0,0,0,.5)`, mobile sheets `rgba(0,0,0,.55)` |

### 3.2 Fonts

| Item | Value |
|---|---|
| UI font | `Inter, 'Noto Sans KR', system-ui, sans-serif` |
| Code font (`.mono`) | `'JetBrains Mono', ui-monospace, monospace` |
| Weights loaded | Inter 400, 500, 600, Noto Sans KR 400, 500, 600, JetBrains Mono 400, 500 (Google Fonts) |
| Base size | Desktop 13px, mobile 14px. Where no line height is set, the browser default (`normal`) |
| Section label (`.lbl`) | 11px / 600 / `letter-spacing: .06em` / `var(--muted)`. `text-transform: uppercase` on the desktop only (mobile keeps the original case) |

The font sizes and weights used are as follows.

| Size | Main uses on the desktop | Main uses on mobile |
|---|---|---|
| 8.5, 9, 9.5 | Usage chip marks, engine marks on member rows, model button mark | Git badge number, model button mark |
| 10, 10.5 | Node run badges, variable types, status badges, commit meta | Engine marks, run badges |
| 11, 11.5 | Counts, meta, labels, shortcuts, Git action chips | Bottom tab labels, commit meta, step notes |
| 12, 12.5 | Secondary body, tab names, list items, inputs | Terminal, meta, secondary descriptions |
| 13, 13.5 | Default body, member names, menu items, settings row titles | Messages, tab names, buttons |
| 14, 14.5 | Composer input, logo text, engine names | Default body, ticket titles, step titles |
| 15, 16, 17 | Dialog titles (16), settings title (17), workflow owner (15) | Member names (15), session titles (16), sheet titles (17) |
| 18, 20, 22 | New team icon (18), large member avatar (20), browser example title (22) | Kanban and settings titles (20), large title of tab screens (22) |

The basic weights are 400, 500 and 600. 700 is used only for engine marks, the Git badge, the new team icon and workflow step glyphs. The "krill" in the header is a `<strong>`, so it has the browser's default weight (700). 700 is not among the loaded weights, so the browser synthesizes it from the 600 font or substitutes it (Q7 in section 7.2).

Line heights: 1.4 (ticket titles), 1.45 (card titles), 1.5 (composer and inputs), 1.55 (mobile chat), 1.6 (agent answers), 1.7 (terminal), fixed 15px, 16px and 17px (badges).

### 3.3 Spacing and sizes

The mockup does not strictly follow a 4px grid. 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 18, 20 and 24px are mixed, so use the numbers of each screen as they are. The most frequent values are as follows.

| Category | Value |
|---|---|
| Desktop row heights | Header 48, tab row and panel tabs 40, status bar 30, menu items 34, worktree rows 28, commit rows 32, nodes 64 |
| Desktop buttons | Icon buttons 22, 24, 26, 28 and 32 square, small buttons h26, h28 and h30, dialog buttons h36 |
| Mobile touch targets | 44×44 or more (back, more, edit, search, shortcuts). Large buttons h46 and h48, bottom tab items h52 |
| Avatars | Desktop: member 30, worktree assignee 18, node 32, new team chip 26, member settings 52 / Mobile: member 40, worktree 22, step 36, new team chip 28, sheet 44 |
| Engine marks (square) | 14 (status bar), 15 (desktop member row), 16 (model button), 17 (mobile member row and usage card), 18 (menu and kanban), 20 (mobile sheet and kanban), 22 (engine list), 28 (engine picker), 30 (mobile engine), 32 (mobile settings), 36 (desktop settings) |

### 3.4 Corner radius

| Radius | Use |
|---|---|
| 2, 3 | Palette color squares (2), progress bars (3), sheet handle (2) |
| 4 | Status badges, tags, engine marks (14–17), ref chips, run badges |
| 5 | Tab close button, engine marks (18–20), repository letter box |
| 6 | Small desktop buttons and icon buttons, buttons inside segments, commit rows, engine mark (22), team icon (workflow) |
| 7, 8 | `.row` (8), inputs and selects, browser address bar, outside of segments, engine marks (28, 30 and 32 use 7 and 8) |
| 9, 10 | Menus and popovers (10), mobile inputs and buttons (10), desktop settings engine mark (9), kanban cards (10) |
| 12 | Cards, kanban columns, nodes, mobile member rows, cards and dashed buttons |
| 14 | Dialogs, mobile cards (settings, spaces), mobile kanban columns and chat bubbles |
| 18 | Composer, top of mobile sheets (`18px 18px 0 0`) |
| 999 | Pills (Needs you, filters, trait chips, member chips, node run badges, bottom tabs) |
| 50% | Avatars, dots, stop button |

### 3.5 Borders

- All borders are 1px solid. Areas are divided with `var(--line)`, controls are bordered with `var(--line2)`, and floating surfaces with `var(--line3)`.
- Dashed lines (`1px dashed var(--line2)`) are used only for "add" buttons. Examples: `+ Add card`, `+ New team`, `+ Add member`, `+ Add custom`, `+ Connect AI`, `+ Add variable`, `+ Add step`, `+ New worktree`, `+ New member`.
- Selectable cards (the workflow cards of a new team, workflow nodes) use a 1.5px border.
- Tab marks: center tabs have 2px at the top (`border-top`), and panel tabs and mobile tabs 2px at the bottom (`border-bottom`). Inactive ones keep a 2px transparent border so the height does not shift.

### 3.6 Icons

Every icon is an inline SVG with `viewBox="0 0 24 24"`. Most are line icons with `fill="none" stroke="currentColor"` and round ends (`stroke-linecap="round"`). They look like the Lucide family, but the paths were drawn by hand (assumption). Copying the paths below gives the same shapes.

| Name (use) | Size / stroke width | Path |
|---|---|---|
| Settings gear | 16/2 (desktop), 19/2 (mobile) | `<circle cx=12 cy=12 r=3>` + standard gear path (`M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8…`) |
| New team (person +) | 15/2 | `circle 9,8 r3.5` + `M2.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6` |
| Collapse arrow ⌄ | 10/3, 12/2.4, 14/2.4 | `m6 9 6 6 6-6` |
| Expand arrow › | 10/3 | `m9 6 6 6-6 6` |
| Back ‹ | 18/2, 20/2 | `M15 5l-7 7 7 7` |
| Workflow | 14/2 (desktop), 17/2 (mobile), `stroke-linejoin=round` | `rect 2,3 7×6 rx1.5` + `rect 15,3 7×6 rx1.5` + `rect 8.5,15 7×6 rx1.5` + `M9 6h6M18.5 9v3H12v3` |
| Pencil (member settings) | 13/2, 16/2 | `M4 20h4L19 9l-4-4L4 16z` |
| Terminal tab | 15/2, 16/2, 17/2 | `rect 3,4 18×16 rx2.5` + `m7 9 3 3-3 3M12.5 15H17` |
| Agent (bot) tab | 15/2, 16/2, 17/2, bottom tab 22/1.8 | `rect 4,7 16×12 rx3` + `M12 7V4M9 12h.01M15 12h.01M9.5 15.5h5` |
| Browser (globe) | 15/2, 16/2, 17/2 | `circle 12,12 r9` + `M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3` |
| Close × | 12/2.4, 14/2.4, 18/2.2 | `M6 6l12 12M18 6 6 18` |
| Plus + | 14–18 / 2–2.2 | `M12 5v14M5 12h14` |
| Split right | 16/2 | `rect 3,4 18×16 rx2` + `M12 4v16` |
| Three horizontal dots ⋯ | 16, filled | `circle 5/12/19,12 r1.6` |
| Three vertical dots ⋮ (mobile) | 18, filled | `circle 12,5/12/19 r1.7` |
| Permissions (shield + check) | 17/2 | `M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6z` + `m9 12 2 2 4-4` |
| Context ring | 20, stroke 2.6 | Background circle `r8.5 stroke var(--line2)` + progress circle `stroke var(--text3) dasharray "20.3 53.4" rotate(-90)` (38%) |
| Microphone | 17/2 | `rect 9,3 6×11 rx3` + `M5 11a7 7 0 0 0 14 0M12 18v3` |
| Stop ■ | 12, filled | `rect 5,5 14×14 rx2.5` (rx2 for stopping a server) |
| Kanban | 15/2 | `rect 3,4 5×16` + `rect 10,4 5×11` + `rect 17,4 4×7`, all rx1.5 |
| Git branch | 13/2.2, 20/2, bottom tab 22/1.8 | `circle 6,6`, `6,18`, `18,9` r2.5 + `M6 8.5v7M18 11.5c0 3-4 3-10 5` |
| Default branch (main) | 13/2.2 (stroke color `accent`), 15/2.2 | `circle 6,6`, `6,18` r2.5 + `M6 8.5v7` |
| Worktree | 13/2, 15/2 | `circle 6,6`, `18,12` r2.5 + `M6 8.5c0 3 3 3.5 9.5 3.5` |
| Refresh | 13/2 | `M20 11a8 8 0 0 0-14.8-4M4 4v4h4M4 13a8 8 0 0 0 14.8 4M20 20v-4h-4` |
| caffeinate (cup) | 16/2 | `M4 9h12v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 11h1.5a2.5 2.5 0 0 1 0 5H16M8 3c-.6.8-.6 1.7 0 2.5M12 3c-.6.8-.6 1.7 0 2.5` |
| Running servers | 16/2 | `rect 3,6 18×12 rx2` + `M7 10h.01M7 14h.01M11 10h6M11 14h6` |
| Open terminals | 16/2 | `m5 7 5 5-5 5M12 17h7` |
| Remote daemons (plug) | 16/2 | `M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4` |
| Open externally | 14/2 | `M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5` |
| Auto-write (magic wand) | 13/2 | `m4 20 11-11M14 4v3M12.5 5.5h3M19 9v3M17.5 10.5h3M9 3v2M8 4h2` |
| Play ▶ | 12, filled | `M7 4v16l13-8z` |
| Trigger (lightning) | 16, filled | `M13 2 4 14h7l-1 8 9-12h-7z` |
| Flow (fork) | 16/2.2 | `M6 3v6a4 4 0 0 0 4 4h4a4 4 0 0 1 4 4v4M18 3v6a4 4 0 0 1-4 4` |
| Human (person) | 16/2.2 | `circle 12,8 r4` + `M4 21a8 8 0 0 1 16 0` |
| Action (arrow) | 16/2.2 | `M5 12h14M13 6l6 6-6 6` |
| Search (mobile) | 20/2 | `circle 11,11 r7` + `m20 20-3.5-3.5` |
| Tickets (mobile bottom tab) | 22/1.8 | `rect 4,4 16×16 rx3` + `m8 9 1.5 1.5L12 8M8 15h8` |

Character icons are used too: `←` `↻` (browser), `↓ Pull` `↑ Push`, `▾` (All branches), `☁` (remote ref), `⌂` (tag ref), `✓` (selected, done), `★` (team lead), `▸` `·` (file tree).

### 3.7 Motion

The mockup has only one transition. The collapse arrow of teams and spaces turns with `transform: rotate(0deg ↔ -90deg)` over `.15s`. No transition is defined for the hover background (`.row:hover`), opening menus or raising sheets. Sliding a sheet up from the bottom seems needed by mobile convention, but it is not in the mockup (Q13 in section 7.2).

### 3.8 Scrollbars

`.kr` and its descendants hide all scrollbars (`scrollbar-width: none`, WebKit scrollbars `display:none`). Scrolling works, but no bar is visible.

### 3.9 Logo

The logo sheet (`b7f637b2`, 1440×640, background `#E9E9E5`, 4-column grid, gap 20, padding 40) has 4 files.

| File | Description | Color | viewBox |
|---|---|---|---|
| `krill-logo.svg` | For light backgrounds · transparent background | Shrimp `#F07454`, text `#111A2B` | 1463×446 |
| `krill-logo-dark.svg` | For dark backgrounds · transparent background | Shrimp `#F07454`, text `#F3F4F6` | 1463×446 |
| `krill-mark.svg` | Symbol only · transparent background · used in the app header | `#F07454` | 868×507 |
| `krill-app-icon.svg` | App icon · 1024×1024 | Background `#111827` (rx 228), shrimp `#F07454` | 1024×1024 |

The app header uses `krill-mark.svg` at 34×20 on the desktop and 36×21 on mobile (`object-fit: contain`). Above the menu of the settings dialog it is 30×18.

---

## 4. Specification per screen: desktop

### 4.0 Common desktop chrome

All 12 desktop screens are drawn on this chrome. From section 4.1 on, only the differences from it are given.

#### 4.0.1 Overall layout

| Area | Size and layout |
|---|---|
| Root | `min-height: 100vh`, vertical flex, background `var(--bg)`, 13px font |
| Header | h48, bottom border `var(--line)`, background `var(--panel)` |
| Body | Horizontal flex, `flex-wrap: wrap`, `min-height: 820px` |
| Left panel | `flex: 1 1 260px`, `max-height: 820px`, vertical scroll, right border, background `var(--panel)` |
| Center | `flex: 999 1 560px`, `min-width: 0`, background `var(--bg)` |
| Right panel | `flex: 1 1 340px`, `max-height: 820px`, vertical scroll, left border, background `var(--panel)` |
| Status bar | h30, top border, background `var(--panel)` |

At a width of 1440px, the left is 260, the center 840 and the right 340 (x=0–260, 261–1099, 1100–1440 on screen). The base widths of the three areas add up to 1160px. If the window is narrower, `flex-wrap` moves the right panel to the next line (the mockup's behavior; for the real intent see Q14 in section 7.2).

#### 4.0.2 Header (h48)

- Inside: `padding: 0 16px`, gap 12.
- Brand block on the left: width 236, gap 8. Logo mark 34×20 + "krill" (14px, `<strong>`).
- Center: empty space (`flex: 1`). The mockup has no search or command palette.
- "Needs you 2" pill: `padding: 4px 10px`, r999, background `var(--redbg)`, text `var(--redtext)` 12/500, gap 6, preceded by a 6px dot `#F2685E`. In the mockup it cannot be pressed (Q9 in section 7.2).
- Settings button: 32×32, r8, border `var(--line2)`, icon 16 `var(--text3)`, `aria-label="Settings"`. Pressing it opens the **General** tab of the settings dialog.

#### 4.0.3 Left panel

**Panel tab row** (h40, `padding: 0 8px 0 10px`, gap 2, bottom border)

| Element | Specification |
|---|---|
| Tabs | `Agents` `6`, `Spaces` `2`. Buttons `padding: 0 8px`, 12.5/600, gap 6, 2px line at the bottom (active `accent`, inactive transparent). Text active `var(--text)`, inactive `var(--muted)`. Count 11/500 `var(--muted)` |
| Buttons on the right for Agents | "New team" (person + icon 15, 24×24 r6 `var(--muted)`), "Add member" (`+` character 16px, 24×24 r6). Gap 2 |
| Button on the right for Spaces | "Add space" (`+` 16px, 24×24 r6) |

**Agents tab body** (`padding: 4px 10px 8px`, vertical scroll)

Team header row:

| Element | Specification |
|---|---|
| Collapse button | `padding: 8px 6px 4px 18px`, gap 6, left aligned |
| Arrow | ⌄ 10px, stroke 3, `var(--muted)`, `rotate(-90deg)` when collapsed, `transition: transform .15s` |
| Team name | 12/600 `var(--text3)` |
| Number of members | 11px `var(--muted)` |
| Team workflow button | 26×26, `margin-top: 6px`, r6, workflow icon 14 `var(--muted)`, `title="Team workflow"`, `aria-label="{team} workflow"` |

The member list draws a vertical guide line with `margin-left: 22px; padding-left: 4px; border-left: 1px solid var(--line2)`.

Member row (`.row`, r8, hover `var(--hover)`, selected row also `var(--hover)`):

| Element | Specification |
|---|---|
| Body button | `padding: 7px 4px 7px 8px`, gap 10, top aligned |
| Avatar | 30×30 circle, member color, white text 13/600, first character of the name |
| Line 1 | Name 13/600 (no wrapping) → status badge (`margin-left: auto`, `padding: 1px 6px`, r4, 10.5/600, line height 15) → engine mark (15×15 r4, 9/700). Gap 6 |
| Line 2 | Message 12px, one line with ellipsis. Color `var(--redtext)` for need, otherwise `var(--text4)` |
| Workflow button | 26×26, `margin-top: 8px`, r6, icon 14, `title="Agent workflow"` → agent workflow |
| Settings button | 26×26, `margin: 8px 4px 0 0`, r6, pencil 13, `title="Member settings"` → member settings dialog |

Status badge colors:

| Status | Text | Background | Text color | Dot (tickets and so on) |
|---|---|---|---|---|
| need | `Needs you` | `var(--redbg)` | `var(--redtext)` | `#F2685E` |
| work | `In progress` | `var(--tagamber)` | `var(--hash)` | `accent` |
| done | `Done` | `var(--tagblue)` | `var(--blue)` | `var(--blue)` |
| idle | `Idle` | `var(--taggray)` | `var(--text4)` | `var(--muted2)` |
| abort | `Abort` | `var(--taggray)` | `var(--muted)` | `var(--muted2)` |

Engine mark colors:

| Engine | Letter | Background | Text color | Secondary text | Model ID (mockup) |
|---|---|---|---|---|---|
| Claude Code | `C` | `var(--tagamber)` | `var(--engc)` | Anthropic | `claude-opus` |
| Codex | `X` | `var(--taggray)` | `var(--text)` | OpenAI | `gpt-codex` |
| Gemini CLI | `G` | `var(--tagblue)` | `var(--blue)` | Google | `gemini-pro` |

> In the mockup rendering, line 1 (name + badge + mark) in the 260px panel overlaps the two buttons (26+26). On the Seoha, Minjae and Jian rows, the engine mark `C` is hidden behind the workflow icon. This looks like a lack of space rather than an intended layout (Q2 in section 7.2).

**Spaces tab body** (not open on any mockup screen; based on the source)

- Body `padding: 8px 10px`, gap 2.
- Repository row (`.row`, `padding: 5px 8px`, gap 8): arrow ⌄ 10 → 20×20 r5 letter box `K` with background `var(--line)` (11/600) → `krill` (600) → on the right `inho-team/krill` (mono 11 `var(--muted)`).
- Worktree row (h28, `padding: 0 8px 0 14px`, gap 6):

| Order | Guide | Icon | Name | Assignee | Meta | State |
|---|---|---|---|---|---|---|
| 1 | None | Default branch (stroke `accent`) | `main` (600, `var(--text)`) | None | `default · v0.3.1` | |
| 2 | `├ ` | Worktree | `docs/release-0.3.1-result` | 서 | | Selected (`var(--hover)`) |
| 3 | `├ ` | Worktree | `feat/krill-desktop-workspace` | 민 | | |
| 4 | `│ └ ` | Worktree | `feat/desktop-tabs` | 도 | | |
| 5 | `└ ` | Worktree | `chore/release-0.3.1` (`var(--muted2)`) | None | `merged` | |

The guide is mono 12 `var(--line4)`, `white-space: pre`. The name is mono 12 with ellipsis, normally `var(--text3)`. The assignee avatar is an 18 circle (10/600). Meta is 11px `var(--muted)`.

- Collapsed second repository: › arrow, `S` box, `st`, on the right `master · 2 trees` (mono 11).

#### 4.0.4 Center tab row (h40)

- Tab row: background `var(--panel)`, bottom border `var(--line)`.
- Tab: `padding: 0 6px 0 12px`, `max-width: 200px`, right border `var(--line)`, 2px line at the top, gap 2.

| State | Top line | Background | Text | Close × |
|---|---|---|---|---|
| Active | `accent` | `var(--bg)` | `var(--text)` | `var(--text3)` |
| Inactive | Transparent | Transparent | `var(--muted)` | `var(--muted3)` |

- Select button inside the tab: gap 8, 12.5px. Kind icon 15 → name (ellipsis) → 6px status dot (work=`accent`, need=`#F2685E`).
- Close button: 22×22, r5, × 12 (stroke 2.4). Always visible on every tab (not only on hover). `aria-label="Close {name} tab"`.
- The active tab has an accent line at the top and the body color (`var(--bg)`) as background. The bottom border of the tab row is not interrupted under the active tab (based on the source).
- Tab widths fit the content. On the 1440 screen, `zsh · st` is about 120, `서하` about 115, `localhost:5173` about 161, `도윤` about 115 and `cargo build` about 143px (measured from the rendering).
- `+` button to the right of the tabs: 28×28 r6, + 16 `var(--text3)`, background `var(--line)` when the menu is open. `title="New tab (⌘T)"`.
- Right end (`padding: 0 8px`, gap 2): "Split right" (split icon 16), "More tabs" (⋯ 16). Both 28×28 r6 `var(--muted)`.
- With no tabs at all, the center shows "No open tabs" and a `+ Open new tab` button (h34, `padding: 0 14px`, r8, border `var(--line2)`).
- When the closed tab was the active one, the last tab becomes active.

#### 4.0.5 Right panel

**Panel tab row** (h40, `padding: 0 8px 0 10px`, gap 2, `role="tablist"`)

| Tab | Badge | Badge color |
|---|---|---|
| `Tickets` | `7` | `var(--muted)` |
| `Files` | None | |
| `Git` | `2 · ↑1` | `var(--redtext)` |

The tabs look the same as the left panel tabs. The buttons on the right change with the tab.

| Tab | Elements on the right |
|---|---|
| Tickets | Kanban button (28×26 r6, border `var(--line2)`, kanban icon 15 `var(--text3)`, `title="Kanban board"`) + new ticket button (same size, + 15) |
| Files | New file button (24×24 r6, + 14 `var(--muted)`) |
| Git | Current branch `release-0.3.1-result` (mono 11 `var(--green)`, ellipsis at 150px) |

**Tickets tab body** (`padding: 6px 12px 8px`)

- Group header: `padding: 8px 4px 4px`, 11/600 `var(--muted)`, count in weight 400. The order is `In progress 2`, `To do 3`, `Done 1`.
- Ticket item (`.row`, `padding: 8px`, vertical gap 5):
  - Title 12.5px, line height 1.4, `var(--text)`. Wraps up to two lines.
  - Meta 11px `var(--muted)`, gap 8: key (mono) → tag pill (`padding: 1px 6px`, r4) → assignee on the right (6px dot + name, gap 4).

| Group | Key | Tag | Assignee (dot) |
|---|---|---|---|
| In progress | KRL-40 | Release | Seoha (`accent`) |
| In progress | KRL-44 | Windows | Doyun (`#F2685E`) |
| To do | KRL-41 | GUI | Unassigned(`var(--muted2)`) |
| To do | KRL-46 | Wiki | Jian (`#F2685E`) |
| To do | KRL-45 | Editor | Unassigned(`var(--muted2)`) |
| Done | KRL-37 | Windows | Taeo (`var(--blue)`) |

Tag colors:

| Tag | Background | Text |
|---|---|---|
| GUI | `var(--tagblue)` | `var(--blue)` |
| Editor | `var(--taggreen)` | `var(--green)` |
| Windows | `var(--tagamber)` | `#E8B86B` |
| Wiki | `var(--tagpurple)` | `var(--purple)` |
| Release | `var(--taggray)` | `var(--text3)` |

**Files tab body** (not open on any screen; based on the source)

mono 12, `padding: 8px 10px`. Rows (`.row`) are `padding: 3px 8px 3px {8 + depth×14}px`, gap 6. Folders are `▸` + `var(--text3)`, files `·` + `var(--text4)`. Icon characters are `var(--muted)`. The status letter on the right is `var(--hash)` for `M` and `var(--green)` for `A`.

```
▸ crates
  ▸ krill-core
  ▸ krill-daemon
  ▸ krill-ide
▸ docs
  ▸ release
    · 0.3.1.md          M
  ▸ install
    · remote-mac.md     A
· Cargo.toml
```

The **Git tab body** is described in section 4.4.

#### 4.0.6 Status bar (h30)

- `padding: 0 10px 0 14px`, gap 16, 11px `var(--muted)`.
- From the left:
  1. `krill v0.3.1` (mono).
  2. Three usage chips (gap 10). A chip is an h26 button, gap 4: engine mark 14×14 r4 (8.5/700) + number 12/600 + `%` 10/500 (`margin-left: 1px`). The number is `#F2685E` at 80% or more, otherwise `var(--text)`. The values are `C 62%`, `X 28%`, `G 34%`. Pressing one opens Connected AI in settings. Example tooltip: `Claude Code · 5-hour limit 62% · Resets in 1h 12m · Weekly limit 41%`.
  3. Refresh button (22×22 r6, icon 13, `title="Refresh usage · updated 1m ago"`).
- On the right (`margin-left: auto`, gap 2). All buttons are h26, `padding: 0 7px`, r6, icon 16, number 12px, text `var(--text3)`:

| Button | Number | Action and tooltip |
|---|---|---|
| caffeinate (cup) | None | Toggle. On: text `accent`, background `var(--active)`, `caffeinate on · preventing sleep`. Off: `var(--muted)`, transparent, `caffeinate off`. On by default |
| Running servers | `2` | Toggles a popover (background `var(--active)` when open). `2 running servers` |
| Open terminals | `5` | `5 open terminals` |
| Remote daemons (plug) | `3` | Daemons · remote in settings. `3 remote daemons connected` |

**Running servers popover** (not open on any mockup screen): `right: 60px; bottom: 34px`, width 300, `padding: 6px`, r10, background `var(--menu)`, border `var(--line3)`, shadow .35. Header `.lbl` "Running servers". Rows h40 (`.row`, gap 8): 7px green dot → address (mono 12) / description (11px `var(--muted)`) → "Open in browser tab" (open externally 14) → "Stop server" (■ 12). 26×26 buttons.

| Address | Description |
|---|---|
| `localhost:5173` | `vite · desktop app preview · 서하` |
| `localhost:8080` | `krill-ide dev server · 민재` |

#### 4.0.7 Common dialog frame

| Item | Member settings, new team | Kanban, settings |
|---|---|---|
| Scrim | `inset: 0`, `rgba(0,0,0,.5)`, padding 24 | Same color, padding 32 |
| Box | r14, background `var(--menu)`, border `var(--line3)`, shadow `0 24px 60px rgba(0,0,0,.45)` | r14, background `var(--panel)`, the rest the same |
| Header | `padding: 16px 20px`, bottom border, title 16/600, close 32×32 r8 × 14 `var(--muted)` | Kanban `14px 20px`, settings `16px 24px` (title 17/600) |
| Footer | `padding: 14px 20px`, top border, right aligned, gap 8 | None |
| z-index | Member settings 40, new team 42 | Kanban 40, settings 45, workflow 46 |

Button styles:

| Kind | Specification |
|---|---|
| Primary buttons (Save, Create team, Commit and so on) | Background `accent`, text `#1A1408` 600, no border |
| Secondary buttons (Cancel and so on) | Transparent, 1px border `var(--line2)`, text `var(--text)` |
| Dangerous actions (Reset…) | Border `var(--redline)`, text `var(--redtext)` |

#### 4.0.8 Common popover menu

Background `var(--menu)`, border `var(--line3)`, r10, `padding: 6px`. The header is `.lbl`, and dividers are 1px high `var(--line2)`, `margin: 6px 4px`. Items are `.row` (r8, hover `var(--hover)`).

### 4.1 Desktop · Terminal (`ce2d926c`)

Common chrome + first center tab `zsh · st` active + Tickets on the right.

The center body is two panes divided by a vertical border (`flex: 1` each, 420px each). Both are mono 12.5px, line height 1.7, `padding: 16px 20px`.

**Left pane (git log output)**: right border `var(--line)`. Each line is one line with ellipsis; the hash is `var(--hash)`, the ref `var(--ref)` and the message `var(--text2)`.

```
4d8675b7 (HEAD → docs/release-0.3.1-result) docs(krill): record 0.3.1 release and remote Mac install results
83fb63d2 (main) Merge pull request #50 feat/krill-desktop-workspace
e3fa6b8d (tag: v0.3.1) Merge pull request #49 chore/release-0.3.1
f4ba8ff6 test(desktop): use Windows absolute paths in space path test
7f8ec9a3 fix(release): ship the non-Spectre MSVC runtime
051488c1 fix(release): remove duplicate windows-app job
c1d53561 fix(release): find MSVC runtime DLLs recursively
0725f616 chore(release): bump to 0.3.1 and bundle runtime in Windows zip
2c705e2e fix(desktop): rename input selects the full name
099319ab fix(desktop): keep the closing notice while a tab closes
```

Below it, with `margin-top: 8px` and `var(--muted)`, come the prompt `<user>@<host> st % ` and a cursor block (8×15, `var(--text2)`, vertically centered).

**Right pane (another terminal)**: text `var(--text3)`.

```
— Terminal 9 · claude                         ← var(--muted)
As of 2026-12-13, version 0.3.1.
Plans in main:                                ← margin-top 8, text accent
- Phase 1 daemon · holder · CLI, agent tools
- GUI plans 1·3–7 (some hands-on checks open)
- Editor plans 1–4, LSP, krill-editor
- Orchestration tier slots · contracts · delegation
- App Inbox approvals, Android notifications
```

It shows two terminals side by side inside one tab. Between the split panes there is only a vertical border, with no pane header (title row) (Q5 in section 7.2).

### 4.2 Desktop · Agent (`dfa57a3b`)

Common chrome + `서하` tab active. The center is divided into the message list and the composer.

**Message list**: `max-width: 760px`, centered, `padding: 24px`, gap 16, vertical scroll.

| Element | Specification |
|---|---|
| User bubble | Right aligned, at most 75%, `padding: 10px 14px`, r12, background `var(--active)`. Text `Summarize the 0.3.1 release notes and list the plans that landed in main` |
| Answer avatar | 24×24 r6, background `var(--amberbg)`, text `accent` 11/700 `C` (the engine mark, not the member avatar; Q6 in section 7.2) |
| Answer body | Gap 8, line height 1.6, `var(--text2)` |
| Answer 1 | `Summarized from tag v0.3.1 (e3fa6b8d). Four crates and nine plans are in main.` |
| Tool card | Border `var(--line2)`, r8, `padding: 10px 12px`, gap 10, background `var(--surface)`. `Tool` (mono 11 `var(--muted)`) → `git log v0.3.0..v0.3.1` (mono 12) → `Done` on the right (11px `var(--green)`) |
| Answer 2 | `Items still needing hands-on checks are filed as KRL-41 and KRL-44 on the right.` |

**Composer**: outside `padding: 12px 24px 20px`, `max-width: 760px`. The box has border `var(--line2)`, r18, `padding: 12px 10px 10px 16px`, background `var(--surface)`, shadow `0 1px 0 rgba(0,0,0,.08)`, vertical gap 8.

| Element | Specification |
|---|---|
| Input | textarea with 2 lines, 14px, line height 1.5, no border or background. Placeholder `Ask 서하 anything, @ or /` |
| Tool row | Gap 2 |
| Attach | 36×36 r10, + 18 `var(--text4)`, `aria-label="Attach files · images"` |
| Permissions | 36×36 r10, shield 17 `var(--text4)`, `title="Permissions · ask before edits"` |
| (Empty space) | `flex: 1` |
| Model button | h36, `padding: 0 10px`, r10, gap 6, 13px: mark 16×16 r4 (9.5/700 `C`, `var(--tagamber)`/`var(--engc)`) → `Opus 5.5` (600) → `Medium` (`var(--muted)`) → ⌄ 12 |
| Context ring | 20px ring in a 36×36 cell, 38%. `title="38% of context used"` |
| Voice | 36×36 r10, microphone 17 `var(--muted)` |
| Stop | 36×36 circle, `margin-left: 4px`, background `var(--hover)`, border `var(--line3)`, ■ 12 `var(--text)`. `aria-label="Stop 서하"`, `title="Stop work"` |

On screen the composer box is at x 324–1035, y 740–848.

### 4.3 Desktop · Browser (`e592074b`)

Common chrome + `localhost:5173` tab active. The center has `padding: 12px`.

| Element | Specification |
|---|---|
| Address row | `padding: 6px 10px`, border `var(--line2)`, r8, background `var(--surface)`, gap 8. `←` (Back) `↻` (Reload) `var(--muted)` → address `http://localhost:5173/wiki` (mono 12 `var(--text4)`) |
| Page area | `margin-top: 10px`, r8, background `#F4F4F2`, text `#1B1C1F`, `padding: 32px`, gap 12, fills the remaining height |
| Page title | `krill wiki` 22/600 |
| Page body | `Preview apps, docs and PRs in a browser tab while agents drive it with browser use.` (`#55595F`) |
| Placeholder block | h120, r8, `#E4E4E0` |

The page area of the mockup is an example that shows where the real web page goes. Its colors do not change in light mode either.

### 4.4 Desktop · Git panel (`ec1dd073`)

Common chrome + terminal in the center + the **Git** tab on the right. The panel body has `padding: 10px 12px` and a vertical gap of 8, and scrolls vertically past the panel height (820). (The Commit button row at the bottom of the screen looks cut off because of the scroll position.)

**① Branch, Pull and Push row** (gap 8)

| Element | Specification |
|---|---|
| Branch button | `flex: 1`, h28, `padding: 0 8px`, r6, border `var(--line2)`, gap 6, 12px. Branch icon 13 `var(--green)` → `docs/release-0.3.1-result` (mono, ellipsis) → ⌄ 10. `title="Check out branch"` |
| Pull | h28, `padding: 0 10px`, r6, border, 12px `var(--text3)`, `↓ Pull 0` |
| Push | h28, `padding: 0 10px`, r6, background `accent`, text `#1A1408` 600 12px, `↑ Push 1` |

Branch menu (not open on any mockup screen): `top: 32px` below the button, full width, z 25, common popover frame (shadow .35). Header `Check out branch`. Items h30, `padding: 0 8px`, gap 8, 12px: current mark `✓` (width 12 `var(--green)`) → name (mono, ellipsis) → meta (11px `var(--muted)`). After a divider, `+ New branch` (`padding-left: 28px`, `var(--text3)`).

| Branch | Meta |
|---|---|
| `docs/release-0.3.1-result` ✓ | `Local · ↑1` |
| `main` | `Local` |
| `feat/krill-desktop-workspace` | `Local` |
| `chore/release-0.3.1` | `merged` |
| `origin/feat/desktop-tabs` | `Remote` |

**② Action chip row**: wrapping allowed, gap 4. Chips are h26, `padding: 0 8px`, r6, border `var(--line2)`, 11.5px `var(--text3)`. `Fetch` `Stash` `Pop stash` `Merge…` `Rebase…`. Pressing one shows a single line `✓ {result}` (11.5px `var(--green)`) below (for example `Fetched from origin · no new commits`).

**③ Commit graph header**: `Commit graph` (12/600) + `All branches ▾` (mono 11 `var(--muted)`).

**④ Commit graph**: 56×320 SVG on the left + commit rows on the right (gap 4).

- Lane x coordinates and colors: 8 = `#8FB4FF` (main), 21 = `#7FD1A0` (current branch), 34 = `#C9A2F2`, 47 = `#E8B86B`. Line width 2.
- Row spacing 32px, first dot at y=16.
- Dots: a normal commit is a filled r4. The tip of the current branch (y16) is an r4.5 ring (filled with `var(--panel)`). Two commits on main (y80, 112) are an r5.5 ring + an r2.5 center dot.
- Commit row: h32, `padding: 0 6px`, r6, vertical gap 2. Message 12px with ellipsis (first row `var(--text)`, the rest `var(--text3)`). Meta 10.5px `var(--muted)`: hash (mono) → ref chips → time on the right.
- The selected row has background `var(--active)`. The default selection is the 5th (`f4ba8ff`). Pressing it again clears the selection.

| # | Hash | Message | ref | Time |
|---|---|---|---|---|
| 1 | a1b2c3d | docs(krill): tidy release notes table | head `HEAD → release-0.3.1-result` (green), `Not pushed` | now |
| 2 | 4d8675b | docs(krill): record 0.3.1 release and remote Mac install results | remote `☁ origin/release-0.3.1-result` | 12 min |
| 3 | 83fb63d | Merge PR #50 feat/krill-desktop-workspace | local `main` (blue), remote `☁ origin/main` | 1 hour |
| 4 | e3fa6b8 | Merge PR #49 chore/release-0.3.1 | tag `⌂ v0.3.1` | 2 hours |
| 5 | f4ba8ff | test(desktop): use Windows absolute paths in space path test | local `feat/krill-desktop-workspace` (purple) | 2 hours |
| 6 | 7f8ec9a | fix(release): use non-Spectre MSVC runtime | local `chore/release-0.3.1`(`#E8B86B`) | 3 hours |
| 7 | 051488c | fix(release): remove duplicate windows-app job | | 3 hours |
| 8 | c1d5356 | fix(release): find MSVC runtime DLLs recursively | | 4 hours |
| 9 | 2c705e2 | fix(desktop): rename input selects the full name | | 5 hours |
| 10 | 4e06a30 | docs(krill): record desktop 3a final review fixes | | Yesterday |

Common to ref chips: mono, `padding: 0 5px`, r4, line height 15, 1px border, ellipsis at a maximum width of 150.

| Kind | Background | Text | Border | Prefix |
|---|---|---|---|---|
| head | Lane color | `var(--bg)` | Lane color | None |
| local | Transparent | Lane color | Lane color | None |
| remote | `var(--hover)` | `var(--text4)` | `var(--line3)` | `☁ ` |
| tag | `var(--tagamber)` | `#E8B86B` | `var(--amberline)` | `⌂ ` |
| unpushed | Transparent | `var(--redtext)` | `var(--redline)` | Text `Not pushed` |

The lane colors of head and local chips are `var(--blue)`, `var(--green)`, `var(--purple)` and `#E8B86B` in that order, and the SVG lines are hard-coded hex values. In light mode the colors of the chips and lines differ (Q11 in section 7.2).

**⑤ Selected commit card**: r8, border `var(--line2)`, background `var(--surface)`, `padding: 8px`, gap 8.

- Line 1 (11.5px): hash (mono `var(--hash)`) + message (`var(--text3)`, ellipsis). Without a selection, `Click a commit to check out, cherry-pick or rebase`.
- Action chips (h26, `padding: 0 8px`, r6, 11.5px, border `var(--line2)`, text `var(--text3)`):

| Chip | Tooltip |
|---|---|
| `Check out` | Check out this commit (detached HEAD) |
| `Cherry-pick` | Bring this commit onto {name of the branch tip} |
| `Rebase here` | Rebase this branch onto this commit |
| `Revert` | Create revert commit |
| `Create branch` | New branch from this commit |
| `Tag` | Add tag |
| `Reset…` | soft · mixed · hard (danger color) |

**⑥ Changes and commit area**

| Element | Specification |
|---|---|
| Summary row | 11px `var(--muted)`: `2 changes · 2 staged` + `Unstage all` on the right |
| File row | mono 12, h22, gap 6: checkbox (checked) → status letter → path. `M docs/release/0.3.1.md` (M `var(--hash)`), `A docs/install/remote-mac.md` (A `var(--green)`) |
| Label | `Commit message` 11px `var(--muted)` |
| Commit message | input h30, `padding: 0 10px`, r6, border `var(--line2)`, background `var(--bg)`, 12px. Value `docs(krill): record 0.3.1 release and remote Mac install results` |
| Description | textarea with 2 lines, `padding: 6px 10px`, r6, 12px, line height 1.5, vertically resizable. Placeholder `Description (optional)` |
| Amend | Checkbox + `Amend last commit` (11.5px `var(--text4)`) |
| Button row (gap 6) | `Commit` (flex 1, h30, primary button 12/600) · `Commit & push` (h30, `padding: 0 10px`, border) · `Create PR` (h30, `padding: 0 12px`, border) |

> In the rendering, the tab row on the right is narrow, so the `Git` badge `2 · ↑1` wraps to two lines and the branch name `release-0.3.1-resul…` overflows the panel (Q3 in section 7.2).

### 4.5 Desktop · + New tab menu (`cf1d2519`)

Common chrome (terminal tab active) with the menu open below the `+` button. The background of the `+` button is `var(--line)`.

- Position: `top: 38px; left: 6px` from the `+` button, z 20, width 280, common popover frame, shadow `0 12px 32px rgba(0,0,0,.5)`.
- Header: `.lbl`, `padding: 8px 10px 4px` (shown in capitals: OPEN NEW and so on).
- Items: h34, `padding: 0 10px`, gap 10, 13px `var(--text)`. Icon cell of width 18 (centered) → name (ellipsis) → hint on the right (mono 11 `var(--muted)`).

| Group | Item | Icon | Hint | When chosen |
|---|---|---|---|---|
| `Open new` | `Terminal` | Terminal 16 (`var(--text4)`) | `` ⌃` `` | Adds a terminal tab `zsh · st` |
| | `Browser` | Globe 16 | `⌘⇧B` | Adds a browser tab `New tab` |
| (Divider) | | | | |
| `Start agent` | `Claude Code` | Engine mark 18×18 r5 (10/700) `C` | | Agent tab `claude` (work dot) |
| | `Codex` | `X` | | `codex` |
| | `Gemini CLI` | `G` | | `gemini` |
| (Divider) | | | | |
| `Attach to a running agent` | `지안 · Docs` | 8px dot `#F2685E` | `Needs you` | Agent tab `지안` (need dot) |
| | `민재 · Platform` | 8px dot `accent` | `In progress` | Agent tab `민재` (work dot) |

A new tab is added at the end and becomes active right away, and the menu closes.

### 4.6 Desktop · Member (bot) settings (`124a1d0a`)

The member settings dialog appears over the common chrome (common dialog frame, maximum width 540).

- Title: `서하 · Member settings`. For a new member, `New member`.
- Body: `padding: 18px 20px`, vertical gap 16.

**① Name row** (gap 12, bottom aligned)

| Element | Specification |
|---|---|
| Avatar | 52 circle, member color, 20/600 (`?` with background `var(--muted2)` for a new member) |
| Name | Label 12/600 `var(--text3)`. input h38, `padding: 0 12px`, r8, border `var(--line2)`, background `var(--bg)`, 14px. Placeholder `e.g. 서하` |
| Teams | Width 150. Label `Teams`. select h38: `Release`, `Platform`, `Docs`, `+ New team` |

**② Personality · working style**: label 12/600 `var(--text3)`. The box has `padding: 12px`, r10, border `var(--line)`, background `var(--bg)`, gap 10.

- 3-column grid (gap 10). Each cell: label 11px `var(--muted)` + segments (`padding: 2px`, r8, background `var(--surface)`, border `var(--line2)`). Segment buttons are `flex: 1`, h26, r6, 12px. Selected has background `var(--active)` and text `var(--text)` 600, unselected `var(--text4)`.

| Label | Selected | Unselected |
|---|---|---|
| `Tone` | `Polite` | `Casual` |
| `Reporting` | `Brief` | `Detailed` |
| `When stuck` | `Ask first` | `Autonomous` |

- `Work style` slider: `Careful` ─ range (0–100, value 35, `accent-color: accent`) ─ `Bold refactors`. 12px `var(--text4)`.
- `Traits` chips (h28, `padding: 0 12px`, r999, 12.5px, gap 6, wrapping allowed):

| Chip | State | Look |
|---|---|---|
| `Thorough` | On | 1px border `accent`, background `var(--active)` |
| `Test first` | On | Same |
| `Keeps docs updated` | Off | Border `var(--line2)`, text `var(--text4)` |
| `Small commits` | Off | Same |
| `+ Add custom` | Add | Dashed `var(--line2)`, text `var(--muted)` |

**③ Agent engine**: picker button h44, `padding: 0 12px 0 8px`, r8, border `var(--line2)`, background `var(--bg)`, gap 10. Mark 28×28 r7 (13/700) → `Claude Code` (13/600) → `Anthropic` (12px `var(--muted)`) → `claude-opus` on the right (mono 11 `var(--muted)`) → ⌄ 12.

Expanded list (not on any mockup screen): `top: 48px`, full width, maximum height 260, common popover (shadow .35), `role="listbox"`. Items h40, `padding: 0 8px`, gap 10: mark 22×22 r6 (11/700) → name 13/600 → secondary 12px → model mono 11 → `✓` (width 14 `var(--green)`). The selected item has background `var(--active)`. After a divider, `+ Connect another engine` (h34, `padding-left: 40px`, 12.5px `var(--text3)`) → Connected AI in settings.

**④ Instructions**: to the right of the label is an `Auto-write` button (h26, `padding: 0 10px`, r6, border, gap 6, 12px `var(--text3)`, magic wand 13, `title="Draft instructions from name, team, role and personality"`). After one use its text becomes `Rewrite`. textarea with 5 lines, `padding: 10px 12px`, r8, 13px, line height 1.5, vertically resizable.

- Default value: `You are 서하 on Release. Write release notes in docs/release and turn anything that needs hands-on checks into tickets.`
- Template of the `Auto-write` result:

```
You are {name}, the {role} on {team}.
- {duty for the role}
- Check carefully and keep reports short.
- If you get stuck or go out of scope, stop and ask first.
- When done, write the result and what is left on the ticket.
```

Duty texts per role (original): Release manager `Write release notes in docs/release and keep tags and changelogs aligned with main.` / Build engineer `When build or CI breaks, find the cause first and note repro steps in the fix commit.` / QA `List hands-on checks for each change and file tickets for anything unverified.` / Backend developer `Respect crate boundaries; when a public API changes, update tests and docs too.` / Windows engineer `Suspect Windows path and runtime differences first, and ask for permission when a hands-on check is needed.` / Docs reviewer `Find duplicates and forks in the wiki and docs, and ask before deciding how to merge them.` / others `Stay within the ticket scope and record results on the ticket when done.`

**⑤ Footer**: on the left `Edit workflow` (h36, `padding: 0 12px`, r8, border, gap 6, 13px, workflow icon 14, `margin-right: auto`) → goes to this member's agent workflow. On the right `Cancel` (h36, `padding: 0 16px`) · `Save` (h36, `padding: 0 18px`, primary button).

> The data has roles (`Release manager` and so on) and a list of role chips is computed too, but the dialog has no role input (Q8 in section 7.2).

### 4.7 Desktop · Kanban board (`444687ac`)

The kanban dialog (at most 1180×780, scrim padding 32, background `var(--panel)`, `overflow: hidden`) appears over the common chrome. It opens with the kanban button of Tickets in the right panel.

**Header** (`padding: 14px 20px`, gap 10, bottom border): `Ticket board` (16/600) → vertical divider (1×18 `var(--line2)`, `margin: 0 4px`) → filter pills (h28, `padding: 0 10px`, r999, 12px): `All` (background `var(--active)`), `Needs you` (border `var(--line2)`, text `var(--text4)`) → empty space → new ticket (32×32 r8 border, + 15) → close (32×32, × 14 `var(--muted)`).

**Column grid**: `grid-template-columns: repeat(4, minmax(240px, 1fr))`, gap 14, `padding: 16px 20px`, scrolls on overflow.

| Column | Dot color | Count |
|---|---|---|
| `To do` | `var(--muted2)` | 3 |
| `In progress` | `accent` | 3 |
| `Review` | `var(--purple)` | 1 |
| `Done` | `var(--blue)` | 2 |

- Column: `padding: 10px`, r12, background `var(--bg)`, border `var(--line)`, vertical gap 8. The header has `padding: 2px 4px 4px`, gap 8: 8px dot → name 13/600 → count 12px `var(--muted)`.
- Card: `padding: 12px`, r10, background `var(--surface)`, border `var(--line)`, gap 10.
  - Title 13px, line height 1.45.
  - Meta 11px `var(--muted)`, gap 6: key (mono) → extra text (`var(--redtext)`: `Needs you` or `PR #52`).
  - Footer: `padding-top: 8px`, top border `var(--line)`, 12px `var(--text4)`, gap 6: engine mark 18×18 r5 (10/700) → assignee name. Unassigned has the mark `–` (`var(--taggray)`/`var(--muted)`) + `Unassigned`.
- `+ Add card` at the end of a column (h32, r8, dashed, 12px `var(--muted)`).

The card order is the same as the kanban column order of the ticket table in section 2.3. Desktop kanban cards have no tag pill (the mobile kanban does, section 5.10).

### 4.8 Desktop · Light mode (`7416a9cc`)

The layout is the same as in section 4.1, with only `.light` added to the root. The differences are collected in section 6.2.

### 4.9 Desktop · Settings (`ad0fbf1d`)

This is the settings dialog (at most 1040×760, scrim padding 32, background `var(--panel)`, horizontal flex, `overflow: hidden`). On this screen it is open on the **Connected AI** tab.

**Left menu** (width 220, right border, `padding: 18px 10px`, gap 2)

- Top: logo mark 30×18 + `Settings` (16/600). `padding: 0 10px 14px`, gap 8.
- Items: h34, `padding: 0 12px`, r8, 13px, left aligned. Selected: background `var(--active)`, text `var(--text)` 600. Unselected: transparent, `var(--text4)` 400.
  - `General`, `Connected AI`, `Daemons · remote`, `Notifications`
- Bottom end: `krill v0.3.1 · daemon connected` (mono 11 `var(--muted)`, `padding: 0 12px`).

**Right**: header (`padding: 16px 24px`, bottom border): section title 17/600 + close 32×32. Body `padding: 20px 24px`, gap 14, scrolls.

**Connected AI** (one card per engine)

Card: r12, border `var(--line)`, background `var(--surface)`, `padding: 16px`, gap 12.

| Element | Specification |
|---|---|
| Mark | 36×36 r9, 16/700 |
| Name row | Engine name 14.5/600 + `Connected` (12px `var(--green)`, 6px green dot, gap 5) |
| Second row | `{account} · {plan}` 12px `var(--muted)` |
| Right | `Default model` label (12px `var(--text4)`) + select (h30 r6 12px) · `Disconnect` (h30, `padding: 0 12px`, r6, border, 12px) |
| Two bars | 2-column grid, gap 14. Label 12px `var(--text3)` + % on the right (mono 500, bar color). Bar h6 r3 with background `var(--line)`, filled with the bar color. Reset text below, 11px `var(--muted)` |
| Bottom | `Members on this engine` 12px `var(--muted)` + names `var(--text3)` |

Bar color: `#F2685E` at 80% or more, `accent` at 60% or more, `var(--green)` below that.

| Engine | Plan | Default model | Bar 1 | Bar 2 | Members |
|---|---|---|---|---|---|
| Claude Code | `Max plan` | `claude-opus` | `5-hour limit` 62% · `Resets in 1h 12m` | `Weekly limit` 41% · `Resets Thu 09:00` | `서하 · 태오 · 민재 · 지안` |
| Codex | `Pro` | `gpt-codex` | `5-hour limit` 28% · `Resets in 3h` | `Weekly limit` 55% · `Resets Fri 00:00` | `도윤` |
| Gemini CLI | `Free tier` | `gemini-pro` | `Requests today` 34% · `Resets at midnight` | `Requests / min` 12% · `Plenty left` | `하린` |

Checkbox box below the cards (`padding: 14px 16px`, r12, border `var(--line)`, no background, gap 10, 13px):
- [x] `Notify at 80% of a limit`
- [x] `When a limit is hit, hand off to another engine in the same team`
- [ ] `Stop assigning new work when 50% of the weekly limit is left`

Last, `+ Connect AI` (h44, r10, dashed, `var(--text4)`).

**General** (one card, each row with `padding: 14px 16px` + bottom border)

| Row | Title (13.5/500) | Description (12px muted) | Control |
|---|---|---|---|
| 1 | `Theme` | `Follow the system or pick one` | Segments (`padding: 3px`, r8, background `var(--bg)`, border): `Dark` `Light` `System`. Buttons h28, `padding: 0 12px`, r6, 12px. Selected has background `var(--active)`. `System` is `var(--text4)` and does nothing |
| 2 | `Accent color` | | Four 22px circles (gap 8): `#E8B86B` (selected: `outline: 2px solid var(--text)`, `outline-offset: 2px`), `#F07454`, `#8FB4FF`, `#7FD1A0` |
| 3 | `Language` | | select h32 r6: `English`, `한국어` (Korean) |
| 4 | `Terminal font` | | select: `JetBrains Mono · 13`, `D2Coding · 13` |
| 5 | `Restore phone-size sessions` | `Return to desktop size after leaving a session on the phone` | select: `After 5 min`, `Immediately` |

**Daemons · remote** (one card)

| Row | Name | Secondary (mono 12 muted) | Status (12px green + dot) |
|---|---|---|---|
| 1 | `This computer` | `<host> · krill-daemon 0.3.1` | `Running` |
| 2 | `st` | `100.x.x.x:7741 · remote Mac` | `Connected · 12ms` |
| 3 | `remote-mac-2` | `100.x.x.x:7741 · remote Mac` | `Connected · 14ms` |
| 4 | `windows-host` | `100.x.x.x:7741 · Windows host` | `Connected · 21ms` |
| 5 | Buttons `+ Connect remote computer`, `Show pairing QR` (h32, `padding: 0 12px`, r6, border, 12.5px) | | |

**Notifications** (one card, `padding: 16px`, gap 12, 13px)
- [x] `Notify my phone when a member needs me`
- [x] `Notify when work finishes`
- [x] `Inbox approvals (wiki bundles · bot memory · orchestration decisions)`
- [ ] `Notify on push · PR`
- [ ] `Do not disturb from 11 PM to 8 AM`

Tabs that open: header ⚙ → General; usage chips in the status bar and `+ Connect another engine` in the engine list → Connected AI; plug in the status bar → Daemons · remote.

### 4.10 Desktop · New team (`ac391614`)

Common dialog frame (maximum width 600, maximum height 100%, scrolls on overflow). It opens with the "New team" button of the left panel.

| Element | Specification |
|---|---|
| Title | `New team` |
| Team icon | 44×44 r12, background `var(--tagpurple)`, text `var(--purple)` 18/700 `Q` |
| Team name | Label 12/600 `var(--text3)`. input h38 r8 14px, value `QA` |
| Color swatches | Four 22×22 r6 (gap 6, bottom padding 7): `var(--purple)` (selected, outline 2px `var(--text)` with offset 2), `var(--blue)`, `var(--green)`, `#F07454` |
| What the team owns | textarea with 2 lines, `padding: 10px 12px`, r8, 13px, line height 1.5. Value `Owns hands-on checks before release, regression tests and bug repros. Picks up tickets labeled QA.` |
| Members | Chips (h34, `padding: 0 12px 0 4px`, r999, gap 7, 12.5px): avatar 26 (11/600) + name + note (10.5px `var(--muted)`). Selected has border `accent`, background `var(--active)`, text `var(--text)`. Unselected has border `var(--line2)`, text `var(--text4)` |
| Order of member chips | `하린` (selected, `★ Lead`), `도윤` (selected), `태오`, `지안`, `서하`, `민재`, and `+ New member` (dashed) |
| Help | `A member can be on several teams. The star marks the team lead.` (11.5px `var(--muted)`) |
| Default space | select h36 r8: `krill · main`, `st · master` |
| Tickets to pick up | select: `Label QA · GUI`, `Only assigned to them` |
| Team workflow | 3-column cards (gap 8). Card `padding: 12px`, r10, 1.5px border, gap 4: name 13/600 + description 11.5px `var(--muted)` line height 1.4. Selected has border `accent` + background `var(--active)`, unselected `var(--line2)` + `var(--surface)` |

| Workflow card | Description | Selected |
|---|---|---|
| `Release pipeline` | `Assign → parallel build · QA → approve → tag` | |
| `Review loop` | `Work → self-check → review → apply` | ✓ |
| `Blank workflow` | `Start from a single trigger` | |

Footer buttons: `Cancel` · `Create and edit workflow` (h36, `padding: 0 14px`, border) · `Create team` (primary button). `Create and edit workflow` closes the dialog and opens the team workflow editor (owner `QA`).

Pressing a member chip turns the selection on and off. The mockup has no way to set the team lead (Q10 in section 7.2).

### 4.11 Desktop · Team workflow (`82a60330`)

The workflow editor is a full screen overlay that covers the whole app (`inset: 0`, z 46, background `var(--bg)`). The header, panels and status bar are all hidden.

**Top bar** (h52, `padding: 0 14px`, gap 10, bottom border, background `var(--panel)`)

| Element | Specification |
|---|---|
| Close | 32×32 r8, ‹ 18 `var(--text3)`, `aria-label="Close workflow"` |
| Scope segments | `padding: 3px`, r8, background `var(--bg)`, border `var(--line2)`. Buttons h28, `padding: 0 12px`, r6, 12px: `Teams` / `Agent`. Selected has background `var(--active)` |
| Owner | 24×24 icon (team: r6, background `var(--purple)`, first letter of the team `R` / agent: circle, member color, first character of the name) 11/600 + name 15/600 + `/` (`var(--muted)`) |
| Workflow name | Dropdown button h30, `padding: 0 10px`, r8, border, 13px, gap 6 + ⌄ 12. `Release pipeline` for the team, `Personal routine` for the agent |
| Right | `On` checkbox (12.5px `var(--text3)`, checked) · `Test run` (h32, `padding: 0 12px`, r8, border, 12.5px, ▶ 12) · `Save` (h32, `padding: 0 14px`, primary button 12.5px) |

**Left palette** (width 210, right border, background `var(--panel)`, `padding: 8px`)

- Segments at the top (`margin-bottom: 8px`): `Nodes` / `Variables`. Buttons `flex: 1`, h28, r6, 12/600. Selected has background `var(--active)` and text `var(--text)`, unselected `var(--muted)`.
- Nodes tab: search input (h32 r8 12.5px, placeholder `Find node`) → group header `.lbl` (`padding: 12px 6px 4px`) → items (`.row`, h32, `padding: 0 8px`, gap 8, 12.5px `var(--text3)`, `cursor: grab`, draggable): 8×8 r2 color square + name.

| Group | Color | Items |
|---|---|---|
| `Trigger` | `var(--green)` | Ticket created · status changed / PR opened · review / Schedule (cron) / Webhook / Manual run |
| `Agent` | `accent` | Assign to member / Request review / Lead distributes |
| `Flow` | `var(--purple)` | Condition (IF) / Parallel / Loop / Wait |
| `Human` | `#F2685E` | Human check (Needs you) / Ask with options |
| `Action` | `var(--blue)` | Git commit · push / Create PR / Change ticket status / Shell command / Phone alert / HTTP request |

- Variables tab (not on any mockup screen): group `.lbl` (`padding: 10px 6px 4px`) → items (`.row`, `padding: 6px 8px`, draggable, `title="Drag into a field"`): line 1 name (mono 11.5 `var(--purple)`) + type pill on the right (10px, `padding: 0 5px`, r4, `var(--taggray)`/`var(--text4)`), line 2 value (mono 11 `var(--muted)`). At the end `+ Add variable` (h32, r8, dashed).

| Group | Name | Value | Type |
|---|---|---|---|
| Workflow | `$vars.release_version` | 0.3.2 | text |
| | `$vars.last_tag` | v0.3.1 | text |
| | `$vars.max_steps` | 5 | number |
| | `$vars.reviewer` | Jian | agent |
| Team · global | `$team.repo` | inho-team/krill | text |
| | `$team.lead` | Seoha | agent |
| | `$env.GITHUB_TOKEN` | •••••••• | secret |
| From steps | `$trigger.ticket` | KRL-40 · release | object |
| | `$vars.notes` | output of Seoha | text |
| | `$vars.build.artifacts` | output of Taeo | list |

**Canvas**: background `var(--bg)` + dot grid `radial-gradient(var(--line2) 1px, transparent 1px)`, spacing 20px. Outer `padding: 24px`, stage 830×600 (absolute coordinates).

Node (200×64, r12, background `var(--surface)`, 1.5px border, `padding: 0 12px`, gap 10):

| State | Border | Shadow |
|---|---|---|
| Default | `var(--line2)` | `0 1px 2px rgba(0,0,0,.15)` |
| Selected | `accent` | `0 0 0 3px rgba(232,184,107,.25)` |

- Ports: 8×8 circles, background `var(--surface)`, 1.5px border `var(--line4)`. Left `left: -5px; top: 27px` (hidden for Trigger), right `right: -5px; top: 27px`.
- Icon: Agent has a 32 circle avatar (13/600). The others have a 32×32 r8 box with a 16 icon:

| Kind | Background | Text | Icon | Kind label |
|---|---|---|---|---|
| trig | `var(--taggreen)` | `var(--green)` | Lightning (filled) | `Trigger` |
| logic | `var(--tagpurple)` | `var(--purple)` | Fork | `Flow` |
| human | `var(--redbg)` | `var(--redtext)` | Person | `Human check` |
| act | `var(--tagblue)` | `var(--blue)` | Arrow | `Action` |
| agent | Member color | `#FFFFFF` | First character | `Agent` |

- Text: title 12.5/600 with ellipsis, secondary 11px `var(--muted)` with ellipsis.
- Run badge: outside the top right of the node (`right: 8px; top: -9px`), `padding: 0 6px`, line height 17, r999, 10/600. `Done` is `var(--tagblue)`/`var(--blue)`, `In progress` is `var(--tagamber)`/`var(--hash)`.
- Edges: 2px `var(--line4)` curves (a vertical move is a cubic Bézier that bends at the middle y), with an r3.5 dot at the end. Return and failure edges are `stroke-dasharray: 5 5`, `#F2685E`.
- Edge labels: pills (`padding: 2px 8px`, r999, 11px, background `var(--panel)`, border `var(--line2)`).

**Team workflow nodes** (coordinates are the top left, relative to the stage)

| ID | x,y | Kind | Title | Secondary | Assignee | Run |
|---|---|---|---|---|---|---|
| n1 | 24,60 | trig | Ticket status changed | Label release · moved to In progress | | Done |
| n2 | 314,60 | agent | Assign to Seoha | Draft release notes | Seoha | In progress (selected) |
| n3 | 604,60 | logic | Parallel | 2 branches · join when both finish | | |
| n4 | 314,210 | agent | Assign to Taeo | Build · package Windows zip | Taeo | |
| n5 | 604,210 | agent | Assign to Harin | Run the QA checklist hands-on | Harin | |
| n6 | 459,360 | human | Human check | Needs you · approve release | | |
| n7 | 314,510 | act | Open PR and tag | chore/release → main · v0.3.2 | | |
| n8 | 604,510 | act | Notify phone | Send release summary | | |

Edges: n1→n2, n2→n3, n3→n4, n3→n5, n4→n6, n5→n6, n6→n7 (label `Approve`, green, at 500,452), n7→n8, n6→n2 dashed red (label `Back on reject`, red, at 196,236; the line goes from the left of n6 to x=272, then up, and enters the left of n2).

**Run history row at the bottom** (h40, `padding: 0 16px`, gap 16, top border, background `var(--panel)`, 12px `var(--muted)`): `Recent runs` (600 `var(--text3)`) + items (gap 6: number mono + badge (`padding: 0 6px`, line height 17, r4, 10.5/600) + meta).

| Number | Badge | Meta |
|---|---|---|
| `#12` | `In progress` (`var(--tagamber)`/`var(--hash)`) | `서하 step · 4 min` |
| `#11` | `Done`(`var(--tagblue)`/`var(--blue)`) | `Yesterday · 18 min` |
| `#10` | `Needs you`(`var(--redbg)`/`var(--redtext)`) | `Awaiting approval 2h` |

**Properties panel on the right** (width 300, left border, background `var(--panel)`, `padding: 16px`, gap 14, scrolls)

- Header: node title 14/600 + kind pill on the right (11px, `padding: 1px 8px`, r999, `var(--taggray)`/`var(--text4)`).
- Field labels: 11.5/600 `var(--text4)`. Inputs: h32, `padding: 0 10px`, r8, border `var(--line2)`, background `var(--bg)`, 12.5px.

For an Agent node (this screen has n2 selected):

| Field | Content |
|---|---|
| `Agent` | Segments `Specific agent` (selected) / `By role` / `Auto` (h26 12px). For Specific, a select (`서하`, 태오, 하린, 민재, 도윤, 지안). For By role, a select (`Release manager · any free`, `QA · least busy`, `Build engineer · any free`). For Auto, the note `The team lead picks someone at run time, based on load and skills.` |
| `Model` | select: `Inherit from agent`, `Claude · Opus 5.5` (selected for n2), `Claude · Sonnet 5.5`, `Claude · Haiku 5.5`, `Codex · gpt-5-codex`, `Gemini · 2.5 Pro`. Below it, segments `Low effort` / `Medium` (selected) / `High` |
| `Instructions` | textarea with 5 lines (12.5px, line height 1.55). n2 value: `Read the commits and PRs from {{ $vars.last_tag }} to main and write release notes for v{{ $vars.release_version }} in docs/release.` Below it, variable chips (h22, `padding: 0 7px`, r6, mono 10.5, `var(--tagpurple)`/`var(--purple)`, `title="Insert variable"`): `{{ $vars.release_version }}`, `{{ $trigger.ticket.title }}`, `{{ $team.repo }}`, `{{ $vars.notes }}` |
| `Inputs` | Rows: key (mono 11.5 width 70 `var(--text3)`) + value box (mono 11 `var(--purple)`, `padding: 6px 8px`, r6, background `var(--bg)`, border `var(--line)`, ellipsis). n2: `ticket` = `{{ $trigger.ticket }}`, `range` = `{{ $vars.last_tag }}..main`. Below them `+ Add input` (12px muted) |
| `Save output as` / `Run only if` | 2 columns. mono boxes (`padding: 7px 8px`, r8). n2: `$vars.notes` (`var(--purple)`), `{{ $trigger.ticket.label }} == "release"` (11px `var(--text3)`, ellipsis) |
| `Tools` | Checkboxes 12.5px `var(--text3)`, gap 10×14: [x] `Edit files` [x] `Shell` [ ] `Browser` [ ] `Git push` |
| `Timeout` / `On failure` | 2 columns of selects: `30 min`, `2 hours` / `Retry twice`, `Human check`, `Another agent`, `Stop` |

Selecting a node of another kind changes the panel content (based on the source).

| Kind | Fields |
|---|---|
| Trigger | `Event` select (current title, `When a PR opens`, `Daily 09:00`, `Webhook`, `Manual run`), `Condition` mono box |
| Flow | `Rule` mono box (several lines, line height 1.6) |
| Human | `Who` select (`Me`), `Notifications` text `Phone push + app Inbox · shown as Needs you`, `What to show` mono box |
| Action | `Settings` mono box (several lines) |

The condition and setting values per node are as follows (content of the mono boxes).

| Node | Value |
|---|---|
| n1 | `label == "release" && status → In progress` |
| n3 | `branches: [build, QA]` / `join: all` |
| n6 | `Release notes summary · build results · QA table` |
| n7 | `git.pr(base=main)` / `git.tag("v" + release.version)` |
| n8 | `notify(phone, "v0.3.2 is out")` |
| n4 | Instructions `Build macOS and Windows for v{{ $vars.release_version }} and confirm the zip bundles the MSVC runtime.`, input `version`, output `$vars.build`, condition `always`, model `Claude · Sonnet 5.5` |
| n5 | Instructions `Run the open items in gui-acceptance.md against {{ $vars.build.artifacts }} and record results as a table.`, inputs `notes`, `build`, output `$vars.qa`, model `Gemini · 2.5 Pro` |

### 4.12 Desktop · Agent workflow (`e9b8c9f4`)

The same editor as in section 4.11. The scope segment is `Agent`, the owner is Seoha (circle avatar `#D0694A`), the name is `Personal routine`, and the selected node is a3.

| ID | x,y | Kind | Title | Secondary | Assignee | Run |
|---|---|---|---|---|---|---|
| a1 | 24,60 | trig | When assigned a ticket | When assigned to Seoha | | Done |
| a2 | 314,60 | act | Gather context | Wiki · related PRs · past releases | | Done |
| a3 | 604,60 | agent | Plan | Leaves a to-do list on the ticket | Seoha | In progress (selected) |
| a4 | 604,210 | agent | Work | Edits and commands in its sandbox | Seoha | |
| a5 | 314,210 | logic | Self-check | Build · lint · retry twice on failure | | |
| a7 | 314,360 | agent | Request review | Hand to Jian | Jian | |
| a8 | 604,360 | act | Ticket Done · report | Summary to ticket and phone | | |
| a9 | 24,360 | human | Human check | Needs you · shows why it is stuck | | |

Edges: a1→a2, a2→a3, a3→a4, a4→a5 (straight line `M604 242H514`, right to left), a5→a7 (label `Pass`, green, 420,304), a7→a8, a5→a9 dashed red (label `Failed twice`, red, 176,300).

a3 properties: model `Inherit from agent`, instructions `Turn {{ $trigger.ticket.title }} and {{ $node["Gather context"].output }} into a to-do list. Suggest splitting past {{ $vars.max_steps }} items.`, inputs `ticket` = `{{ $trigger.ticket }}`, `context` = `{{ $node["Gather context"].output }}`, output `$vars.plan`, condition `always`.

Values of the other nodes: a2 `wiki.search(ticket.title)` / `git.log(--since=2w)` / `pr.list(label=ticket.label)`. a5 `cargo build && cargo clippy` / `fail → back to Work (max 2)`. a8 `ticket.status = Done` / `notify(phone, summary)`. a9 `Last 40 lines of the failure log + what was tried`. a4 instructions `Work through {{ $vars.plan.steps }} one by one. One commit per step.`, output `$vars.diff`. a7 instructions `Review only the changed docs in {{ $vars.diff }} and leave fixes as comments.`, condition `{{ $vars.diff.files }}.length > 0`, model `Claude · Haiku 5.5`.

The run history row at the bottom uses the same values as the team workflow (Q12 in section 7.2).

Ways to open it: the workflow button on a member row, `Edit workflow` in member settings, `Agent` in the scope segments at the top.

---

## 5. Specification per screen: mobile

### 5.0 Common mobile chrome

- Root: fixed 390×844, vertical flex, `overflow: hidden`, background `var(--bg)`, 14px.
- Device safe areas such as the status bar (clock, battery) and the home indicator were not drawn (Q15 in section 7.2).
- `.lbl` is the same as on the desktop but without the change to capitals (original case, as in `Open new`, `In progress · 2`).
- There are no hover states. Every button uses a touch target of 44px or more.

#### 5.0.1 Tab screens (Teams, Tickets, Spaces, Changes)

**Header** (`padding: 20px 20px 12px`, gap 8)

| Element | Specification |
|---|---|
| Logo | Logo mark 36×21, only on the Teams screen |
| Title | 22/600: `Teams`, `Tickets`, `Spaces`, `Changes` |
| Git button | 44×44, branch icon 20. Icon color `var(--text3)` (`accent` on the Changes screen). Badge: `top: 7px; right: 6px`, minimum width 15, h15, `padding: 0 3px`, r999, background `accent`, text `#1A1408` 9.5/700 `2`. `aria-label="Git · 2 changes"` |
| Settings | 44×44, gear 19 `var(--text3)` |
| Search | 44×44, magnifier 20 `var(--text4)`. Does nothing |

**Body**: vertical scroll, bottom padding 96 (so the bottom tabs do not cover it).

**Bottom tabs** (floating pill)

| Item | Specification |
|---|---|
| Position | `position: absolute; left: 16px; right: 16px; bottom: 16px`, z 10 |
| Frame | `padding: 6px`, gap 4, r999, border `var(--line2)`, background `var(--menu)`, shadow `0 10px 28px rgba(0,0,0,.28)` |
| Item | `flex: 1`, h52, r999, vertical layout with gap 3, 11px. Icon 22 (stroke 1.8) + label |
| Active | Text and icon `accent`, background `var(--active)` |
| Inactive | `var(--muted)`, transparent |
| List of items | `Teams` (bot icon), `Tickets` (checkbox icon), `Spaces` (branch icon) |

On screen the frame of the bottom tabs is at y 762–828. On the Changes screen none of the bottom tab items is active.

#### 5.0.2 Session screens (terminal, agent, browser)

Session screens have no bottom tabs. The header has two rows (background `var(--panel)`, bottom border).

| Row | Specification |
|---|---|
| Row 1 | `padding: 12px 8px 4px`, gap 4. Back (44×44, ‹ 20) → title (16/600 with ellipsis, name of the current tab) / subtitle (mono 11 `var(--muted)` with ellipsis, `krill / docs/release-0.3.1-result`) → more (44×44, ⋮ 18 `var(--text4)`) |
| Row 2 (tab strip) | h44. Horizontal scroll area on the left (`padding-left: 8px`) + `+` on the right (width 48, left border `var(--line)`, + 18 `var(--text)`) |
| Tab | `padding: 0 12px`, gap 7, maximum width 150, 13px, 2px line at the bottom (active `accent`). Text active `var(--text)`, inactive `var(--muted)`. Icon 15 + name (ellipsis) + 6px status dot |

The mobile session tabs are the four `zsh · st`, `서하` (work dot), `localhost:5173` and `도윤` (need dot). The tab strip overflows, so the 4th tab looks cut off. Back returns to the Teams screen.

### 5.1 Mobile · Team (`9a2f3c60`)

Body `padding: 0 12px 12px`.

**Usage card**: a button, width `calc(100% - 16px)`, `margin: 0 8px 4px`, h44, `padding: 0 14px`, r12, border `var(--line)`, background `var(--surface)`, gap 16. Pressing it opens settings.
- Per engine: mark 17×17 r4 (10/700) + number 14/600 + `%` 11/500. `C 62%`, `X 28%`, `G 34%`. The numbers are always `var(--text)` (unlike the desktop, there is no red rule at 80%).
- On the right (gap 10, `var(--muted)`): caffeinate cup 16 (`accent`) + plug 16 + `3` (12.5px).

**Team header** (`padding: 14px 8px 6px`, gap 8): team name 13/600 `var(--text3)` + number of members 12px `var(--muted)` + `Workflow` button on the right (h32, `padding: 0 10px`, r8, gap 6, 12px `var(--text4)`, workflow icon 17). It cannot be collapsed.

**Member row** (r12, selected row background `var(--hover)`)

| Element | Specification |
|---|---|
| Body button | `padding: 10px 4px 10px 8px`, gap 12, centered |
| Avatar | 40 circle, 16/600 |
| Line 1 | Name 15/600 → status badge (`margin-left: auto`, `padding: 1px 7px`, r4, 11/600, line height 16) → engine mark 17×17 r4 (10/700). Gap 7 |
| Line 2 | Message 13px with ellipsis (`var(--redtext)` for need) |
| Edit | 44×44, pencil 16 `var(--muted)` → member settings sheet |

Mobile member rows lack the desktop's workflow button per member.

**Button row at the bottom** (`margin: 12px 8px 0`, gap 8): `+ New team`, `+ Add member`. Each is `flex: 1`, h46, r12, dashed, text `var(--text4)`.

Pressing a member row goes to the session screen (in the mockup it goes to the current tab regardless of which member was pressed; Q16 in section 7.2).

### 5.2 Mobile · Session terminal (`4edadf07`)

Session header (title `zsh · st`) + terminal body + shortcut row.

**Terminal body**: mono 12px, line height 1.7, `padding: 14px`, `var(--text3)`.

```
Phone size · restores 5 min after you leave   ← var(--muted), margin-bottom 6
4d8675b7 docs(krill): record 0.3.1 release results
83fb63d2 Merge PR #50 desktop-workspace
e3fa6b8d Merge PR #49 (tag: v0.3.1)
f4ba8ff6 test(desktop): Windows absolute paths
7f8ec9a3 fix(release): swap MSVC runtime
051488c1 fix(release): drop duplicate job
c1d53561 fix(release): recursive DLL search
0725f616 chore(release): bump to 0.3.1
2c705e2e fix(desktop): select full name
st % ▮                                         ← margin-top 8, muted, cursor 7×14
```

Hashes are `var(--hash)` and messages `var(--text2)`. The mobile log is a version with shorter messages rather than cut lines (and without the desktop's separate ref color).

**Shortcut row**: `padding: 6px 8px 12px`, top border, background `var(--panel)`, justified to both ends. Keys have a minimum width of 44, h44, r8, mono 13 `var(--blue)`: `esc` `ctrl` `alt` `tab` `↑` `↓` `⏎`.

### 5.3 Mobile · Session agent (`f3ee5817`)

Session header (title `서하`). Body `padding: 16px`, gap 14, 14px, line height 1.55.

| Element | Specification |
|---|---|
| User bubble | Right, at most 82%, `padding: 10px 14px`, r14, background `var(--active)`. `Summarize the 0.3.1 release notes and list the plans in main` |
| Answer | No avatar, `var(--text2)`, gap 8. `Summarized from tag v0.3.1. Four crates and nine plans are in main.` |
| Tool card | Border `var(--line2)`, r10, `padding: 10px 12px`, background `var(--surface)`: `git log v0.3.0..v0.3.1` (mono 12) + `Done` on the right (12px green). No `Tool` label |
| Answer | `Open hands-on checks are filed as KRL-41 and KRL-44.` |
| Permission request card | `padding: 12px`, r12, border `var(--amberline)`, background `var(--amberrow)`, gap 10. Text `Edit permission request · docs/release/0.3.1.md` (13px, only the path in mono). Button row (gap 8): `Allow` (flex 1, h44, r10, primary button) · `Deny` (flex 1, h44, r10, border) |

**Composer**: outside `padding: 10px 12px 16px`, top border. The box is r18, `padding: 12px 8px 8px 14px`, and the rest is the same as on the desktop.
- Input 15px, placeholder `Ask 서하, @ or /`.
- Button height 40. Attach, permissions and voice are 36×40, the model button has `padding: 0 6px` and gap 5, the context ring cell is 28×40, and stop is a 40 circle.

The permission request card exists only on mobile. The desktop agent screen has no such card (Q6 in section 7.2).

### 5.4 Mobile · Session browser (`44c230af`)

Session header (title `localhost:5173`). Body `padding: 10px 12px 16px`, gap 10.

| Element | Specification |
|---|---|
| Address | mono 12 `var(--text4)`, `padding: 10px 12px`, r10, border `var(--line2)`, background `var(--surface)`. `localhost:5173/wiki`. No back or reload button |
| Page | r12, background `#F4F4F2`, text `#1B1C1F`, `padding: 22px`, gap 12, fills the remaining height |
| Page title | `krill wiki` 20/600 |
| Page body | `Watch the page an agent is driving, right on your phone.` (14px line height 1.5 `#55595F`) |
| Placeholders | Block h140 r8 `#E4E4E0`, bars h14 r4 of width 70% and 55% |
| Mark at the bottom | 6px `accent` dot + `서하 is driving` (12px `var(--muted)`) |

### 5.5 Mobile · Tickets (`2789fd62`)

Tab screen, title `Tickets`, bottom tab `Tickets` active. Body `padding: 0 12px 12px`.

- Filter chips (`padding: 0 8px 8px`, gap 6): chip `padding: 6px 12px`, r999, 13px. `All` (background `var(--active)`), `My agents`, `Unassigned` (border `var(--line2)`, text `var(--text4)`).
- Group header: `.lbl`, `padding: 14px 8px 6px`, text `{group} · {count}`.
- Card: `padding: 12px`, `margin-bottom: 6px`, r12, background `var(--surface)`, border `var(--line)`, gap 8. Title 14px line height 1.45. Meta 12px `var(--muted)`, gap 8: key (mono) → tag (`padding: 1px 7px` r4) → 6px dot + assignee on the right (gap 5).

| Group | Tickets |
|---|---|
| `In progress · 2` | KRL-40 (Release, Seoha), KRL-44 (Windows, Doyun) |
| `To do · 2` | KRL-41 (GUI, Unassigned), KRL-46 (Wiki, Jian) |
| `Done · 1` | KRL-37 (Windows, Taeo) |

The mobile list has no KRL-45 (the desktop To do has 3). This screen has no button for opening the kanban either (Q4 in section 7.2).

### 5.6 Mobile · Spaces (`61bba142`)

Tab screen, title `Spaces`. Body `padding: 0 20px 12px`, gap 14.

**Repository card** (r14, background `var(--surface)`, border `var(--line)`, `overflow: hidden`)
- Header (`padding: 14px`, gap 10): 28×28 r7 `var(--line)` box `K` (600) → `krill` (15/600) → `100.x.x.x` on the right (mono 12 `var(--muted)`).
- Worktree row (h46, `padding: 0 14px`, top border, gap 8): guide (mono 13 `var(--line4)`) → icon 15 → name (mono 12.5) → assignee avatar 22 (11/600) → meta 12px `var(--muted)`. The row contents and the selected row are the same as in the desktop Spaces (table in section 4.0.3).

**Second card** (`padding: 14px`, r14, gap 10, text `var(--text4)`): 28×28 box `0` + `0d2e4584-3195-45` (mono 13). In the desktop Spaces the second repository is `st` (Q4 in section 7.2).

**`+ New worktree`**: h48, r12, dashed, `var(--text4)`.

The mobile repository header shows the daemon address instead of the GitHub path (`inho-team/krill`).

### 5.7 Mobile · Changes (`8de3a719`)

Tab screen, title `Changes`, Git icon in `accent`. Body `padding: 0 20px 12px`, gap 10.

| Element | Specification |
|---|---|
| Header row | `Commit graph` (12/600) + `All branches ▾` (mono 11 muted) + empty space + `↓ Pull 0` (h36, `padding: 0 10px`, r6, border, 12px `var(--text3)`) + `↑ Push 1` (h36 primary button 12px) |
| Graph | SVG 56×360, row spacing 36, first dot at y=18. Lanes and colors as on the desktop |
| Commit row | h36, gap 2. Message 13.5px with ellipsis, meta 11px. No selected state or action chips |
| Changes label | `.lbl` `2 changes` |
| File card | r12, background `var(--surface)`, border. Rows `padding: 12px 14px`, mono 12.5, gap 10: `M docs/release/0.3.1.md` with `+42` on the right (green), `A docs/install/remote-mac.md` with `+88` on the right (green). Top border on the second row. No checkboxes |
| Commit message | `.lbl` `Commit message` + input h44, `padding: 0 12px`, r10, border `var(--line2)`, background `var(--surface)`, 14px. Value `docs(krill): record 0.3.1 release results` |
| Buttons | `Commit` (flex 1, h46, r10, primary button) · `Create PR` (h46, `padding: 0 16px`, r10, border) |

The commit list is the same as the table in desktop section 4.4. Mobile has no branch switching, no action chips such as Fetch, no description, no Amend and no Commit & push.

### 5.8 Mobile · + New tab sheet (`72c075a8`)

A bottom sheet raised over the session terminal screen.

- Scrim: `inset: 0`, `rgba(0,0,0,.55)`, z 30. Pressing the empty area above closes it.
- Sheet: r `18px 18px 0 0`, background `var(--menu)`, top border `var(--line3)`, `padding: 8px 12px 20px`.
- Handle: 36×4 r2 `var(--line4)`, centered, bottom margin 8.
- Title: `New tab` 16/600, `padding: 4px 8px 6px`.
- Group header: `.lbl`, `padding: 10px 8px 4px` (original case).
- Items: h48, `padding: 0 8px`, gap 12, 15px, r10. Icon tile 32×32 r8 with background `var(--line)` (icon 17 `var(--text3)` / engine mark 20×20 r5 11/700 / dot 9px) → name → hint on the right 12px `var(--muted)`.

The items are the same as in the desktop menu (section 4.5), without only the keyboard shortcut hints (`` ⌃` ``, `⌘⇧B`). There are no dividers between groups either.

### 5.9 Mobile · Member settings (`1345f409`)

A bottom sheet over the team screen (scrim .55, z 36, sheet frame as in section 5.8, `padding: 8px 20px 20px`, gap 14).

| Element | Specification |
|---|---|
| Header | Avatar 44 circle (fixed background `#D0694A`, 18/600) + `Member settings` (17/600) / team name (12.5px muted, `Release`) |
| Name | Label 12/600 `var(--text3)`. input h44, `padding: 0 12px`, r10, 15px |
| Agent engine | Collapsible list (r12, border `var(--line2)`, background `var(--bg)`, `overflow: hidden`). Header row h52, `padding: 0 14px 0 10px`, gap 10: mark 30×30 r8 (14/700) → `Claude Code` 15/600 → `Anthropic` 12.5px → ⌄ 14 on the right |
| Expanded list | Rows h48, top border, same layout + `✓` on the right (green). Selected row background `var(--active)`. At the end `+ Connect another engine` (h48, `padding-left: 50px`, 14px `var(--text3)`) → settings |
| Buttons | `Cancel` · `Save` (flex 1 each, h48, r12), top margin 4 |

Mobile member settings have no team choice, personality and working style, instructions or workflow editing. The avatar color is fixed to Seoha's color (`#D0694A`) (Q16 in section 7.2).

### 5.10 Mobile · Kanban board (`99fbb3f5`)

Full screen overlay (z 35, background `var(--bg)`). The bottom tabs are hidden.

- Header (`padding: 16px 8px 8px 20px`, gap 6): `Ticket board` (20/600) + close (44×44, × 18 `var(--text3)`). There are no filter pills or new ticket button.
- Column strip: horizontal scroll, gap 10, `padding: 6px 20px 20px`, `scroll-snap-type: x mandatory`.
- Column: fixed width 300, `scroll-snap-align: start`, `padding: 10px`, r14, background `var(--panel)`, border `var(--line)`, gap 8, vertical scroll. Header: 8px dot + name 14/600 + count 12px.
- Card: `padding: 12px`, r12, background `var(--surface)`, border, gap 10. Title 14px line height 1.45. Meta 12px: key (mono) → **tag pill** (`padding: 1px 6px` r4) → extra text (`var(--redtext)`). Footer: top border, `padding-top: 8px`, 13px `var(--text4)`: engine mark 20×20 r5 (11/700) + assignee.
- `+ Add card`: at least h44, r10, dashed, 13px.

The screen shows the whole To do column and the beginning of the In progress column. Unlike the desktop (`var(--bg)`), the column background is `var(--panel)`.

### 5.11 Mobile · Light mode (`f7b04e16`)

The team screen of section 5.1 with `.light` added. See section 6.2.

### 5.12 Mobile · Light session (`1261ec55`)

The agent session of section 5.3 with `.light` added. The permission request card gets the background `var(--amberrow)` `#FDF7EC` and the border `var(--amberline)` `#E8CF9F`.

### 5.13 Mobile · Settings (`f5eae59e`)

Full screen overlay (z 37). Unlike the desktop, everything is on one screen without section tabs.

- Header (`padding: 12px 8px 8px`, gap 4): back (44×44, ‹ 20) + `Settings` (20/600).
- Body: `padding: 4px 16px 24px`, gap 10, scrolls.
- `.lbl` `Connected AI`(`padding: 6px 4px 0`).
- Engine cards (r14, border `var(--line)`, background `var(--surface)`, `padding: 14px`, gap 10):
  - Header (gap 10): mark 32×32 r8 (14/700) → name 15/600 / `{plan} · {n} members` (12px muted) → `Connected` on the right (12px green, 6px dot).
  - Two bars: row 1 label (12.5px `var(--text3)`) + reset (11.5px muted, left margin 8) + % on the right (mono 500, bar color). Row 2 bar h6 r3.

| Engine | Second line | Bar 1 | Bar 2 |
|---|---|---|---|
| Claude Code | `Max plan · 4 members` | `5-hour limit` `in 1h 12m` 62% | `Weekly limit` `Thu 09:00` 41% |
| Codex | `Pro · 1 members` | `5-hour limit` `in 3h` 28% | `Weekly limit` `Fri 00:00` 55% |
| Gemini CLI | `Free tier · 1 members` | `Requests today` `midnight` 34% | `Requests / min` `Plenty` 12% |

- `.lbl` `General` (`padding: 10px 4px 0`) + card (r14):

| Row | Specification |
|---|---|
| `Theme` | `padding: 10px 14px`, at least h36. Segments (`padding: 3px`, r9, background `var(--bg)`, border): `Dark` `Light` (h32, `padding: 0 14px`, r7, 13px). No `System` |
| `Remote daemons` | h52. `st · connected` on the right (mono 12 green) |
| `Needs-you alerts` | h52, checkbox 20×20 on the right (checked) |
| `Alert at 80% of limit` | h52, checkbox (checked) |

Rows are separated by a bottom border, and the text is 14px.

### 5.14 Mobile · New team (`1c815543`)

A bottom sheet over the team screen (z 38, sheet frame of section 5.8, `padding: 8px 20px 20px`, gap 14).

| Element | Specification |
|---|---|
| Title | `New team` 17/600 |
| Team name | input h44 r10 15px, value `QA` |
| Members | Chips h38, `padding: 0 12px 0 5px`, r999, gap 7, 13px. Avatar 28 (12/600). Selected chips have border `accent` and background `var(--active)`. Order `하린` (selected) `도윤` (selected) `태오` `지안` `서하` `민재`. No team lead ★ mark and no `+ New member` |
| Start from a workflow | Vertical list of cards (gap 8). Card `padding: 10px 12px`, r10, 1.5px border, gap 2: name 14/600 + description 12px muted. `Review loop` selected |
| Buttons | `Cancel` · `Create team` (flex 1 each, h48, r12) |

Mobile lacks the desktop's team icon and color, "What the team owns", Default space, Tickets to pick up and `Create and edit workflow`.

### 5.15 Mobile · Team workflow (`3870d656`)

Full screen overlay (z 38). It shows a vertical list of steps instead of a node graph.

**Header** (`padding: 12px 8px 4px`, gap 4): back (44×44) → title `Release pipeline` (17/600) / subtitle `Release workflow · On` (12px muted) → `Test` on the right (h36, `padding: 0 12px`, r10, border, 13px).

**Scope segments** (`padding: 6px 16px 10px`): frame `padding: 3px`, r10, background `var(--panel)`, border `var(--line2)`. Buttons h34, `padding: 0 16px`, r8, 13px: `Teams` (selected) / `Agent`.

**List of steps** (`padding: 4px 16px 24px`). Each step is laid out horizontally, gap 12:
- Left column (width 36): icon 36×36 (for a member a circle + member color + white first character, otherwise r10 + kind color) 13/700 → vertical line below (width 2, at least h14, `var(--line2)`, hidden on the last step).
- Right (`padding: 2px 0 14px`, gap 3): title 14.5/600 + run badge (`padding: 0 6px`, line height 17, r4, 10.5/600) / secondary 12.5px muted / note pill (`margin-top: 4px`, `padding: 2px 8px`, r999, 11.5px, border `var(--line2)`, text in the note color).

Glyphs per kind: trig `▶`, logic `∥`, human `!`, act `→`. The colors are the same as the desktop node icons.

| # | Kind | Title | Secondary | Run | Note (color) |
|---|---|---|---|---|---|
| 1 | trig | Ticket status changed | Label release · moved to In progress | Done | |
| 2 | Seoha | Assign to Seoha | Draft release notes | In progress | |
| 3 | logic | Parallel | `태오: build · Windows zip  ·  하린: QA hands-on` | | `Continue when both finish` (`var(--text4)`) |
| 4 | human | Human check | Needs you · approve release | | `Back to 서하 on reject` (`#F2685E`) |
| 5 | act | Open PR and tag | chore/release → main · v0.3.2 | | |
| 6 | act | Notify phone | Send release summary | | |

End of the list: `+ Add step` (width 100%, h46, r12, dashed, `var(--text4)`) + the note `Free-form node editing is on desktop` (12px muted, centered, top margin 10).

The desktop's two nodes n4 (Taeo) and n5 (Harin) are merged on mobile into one secondary text of the Parallel step.

### 5.16 Mobile · Agent workflow (`c5f57014`)

Same frame as section 5.15. Title `Personal routine`, subtitle `서하 workflow · On`, segment `Agent` selected.

| # | Kind | Title | Secondary | Run | Note |
|---|---|---|---|---|---|
| 1 | trig | When assigned a ticket | When assigned to Seoha | Done | |
| 2 | act | Gather context | Wiki · related PRs · past releases | Done | |
| 3 | Seoha | Plan | Leaves a to-do list on the ticket | In progress | |
| 4 | Seoha | Work | Edits and commands in its sandbox | | |
| 5 | logic | Self-check | Build · lint | | `On failure back to Work · human check after 2`(`#F2685E`) |
| 6 | Jian | Request review | Hand to Jian | | |
| 7 | act | Ticket Done · report | Summary to ticket and phone | | |

The desktop's a9 (Human check) node becomes the note of step 5 on mobile.

---

## 6. Desktop and mobile correspondence, light mode

### 6.1 Desktop ↔ mobile table

| Feature | Desktop | Mobile | Difference |
|---|---|---|---|
| List of teams and members | Agents tab of the left panel (avatar 30, collapsible teams, tree guide lines) | Teams screen (avatar 40, not collapsible) | Mobile has no workflow button per member, and a `Workflow` text button in the team header |
| Usage | Chips in the status bar (red at 80% or more) | Card at the top of the Teams screen (no color rule) | The mobile card also has caffeinate and the number of daemons |
| Session tabs | Center tab row (accent line at the top, close ×) | Tab strip in the session header (accent line at the bottom, no close) | Mobile cannot close tabs |
| New tab | `+` popover menu (shortcut hints) | Bottom sheet (icon tiles, no hints) | The items are the same |
| Terminal | Two split panes, lines with ellipsis | One pane, phone size notice line, shortcut row | |
| Agent | Avatar `C`, `Tool` label, text pointing to the right | No avatar, permission request card | Permission requests only on mobile |
| Browser | Back and reload + full URL | URL only, "서하 is driving" | |
| Ticket list | Right panel (6, `.row` hover) | Cards on the Tickets screen (5), filter chips | No KRL-45 on mobile |
| Kanban | Dialog, 4-column grid, filter pills, no tags on cards | Full screen, 300px columns with horizontal snap, tags on cards | |
| Spaces | Spaces tab of the left panel (28px rows) | Cards on the Spaces screen (46px rows) | The second repository is `st` ↔ `0d2e4584-3195-45` |
| Git | Right panel (branch menu, action chips, selected commit, Amend and so on) | Changes screen (graph, changes and commit only) | Git is entered from the header icon on mobile |
| Files | Files in the right panel | None | |
| Member settings | Dialog (personality, engine, instructions, workflow) | Bottom sheet (name and engine only) | |
| New team | Dialog (icon, color, scope owned, space, ticket rules) | Bottom sheet (name, members, workflow) | |
| Workflow | Node editor (palette, canvas, properties) | List of steps + `+ Add step` | Mobile note `Free-form node editing is on desktop` |
| Settings | Dialog with 4 sections | One screen (Connected AI + General) | No Language, Terminal font, Accent or detailed Notifications on mobile |
| Status bar items | caffeinate, 2 servers, 5 terminals, 3 daemons | Cup and plug 3 in the usage card | No server or terminal counts on mobile |
| Needs you total | Header pill `Needs you 2` | None | |
| Search | None | Magnifier in the header (does nothing) | |

### 6.2 Light mode

Light mode adds the class `.light` to the root and changes only the variables of section 3.1. Layout, sizes and texts stay the same. Comparing the renderings, the following look different.

| Item | Dark | Light |
|---|---|---|
| App background / panels | `#0E0F12` / `#121419` | `#FAFAF8` / `#F3F3F0` |
| Cards and composer | `#15171C` | `#FFFFFF` |
| Selected row | `#1C1F26` | `#E9E9E5` |
| Active segment and bubbles | `#1F2330` (navy tint) | `#E4E8F3` (pale blue) |
| Default text | `#E6E8EC` | `#17181B` |
| Commit hash and In progress text | `#E8C468` | `#956800` |
| Needs you text / background | `#F59A92` / `#2A1A1A` | `#B3261E` / `#FBE8E6` |
| Claude mark text | `#E39A6B` | `#B4592C` |
| Menus, sheets and bottom tabs | `#1A1D23` | `#FFFFFF` |

What does not change (hard-coded), and the result:

- The accent color `#E8B86B` stays the same. On light backgrounds the contrast drops for the active tab line, the active text of the bottom tabs (`Teams`), the terminal text `Plans in main:` and the caffeinate icon.
- The Windows tag text `#E8B86B` sits on a pale amber background (`#F9EDD8`) and is almost unreadable.
- The need dot `#F2685E`, avatar colors, the colors of the browser example page and the accent button text `#1A1408` stay the same.
- The SVG lines of the Git graph use the dark hex values, so in light mode they do not match the ref chip colors (`--blue` `#2D5BC9` and so on).
- Shadow values are the same as in dark mode (they look relatively strong in light mode).
- The logo mark uses the same file. The logo sheet has a separate logo for light mode (text `#111A2B`), but the header uses only the mark, so there is no effect.
- The same rules apply to the mobile light screens.

---

## 7. Notes for implementation

### 7.1 Easy to get wrong

1. **There are two tab styles.** The session tabs in the center are rectangular tabs with a 2px accent line at the top, the active background `var(--bg)`, a right border and an always visible close ×. The panel tabs (Agents/Spaces, Tickets/Files/Git) and mobile tabs are text tabs with only a 2px underline at the bottom. Do not turn them into rounded or pill tabs. Inactive tabs also keep a 2px transparent line so the height matches.
2. **Status badges and dots have different colors.** The `In progress` badge text is `var(--hash)` (`#E8C468`), and the dot of the same status is `accent` (`#E8B86B`). The `Needs you` badge text is `var(--redtext)`, and the dot is `#F2685E`. Do not merge them.
3. **Each engine mark has its own combination of background and text.** Codex `X` has the default text color on a gray background, so it is white text in dark mode. Mark sizes differ by place from 14 to 36px, so follow the table in section 3.3.
4. **Where ellipsis applies.** Member messages, tab names, commit messages, worktree names, node titles and secondary texts, and ref chips (150px) are one line with ellipsis. Ticket titles and kanban card titles wrap to several lines. The desktop terminal log has an ellipsis on each line, and the mobile terminal uses short texts so that they can wrap.
5. **Korean names do not wrap.** Member names have `white-space: nowrap`. The avatar text is the single first character of the name (`서`, `태` …) and is white.
6. **Font sizes have decimals.** Do not round 10.5, 11.5, 12.5, 13.5 and 14.5px. The base sizes differ: 13px on the desktop and 14px on mobile.
7. **The change of `.lbl` to capitals is only on the desktop.** The same text (`Open new`) appears as `OPEN NEW` on the desktop and `Open new` on mobile.
8. **Border levels.** Areas use `--line`, controls `--line2`, floating surfaces `--line3`, and trees and edges `--line4`. Mixing them changes the contrast.
9. **There are two dialog backgrounds.** Member settings and new team use `var(--menu)`, and kanban and settings `var(--panel)`. The workflow is not a dialog but a screen that covers the whole app.
10. **The primary button text is `#1A1408`.** It is neither white nor `var(--bg)`.
11. **Member row layout.** One line with name, badge and mark + one line with the message + two 26px buttons on the right. They have to be made not to overlap within 260px (depending on the decision on Q2).
12. **Needs you connections.** The header count (2) equals the number of members in the need status (Doyun and Jian). The tab dot, `Attach to a running agent` in the new tab menu, the assignee dot on tickets, the kanban `Needs you` filter and workflow run `#10` all show the same status in different places.
13. **There are two usage color rules.** Bars are red at 80% or more, the accent color at 60% or more, and green otherwise. Status bar numbers are red only at 80% or more and have the default text color otherwise. The numbers on the mobile card always have the default text color.
14. **Scrollbars are hidden.** Scrolling itself works.
15. **Fixed desktop height.** The 820px of the body area (`min-height`, and `max-height` of the left and right panels) assumes a 900px window. For whether it should grow with the real window height, see Q14.
16. **The logo in the mockup rendering.** Of the 28 app screens only 2 (`ce2d926c`, `9a2f3c60`) contain the logo image; on the rest the image path is broken and an empty box appears. This is an export problem, so put `krill-mark.svg` on every screen.

### 7.2 Open questions (need the user's confirmation)

| # | Question | Basis |
|---|---|---|
| Q1 | **Language of the UI text.** The mockup text is English and only the member names are Korean. Settings have `Language: English / 한국어` (Korean). Please decide whether the default language of the first implementation is English, and whether Korean text is made along with it. | All screens, General in section 4.9 |
| Q2 | **Narrow member rows.** In the 260px left panel, the status badge and engine mark overlap the two buttons (workflow, settings). Please decide whether to show the buttons only on hover, widen the panel or shrink the badge. | Section 4.0.3, rendering |
| Q3 | **Overflow of the Git tab row.** When the Git tab is open, the badge `2 · ↑1` wraps to two lines and the branch name overflows the 340px panel. Please decide whether to take the branch name out of the tab row or shorten it. | Section 4.4, rendering |
| Q4 | **Inconsistent mockup data.** The Tickets badge says 7, but the list on the right has 6, the kanban 9 and the mobile list 5. The second repository in spaces is `st` on the desktop and `0d2e4584-3195-45` on mobile. There are 3 remote daemons in the status bar and settings, and only `st` in the mobile settings. Please confirm that all of this can be treated as example data and the real data followed. Please also decide where the button that opens the kanban goes on the mobile Tickets screen. | Section 2.3, sections 5.5, 5.6 and 5.13 |
| Q5 | **Splits inside a terminal tab.** One tab, `zsh · st`, has two panes side by side (`git log` and `Terminal 9 · claude`). Please confirm whether one tab can hold several panes (pane splits) or whether the default screen is split. The mockup has no pane header and no handle for resizing panes. | Section 4.1 |
| Q6 | **Differences between agent screens.** The desktop answer avatar is the engine mark `C`, not the member avatar. The permission request card (`Allow`/`Deny`) exists only on mobile. Please decide whether the desktop gets the same card and whether the avatar becomes the member. | Sections 4.2 and 5.3 |
| Q7 | **Fonts.** The mockup uses the web fonts Inter, Noto Sans KR and JetBrains Mono. Please decide whether the native app bundles these fonts or uses system fonts instead. Weight 700 is not loaded, so it is synthesized. The terminal font is chosen in settings between `JetBrains Mono · 13` / `D2Coding · 13`. | Section 3.2, section 4.9 |
| Q8 | **Member role input.** The data and `Auto-write` use roles (`Release manager` and so on), but the member settings dialog has no role input. Please decide whether to add role chips. Mobile member settings have no personality or instructions either. | Sections 4.6 and 5.9 |
| Q9 | **Elements that cannot be pressed.** The header pill `Needs you 2`, the mobile search button, the `System` theme in settings, `Split right` and `More tabs` on the desktop, and `+ New ticket` do nothing. Please decide what each opens (for example, pressing `Needs you` opens the kanban Needs you filter) (assumption). | Section 4.0.2 and others |
| Q10 | **Setting the team lead.** The new team dialog shows `★ Lead`, but there is no way to change the lead. Pressing a chip only turns the selection on and off. Please decide how the lead is set. The mockup also does not show where in the left panel the color chosen for a new team appears (the team icon in the workflow header is a purple `R`). | Sections 4.10 and 4.11 |
| Q11 | **Accent color in light mode.** The accent color `#E8B86B`, the Windows tag text and the Git graph line colors stay the same in light mode, so the contrast is low. Please decide whether to have a separate accent color value for light mode. | Section 6.2 |
| Q12 | **Scope of the run history.** The agent workflow screen shows the same `Recent runs` (`#12 서하 step` and so on) as the team workflow. Please confirm whether each workflow has its own history. | Section 4.12 |
| Q13 | **Motion.** The mockup has only the rotation of the collapse arrow (.15s). Please decide whether to add entrance animations for menus, dialogs and mobile sheets. | Section 3.7 |
| Q14 | **Responding to window size.** The desktop has only 1440×900. If the window is narrower than 1160px, the mockup CSS moves the right panel below. Please decide whether to collapse panels in a narrow window, whether to have a minimum window size, and whether the widths of the left and right panels can be changed by dragging. The mockup also does not show where the window title bar goes (macOS traffic light buttons, Windows caption). | Section 4.0.1 |
| Q15 | **Mobile safe areas.** The mobile mockup does not draw the device status bar and home indicator. Please decide whether the bottom tabs' `bottom: 16px` is measured from above the safe area. | Section 5.0 |
| Q16 | **Mobile navigation rules.** Pressing a member row on the team screen goes to the last session tab (terminal), not to that member's agent session. The avatar color in the mobile member settings sheet is also fixed to Seoha's color. Please confirm whether both can be treated as simplifications of the mockup and implemented as "go to the session of the pressed member" and "use the member's color" (assumption). | Sections 5.1 and 5.9 |
| Q17 | **Accent color choices.** The accent color choices of the component prop are `#E8B86B`, `#8FB4FF`, `#7FD1A0` and `#C9A2F2`, but the swatches on the settings screen are `#E8B86B`, `#F07454`, `#8FB4FF` and `#7FD1A0`. Please decide which 4 colors to offer. | Section 1.1, section 4.9 |
| Q18 | **Model names.** Please confirm whether the mockup's model names (`Opus 5.5`, `Sonnet 5.5`, `Haiku 5.5`, `gpt-5-codex`, `Gemini 2.5 Pro`) and model IDs (`claude-opus`, `gpt-codex`, `gemini-pro`) are examples or whether the display format is fixed as shown. | Sections 4.2, 4.9 and 4.11 |
| Q19 | **Color of the extra text on kanban cards.** `PR #52` on a kanban card has the same red text (`var(--redtext)`) as `Needs you`. Please confirm whether showing a PR link in the warning color is intended. | Section 4.7 |
| Q20 | **Grammar.** Some texts, such as `1 members` in the mobile settings, do not handle the singular. Please decide whether to keep the original or match singular and plural. | Section 5.13 |
