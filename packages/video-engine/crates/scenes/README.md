# Scene crates (the scenes module)

Each scene kind has its own crate. They all depend only on `vengine-core` (the video production base) and the shared layer (`vengine-policy`, `vengine-measure`), and on each other only in the cases in the table below. Check: `engine/ops/tests/test_modules.py` (scenes crates must be in this folder and depend only on core, scenes and the shared layer).

| Crate | Scene kind |
|---|---|
| `vengine-cinematic` | `cinematic` (a fictional city drawn with Blender Cycles) |
| `vengine-map` | `map` |
| `vengine-chart` | `chart` |
| `vengine-board` | `board` |
| `vengine-footage` | `footage` (FFmpeg C++ decoder) |
| `vengine-document` | `document` |
| `vengine-flow` | `flow` |
| `vengine-panels` | `panels` |
| `vengine-title` | `title`, `card` |
| `vengine-cuts` | Cuts within a scene (`cuts[]`) |
| `vengine-backdrop` | No scene kind. The blurred photo or video background (`backdrop`) shared by `chart`, `flow` and `card` |

To add a new scene kind, see `packages/video-engine/README.md`.

## Where scenes depend on each other: footage

| Used by | Uses | Purpose |
|---|---|---|
| `vengine-map` (`extras.rs`) | `FootageScene`, `clip_duration` | Video inserts on maps |
| `vengine-backdrop` | `FootageScene` | Background video for charts, flowcharts and cards (`vengine-chart`, `vengine-flow` and `vengine-title` use this crate) |
| `vengine-cuts` | `FootageScene`, `clip_duration` | Video clip cuts |

All of them are turned on by the optional feature `footage`; when it is off, the build has no video (`vengine-cli --no-default-features`).

**Decided not to change (2026-12-19, roadmap step 5):** We considered hiding `FootageScene` behind the scene compositing trait in core. That would require core to know the video decoding interface (clip length, frame requests), and the video insert paths of maps and charts would become trait calls. The current dependency stays within the same scenes layer and is an optional feature, so it follows the layer rules. There is nothing to gain compared to the risk of changing render results, so it stays as it is. We will look at this again if a scene crate ever needs to depend on a scene crate other than footage.
