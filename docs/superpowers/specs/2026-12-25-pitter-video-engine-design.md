# Pitter video engine design

- Date: 2026-12-25
- Status: implemented (2026-12-25). Results are in [video engine results](../../analysis/49-video-engine.md)
- Original: `engine/` in the private repository `inho-team/videos` (commit `1157b625`)

## Intent

Make it possible to create videos in Pitter. Given a scene JSON (`episode.json`) and narration WAVs per sentence, it produces an MP4, subtitles (SRT) and an audio track. Agents use the same engine through the `pitter video` command, workflows through a node, and the user through the web screen.

The whole production system of the videos repository is not moved. Only the engine that makes videos is. Planning, collecting material, review, shorts, thumbnails and publishing are out of scope this time.

## What the user decided

| Item | Decision |
| ---------- | ---------------------------------------------------------------------------------------------- |
| How it is added | Copy the engine's Rust source into the Pitter repository |
| What is public | Only code is public. Channel themes, opening images, sound effects and channel settings are not brought in; a neutral default theme is provided |
| Feature scope | Checking, rendering, single-frame preview, field list, narration splitting and draft voice |
| Where it appears | Server API and the `pitter video` command, workflow node, web screen |
| ffmpeg | Uses the one installed on the device. For now it works only on macOS arm64 |
| Way of working | Implement after the design is approved. Pushing and merging need separate permission |

## Confirmed facts

Engine side (as of the original commit; confirmed by reading the code, not built).

- The engine is a Rust workspace with about 27 crates and about 80,000 lines.
- The only thing `vengine-render` really needs from `vengine-qa` is `proof` (about 35 lines), which hashes inputs and outputs. The other uses are warnings and checks specific to certain channels.
- The `screen` field of a scene is optional. Checking and rendering work without the screen list (`vengine-catalog`).
- `vengine-policy` embeds channel settings files and a reference values file at build time. The only values rendering needs are two: the loudness target (-14 LUFS) and the maximum peak (-1.5 dB).
- A theme is looked up as `<theme folder>/<channel>.toml`. Without the file, rendering fails. The default theme folder is fixed to the location of the source it was built from.
- The font family name `Pretendard` is fixed in the code. If it is missing, AppleSDGothicNeo is used instead.
- The code that makes the ending credits hardcodes 4 channel names. With any other name, the credits silently disappear.
- `render` does not print progress and has no `--json`. `check`, `frame` and `schema` have `--json`.
- Exit codes are 0 success, 1 error, 2 validation failure, 3 low split match.
- Landscape single-speaker renders of 60 seconds or more go through a Python speaker check run by `uv`, and there is no option to turn it off.
- `narration split` needs ffmpeg, whisper-cli, `uv` (Python 3.12) and a speaker model.
- `map` scenes need map data fetched with `data fetch`.
- `footage` scenes link to the FFmpeg libraries (feature flag `footage`, on by default).
- Many of the engine tests rely on channel themes, screen list examples and a large samples folder (4.9GB).

Pitter side.

- The repository has no Rust source. CI has no cargo step either.
- The model for the server starting a child process directly is `cloudflared.ts`. The workflow's `action.shell` does not start a process; it sends a message to an agent.
- The server has no API to serve large files from disk. `<video>` in the Mac window cannot attach a Bearer header.
- Storage for a new area uses the `docs` table without making a table.
- Workflow runs have no place to pass a node's result to the next node.
- Mobile web is frozen (decided 2026-12-23).
- There is no example of putting a compiled executable directly in the desktop app.
- The model for a command used only on the computer with the app is `pitter browser`.

## Approach

```
Web screen ──┐
pitter video ─┼─▶ server VideoService ─▶ vengine (child process) ─▶ MP4, SRT, WAV
Workflow node ─┘        │
                        └─ job records (docs table), progress news (WebSocket)
```

The engine stays a command-line executable. The server runs it with an argument array and reads the result from the exit code and output. The engine is not bundled as a Node module.

## Engine (`packages/video-engine`)

### What is brought in and what is left out

| Kind | Crates |
| ------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Brought in | `vengine-core`, `-error`, `-audio`, `-encode`, `-text`, `-image`, `-overlay`, `-policy`, `-narration`, `-render`, `-cli` |
| Brought in | 10 scene types: `map`, `chart`, `board`, `footage`, `document`, `flow`, `panels`, `title`, `cuts`, `backdrop` |
| Left out | `vengine-3d`, `-cycles`, `-qa`, `-shorts`, `-measure`, `-catalog` |
| Left out | Channel themes with their images and sounds, channel settings, screen list data, samples folder, operations pipeline (`ops`), reference tools |

Crate names and the executable name `vengine` stay as they are. This keeps differences small when bringing in fixes from the original again.

### Commands that stay

`check`, `render`, `frame`, `schema`, `narration split`, `narration draft`, `data fetch`, `data imagery`.

