# Pitter capture

`pitter capture` takes pictures of Pitter's own screens. The running Pitter app opens the screen with sample data in a hidden page, takes the picture and closes the page. The user's window does not change and does not come to the front.

Use it whenever you need a picture of Pitter. Do not start a second Pitter, do not bring a window to the front, and do not record the user's display.

## Take one picture

```bash
pitter capture screens
pitter capture shot settings --size 1440x900 --out settings.png
pitter capture shot board --lang en --skin navy --theme light --out board-en.png
```

- `screens` lists the names that `shot` accepts, with the default size.
- Without `--out`, the picture goes to a new temporary folder and the command prints the path. An existing file is never overwritten.
- `--size` is the window size in CSS pixels. The picture can be larger, because it uses the scale of the display. The screens on the left bar need a wide window. For the phone layout, use `phone-home`.
- `--lang` is `ko` or `en`. Without it you get Korean.
- `--json` prints the file paths, the size and the times as JSON.

Open every picture before you use it. The command only waits until the screen is there. It does not know whether the picture shows what you need.

## Go further into a screen

Put the actions in a JSON file. They run after the screen is ready, in the order of the file:

```json
[
  { "do": "screenshot" },
  { "do": "click", "target": "text=저장소" },
  { "do": "waitForText", "text": "기본 브랜치" },
  { "do": "screenshot" }
]
```

```bash
pitter capture shot settings --steps /path/to/steps.json --out settings-steps
```

- Actions: `click`, `hover`, `fill`, `press`, `select`, `scroll`, `drag`, `waitForText`, `waitForSelector`, `screenshot`. Opening an address, uploading a file and running code are refused.
- A target is `text=Save`, `loc=role:button[name=Save]` or `loc=css:#id`. Text depends on `--lang`.
- Each `screenshot` is one picture, up to 12. If the last action is not `screenshot`, one more picture is taken at the end.
- With more than one picture, `--out` is a folder. The files are `01.png`, `02.png` and so on.
- Wait for the new content with `waitForText` before each `screenshot`. Otherwise you can catch the screen half changed.
- `Stopped at step N (click)` names the action that failed. No picture is written then. Fix that action and run it again.

## Read a menu

```bash
pitter capture menu app
pitter capture menu page --lang en
```

`app` is the menu bar, `tray` is the menu of the menu bar icon, and `page` is the right-click menu in a browser tab. You get the names, the shortcuts and what is turned off. macOS draws these menus itself, so there is no picture of them. Do not open the user's menu to photograph it. Describe the menu in text, or draw it and say that it is a drawing.

## Make a video from the pictures

There is no video recording. Take the pictures and join them with `ffmpeg`. Decide how long each picture stays from what the narration says. `at` in `--json` is the time in milliseconds since the screen opened.

```text
$ cat list.txt
file '01.png'
duration 3
file '02.png'
duration 4
file '02.png'
$ ffmpeg -f concat -safe 0 -i list.txt -vf "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,fps=30,format=yuv420p" out.mp4
```

## What the picture is not

- It is sample data, not the state of a real device. Say so when you hand it over, and do not use it as proof that a feature works.
- The parts that only the desktop app has, such as the window frame, the titlebar buttons and real browser tabs, can look different or be missing.
- It cannot photograph the running Pitter with the user's data. If the task needs that, tell the user.

## When it fails

- `Unknown screen` lists the names that work. If the screen that you need is not there, reach it with `--steps`, or tell the user that the list lacks it.
- `timeout`: the screen or the text did not appear. Check the language, the window size and the target.
- `Capture commands work only on the computer that runs the Pitter app`: you are on another device. Ask the user to run it on the computer with the app.
- `Unknown command: capture` (in Korean on an older Pitter): the installed Pitter is older than this feature. Tell the user. Do not start a copy of Pitter instead.
- Captures run one at a time. If another agent is taking pictures, yours waits.
