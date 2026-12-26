# Attribution notice

The Rust code in this folder was taken from `engine/` in `inho-team/videos`, a private repository of the same team.

- Base commit: `1157b625`
- Crates taken: `vengine-core`, `-error`, `-audio`, `-encode`, `-text`, `-image`, `-overlay`, `-policy`, `-narration`, `-render`, `-cli`, the 10 scene crates (`crates/scenes/*`), and the GLB rendering part of `vengine-3d`
- Not taken: the CAD, physics and Blender parts of 3D (including `-cycles`), review (`-qa`), shorts (`-shorts`), measurement (`-measure`), the screen catalog (`-catalog`), channel themes with their images and sounds, channel settings, samples, and the production pipeline

## Changes made after taking it

| Area             | Change                                                                                 |
| ----------- | -------------------------------------------------------------------------------------- |
| Render           | Removed the dependency on review and the screen catalog. Moved the render log hash (`proof`) to `vengine-render` |
| Render           | No speaker check. Added `render --progress`                                            |
| Render           | The render fails when a scene cannot draw a frame (`SceneRenderer::failure`)            |
| 3D               | Does not use the C++ libraries (OpenCASCADE, openNURBS) or rapier3d. Removed `solid`, `operations`, `fillet`, `earthwork`, `physics`, `cycles` and `.3dm` |
| 3D               | Added `node` to pick one GLB node, `stages` to switch nodes over time, and `opacity` for see-through parts. Also reads metalness and roughness of materials without textures |
| Checks           | Removed the explanation board warning, fact check and screen catalog check. The `screen` value is accepted but unused |
| Theme            | Built in a neutral theme. It is used when there is no theme folder or channel file     |
| Reference values | Removed the built-in settings file and made the loudness targets constants             |
| Ending credits   | Collected regardless of the channel name                                               |
| Commands         | Kept only `check`, `render`, `frame`, `schema`, `narration split` and `draft`, `data fetch` and `imagery` |
| Narration        | Removed the copy (`prompt`), the synthesis plan (`plan`) and the old model path. Changed the placeholder audio from a 220 Hz tone to silence |
| Commands         | `schema overlay` shows the overlay kinds and fields                                    |
| Tests            | Changed channel names to neutral ones. Removed tests that relied on excluded material and added tests for the example episodes |

## External programs and data used at run time

- FFmpeg (the `ffmpeg` command and libraries). Uses the copy installed on the device and does not ship one.
- `narration split`: whisper-cli and its model, sherpa-onnx, praat-parselmouth and numpy fetched with `uv`, and the 3D-Speaker speaker model (`scripts/setup-voice.sh`)
- `data fetch`: Natural Earth country borders and shaded relief (public domain)
- `data imagery`: EOX Sentinel-2 cloudless, USGS and VWorld tiles. Write the source in the scene's `credit`.

The list and versions of the Rust dependency crates are in `Cargo.lock`.

## Fictional city scene

`vengine-cinematic/src/city.py` takes the layout from `engine/ops/model3d/v3d/district.py` and the building, material and atmosphere compositing code from `cycles_render.py`, both at `1157b625` of the team repository `inho-team/videos`, with modifications. It moves the camera and traffic by the time passed from the episode, and one Blender process handles several frames.

The vent cross-section was taken from `source/assets/kit_roof.py` in [Prithvi-Web/cinematic-city-blender](https://github.com/Prithvi-Web/cinematic-city-blender/tree/e507bb439a4e7f8b549265dad5738ed6b8b5b3d0). The headway calculation in `source/assets/traffic.py` was simplified to a steady speed per lane, and its acceleration curve was applied to the camera movement. The [full MIT license text](crates/scenes/vengine-cinematic/LICENSE-Cinematic-City) ships with the app.