The two `data` commands were not in the scope set at first. They stay because map scenes cannot be drawn without this data and the error text points to this command.

### What changes in the copy

| Target | Change |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Review dependency | `proof` moves to `vengine-render`. Explanation board warnings, fact checks and history comparison are removed |
| Screen list dependency | `--catalog` and `screen` validation are removed. A `screen` value is accepted but not used |
| 3D | The `model3d` feature and dependency lines are removed. A `model3d` scene gives a validation error saying it is not supported |
| Reference values | The embedded files are removed, and the loudness target and maximum peak become code constants. Per-channel settings lookup is removed |
| Theme | One neutral theme is embedded in the executable. If `<channel>.toml` is missing, the embedded theme is used |
| Theme folder | The default based on the source location is removed. Without `--themes`, only the embedded theme is used |
| Ending credits | Credits are gathered regardless of the channel name |
| Render progress | `render --progress` is added. It writes one line of `{"type":"progress","frame":n,"total":N}` at a time to stderr, at most once every 1 second |
| Speaker check in rendering | Not done in rendering. Still done in `narration split` |
| Guidance text | Text pointing to removed commands and paths in the videos repository is fixed |
| Embedded files | Embedded files only for `narration prompt` and that command are removed. The speaker check script moves into `packages/video-engine` |

### Build and tests

- `packages/video-engine` is a folder without `package.json` (like `packages/screen-mac`).
- The build script `scripts/build.mjs` runs `cargo build --release --locked`. Output goes in `out/target`. The ignore list does not change.
- Building needs Rust and Homebrew ffmpeg.
- Among the tests of the crates brought in, those that rely on channel themes, the screen list or the samples folder are changed to the neutral theme or removed.
- `cargo test` does not go in `pnpm check`. It is a Mac-only step in CI (the same way as the Swift tests).
- Server and command tests run with a fake runner. `pnpm check` passes without the engine.
- For attribution, `packages/video-engine/NOTICE.md` records the original repository and commit and what was changed.

## Server

### VideoService (`packages/server/src/video.ts`)

- Long work (`render`, `split`) is made into jobs. Only one runs at a time and the rest queue.
- Short work (`check`, `frame`, `schema`, `draft`) finishes within the request. The time limit is 60 seconds.
- Running follows `cloudflared.ts`. It is started with an argument array, without a shell. Canceling sends SIGTERM only to that PID, and SIGKILL after 5 seconds.
- Jobs are in the `docs` table with `kind='video'`. Only 50 finished jobs are kept. Output files are not deleted.
- When the app is reopened, jobs that were running are closed as failed. When the server stops, the running engine is ended.
- The engine path and the user theme folder (`<data folder>/video/themes`) are `startPitterServer` options.

### Job

```ts
type VideoJob = {
  id: string
  kind: 'render' | 'split'
  episode: string // absolute path of episode.json
  status: 'queued' | 'running' | 'done' | 'failed' | 'canceled'
  progress?: { frame: number; total: number }
  outputs?: { name: string; bytes: number }[] // out.mp4, out.srt …
  error?: { code: number; message: string } // engine exit code and last message
  createdAt: number
  startedAt?: number
  endedAt?: number
}
```

### Routes

| Method and path | What it does |
| -------------------------------------- | ----------------------------------------------- |
| `GET /video/status` | Reports whether the engine, ffmpeg, whisper-cli and uv are present |
| `GET /video/schema` | Field list |
| `POST /video/check` | Check result (errors and warnings) |
| `POST /video/frame` | Makes one frame as PNG and returns its path and time |
| `POST /video/draft` | Makes a draft voice |
| `POST /video/jobs` | Creates a render or split job |
| `GET /video/jobs`, `GET /video/jobs/:id` | Job list and one job |
| `POST /video/jobs/:id/cancel` | Cancel |
| `POST /video/jobs/:id/link` | Makes an address for getting an output |
| `GET /video/file/:token` | Serves an output (Range supported) |

- The job list is pushed to screens with the `video.changed` message. Progress is pushed at most once every 1 second.
- Routes for screens go in `createApi`. The phone can use the same API. This time the screen is made only for wide screens.
- Routes for the command go in `/cli/v1/video/*`. Only calls from the computer with the app are accepted (the same as `pitter browser`).

## Command (`pitter video`)

```
pitter video status
pitter video schema [kind] [--json]
pitter video check <episode.json> [--deep] [--json]
pitter video frame <episode.json> --at <time> --out <png>
pitter video draft <episode.json>
pitter video render <episode.json> [--out <mp4>] [--audio <folder>] [--final] [--wait]
pitter video split <episode.json> --take <wav> [--wait]
pitter video jobs [--json]
pitter video show <job> [--json]
pitter video wait <job>
pitter video cancel <job>
```

