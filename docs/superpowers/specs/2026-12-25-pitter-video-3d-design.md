# Pitter 3D scene design

- Date: 2026-12-25
- Status: D1, D2 and D3 implemented
- Previous design: [video engine design](2026-12-25-pitter-video-engine-design.md). This continues the 3D left there under "Not done this time".
- Original: `engine/crates/vengine-3d` in the private repository `inho-team/videos` (commit `1157b625`)

## Intent

Draw `model3d` scenes in Pitter's video engine. Models are taken as GLB made with Sculta. On top of that, a milling effect is added in which stock is cut stage by stage into the finished part.

`videos` is only read as the original to port from. New features are made only in Pitter.

## What the user decided

| Item | Decision |
| --- | --- |
| Where it is built | Pitter. Nothing new is made in `videos` |
| Model format | GLB made by Sculta. OpenCASCADE and openNURBS are not brought in |
| What comes first | Porting `model3d` and the milling effect |

## Confirmed facts

The original engine (confirmed by reading the code).

- `vengine-3d` draws with wgpu. It reads meshes, base color, metalness, roughness, textures, skeletons and animations from GLB.
- OpenCASCADE and openNURBS are used only by `solid`, `operations` and `fillet` parts and by reading and writing `.3dm`. GLB does not go through these libraries.
- `physics` and `earthwork` need `solid` parts to work.
- Up to 128 parts, and up to 1,000,000 triangles in total.
- One part reads a whole GLB file. A single node inside a file cannot be picked.
- There is no field to change or hide a part by time. There is no transparency either. The shader's alpha is always 1, and the alpha of GLB colors is dropped.
- If drawing a frame fails, it writes the error to stderr and continues with a black screen.
- `text` in `overlays` has `at` and `until`, so a stage name can be shown at the right time.
- The scene cache does not use `model3d`.

Sculta 0.4.7 (confirmed by running the one installed on this Mac).

- The license is GPL-3.0-or-later.
- It is an npm package and the executable is a Node script. If `node` is not on PATH, it fails with exit code 127.
- A syntax error gives exit code 1, and with `--json` it gives the line number and reason.
- `--scene` exports each named part as a GLB node. The node name is the part name. Coordinates change to meters with the Y axis up, and the original engine turns this back to mm with the Z axis up.
- If a cutting shape is given a material, **that material stays on the cut face**. When the stock and the results of two stages were exported in one file, the cut faces were separated as triangles of a different material.
- If the shapes of earlier stages are given the same material as the stock, the result has only two materials: the stock and the newly cut faces.
- With the shapes of each stage in one file, `--critique` warns that they intersect (`PART_INTERSECTION`). This is normal because they are before and after views in the same place.

