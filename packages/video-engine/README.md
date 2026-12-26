# Video engine (vengine)

Makes an MP4, subtitles (SRT) and audio tracks from scene JSON (`episode.json`) and one narration WAV per sentence. The Pitter server runs it as a child process. The origin and the changes made after taking the code are in [NOTICE.md](NOTICE.md).

## Build and test

On macOS you need Rust and Homebrew FFmpeg (`brew install ffmpeg`). If FFmpeg is somewhere else, set `FFMPEG_DIR`.

```sh
node packages/video-engine/scripts/build.mjs   # out/bin/vengine
cd packages/video-engine && CARGO_TARGET_DIR=out/target cargo test --release --locked
```

`pnpm check` does not build this folder. CI tests it in a Mac-only job.

## Commands

| Command                                 | What it does                                                   |
| --------------------------------------- | -------------------------------------------------------------- |
| `vengine schema [kind] [--json]`        | Fields of `episode.json`, scene kinds and overlays (`overlay`) |
| `vengine check <episode> [--deep] [--json]` | Checks before a render. Exit code 2 when there is a problem |
| `vengine frame <episode> --at <time> --out <png>` | The frame at one time                                |
| `vengine render <episode> [--progress]` | MP4, SRT, WAV and render log. `--no-page-numbers` turns off scene numbers |
| `vengine narration draft <episode>`     | Silent WAVs for checking before the narration exists (`draft/audio`) |
| `vengine narration split <wav> <episode>` | Splits one long recording into sentence WAVs. Exit code 3 when the match is low |
| `vengine data fetch`, `data imagery <episode>` | Source data and satellite image tiles for map scenes    |

Exit codes: 0 success, 1 error, 2 validation failure, 3 low match when splitting.

`render --progress` writes `{"type":"progress","frame":n,"total":N}` to standard error at most once a second.

## Examples

```sh
V=packages/video-engine/out/bin/vengine
cp -R packages/video-engine/examples/hello /tmp/hello
$V narration draft /tmp/hello/episode.json
$V check /tmp/hello/episode.json --audio /tmp/hello/draft/audio --deep
$V render /tmp/hello/episode.json --audio /tmp/hello/draft/audio
```

An example that machines stock step by step is in `examples/milling`.

A 3D scene is in `examples/model3d`. `bracket.glb` was made from `bracket.sculta`. Make it again when you change the model (Sculta 0.4.7).

```sh
cd packages/video-engine/examples/model3d
sculta eval --unit mm --scene --strict --out bracket.glb bracket.sculta
```

## Themes and fonts

With `--themes <folder>`, `<channel>.toml` in that folder is used as the theme. Otherwise the built-in theme ([default.toml](crates/vengine-core/themes/default.toml)) is used. The theme file format is in `crates/vengine-core/src/theme.rs`.

The font is Pretendard from `~/Library/Fonts`; without it, text is drawn with the system's AppleSDGothicNeo.

## Requirements

| Used by           | Requirement                                                               |
| ----------------- | ------------------------------------------------------------------------- |
| All commands      | `ffmpeg` (on PATH) and the FFmpeg libraries                               |
| `map` scenes      | `vengine data fetch` (cached in `~/.cache/video-engine`; change it with `VENGINE_CACHE_DIR`) |
| `model3d` scenes  | A GPU (Metal). Provide models as GLB. Rendering does not need the Sculta they were made with |
| `narration split` | whisper-cli and its model, `uv`, the speaker model (`scripts/setup-voice.sh`) |

## Structure

| Crate                                                      | What it does                                        |
| ---------------------------------------------------------- | --------------------------------------------------- |
| `vengine-core`, `-error`, `-audio`, `-encode`, `-policy`   | Scene model and validation, timeline, effects, audio, encoding |
| `vengine-text`, `-image`, `-overlay`                       | Korean text, image loading, subtitles and scene numbers |
| `crates/scenes/*`                                          | Drawing for each scene kind ([README](crates/scenes/README.md)) |
| `vengine-3d`                                               | `model3d` scenes: GLB loading, part, stage and camera movement, GPU rendering |
| `vengine-narration`                                        | Splitting and aligning sentence WAVs, speaker check |
| `vengine-render`                                           | Scene registry, schema, validation, rendering, checks before a render |
| `vengine-cli`                                              | The `vengine` executable                            |

For a new scene kind, define a `KindDef` in its crate and add one line to `kinds()` in `vengine-render/src/registry.rs`.

## Rendering a fictional Gangnam boulevard

The `cinematic` scene in the [example episode](examples/cinematic/episode.json) uses Cycles in Blender 5.3. The city generator is part of the engine. Blender is looked up in this order: the `BLENDER` environment variable, the default app path `/Applications/Blender.app/Contents/MacOS/Blender`, then `blender` on PATH. Other scenes do not need Blender.

```sh
cd packages/video-engine
out/bin/vengine schema cinematic
ep=examples/cinematic/episode.json
audio=examples/cinematic/draft/audio
out/bin/vengine narration draft "$ep"
out/bin/vengine check "$ep" --audio "$audio" --deep
out/bin/vengine frame "$ep" --audio "$audio" --at 1 --out out/city.png
out/bin/vengine render "$ep" --audio "$audio" --progress --out out/city.mp4
```

`check --deep` checks the scene settings. Blender starts at the first frame. With `quality` set to `draft`, buildings are drawn simply with 4 samples; with `cinematic`, facades and rooftops are drawn in more detail with 24 samples. No real geographic data is used. Cars drive at a constant speed per lane and pedestrians move on the sidewalks. Signals and lane changes are not simulated.

Restarting a render reuses the PNGs stored in `$VENGINE_CACHE_DIR/cinematic` (default `~/.cache/video-engine/cinematic`). They are drawn again when the settings, resolution, scene length or generator code changes. The cache has no automatic size limit, so check free space before a long video.
