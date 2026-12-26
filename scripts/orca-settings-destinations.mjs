export const destinations = {
  general: [
    'General, Desktop and updates',
    'Sets the order and visibility of items in the new tab menu, the app language and display, sleep prevention, the menu bar and the update policy. The confirmation when deleting a paused automation can be skipped. Only part of the default workspace policy is provided.',
  ],
  'workspace-cleanup': [
    'Workspace cleanup',
    'Provides device defaults and per-project rules, exclusions, a preview, the next run time and the run history. Immediate deletion and exceptions for remote projects remain.',
  ],
  integrations: [
    'Integrations',
    'Shows the connection status of Linear, Jira and Bitbucket, and selects registered workspaces and sites. New sign-ins and disconnecting remain.',
  ],
  accounts: [
    'Connected AI, AI account switching, Orca device settings',
    'Supports usage, automatic switching, the order of managed Claude and Codex accounts, and excluding four providers from switching. Adding accounts and authentication remain.',
  ],
  browser: [
    'Browser profiles, Browser and links',
    'Links isolated profiles to projects, and selects how web links in chats and terminals open and the browser memory saver time. Cookie import and remote routing remain.',
  ],
  git: [
    'Git & review, Projects, Orca device settings',
    'Adds or removes PR comment bot authors per device. Sets the display of ignored files, the order of change groups, list or folder tree, and comparison with upstream. Provides 48 file encodings and automatic detection, unified and side-by-side diffs, notes on lines of both sides, branch prefixes and fork sync. Provides per-project source control AI and PR creation defaults. Syncs the default branch of a fork after confirmation. Edits the prompts and arguments of 8 Git actions per project, and sets the model and reasoning effort for 3 kinds of text generation. Looks up the model list on the device, and reviews commit message drafts in the Git panel. The device defaults for 5 run actions are read-only. Structured argument editing remains.',
  ],
  tasks: [
    'Task filters',
    'Sets repositories and Linear teams. The task services to show, the default service and the start view are hidden because they apply only to the Orca screen. Distinguishes the current selection from automatically including future items.',
  ],
  appearance: [
    'General, Fonts, Chat, Terminal, Editor',
    'Sets where pinned worktrees appear and the initial state of the right sidebar. Selects the kanban board, automations, plugins and phone access buttons on the app rail. Selects the theme, accent color and fonts per area, and in the editor sets preview tabs, the code minimap, editor themes per mode, Vim keys, the Git author of the current line, the default Markdown view and spell check, line wrapping, and auto format on save. The formatter command and target patterns are set per project. The diff screen uses the original text. Fonts can be saved per device and reset to defaults. Importing custom themes and window decorations remain.',
  ],
  chat: [
    'Chat, General, Orca device settings',
    'Sets answer contrast, the new message indicator, Markdown preview while typing, worktree and branch display, the send key, queue and idle behavior, inheriting the login shell environment and the list of variables to pass. The button that opens a copy of the conversation in the terminal, web link previews, follow-up question suggestions, and showing changed files and new PRs and MRs per answer are set separately. The model and reasoning effort chosen in a regular Codex chat can be saved on the device. New chat permissions show the value applied per agent, and on older devices a common mode is set. The line count of a whole PR and the titles of other branches are not provided.',
  ],
  input: [
    'General, Keyboard shortcuts',
    'Sets the newline and send keys, and pasting the selected text with the middle button. Input boxes and the code editor use the selection in the current window.',
  ],
  'floating-workspace': [
    'Floating workspace',
    'Saves per device whether the panel is used, the button position and the workspace to start in. Switches between terminal, browser and log tabs, and sets the order and visibility of the new tab menu. Choosing an arbitrary folder remains.',
  ],
  terminal: [
    'Terminal',
    'Sets ligatures, GPU acceleration, SIXEL and iTerm2 images, 31 built-in themes, custom themes, Ghostty and Warp color import, colors and dividers per mode, the cursor and background opacity, split panes, the number of scrollback lines, word separators, copy margins, the JIS keyboard, TUI wheel sensitivity and the pointer. Selects the default shell and PowerShell version of regular Windows terminals per device. On supported Pitter daemons, sets the registered shell and its arguments on macOS and Linux and the WSL distribution name on Windows.',
  ],
  'quick-commands': [
    'Quick Commands',
    'Searches, adds, edits and deletes commands and prompts per device. Sets the project scope and Enter input.',
  ],
  notifications: [
    'Notifications, Orca device settings',
    'Sets Pitter notifications and notification conditions per device. Individual sound settings remain.',
  ],
  'computer-use': [
    'Daemons · remote',
    'Manages the permission to view the screen. Its scope differs from the automation permission in Orca.',
  ],
  'developer-permissions': [
    'Developer permissions',
    'Shows the Accessibility and Screen Recording permissions for computer control. The microphone, camera, disk, network and permission recovery remain.',
  ],
  privacy: [
    'Privacy and diagnostics',
    'Reviews, saves and discards a diagnostics file that summarizes the connection status. Control of remote telemetry sharing in Orca and sending to the support team are not provided.',
  ],
  advanced: [
    'Advanced',
    'Sets the HTTP/1.1 compatibility mode, the proxy and bypass hosts on the local desktop. Credentials and terminal child processes are not supported.',
  ],
  dev: [
    'Developer tools',
    'Previews six kinds of notifications and buttons in development mode. Simulating the sign-in state remains.',
  ],
  voice: [
    'Voice dictation',
    'Compares recognition quality by language for device models and cloud models. Manages the model, recording mode, microphone, microphone test and recognition, stopping on silence, confirmation before inserting into the terminal, the OpenAI key and the project dictionary. The Orca personal dictionary can only be viewed, and extra words and sentence cleanup are set per browser. The device recognition language and editing AI cleanup remain.',
  ],
  shortcuts: [
    'Keyboard shortcuts',
    'Assigns multiple bindings to 96 Pitter commands. Supports search in the editor and terminal, and moving between and zooming split panes. The Orca shortcut file can be previewed and imported. The 47 agents run when supported and enabled on the device. See shortcuts.tsv for the equivalent of each original command.',
  ],
  stats: [
    'Usage and cost, Connected AI',
    'Provides device activity statistics, recording settings for Claude, Codex, OpenCode and Muse, period and scope filters, daily tokens, model and project breakdowns, recent sessions, estimated cost, and copying the summary and image. Grok subscriptions and external posting remain.',
  ],
  ssh: [
    'SSH hosts',
    'Adds, edits, removes and connects to hosts. Sets authentication and jump settings, the runtime, how long terminals are kept, and CLI control. Shows the connection status and retry count. A separate connection test, bulk actions and SSH config file sync remain.',
  ],
  experimental: [
    'Orca device settings',
    'Sets worktree cards and Slack question cards. The other experimental features remain.',
  ],
  plugins: [
    'Plugins',
    'Searches the catalog from public GitHub and JSON files and refreshes the device list. Once the official list and block list are loaded, it suggests plugins by file type. Supports hiding and restoring by extension. Supports switching the system, installing, permission review, restart, viewing logs, update and deletion. Adds and reloads development folders or unregisters them. The automatic update policy and version rollback remain.',
  ],
  agents: [
    'Agent launch, Orca device settings',
    'Shows the estimated time left in the Claude prompt cache in the sidebar, choosing between 5 minutes and 1 hour. Saves the default launch location for a new Pitter tab and the choice of chat or terminal per agent. Sets the default agent, whether each agent is used, permissions, launch command, arguments and environment variables per device. Sets the model for 13 agents and selects the supported reasoning effort, thinking mode, fast mode and service tier.',
  ],
  'mcp-servers': [
    'MCP servers',
    'Supports adding, editing, deleting and signing in to servers, automatically detecting completed sign-ins on the local device, connection checks, copying and moving from agents, allowing file management, and restarting sessions. Sets the scope per project and agent, and process sharing. Supports 21 recommended servers, 7 Datadog sites, 2 Intercom regions and self-hosted GitLab.',
  ],
  orchestration: ['Orca device settings', 'Provides the worker depth, release and approval policies as read-only.'],
  artifacts: ['Orca device settings', 'Provides whether sharing is on as read-only.'],
  'session-history': [
    'Orca device settings',
    'Sets deletion of Orca conversations and of CLI records for deleted workspaces separately. The terminal record scope is read-only.',
  ],
  'share-skills': ['Orca device settings', 'Provides whether skill sharing is on as read-only.'],
  'shared-links': [
    'Shared links',
    'Shows the name and date of published bots and stops sharing them. Copying links and managing skill sharing remain.',
  ],
  automations: [
    'Automations',
    'Sets the sidebar shortcut in General and Automations. Registers recurring work in projects on the selected device, and supports editing schedules, pausing, resuming, viewing the run history and deleting stopped schedules. Editing bot and event triggers, running immediately and viewing the full results remain.',
  ],
  bots: [
    'Orca device settings',
    'Provides whether bots are used and how follow-up messages behave. Channels and connections per bot remain.',
  ],
  'orca-account': [
    'Orca account',
    'Shows the sign-in status and how credentials are stored, and switches organizations. Signing in and out remain.',
  ],
  linear: [
    'Integrations, Task filters',
    'Selects connected workspaces and team filters. Accounts are connected in Orca.',
  ],
  'setup-guide': [
    'Setup guide',
    'Provides the progress of the default agent, projects, notifications and integrations, with shortcuts to their settings. Guides for worktrees, the browser, skills and install scripts remain.',
  ],
  servers: ['Daemons · remote', 'Uses the per-device pairing and connection management in Pitter.'],
  mobile: [
    'Mobile access',
    'Supports the phone access button, copying the QR code and the code, viewing and removing registered devices, and keeping the phone size and restoring it immediately or after 1, 5 or 30 minutes. The connection address is chosen between Tailscale and Cloudflare in Pitter. The Orca relay and entering an arbitrary address are not supported.',
  ],
  'mobile-emulator': [
    'Mobile emulator',
    'Checks that simctl, serve-sim, the Android SDK and virtual devices are ready. Supports, per computer, whether to use it in new tabs, and opening the recent device, choosing each time or using a specific device. Changing the Android SDK path and clipboard sync remain.',
  ],
  'project-settings': [
    'Projects',
    'Selects projects by device and group, and sets their icon and badge color. Edits the base branch and folder for worktrees, the paths to copy or link, and the dictation dictionary. Supports editing local hooks and reviewing the setup command of a new worktree.',
  ],
  repo: [
    'Projects',
    'Sets PR defaults, the browser profile, automatic cleanup exceptions, local setup and archive commands and their source, and the run policy. Selects the GitHub account and default Jira project, and looks up upstream to sync the fork. Managing approval of shared commands and secret values remain.',
  ],
}
