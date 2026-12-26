# herdr-app visual design analysis

Base commit: `herdrdev/herdr-app@11ca88ff7f968cf7bb6503b9707893ebb7b53bef`

The base source is `herdrdev/herdr-app` commit `11ca88ff7f968cf7bb6503b9707893ebb7b53bef` (2026-12-16, "fix: use the actual pane size when opening a terminal"). All paths below are relative to the root of that repository.

## Summary

1. The app is called Herdr. It is a native app made with Rust and **GPUI** (`gpui-pre 0.3.14`, a fork of Zed's GPU UI), and it interprets terminals with **libghostty-vt** and draws them directly with GPUI. Most of the screens, such as the sidebar, tab bar, palette and settings, are drawn by **JS mods running in QuickJS** (`defaults/`) with the `gpui-kit` and `gpui-base` builders.
2. Colors are not a fixed token table. **UI colors are computed from one terminal palette (background, foreground, 16 ANSI colors)** (`src/settings.rs:306`). The default themes are `graphite` for dark and `paper` for light.
3. The default layout is built as follows. The left sidebar is 268px (46 at the top, Spaces, Agents, 32 at the bottom), and the right work area is a **"sheet" with a corner radius of 11px** under a 46px tab row. The sheet has 8px margins on the right and bottom, and the active tab has the same color as the sheet and joins it with **concave "feet" (9px)**.
4. The UI font is Geist 13px, and the terminal font is JetBrains Mono 14px at weight 500. Icons are Lucide (ISC), and hover and active changes have no animation (only the spinner rotates, at 900ms).
5. It is Apache-2.0, so code and layout values can be used if the notice conditions are kept. Fonts are OFL, and icons are ISC, MIT and CC0. The "Herdr" name and logo (the ram mascot) are trademarks and cannot be used.

---

## 1. Tech stack and structure

| Item | Fact | Evidence |
|---|---|---|
| Language and GUI | Rust 2024, `gpui-pre =0.3.14`. `gpui-pre-macos`, `-windows`, `-linux` and `-wgpu` per platform are patched as vendored code | `Cargo.toml:21-22,45-64`, `vendor/PATCHES.md` |
| Rendering | The GPUI GPU renderer. Linux uses wgpu (needs Vulkan, README "working Vulkan driver"). macOS uses Metal and Windows DirectX (assumption, the default gpui backends) | Install section of `README.md`, `Cargo.toml:46` |
| UI components | `gpui-kit` (`vendor/gpui-kit/crates/base` = `gpui-base`: h_flex, v_flex, Input, Button, ScrollHandle) | `Cargo.toml:24` |
| Mod runtime | `crates/herdr-shell`: a QuickJS (JIT) runtime and GPUI bridge forked from gpui-kit `crates/shell`. The sidebar, tabs, palette, settings and menus are all JS mods | `crates/herdr-shell/README.md`, `defaults/mods/*`, `defaults/frame/*` |
| Terminal | `crates/ghostty-sys` builds `vendor/ghostty` (submodule) with Zig and generates libghostty-vt bindings. ghostty also handles key and mouse encoding | `crates/ghostty-sys/build.rs:1`, `src/terminal.rs:1-2`, `src/vt.rs:1-2` |
| Backend connection | A framed protocol over stdin/stdout of an `hc connect` child process. Channel 0 is JSON-RPC, and the other channels are terminal byte streams (DATA, CREDIT, CLOSE, RESIZE, FOCUS and so on, 9-byte header) | `src/hc.rs:1-22,368-376` |
| Division of roles | "The window arranges terminals. The core runs them." Terminals keep running in the core after the window is closed. herdr-core "draws nothing" | `README.md`, `../herdr-core/README.md` |
| Platforms | macOS Apple Silicon (Intel by building from source), Linux x86-64 and ARM64, Windows x64 (WSL integration `src/wsl.rs`). **This repository has no mobile app**. "Pair your phone" is a feature of the herd network | `README.md`, `defaults/frame/settings/pages/herd.js:393` |
| First window size | 1280×820, centered | `src/place.rs:13,58` |

The screen is composed of "a layout JSON tree (row/column/block/stack) + one mod per block". The default layout is `defaults/layouts/main.json` (named "Herdr"), and there are also `terminals.json` and `win98.json`.

## 2. Design tokens

### 2.1 Colors: computed from the terminal palette

`crates/herdr-shell/src/default-tokens.json` (shadcn-type neutral #0a0a0a and so on) is **only a fallback**. While running, `apply_theme` at `src/mods.rs:1704` overlays the app theme on the gpui-base tokens. krill must not use this JSON as its basis.

The formulas (`src/settings.rs:306-345`) are as follows. `mix(a,b,t)` is linear interpolation per channel.

| Token | Dark theme formula | Light theme formula |
|---|---|---|
| background / surface | palette bg | palette bg |
| foreground | `#eeeeef` | `#1b1b1e` |
| terminal_foreground | palette fg | palette fg |
| chrome (sidebar, bars) | mix(bg, black, 0.32) | mix(bg, `#e8e8e2`, 0.6) |
| canvas (behind cards) | mix(bg, black, 0.16) | mix(bg, `#e8e8e2`, 0.2) |
| popover | mix(bg, white, 0.06) | bg |
| raised | mix(bg, white, 0.09) | mix(bg, black, 0.035) |
| hover | `#ffffff0e` | `#0000000c` |
| selected | `#ffffff17` | `#00000012` |
| border | `#ffffff18` | `#00000017` |
| input | `#ffffff24` | `#00000026` |
| muted | mix(bg, fg, 0.6) | mix(bg, fg, 0.66) |
| dim | mix(bg, fg, 0.38) | mix(bg, fg, 0.56) |
| accent | ANSI 4 (blue) | ANSI 4 |
| accent_foreground | bg | bg |
| solid / solid_foreground | fg / mix(bg, black, 0.28) | fg / `#ffffff` |
| ring | mix(bg, fg, 0.7) | same |
| working / blocked / done | value set per preset, otherwise ANSI 3/1/4 | same |
| idle / unknown | mix(bg, fg, 0.38) | same |
| ansi0–15, selection, cursor | palette as is | same |

These are the **values computed directly** with the formulas above (based on the presets in `src/settings.rs:32-75`).

| Token | graphite (dark default) | paper (light default) | ink | moss |
|---|---|---|---|---|
| background | `#17191d` | `#ffffff` | `#111720` | `#151c19` |
| chrome | `#101114` | `#f1f1ee` | `#0c1016` | `#0e1311` |
| canvas | `#131518` | `#fafaf9` | `#0e131b` | `#121815` |
| popover | `#25272b` | `#ffffff` | `#1f252d` | `#232a27` |
| raised | `#2c2e31` | `#f6f6f6` | `#262c34` | `#2a302e` |
| foreground | `#eeeeef` | `#1b1b1e` | `#eeeeef` | `#eeeeef` |
| muted | `#98999b` | `#69696a` | `#96989c` | `#979a99` |
| dim | `#696a6d` | `#7f7f81` | `#65696f` | `#676c6a` |
| accent | `#96b2d7` | `#1f62d0` | `#91b6ee` | `#99b9cd` |
| solid_fg | `#111215` | `#ffffff` | `#0c1117` | `#0f1412` |
| ring | `#aeaeb0` | `#5f5f62` | `#acaeb1` | `#adafaf` |
| working / blocked / done | `#e5c07b` / `#f0705f` / `#76a8ff` | `#9a6700` / `#c93c2c` / `#2f6fe4` | same as dark | same as dark |
| idle | `#696a6d` | `#a8a8aa` | `#65696f` | `#676c6a` |
| terminal fg / selection | `#d2d4d9` / `#394454` | `#25272c` / `#cfdcf5` | `#cdd6e4` / `#344861` | `#cdd7ce` / `#354a40` |

- The 16 ANSI colors of graphite (`src/settings.rs:36-40`): `#45484f #dc8c95 #a6bd91 #d8be87 #96b2d7 #b5a2ce #8cbdc3 #d2d4d9 #818793 #f0a5ad #bad5a2 #ead2a1 #b0cbef #cbb7e6 #a4d5db #f0f0f2`
- paper ANSI(`src/settings.rs:73-76`): `#25272c #c62a2a #1a7f37 #8f5d00 #1f62d0 #7a45c8 #0f6f74 #5f6068 #7b7e87 #d1242f #1f883d #9a6700 #0969da #8250df #1b7c83 #111214`
- Light or dark is judged by bg luminance > 0.5 (`is_light` in `settings.rs`). The default appearance is system (`Appearance::System` in `settings.rs`).
- The conventions for translucent tints are `blocked + "26"` (badge background), `accent + "24"`, `"38"` on hover, and `t.blocked + "45"`/`"12"` (error box).
- **Space color palette** (`defaults/mods/sheet-side/spaces.js:62-69`): the order is ansi6 Cyan, ansi3 Yellow, ansi4 Blue, ansi5 Magenta, ansi2 Green, ansi1 Red, and a new space gets the least used color. The "STRONG" colors for letter marks are `#1b8a7e #c8653a #3f74d9 #7461e0 #2f8f55 #c24f84`, with white text on them.
- The settings window uses a separate derived palette (`defaults/frame/settings/ui.js:33-73`). rail = mix(base, black, 0.18) (dark), control is tint 0.11, controlHover 0.17, border 0.13, subtleBorder 0.08 and switchOff 0.2, and text is guaranteed a contrast of 4.5:1.
- Adapting to program backgrounds: when a full-screen program paints its own background, the active tab and pane header follow that color too, and the text color changes to black or white, whichever has more contrast (`sheet-tabs/main.js:24-30,265-270`, `sheet-pane/main.js:16-34`).

### 2.2 Typography

| Use | Value | Evidence |
|---|---|---|
| UI font | **Geist** 13px (bundled, grows with zoom) | `settings.rs:611-612,1071-1076` |
| Terminal font | **JetBrains Mono** 14px, weight 500, bold 700, ligatures off, line height and cell width ×1.0 (0.8–2) | `settings.rs:601-610,1087` |
| Icon font | Symbols Nerd Font (terminal glyphs) | `settings.rs:1080-1084` |
| Secondary mono | JetBrains Mono for the version and stepper in the settings window | `frame/settings/ui.js:4` |

The size ladder actually used is 10 / 10.5 / 11 / 11.5 / 12 / 12.5 / 12.8 / 13 / 15 / 17px.

- 10: machine labels, rail status glyphs
- 10.5: "Needs you" badge (semibold), settings version
- 11: shortcut hints, palette group titles (semibold), machine headers
- 11.5: section titles (medium, dim), elapsed time, git tail
- 12.5: tab labels, search field, pane header, panel buttons
- 12.8: palette and menu rows, input fields
- 13: sidebar list text, settings row titles (medium)
- 15: dialog titles (semibold)
- 17: settings window title (semibold)

There are three weights: medium (500), semibold (600) and bold (700). The active tab is font_medium (`sheet-tabs/main.js:280`). Line height is given explicitly only as 15, 16, 17 and 18px (`sheet-side/main.js:163,176`, `settings/ui.js:93,98,132`).

### 2.3 Spacing, radius, borders, shadows

- **gpui-base tokens** (`vendor/gpui-kit/crates/base/src/theme_tokens.rs:121-158`): spacing is xxs 2, xs 4, sm 8, md 12, lg 16, xl 24, xxl 32. radius is sm 3, md 6, lg 8, xl 12, full 9999. The shipped mods, however, **write numbers directly** and do not use the tokens.
- **Radii in use**:
  - 4: small icon buttons, pins
  - 5: badges, letter marks
  - 6: tab bar buttons, rail cells, settings nav and buttons
  - **7: list rows in general, search field, sidebar buttons**
  - 8: overlay frames, cards, dialog buttons
  - 9: input fields (h36), top corners of the active tab
  - **11: the sheet and pane gap mode**
  - 12: floating blocks
  - full: toggles, update pill
- **Borders**: almost always 1px in the `border` token color. A focused pane has 1px `accent` (`main.json:354-357`). When an input field has focus, its border changes to `accent` (`prompt/main.js:44`; the palette is always accent, `palette/main.js:446-447`).
- **Shadows**: overlays (popup, dialog, window), toasts and the update pill use `shadow_lg()` (`src/window.rs:5717,5937`). The actual value is in gpui_macros outside the repository and could not be checked (assumption: Tailwind lg, that is 0 10 15 −3 and 0 4 6 −4, black 10%). A pane frame can choose `sm`, `md` or `lg`, but the default layout does not use them (`src/layout.rs:296-298`).
- **Dialog backdrop**: black 35% (`src/window.rs:5748`).

### 2.4 Animation

| Item | Value | Evidence |
|---|---|---|
| working spinner | A Lucide-style arc SVG (stroke 3.2, background circle at opacity 0.24), one turn in 900ms | `workspace-chrome/spinner.svg`, `agents.js:64` |
| Floating drawer open and close | 220ms ease-out cubic `1-(1-t)^3` | `src/window/floats.rs:22,42-45` |
| Floating snap | 360ms spring (overshoot c1=1.25) | `floats.rs:17,72-75` |
| Grace after hover leaves | 280ms | `floats.rs:24` |
| Grace for closing a mod | 250ms | `src/window.rs:779` |
| How long a toast stays | 5000ms by default, 8000ms for error and warning | `src/window.rs:4573-4576` |
| hover and active background | **No transition (immediate)**. The shipped JS has no transition or animation calls | grep of `defaults/` |

### 2.5 Icons

Lucide 24×24, stroke 2, round cap/join (`defaults/mods/workspace-chrome/*.svg`, `defaults/icons/LICENSES.md`). They are shown at 11, 12, 13, 14, 15 and 16px. Brand and program icons come from Simple Icons (CC0) and LobeHub (MIT), with about 110 in `defaults/icons/*.svg`. Single-color icons follow currentColor through `tint`.

## 3. Layout and details per screen (default "Herdr" layout)

### 3.1 Window frame (`defaults/layouts/main.json`)

```
root(row, bg=chrome, titlebar=none, traffic_lights=[12,16], terminal_padding=[6,18])
├ sidebar(column) 268px (min 44, max 480, resizable=false)
│ ├ sidebar-top 46px  window_drag
│ ├ sidebar-lists(column, divider 1px border / hover·active accent)
│ │ ├ spaces  weight 1, min 90
│ │ └ agents  weight 1, min 90
│ └ sidebar-footer 32px
└ work(column)
  ├ tabs 46px  window_drag  (sheet-tabs)
  ├ work-body(row)
  │ ├ sheet-left-margin 8px (shown when the sidebar is hidden)
  │ ├ sheet(row, bg=background, radii 11×4, outside=chrome, divider 1px border)
  │ │ ├ main(bg=border): pane gap 1, pane border 1px background, focus 1px accent,
  │ │ │   focus_lone=false, veil 0.15, lone=true, header 32px(sheet-pane, program_background)
  │ │ └ panel 368px(min 280, max 900, hidden) stack: files | changes, padding [1,0]
  │ └ sheet-right-margin 8px
  └ work-bottom 8px
```

The evidence is `main.json:207-437`.

- **Pane boundaries**: the main block background is the `border` color and the gap is 1px, so a divider is "1px of border color showing through between panes".
- **Inactive pane veil**: the terminal bg covers an inactive pane at 15% (`layout.rs:308-311`).
- **Pane gaps option** (off, 4, 8, 12): when on, the sheet background changes to chrome. Each pane gets a 1px border and radius 11, and the panel becomes a separate card with radius 11 (`main.json:5-155`).
- **Terminal padding**: the default layout uses `[6,18]`, meaning `[x, y]` (p[0] is on the width side in `terminal.rs:48-57`). If the layout gives no value, it is `[10,6]` (`settings.rs:620`).
- **Terminal scrollbar**: 4px wide, 2px right margin, radius 2. The color is `muted`, and the rail is 1px `muted` at 35%. It is hidden on the alt screen or with 4 columns or fewer (`terminal.rs:3195-3212`).
- **Window title bar** (`src/window/titlebar.rs:1-33`):
  - macOS has a transparent title bar, and the layout sets the traffic light position to `[12,16]` (the default is `[12,7]`; the band in system mode is 28px).
  - Windows always hides the system title bar. The `system` mode uses a 32px band and 46px buttons, and in the `none` mode a mod draws the buttons.
  - On Linux, when the compositor leaves decorations to the app, the window is resized by its 6px edges.
  - Dragging starts after moving 4px, and a double click maximizes.

### 3.2 Sidebar (`defaults/mods/sheet-side/`)

- **Width rules** (`sidebar.js:4-6`): the default is 268px, and 160px or more counts as expanded. The rail is 76px wide on macOS and 44px elsewhere. With the layout option `sidebar_button` set to rail it collapses; with hide it is hidden and an 8px left margin is shown.
- **Top 46px** (`main.js:64-79`):
  - pt 11 lines it up with the center of the tab labels (46−35/2).
  - On macOS the traffic lights take the left, so only the toggle button is placed on the right.
  - On Windows and Linux there is a **search field** and the toggle, with pl 10, pr 8 and gap 3.
- **Icon buttons** (`main.js:49-51`): 26×26, radius 7, icon 15, color dim. On hover they change to bg hover and foreground text, with a tooltip.
- **Search field "Search or run"** (`main.js:56-61`):
  - h28, px 9, gap 8, radius 7, bg `hover`, dim text, 12.5px.
  - On hover, bg `selected` and foreground text.
  - The app icon at 16px (radius 4) is on the left, and the shortcut at 11px on the right (only at width 210 or more). Clicking opens the palette.
  - On macOS this field moves down to the top of the Spaces list (`main.js:142`).
- **Section titles** (`main.js:91-94`): h30, px 8, 11.5px medium dim. On the right is a + button (New space) or a sort button. The Agents title has a count (dim, opacity 0.8), and if any are blocked, "N needs you" in the blocked color (`main.js:83-89`).
- **Space row** (`spaces.js:527-583`):
  - h30 (28 for worktrees under it), px 8, radius 7, inner gap 9.
  - The active row has bg `selected` and foreground text. An inactive row has `muted` text and bg `hover` on hover.
  - The mark is a 9×9 color dot (radius 3, centered in a 15px cell), or a 13px emoji if the name starts with one. With the `space_marks=letter` option it is an 18×18 letter square (radius 5, 10.5px bold).
  - The git tail on the right is 11.5px dim and shows `repo · branch` (at most 110px) and ↑N ↓N; the main and master branches are hidden. The minimum width of the name is 48px (`spaces.js:36,500-524`).
  - A worktree row under it has pl 22 and a 13px branch icon.
  - While reordering by dragging, the original row is at opacity 0.5 and a 2px accent insertion line is shown (`spaces.js:541-545`).
- **Machine group header** (`spaces.js:443-472`): h26, 11px dim, monitor or server icon 13px. The connection dot is 6px, ansi2 (green) when connected and dim otherwise. The collapse chevron is 11px. An empty group has a "New space there" row (h28, 12px).
- **Rail (collapsed) cells**: a space is 32×26 (radius 6) with a 12×12 color square (radius 4, opacity 0.75 when inactive) and a 10px status glyph at the top right (● when blocked or done, · otherwise) (`spaces.js:586-605`). An agent is 36×26 (radius 6) (`agents.js:292-296`).
- **Agent row** (`agents.js:199-232`):
  - h30, px 8, gap 7, radius 7. A focused agent has bg `selected`, and bg `hover` on hover.
  - In order: program icon 15px, title (muted when idle, at most 200px or 112px), `· detail` (dim), machine name 10px, helper collapse, and elapsed time on the right at 11.5px dim (<1m/Nm/Nh/Nd). On hover a 13px pin button is shown in place of the elapsed time.
  - The status mark comes last (`agents.js:60-67`). blocked is a "Needs you" badge (h18, px 6, radius 5, bg blocked 26, 10.5px semibold), working is a 12px spinner, done is a 7px dot (bg done), and idle is an empty 7px dot with a 1.5px border.
- **Helper rows**: h26, pl 28; the tree line is 1.5px in the `input` color with a bend radius of 6 (`agents.js:237-245`).
- **Group headers** (sorted by priority): "Needs you / Done / Working / Idle" are shown with mt 4, h26, 11.5px medium in the status color. Idle is collapsed by default, and "Pinned" comes at the top (`agents.js:5-7,300-326`).
- **Empty state**: "Agents show up here once they report their status." (12px, line-height 18px, dim, px 16) (`main.js:176-178`).
- **Bottom 32px** (`main.js:96-115`): px 8, 1px border on top. On the left is the machine picker button (h28, px 8, gap 9, radius 7, 12.5px muted, monitor icon 15, chevron 13), and on the right the Settings button. If there is an update, it has a 5px accent dot at the top right.
- **Herd guide card**: mx 8, mb 7, p 8, radius 8, bg raised, 1px border (`main.js:158-166`).

### 3.3 Tab bar (`defaults/mods/sheet-tabs/main.js`)

- **Tabs are 35px high** and sit at the bottom of the 46px row (`:9,362`). The left padding of the row is 11 (on macOS the traffic light width + a correction of 64, `:235-249`), and the right is 12, or 4 when compact.
- **Tabs** (`:279-299`):
  - px 13, gap 7, top corner radius 9, 12.5px.
  - An inactive tab has muted text and icon opacity 0.6, and bg hover on hover.
  - The active tab has bg `background` (the same color as the sheet), font_medium and foreground text.
  - The icon is 14px and the label at most 170px. The status shows a working spinner at 12, blocked and done dots at 6px, and an unzoom icon (accent) when zoomed.
  - Only the active tab has a close button at 12px (dim, ink color on hover).
- The **active tab slot** has px 9, and on both sides at the bottom a **9×9 concave foot SVG** (`M0 9A9 9 0 0 0 9 0V9Z`) is drawn in the sheet color (`:271,300-310`, `foot-left.svg`). This is the central shape of herdr tabs.
- **Overflow**: both ends have a gradient fade 36px wide (transparent chrome → chrome) (`:332-333`). The "‹ N" / "N ›" pills are h22, px 7, radius 11, 11.5px medium, bg raised. Pressing a pill opens a popup listing the hidden tabs (width 220, row h31) (`:324-330,188-216`).
- **Wheel and trackpad**: each notch moves one tab. A trackpad moves one tab at the first 20px and then every 60px, with a minimum interval of 100ms (`:141-162`).
- **New tab +**: 28×28, radius 6, muted. Pressing it opens the new-menu popup (250×512) (`:262-264,369`).
- **Right panel toggles** Files and Changes (`:336-343`): h28, px 9, gap 6, radius 7, 12.5px. When on, bg selected. If there is not enough room, only the icon is shown (based on Files label 64, Changes 86, icon 32).
- **Window buttons** (Windows and Linux): 28px squares on Windows and 22px circles (bg raised) elsewhere, or 20px when compact (`:244-246,262,374-377`).
- **When the sidebar is hidden**, there is a "Show sidebar" button on the left (28px, radius 6) (`:355-359`).

### 3.4 Pane header (`defaults/mods/sheet-pane/main.js:66-92`)

- 32px high (from the layout; the default is 30, `layout.rs:268`), px 14, gap 8, 12.5px, bg background.
- Order: icon 14px (opacity 0.6 without focus) → name (medium, at most 260, foreground with focus and muted otherwise) → zoom pill → `~/path · branch` (dim, flex_1) → status
- zoom pill: h20, px 7, radius 6, bg accent 24 (38 on hover), 11px medium, "Zoomed · N panes"
- Status: working spinner 12 / blocked "Needs you" badge / done dot 7
- **On hover** the split-right, split-down, zoom and close buttons are shown (each p 3, radius 4, icon 14).
- **Pane drag grip** (a feature of the app itself, `src/window/pane_drag.rs`):
  - A 28×18 grip at the top center (radius 4, bg background 85%) with 2×3 dots of 2px (`:57-70`).
  - Dropping in the outer 25% of a pane splits at that edge, and in the center swaps (`:13-24`).
  - The target area is accent 18% with a 2px accent border (`:158`).

### 3.5 Overlays in general (`src/window.rs:5695-5815`)

- **Frame**: bg popover, 1px border, **radius 8**, shadow_lg. The default size is 420 × 85% of the window height (`:4560`).
- **Behavior by kind**:
  - Dialog: center of the screen, backdrop 35%
  - Popup: at the pointer or a top offset; closes on a click outside
  - Toast: width 340, inset 16 at the bottom right, gap 8
  - Window: can be moved
- **Command palette** (`defaults/frame/palette/main.js`, opened from `src/window.rs:4205`):
  - It opens as a popup 60px from the top, 620 wide and at most 85% high. The container is p 18, gap 10.
  - The input field is h36, px 10, gap 10, radius 9, 1px **accent** border, bg background. On the left is ⌘ or a search icon at 16, and on the right "Esc" at 11px dim.
  - Rows are h32, mx 6, px 10, gap 10, radius 7, 12.8px. The selected row has bg selected, and bg hover on hover. On the right are the group name at 11.5 and the shortcut at 11, both dim.
  - Group titles are h26, px 14, pb 4, 11px semibold dim. 10 rows are shown at a time (320px), and scrolling places them by computed positions (`:18-21,370-415`).
  - With no results it shows `Nothing matches "…". Places are in the picker.`.
- **Picker** (⌘P): popup 40 from the top, 640 wide, 80% high, rows h32, input h36 (`mods/picker/mod.json`, `picker/main.js:202,260`).
- **Context menu**: width 200, p 5, 12.8px. Rows are h31, px 8, gap 9, radius 7, icon 14 muted, shortcut 11 dim, and separators are a 1px border with mx 7, my 4 (`menu/main.js:175-204`). Rows of the New menu are h31, px 9, gap 10, with section labels at 11px dim (`new-menu/main.js:78-107`).
- **Confirm and Prompt dialogs**:
  - The container is p 18, gap 12, with a 15px semibold title and "Esc" on the right.
  - Buttons are h32, px 14, radius 8. The confirm button has bg solid and solid_foreground text; the cancel button has bg raised with an input border, and opacity 0.88 on hover.
  - The input field is h36, radius 9, with an accent border on focus. Labels are 11.5px dim (pt 16, pb 7) (`confirm/main.js:25-50`, `prompt/main.js:34-46`).
- **Toast**: px 18, gap 12, minimum height 70. The 8px dot is colored error=blocked, warning=working, success=done, info=accent; the title is 13px semibold and the body 12px muted (`toast/main.js:9,22-44`).
- **Update pill**: round, pl 14, pr 6, 13px, and the Restart button is bg accent, semibold (`window.rs:5922-5960`).
- **Peek**: a dialog of 80%×80% with a 34px header on top and the terminal below (`window.rs:4635-4648`).

### 3.6 Settings window (`defaults/frame/settings/`)

- **Window**: a window overlay with width min(window width−24, 920) and height min(740, 86% of the window height), bg canvas (`window.rs:4221-4226`, `main.js:179-180`).
- **Left nav**: width 188 (144 compact), bg rail, 1px subtleBorder on the right. The brand row is h48 with icon 16 and "Settings" at 13px semibold. Items are h30, gap 9, px 9, radius 6, icon 14, 13px. The selected item has bg navActive, medium, and a **2×16 accent bar on the left** (top 6, radius 1) (`main.js:129-158`).
- **Sections**: Look, Keyboard (macOS only), Machines/Your herd, Alerts, Updates, Privacy (`main.js:14-19`)
- **Header**: h48, 1px border at the bottom, title 17px semibold (15 on detail screens), close button 26px (radius 6) (`main.js:103-123`).
- **Body**: centered at a maximum width of 736, py 20, gap 14.
- **Controls** (`ui.js:91-195`):
  - Group titles are 12px medium dim (pb 6), and cards are radius 8, 1px subtleBorder, bg card, with 1px dividers between rows.
  - Rows have a minimum height of 44, px 14, py 9, title 13 medium, description 11.5/16px muted.
  - Buttons are h26, px 10, radius 6, 12px medium.
  - Toggles are 36×20 and round, with a 16 knob, and accent when on.
  - A segmented control is p 2, radius 8, with items h24, radius 6.
  - A stepper has a 54px value cell (mono font) between 28px buttons.

## 4. Interaction

- The full list of **shortcuts (macOS)** is in `defaults/keys.macos.json`.

| Action | Keys |
|---|---|
| Palette | ⌘⇧P |
| picker | ⌘P |
| Settings | ⌘, |
| New tab / close tab | ⌘T / ⌘W |
| Switch tabs | ⌘⇧] [ , ⌃Tab |
| Switch spaces | ⌘⌥] [ |
| Switch agents | ⌘] [ |
| New space | ⌘N |
| Split | ⌘D (right), ⌘⇧D (down) |
| Close pane / zoom | ⌘⇧W / ⌘⇧Enter |
| Move between panes / swap | ⌘⌥arrows / ⌘⌥⇧arrows |
| Sidebar | ⌘B |
| Zoom in and out | ⌘= / ⌘− / ⌘0 |
| Tab number / space number | ⌘1–9 / ⌃1–9 |
| Rename | F2 (tab), ⇧F2 (space) |
| Terminal | ⌘F find, ⌘A select all, ⌥←/→ move by word |

  Linux and Windows use the Ctrl+Shift family (⌃⇧P, ⌃⇧K picker, ⌃⇧T, ⌃⇧O and E split, Alt+hjkl move between panes, Alt+1–9 space; `defaults/keys.json`).
- **Dragging**:
  - For tabs, dropping the pressed tab on another does `tab.move`, a double click renames, and a right click opens the menu (`sheet-tabs/main.js:284-290`).
  - Spaces can be reordered only within the same machine (`spaces.js:546-568`).
  - Panes are dragged by the grip to split at an edge or swap.
  - The divider between Spaces and Agents in the sidebar is dragged to resize (at least 24px is kept, `window.rs:5650-5657`).
- **Focus**: Esc goes to the terminal (to interrupt agents). Only overlays use the "Overlay" key context (`window.rs:5711-5712`). The palette and menus use ↑↓, PageUp and PageDown, Enter and Esc, and the palette list does not wrap at the ends (`palette/main.js:427-436`). Blurring an input returns keyboard focus to the active terminal (vendor patch G6). A click cancels a pending tooltip (G13).
- **Global zoom**: every px is multiplied by `settings::z()`. Sizes are saved as "unzoomed (design values)" (`window.rs:5645-5647`).
- **Updates**: shown by a 5px dot on the sidebar Settings button and a pill at the bottom right.

## 5. Memory and performance, license

**What stands out in memory and performance**

- Each mod draws UI with the QuickJS JIT, so the JS VM and mod code add to resident memory (assumption).
- The CHANGELOG has several fixes for leaking or exhausted mod memory (`CHANGELOG.md:121,201`). The image cache is limited to 128MiB and an LRU of 128 idle entries, and animation frames are decoded lazily (`vendor/PATCHES.md` G3).
- On macOS it is patched so that an idle window does not wake at every vsync (`Cargo.toml:58`, M10 and M11).
- Terminal output is processed with a budget of 6ms per turn (`src/terminal.rs:24`).
- The repository has no measured RSS, and the benchmarks only measure the number and time of draws (`README.md`, `scripts/bench.py`).

**License**

- The app, herdr-shell and herdr-core are Apache-2.0 (`LICENSE`, `Cargo.toml:6`, `crates/herdr-shell/README.md`, `../herdr-core/Cargo.toml:7`). Code and values can be reused if the notice is kept and changes are marked.
- It grants no right to use trademarks (`LICENSE:138-141`). The "Herdr" name and the ram logo (`assets/icons/*`, `distribution/macos/dmg/ram.svg`, `frame/welcome/herdr.png`) must not be used.
- Geist and JetBrains Mono are OFL 1.1, and Symbols Nerd Font is MIT. Lucide is ISC, LobeHub and oh-my-pi are MIT, and Simple Icons is CC0 (brand trademarks are separate). All can go into krill, but the user has to confirm whether OFL, ISC and CC0 are on the allow list in deny.toml.
- The fonts and images of the win98 theme have separate licenses and have to be left out (`defaults/mods/win98/fonts/LICENSE-*`).

## 6. Conclusion

### Checklist of the design krill has to reproduce

1. [ ] Colors are **computed from one terminal palette** (formulas at `settings.rs:306`). The dark default graphite has bg `#17191d`, chrome `#101114`, popover `#25272b`, raised `#2c2e31`, fg `#eeeeef`, muted `#98999b`, dim `#696a6d`, accent `#96b2d7`.
2. [ ] hover, selected, border and input are **alpha overlays of white and black** (dark `#ffffff0e/17/18/24`).
3. [ ] Status colors are working `#e5c07b`, blocked `#f0705f`, done `#76a8ff`, and idle in the dim family. The status marks are a spinner, a "Needs you" badge, a filled dot and an empty dot.
4. [ ] The window background is chrome. The work area is a **sheet with radius 11** (bg background) with 8px margins on the right and bottom, and 8px on the left too when the sidebar is hidden.
5. [ ] The sidebar is 268px (expanded at 160 or more; the rail is 76 on macOS / 44 elsewhere), and Spaces and Agents share the space between the top 46 and bottom 32 at 1:1 (1px divider).
6. [ ] The tab row is 46px and tabs are 35px, placed at the bottom. **The active tab has the same color as the sheet, top corner radius 9 and 9px concave feet on both sides.** Inactive tabs are muted text without a background.
7. [ ] Pane dividers are a 1px gap in the border color, the focus border is 1px accent (only when split), and inactive panes have a 15% veil. The pane header is 32px and shows split, zoom and close buttons on hover.
8. [ ] List rows are h30 (26–28 for rows under them), px 8, radius 7, and use the selected and hover background tokens. Icon buttons are 26px, radius 7.
9. [ ] Fonts are Geist 13 by default for the UI and JetBrains Mono 14/500 for the terminal. The size ladder is 10.5 / 11 / 11.5 / 12.5 / 12.8 / 13 / 15 / 17.
10. [ ] Overlays are bg popover, 1px border, radius 8, shadow_lg. The dialog backdrop is 35%; the palette is 620 wide, 60 from the top, with an input of h36, radius 9 and accent border; menu rows are h31, radius 7; toasts are 340 wide.
11. [ ] Icons are Lucide stroke 2 at 11–16px. **There is no hover transition animation**, and only the spinner turns, at 900ms.
12. [ ] Every px value is multiplied by the global zoom. The settings window has nav 188, header 48, card radius 8 and toggles of 36×20.

### Open questions (items that need a decision from the user)

1. Whether krill also uses "computing UI colors from the terminal palette", or keeps only the computed results of graphite and paper as fixed tokens.
2. The exact value of `shadow_lg` is outside the repository (gpui_macros). If krill uses gpui too, the same method can be used, but another framework needs a measured capture.
3. Whether to measure the real RSS of herdr-app as a reference point for memory comparison. The repository has no measured values.
4. herdr-app has no screens to refer to for the mobile UI. What to use as the visual reference for mobile has to be decided.
5. Whether Geist, JetBrains Mono (OFL) and Lucide (ISC) can be bundled. deny.toml looks only at code dependencies, but the policy on asset licenses has to be checked too.
6. Whether to follow the terminal padding of the default layout, `[6,18]` (6 horizontal, 18 vertical). The app default is `[10,6]`.