- `--final` turns off scene numbers (published version). Without it, numbers are drawn (review version).
- `--wait` and `wait` ask in 50 second pieces (the same as `pitter task`).
- Exit codes follow the `pitter` convention: 0 success, 1 failure, 2 usage error. The engine's exit code goes in the result.
- Commands installed on other devices are refused. The `pitter-video` skill is not sent to other devices either.
- The skill body does not contain how to write `episode.json`. It has the agent read it with `pitter video schema`.

## Workflow node (`action.video`)

- The config is `episode` (absolute path, `{{ticket.*}}` variables allowed), `final` (whether it is the published version) and `timeoutMin` (default 60).
- It creates a render job and waits until it ends. On success it goes to the next node. On failure the run ends as failed.
- Canceling the run cancels the render job too.
- The path of the file made is not passed to the next node. The output location is fixed next to `episode.json`.

## Web screen

- A Videos button on the rail opens a dialog (the same way as `Schedule`).
- The left is the job list. State is shown with both shape and text, and running jobs show progress. The order is by creation time and does not change when the state changes.
- The right is the selected job. A finished render plays the video and shows the output list. A failed job shows the engine's message.
- For a new render, enter the path of `episode.json`; the check result is shown first, then it starts.
- If the engine or ffmpeg is missing, the start button is disabled and the reason is written beside it.
- The video plays from the address received through `link`.
- It is not included on screens of 640px or less (`MobileApp`).

## Safety

- The engine runs with the user's rights and reads the files `episode.json` points to. Routes for the command are accepted only on the computer with the app.
- The token in an output address is good for only one file of one job and expires after 10 minutes. Tokens and paths are not left in logs.
- Only files in that job's output list are served. The path in a request is not used as is.
- Engine arguments are passed as an array. No shell is involved.
- Channel themes and channel settings do not go in the public repository. After copying, a search confirms that no channel names or personal paths remain.

## When it fails

| Case | What is shown |
| ---------------------------- | --------------------------------------------------------- |
| The engine executable is missing | `status` reports it and no job is created |
| ffmpeg is missing | Reported the same way, with how to install it |
| Validation error (exit code 2) | The line-by-line messages from the engine are shown as is |
| Sentence WAVs are missing | The engine's message, with a pointer to `draft` or `split` |
| Map data is missing | The engine's message is shown as is (it includes the `data fetch` guidance) |
| Something needed for splitting is missing | Reports which of whisper-cli and uv is missing |
| Low split match (code 3) | The job is `done` and shown with a warning |
| The app was quit | When reopened, jobs that were running are closed as failed |

## My calls

- **The screen list is left out.** It is material tied to channel production standards and is not needed for rendering.
- **The speaker check is left out of rendering.** This avoids needing a Python environment and a speaker model just to render. It stays in splitting, where it is used to decide where to cut the audio.
- **No font is included.** If the device has Pretendard it is used, otherwise the system font is.
- **Videos play from a short-lived signed address.** No new authentication path that plants cookies in the Mac window is made.
- **Node results are not passed on.** That widens the workflow run structure, so it is handled separately.
- **Only one render at a time.** Rendering uses the whole CPU.

## Not done this time

- 3D scenes, automatic review, deriving shorts, thumbnails, publishing
- Screen list and channel themes
- TTS synthesis (the user prepares the narration WAVs)
- Rendering on other devices, Windows and Linux
- Phone screens
- Putting ffmpeg in the app
- Keeping in step with the videos repository automatically

## Order

Each bundle has a point where it is actually tried.

| Bundle | Content | What to try |
| ---- | ------------------------------------------------------------ | -------------------------------------------- |
| V1 | Copy and clean up the engine, neutral theme, progress, build, engine tests | Make the example episode all the way to MP4 with `vengine render` |
| V2 | Server VideoService and routes, `pitter video`, skill, included in the app | `pitter video render --wait` in the installed app |
| V3 | Web screen | Start a render in the app and play the result |
| V4 | Workflow node | Render with a manually run workflow |

## To check in the first implementation task

- Whether the crates to bring in contain code taken from elsewhere, and its license
- What the ending credits code separates by channel name
- Whether the example episode renders to the end with only the draft voice (`draft`)
- Whether every scene type draws with only the embedded theme
- Whether the app signature (adhoc) covers executables inside `Resources`
- Whether the engine in the installed app finds the Homebrew ffmpeg libraries

## Done when

- In a clean checkout, the engine builds with `scripts/build.mjs` and the engine tests in CI pass.
- The repository has no channel themes, channel settings, channel names or personal paths.
- In the installed app, make the example episode all the way to MP4 with `pitter video render --wait`, watch progress on the web screen and play it.
- Canceling during a render ends the engine process and the job becomes `canceled`.
- The `action.video` node of a manually run workflow finishes the render and goes to the next node.
- `pnpm check` passes.
