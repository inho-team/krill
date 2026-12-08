# macOS apps

`krill computer` is available on macOS. Use `capabilities` to check the helper and `permissions` to see current grants and System Settings links. Enable Accessibility for UI inspection and control. Enable Screen Recording when you need window captures. Use `--no-screenshot` for accessibility-only results.

Start with `list-apps`, then pass an app name, bundle ID, or `pid:<positive PID>` to `--app`. If a name matches several apps, select the exact process by PID. Use `list-windows --app <app>` and pass `--window-id <id>` when targeting a specific window. App-targeted commands accept `--window-id` and `--no-screenshot`.

```sh
krill --json computer list-apps
krill --json computer get-app-state --app com.apple.TextEdit --no-screenshot
```

| Command after `krill computer` | Purpose |
|---|---|
| `capabilities`, `permissions` | Check the helper and grants. |
| `list-apps`, `list-windows --app <app>` | Find running apps and their windows. |
| `get-app-state --app <app>` | Inspect the accessibility tree and obtain a window capture when available. Use `--query <text>`, `--max-elements <n>`, or `--element-index <n>` to narrow the result. |
| `click --app <app>` | Click an element with `--element-index <n>` or a window location with `--x <x> --y <y>`. |
| `set-value --app <app> --element-index <n> <value>` | Set an accessible element's value. |
| `type-text --app <app> <text>` | Type text into the target app. Add `--element-index <n>` to target an element. |
| `press-key --app <app> <key>`, `hotkey --app <app> <key>` | Send a key or shortcut. |
| `scroll --app <app> <up\|down\|left\|right>` | Scroll at `--element-index <n>` or at `--x <x> --y <y>`. Use `--pages <n>` to change the distance (default 1). |
| `wait --app <app> --query <text> [--timeout <seconds>]` | Wait for a case-insensitive match in an accessibility element line. The default is 10 seconds. |

Take element indexes from a fresh app state after the window changes. For point actions, use coordinates in the target window. In JSON output, a saved capture is reported in `result.screenshot.path`. If a call fails with `computer_error`, inspect the reported detail and recheck the target or permissions as appropriate. On other platforms the error is `computer_unsupported`.
