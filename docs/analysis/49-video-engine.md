# Video engine results

Checked on 2026-12-25 on macOS (arm64) with Homebrew FFmpeg. The design is the [video engine design](../superpowers/specs/2026-12-25-pitter-video-engine-design.md), and the origin of the engine and the changes made are in [packages/video-engine/NOTICE.md](../../packages/video-engine/NOTICE.md).

## What changed

| Before | Now |
| --- | --- |
| Pitter could not make videos | It makes an MP4, subtitles and an audio track from `episode.json` and one WAV per sentence |
| The engine existed only in another repository | The engine source (`packages/video-engine`) is built along and included in the installed Mac app |
| There was no command for agents | `pitter video` and the `pitter-video` skill check, preview, render and split recordings |
| There was no screen | The video button on the rail shows the job list and progress, and plays and downloads finished videos |
| It could not be used in workflows | The `action.video` node moves to the next node after the render finishes |

Only the part that makes videos was brought over. 3D scenes (`model3d`) were added later and accept only GLB ([design](../superpowers/specs/2026-12-25-pitter-video-3d-design.md)). Automatic review, shorts, thumbnails, publishing, channel themes and channel settings were not brought over. Without a theme file, it draws with the default theme in the engine.

## How to use it

```sh
node packages/video-engine/scripts/build.mjs        # engine for development runs (out/bin/vengine)
pitter video status                                  # engine and prerequisites
pitter video check episode.json --deep               # check before rendering
pitter video draft episode.json                      # temporary audio before narration (draft/audio)
pitter video frame episode.json --at 2.0 --out f.png --audio draft/audio
pitter video model part.sculta                       # part.glb for a 3D scene (with sculta installed by the user)
pitter video render episode.json --wait              # out.mp4, out.srt, out.*.wav, out.render-log.json
pitter video render episode.json --final --wait      # out.publish.mp4 without scene numbers
```

- The command and screen work only on the Mac with the Pitter app. A command installed on another device is refused, and the skill is not installed there either.
- Only one render or recording split runs at a time. The rest wait in a queue.
- Quitting the app closes a running job as failed. Start it again.
- To change the theme, put `video/themes/<channel>.toml` in the data folder.

## Confirmed

| Check | Method | Result |
| --- | --- | --- |
| Engine build and engine tests | `cargo test --release --locked` | Passed |
| Rendering the example episode to the end with temporary audio only | Engine test `example.rs`, server test `video-engine.test.ts` | A 1920×1080 MP4 and 5 kinds of output |
| Cancelling during a render | Server test, real app | The job becomes `canceled` and no engine process remains |
| From command to screen | In an app started with an isolated data folder: `status`, `draft`, `check`, `frame`, `render --wait`, then playback on screen | Passed (the player read 1920×1080 and 17.2 seconds) |
| Workflow node | Manual run in the same app | After `action.video` ends, the next node is `done` too. Without audio it fails with the engine's message |
| Installed build | `pnpm --filter @pitter/desktop dist` | `Resources/video/vengine` exists, `codesign --verify --deep --strict` passes, and that file runs by loading Homebrew FFmpeg |
| Screen | Unit test `videos.test.tsx`, e2e `videos-mock` | Passed |
| Everything | `pnpm check` | Passed |

## Things to know

- The engine loads the Homebrew FFmpeg libraries from their path (`/opt/homebrew/opt/ffmpeg/lib`). On a Mac without FFmpeg, the screen and `status` say why. If the major version of FFmpeg changes, the engine has to be rebuilt.
- It uses Pretendard from the device and draws with a system font if it is missing. The same episode may have different letter shapes on different devices.
- The `action.video` node reads `audio/` in the episode folder. There is no setting for choosing another audio folder.
- `pitter video model` looks for `sculta` and `node` only in `/opt/homebrew/bin`, `/usr/local/bin` and the PATH of the app. If they are installed elsewhere, as with nvm, an app started from Finder does not find them and gives an error naming the folders it searched.
- Splitting recordings needs whisper-cli with a model, and `uv`. It was not included in the checks in this document (there are only server tests with a fake engine).
- The desktop Electron tests are flaky with timeouts when the device is busy with other work. Running them one at a time with `vitest run --dir test --no-file-parallelism` passes.
- The engine test that checks that the picture is unchanged compares with values drawn in Pretendard. It fails on a device without the font, so CI installs the font first.
- The job list is kept in the `video_jobs` table of `pitter.db` (schema step 3).
