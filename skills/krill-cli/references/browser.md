# Browser sessions

Krill needs `agent-browser` 0.43.x. Each terminal has its own browser session and profile. Use `--terminal <id>` or `KRILL_TERMINAL_ID` to keep related calls in the same session. The browser session idles out after 10 minutes of inactivity. A browser request has a 90-second timeout.

```sh
krill browser --terminal 12 goto https://example.com
krill browser --terminal 12 snapshot -i
krill --json browser --terminal 12 click @e1
```

Use the refs from the latest snapshot. Refresh the snapshot after navigation or a change to the page before reusing a ref.

| Command after `krill browser` | Purpose |
|---|---|
| `tab list`, `tab new [url]`, `tab switch <tab>`, `tab close [tab]` | List, open, switch, or close tabs. |
| `goto <url>`, `back`, `reload` | Navigate the active tab. |
| `snapshot [-i] [--selector <selector>] [--depth <n>]` | Read the accessibility snapshot. `-i` limits it to interactive elements. |
| `screenshot [--full] [--annotate]` | Capture the active page. Use `--full` for the whole page and `--annotate` for element labels. |
| `click <selector>`, `hover <selector>` | Act on an element. |
| `fill <selector> <value>`, `fill <selector> --value-stdin` | Replace a field value. The stdin form reads UTF-8 and strips a final LF or CRLF. |
| `type <selector> <text>`, `press <key>` | Type into an element or press a key. |
| `select <selector> <values>...`, `check <selector>` | Choose options or check a checkbox. |
| `scroll [args]...`, `wait <args>...` | Pass scrolling or waiting arguments to agent-browser. |
| `eval <expression>` | Evaluate JavaScript in the active page. |
| `dialog accept [text]`, `dialog dismiss` | Handle the current browser dialog. |
| `upload <selector> <files>...` | Attach local files through a page's file input. |
| `exec <tokens>...` | Pass one command as tokens to agent-browser. Put Krill options before `exec`. |
| `close` | Close the browser session for this terminal. |

Screenshots go to `<KRILL_HOME>/tmp/screenshots` (by default `~/.krill/tmp/screenshots`). A successful capture prints the path in text mode or returns it in the browser result in JSON mode. Saving a screenshot prunes files older than 24 hours from that directory.

| Error | What to do |
|---|---|
| `browser_unavailable` | Follow the installation hint and check the agent-browser version. |
| `browser_stale_ref` | Refresh the snapshot, choose the element again, and retry if appropriate. |
| `browser_dialog_open` | Resolve the dialog with `dialog accept` or `dialog dismiss` before retrying. |
| `browser_error` | Inspect the reported failure and correct the command or page state. |
| `timeout` | Inspect the current browser state before repeating an action that may have taken effect. |
