# How Orca settings were applied to Pitter

See also the [survey of Orca settings and the current porting status](orca-settings/README.md).

On 2026-12-24, Pitter at base commit 2972df5 was compared with Orca at pinned commit 2bff2a6317e. The Orca paths below start from `src/renderer/src/components/settings/`. Screen layout and behavior were checked in the source. No real account or project setting was changed.

## How settings are found in Orca

- `navigation/settings-pages.ts:18–193,237–291` places pages at the top and under agents, connections, workspaces and app, with usage and accounts pinned separately. 23 is the number of pages defined. Several sections are grouped in one page, and a page with no section to show is hidden, so not every environment shows 23.
- `navigation/SettingsProjectGroupNav.tsx:254` provides separate project navigation. In Pitter the same repository can exist on several devices. The existing per-device management screen was kept so that the selected project or device does not change implicitly when settings open.
- `navigation/SettingsSidebarSearch.tsx:35,116` and `navigation/settings-search-results.ts:68–119,177` separate the input from the results and rank the matches. There are at most 50 results. Pitter has 6 menus, so it ignores spaces and case in the Korean and English names and shows the first match of each page. Enter opens the first page and Esc clears the search text. Without search text, Esc closes the window. For now it moves by page and does not scroll to individual rows or correct typos.
- `terminal/terminal-search.ts:1–85` covers fonts, cursor, rendering, shells, theme import and session management. Display settings that Pitter can apply directly to open terminals came first. It does not change shells or processes on remote computers.

## Decision for each page

| Orca page | How Pitter handled it |
| --- | --- |
| General | The General screen manages the language, display, chat send key and restoring the phone size. Developer options were left out. |
| Plugins | Installing and removing Orca plugins was left out. |
| Agents | Models and permissions stay in the picker for each agent. Global values do not overwrite session settings. |
| AI Provider Accounts | Connected AI shows usage and errors per device. Signing in and switching accounts belong to Orca on that computer. |
| Bots | Bot settings and member settings apply to different scopes, so the existing member editing screen was kept. |
| Chat & voice | A send key was added to General. Microphone settings are handled in the existing chat input. |
| Orchestration | The policy for assigning work by usage limit stays in Connected AI. |
| Automations | Run conditions and steps are edited in the existing workflows. |
| Browser & computer use | Screen viewing per device and the approval steps were kept. There is no option to allow control of all devices at once. |
| Skills & MCP | Editing configuration files on remote hosts was left out. |
| Remote hosts | Daemons · remote manages connection status, adding remote computers and CLI registration. No additional SSH credentials are taken. |
| Mobile | Phone access and QR registration were kept. The system theme was added to mobile settings too. |
| Integrations | Storing tokens of external services was left out. |
| Sharing | Issuing public links was left out. Phone registration was kept distinct from public sharing. |
| Workspaces & input | A keyboard shortcut guide was added; worktrees are created and removed in the workspace itself. |
| Terminal | Fonts moved to their own page, and cursor shape and blinking, scrollback and a preview were added. |
| Git & review | Branches and conflicts stay per repository. Global Git settings are not changed. |
| Appearance | Theme and accent color in General were kept. Importing external themes was left out. |
| Notifications | Settings for reply requests, finished work, approvals, push and PR, and do not disturb were kept. Push subscriptions of phones are managed on each device. |
| Keyboard shortcuts | It explains file name and content search, new terminal, chat send and newline, and closing windows. The send key is chosen in General. |
| Privacy & security | The remote management lock and permission checks per device were kept. Deleting Orca session records is not provided. |
| Experimental | Experimental options that do not work in Pitter are not shown. |
| Usage & accounts | Merged into Connected AI and the status bar. It opens directly from the usage chips. |

## Where settings are saved and applied

- The language stays per device. Other general settings are saved in the existing `/api/v1/settings`. Restoring the phone size is saved in the existing remote access settings. Other devices receive changes when they read the settings again.
- If existing saved values lack the new fields, Enter sends and the block cursor is used. It blinks only with focus, and scrollback is 5,000 lines. The send key is Enter, ⌘/Ctrl+Enter or Shift+Enter, and when Enter is not the send key, Enter inserts a newline. The Enter that commits a Korean composition does not send.
- The first value of each `PREFERENCE_OPTIONS` entry keeps the previous screen unchanged. Terminal line height, font weight, scroll sensitivity and minimum contrast differ by screen, operating system and brightness, so they are saved as `default` and `terminalOptions` decides the value. GPU acceleration is used only when chosen.
- Phones cannot use the device settings routes. Settings listed in `LOCAL_PREFERENCES` are hidden on the phone screen, and the server rejects them even if a phone sends them directly.
- Scrollback is 1,000, 5,000, 10,000 or 20,000 lines per terminal. Reducing it can drop old lines kept beyond the current screen. It does not affect how long the server keeps sessions. The mobile terminal keeps its existing font size of 12px.
- The not-implemented list in the earlier analysis document 15 no longer matches. `packages/protocol/src/push.ts:50–58` checks the notification settings, and `packages/server/src/usage-gate.ts:42–43` applies the assignment policy for exhausted limits and 50% weekly usage. Those settings were therefore not removed.

## How to check

`pnpm check` checks the repository. Running `PITTER_E2E_PORT=28683 pnpm exec playwright test settings-mock.spec.ts` in `apps/web` uses fake devices to verify settings navigation, themes, terminal fonts taking effect and the device management screen. It needs no real Orca connection and no change of remote permissions.
