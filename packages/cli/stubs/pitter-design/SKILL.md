---
name: pitter-design
description: 'Check a running web screen for measurable UI defects with the Pitter app and confirm the fix: low text contrast, sideways scrolling, clipped text, click targets that are too small, missing focus styles, Korean words broken across lines, and colors that are not in DESIGN.md. Use after you made or changed a web screen and Pitter is installed, or when the user asks for a UI, accessibility or responsive check of a page that you can open. Not for reviewing source code without a running page, for native or mobile apps, or for proposing a new design or judging taste.'
---

# Pitter design check

Before running any other `pitter` command, load the guide that matches the installed Pitter app and follow it:

```bash
pitter skills get pitter-design
```

If `pitter` is not found, or it does not know this guide, tell the user that the pitter command is not installed or is out of date. Say that the screen was not checked, and continue the work itself. Do not guess commands or look for Pitter's files yourself.