The reference example is the [CNC toolpath demo by Opus 5.6](https://x.com/danielmitchell/status/2135796368203554822). Only the visual effect is taken from it. Toolpaths are not computed.

## Approach

```
model.sculta ─▶ pitter video model ─▶ sculta (child process) ─▶ model.glb
                                                               │
episode.json (model3d scene) ─▶ vengine ◀──────────────────────┘ ─▶ MP4
```

Making models and rendering are separate. The engine knows only GLB and does not call Sculta. So GLB made with other tools can be used too, and if a GLB already exists, it renders without Sculta.

### License

Sculta is not put in the repository, the app or the `package.json` dependencies. Like FFmpeg, the one installed by the user is called as a separate process. Its manual and grammar are not copied either; they are read with `sculta spec`.

## Engine (`packages/video-engine/crates/vengine-3d`)

### What is brought in and what is left out

| Kind | Content |
| --- | --- |
| Brought in | GLB reading, skeletons and animations, textures, part parenting and keyframes, exploding and assembling, camera and camera paths, `cinema`, `blueprint`, GPU rendering |
| Left out | C++ code and `cxx`, `solid`, `operations` and `fillet`, `.3dm`, `earthwork`, `physics` (rapier3d), `cycles` and the Blender bundle, `vengine-shards` |

- Using a field that was left out gives a validation error saying what to do instead, such as `parts[0].solid is not supported. Make a GLB with Sculta and set it in file`.
- The code in the scene registry that refuses `model3d` is removed and the definition is added. The test that checked the refusal becomes a render test.
- There is no feature flag. There are no extra libraries to install, so it is always built together.
- The original tests make shapes with `solid`. They are changed to a small GLB made by test code.
- `NOTICE.md` records what was brought in and what was changed.

### New fields

Three are added to parts (`parts[]`).

| Field | Meaning |
| --- | --- |
| `node` | Uses only the node with this name in the GLB and what is below it. Without it, the whole file is used |
| `stages` | `[{time, node}]`. Changes the visible node when the time comes. If `node` is `null`, it is hidden |
| `opacity` | 0.05 to 1. The default is 1 |

```json
{
  "kind": "model3d",
  "lines": ["n01", "n02"],
  "parts": [
    {
      "file": "bracket.glb",
      "rights": "Made in-house",
      "stages": [
        { "time": 0, "node": "s0" },
        { "time": "n01@깎아", "node": "s1" },
        { "time": "n02.start", "node": "s2" }
      ]
    },
    {
      "file": "bracket.glb",
      "rights": "Made in-house",
      "node": "tool",
      "opacity": 0.35,
      "animation": [
        { "time": 0, "position": [0, 0, 80] },
        { "time": "n01@깎아", "position": [0, 0, 0] }
      ]
    }
  ]
}
```

- `stages` counts as one part. Many stages do not use up the limit of 128. Up to 64 stages are allowed. The limit of 1,000,000 triangles counts all stages together.
- `time` is the same as in existing keyframes. It takes progress from 0 to 1 or a speech time such as `n01@word` (in the sample above, `깎아` is a word in the Korean narration). The first stage is visible from the start of the scene.
- `node` and `stages` are not used together. `stages` and `rig` are not used together either.
- A node name that does not exist is an error. The names in the file are shown with it.
- The camera framing uses the combined size of all stages. The view does not jump when the stage changes.
- Even with motion blur on, only one stage is picked, at the middle time of the frame. Two stages do not appear overlapped.
- Transparent parts are drawn after opaque ones. They cast no shadow. Only the frontmost surface of a part is seen through; back faces and faces inside are not visible.
- The order of overlapping transparent parts is decided only by the distance to the part centers. It is meant for seeing through one tool.

### Drawing failures

If even one frame cannot be drawn, the render ends as a failure. Unlike the original, it does not insert a black screen and finish as a success. The first error is recorded and the render returns it.

## Milling effect

No new scene type is made. The fields above and existing features are used together.

| What is seen | How it is made |
| --- | --- |
| Stock is cut stage by stage | In Sculta, make a part for each stage as `s0`, `s1`, `s2` and switch with `stages` |
| Only the newly cut face is orange | Give an orange material only to the shape newly cut in that stage. Shapes of earlier stages keep the same material as the stock |
| The tool is see-through | Keep the tool as a `tool` node and give it `opacity` and `animation` |
| Moving in for a close-up | Move with the keys of `camera_path` |
| Stage names | Give `text` in `overlays` the same times as the stages |
| Final cross-section | Make the half-cut view as the last stage |

- Stages switch rather than blend. To look smooth, split the stages finely.
- Values such as machining time and tool names go on screen only when there is a real source for them. The skill includes this rule.

## Server and commands

```
pitter video model <model.sculta> [--out <glb>] [--json]
```

- It runs `sculta eval --unit mm --scene --strict --critique --json`. It is started with an argument array, without a shell.
- The result goes next to the `.sculta` as a `.glb` of the same name. It is made in a temporary file and replaced only on success. On failure, the GLB made before stays as is.
- On success it shows the GLB path, part names, size (mm) and triangle count.
- If the shape is not closed or Sculta gives `warnings`, it is a failure. Findings from `--critique` are only grouped by kind and reported, not treated as failures.
- The time limit is 60 seconds, like other short commands.
- Like the existing video commands, it works only on the Mac with the app. The route is `/cli/v1/video/model`.
- `status` also reports whether `sculta` is present. Without it, the other video commands still work.

The web screens and workflow nodes do not change. Episodes with `model3d` also run with the current render job.

The `pitter-video` skill gets the 3D procedure: read `sculta spec`, write the model, `pitter video model`, check the beginning, middle and end with `frame`, fix, render. The `rights` of a GLB obtained elsewhere are not made up; the user is asked.

## When it fails

| Case | What is shown |
| --- | --- |
| Sculta is missing | Guidance to run `npm install -g sculta-3d@0.4.7`. The agent does not install it by itself |
| Sculta is present but `node` is not found | That Node is needed, and where Sculta was found |
| Model syntax or shape error | The line number and reason given by Sculta |
| Over 60 seconds | Guidance to split the model or reduce the number of segments |
| GLB or node is missing | A `parts[i]` error from `check`. Nodes are checked with `check --deep` |
| GPU cannot be used | Render failure and the engine's message |

## My calls

- **`stages` goes inside a part.** Having a separate part per stage and hiding them hits the limit of 128 and makes the JSON long.
- **The engine does not compute the color of cut faces.** Sculta already leaves it as a material.
- **Physics and photorealistic rendering are left out.** Physics is tied to `solid`, and photorealistic rendering to Blender and Python tools. They are designed separately if needed.
- **Skeletons and textures stay.** They are the same code as GLB reading and need no extra install.

## Not done this time

- Blender Cycles photorealistic rendering, physics, fluids
- City, building, map and person generators
- Automatically converting `.3dm` and the `solid` parts of existing `videos` episodes
- Toolpath computation, G-code, machining time estimates
- A 3D editor and preview in the app, phone screens
- The v3d MCP server

## Order

| Bundle | Content | What to try |
| --- | --- | --- |
| D1 | Port `vengine-3d`, `node`, handling drawing failures | Make a scene with a rotating example GLB all the way to MP4 with `pitter video render` |
| D2 | `pitter video model`, `status`, skill | Ask an agent for a part in words and receive a video |
| D3 | `stages`, `opacity`, milling example | Watch a 5 to 8 second video of a bracket being cut out |

Move to the next bundle after using the one before. The video engine branch is not in main yet, so this is stacked on it and merged after the video engine.

## To check in the first implementation task

- Whether wgpu gets a GPU on GitHub's Mac runners. If not, drawing tests run only locally and CI runs the reading and validation tests. What was skipped is left in the log.
- How much the engine executable's size and build time grow
- Licenses of the added Rust crates
- Whether an app opened from Finder finds Node and Sculta installed outside Homebrew (nvm and so on)

### Confirmed in D1

| Check | Result |
| --- | --- |
| `check --deep`, `draft`, `frame` and `render --wait` in an app started with an isolated data folder | The example comes out as a 1920×1080, 5.7 second MP4 |
| An episode with a node that does not exist | `check --deep` reports the names that exist, and the render job ends as a failure |
| Engine executable size | From 13.3MB to 19.0MB |
| Licenses of new crates | All permissive licenses such as MIT, Apache-2.0, BSD, Zlib, ISC and CC0 |
| GPU on GitHub's Mac runner | Available. In the CI of PR #168 the drawing tests and the example render passed without being skipped |
| Rendering in the installed app (dmg) | Not checked |

### Confirmed in D2

| Check | Result |
| --- | --- |
| `model`, `draft`, `check --deep`, `frame` and `render --wait` on a new `.sculta` in an isolated app started with PATH reduced to `/usr/bin:/bin:/usr/sbin:/sbin` | A 4.9 second MP4 of three parts being assembled comes out |
| A model with wrong syntax | It reports Sculta's line number and reason, and the GLB made before stays as is |
| 200 parts | The response JSON is read to the end |
| Node and Sculta outside Homebrew | Not found. If they are not on the app's PATH, it gives an error naming the folders searched |
| Asking an agent in words | Done in one session following the skill's order. Not tried with a new session that received only the skill |

### Confirmed in D3

| Check | Result |
| --- | --- |
| Switching stages | The node changes when the time comes and is hidden with `null`. Two stages do not mix even with motion blur on |
| See-through parts | Parts behind show through, the order they are written in does not change the result, and there is no shadow |
| Milling example (`examples/milling`) | Made from the `.sculta` in an isolated app. It is a 7.5 second MP4 with 32 stages and two tools |
| Picture | Only the newly cut face is orange, and that face is visible through the tool. Six frames were looked at by eye |

## Done when

- The engine builds and `model3d` scenes render on a Mac without OpenCASCADE, openNURBS and Blender.
- With Sculta removed, an already made GLB still renders.
- There are no Sculta files in the repository or the installed app.
- Left-out fields, missing nodes and wrong stage order each give a validation error.
- A render job that failed to draw ends as `failed`.
- In the milling example, the frames of each stage differ, only newly cut faces have the accent color, and the machined face is visible through the tool.
- In the installed app, everything from `.sculta` to MP4 is made with `pitter video` commands only.
- The existing video engine tests and `pnpm check` pass.
