# 3D tab design

- Date: 2026-12-25
- Status: approved (user, 2026-12-25). Scenes load without approval, place names and coordinates are sent to OpenStreetMap services, and it is built in the order S1 to S4. The remaining "my call" items are looked at again through use
- Prototype: [`spikes/city3d`](../../../spikes/city3d/README.md)
- Related: [chat visuals design](2026-12-20-krill-chat-visuals-design.md), [bot-made tools design](2026-12-25-pitter-bot-tools-design.md), [mobile app design](2026-12-23-pitter-mobile-app-design.md)

## Intent

Say "make Mohyeon-eup a rainy night" in a chat, and an agent builds a 3D scene that the user walks around in, inside a Pitter tab. Say "make the signs brighter", and the scene changes while you stay where you are. Scenes are kept, so they can be opened again at any time.

The existing [3D scenes of the video engine](2026-12-25-pitter-video-3d-design.md) make an MP4 with a fixed camera. The 3D tab is a screen the user moves around in live. Neither replaces the other.

## Goals and non-goals

**Goals**

- Build a scene of a real neighborhood from one sentence and refine it in follow-up messages.
- The agent checks the result by eye and fixes it before finishing.
- Code written by an agent cannot reach Pitter's screens, sign-ins, files or network.
- The same scene opens on the Mac and the phone.

**Non-goals**

- Our own 3D engine, or connecting Unity or Unreal
- An editor for placing and moving objects with the mouse
- Scenes several people enter together, physics simulation
- Reproducing the facades of real buildings (the map does not have that data)

## Confirmed facts

- The prototype draws a 650m radius around Pangyo Station (258 buildings) with Three.js. It ran at 60–62fps at 1920×1200 in the Pitter browser on an M3 Pro.
- The same prototype also ran at 60fps inside a `sandbox="allow-scripts"` frame with the network blocked (Chrome, 1440×900). The parent passed 21 modules (2.3MB before compression) and the map data as messages, and the frame ran them from blob addresses.
- In that frame, reading cookies, the parent screen and `localStorage` was blocked with `SecurityError`, and `fetch` by CSP.
- Navigating the frame to another address is already blocked: `will-frame-navigate` on the desktop and `frame-src 'none'` on the web screens.
- A chat visual is a single HTML file of up to 512KB, so it cannot hold a scene of this size.
- Pitter's shortcuts are received through the screen's `keydown`. They do not arrive while a frame has focus.
- The native phone app (`apps/mobile`) has `react-native-webview`. It shows visuals in answers with it.
- Pages in the Pitter browser cannot send requests to the Pitter server's ports (`isAllowedRequest`).
- The worktree file API handles only text files. The storage limit for bot tools is 32 files and 256KB.

## Approach

| Method | Pros | Cons | Verdict |
| --- | --- | --- | --- |
| A. Agents write only settings (place, time, weather) | Safe, with even results | Only what Pitter prepared in advance is possible | Not enough alone |
| B. Agents write all of the 3D code | Can make anything | Starts from nothing each time, so it is slow and quality varies | Not enough alone |
| **C. Start with settings and add code when needed** | A neighborhood takes a few lines, and special things are possible too | The shared parts have to be maintained | **Recommended** |

In C, Pitter provides a **scene kit** that bundles Three.js and the prototype's neighborhood parts. Scenes with only settings and scenes with code run in the same frame.

## How it looks in use

```text
Me        Make Mohyeon-eup a rainy night
Agent     (finds the place, gets the map, uploads the scene, captures it to check)
          Done. It is open in a 3D tab.
```

```text
┌ chat ┬ Mohyeon-eup, rainy night ✕ ┬ + ────────────────────────┐
│                                                               │
│                         (3D view)                              │
│                                                               │
├───────────────────────────────────────────────────────────────┤
│ [Starting point] [Expand] [Capture scene] [Version 3 ▾]  60fps  Credits │
└───────────────────────────────────────────────────────────────┘
```

- A scene uploaded for the first time opens as a tab but does not change the tab in view. The tab gets a new scene mark (my call).
- When a new version arrives, it switches while keeping the camera position. If the new version fails, the current one stays and the reason is shown.
- **Capture scene** attaches the current view to the chat composer. You do not have to describe "this building here" in words.
- **3D scenes** in the new tab menu opens past scenes, renames them and deletes them.
- Credits are always visible. The terms of use of the map data require it.
- Pressing `Esc` returns control to Pitter, and shortcuts work again. Pressing the 3D view controls the scene again.

| Situation | Text shown |
| --- | --- |
| Error in the scene code | The scene could not run. One line of the error and `[Reopen]`. `[Send to agent]` is added in S2 |
| No first frame within 15 seconds | The scene is not responding. `[Reopen]` |
| A device that cannot use 3D | 3D cannot be opened on this device. |
| Almost no buildings on the map | The map has little building data for this neighborhood (12 buildings). |

## Scene folder

```text
mohyeon-rain/
  scene.json     required
  main.js        only when using code
  assets/        images and 3D models (optional)
```

```json
{
  "kit": 1,
  "name": "mohyeon-rain",
  "title": "Mohyeon-eup, rainy night",
  "place": { "id": "pl_8f2c", "start": [120, -40] },
  "time": "night",
  "weather": "rain",
  "traffic": 0.6,
  "people": 0.3
}
```

`main.js` receives the scene made by the kit and adds to it or changes it.

```js
export default ({ THREE, scene, city, onFrame }) => {
  const balloon = new THREE.Mesh(/* … */)
  scene.add(balloon)
  onFrame((t) => (balloon.position.y = 60 + Math.sin(t) * 4))
}
```

- `name` is lowercase letters, digits and `-`, up to 40 characters. Uploading under the same name makes a new version of that scene.
- Without `place`, it starts from an empty scene. Use this for product models or data visualization.
- Up to 64 files, 20MB in total. Only `json`, `js`, `png`, `jpg`, `webp` and `glb` are accepted. Paths outside the folder and symbolic links are refused (my call).
- `kit` is the major version of the kit. It goes up on incompatible changes, and the previous version of the kit also stays in the app to open old scenes.
- For models taken from elsewhere, write the source and terms of use in `credits` in `scene.json`. They appear with the tab's credits.

## Commands

| Command | What it does |
| --- | --- |
| `pitter scene place "모현읍"` | Finds a place (here Mohyeon-eup). If there are several candidates, returns a list |
| `pitter scene place --at 37.33,127.24 --radius 600` | Gets the map around that point and returns a place ID |
| `pitter scene save <folder>` | Uploads a new scene or a new version |
| `pitter scene shot <scene> [--view name\|x,y,z,heading]` | Captures the view as PNG and returns errors and frame time |
| `pitter scene pull <scene> [--to folder]` | Downloads the files of the latest version |
| `pitter scene list` | Scene list |

- Unlike bot tools, `save` needs no approval. Tools run on the user's computer, but scenes run only in an isolated frame (my call).
- Only the user deletes, on screen.
- A `pitter-3d` skill is added. It covers the order of work, how to use the kit, and the instruction to always check with `shot` after uploading and fix problems.

## Structure

```text
agent ─ pitter scene ─► server: scene storage · places and maps ─► map services
                              │
                              ▼
        3D tab (parent): reads scene files · map · kit
                              │ passes them as messages
                              ▼
        isolated frame: runs kit + main.js. No network
```

| Location | Responsibility |
| --- | --- |
| `packages/scene` (new) | Scene kit. Three.js, neighborhood parts, controls, messages exchanged with the parent. The prototype is ported to TypeScript |
| `packages/protocol` | Types and checks for `scene.json`, scenes, versions, places and commands |
| `packages/server` | Storing scenes and versions, finding places, fetching and keeping maps |
| `packages/cli` | The `pitter scene` command and the `pitter-3d` skill |
| `apps/web` | `SceneTab` and `ScenePane`, the scene list |
| `apps/desktop` | Ships the kit in the app |

- Information about scenes and versions is in `pitter.db`, and files are in `scenes/` in the data folder. Scenes remain when a worktree is deleted. Up to 10 versions are kept per scene (my call).
- The kit is read only when a 3D tab first opens. It does not affect how fast the app starts.
- Uploads by agents on other devices open in S2. The S1 commands work only on the computer with the Pitter app, like `pitter video`. Scenes are stored on the computer running Pitter, and the viewing device does the drawing.

### Places and maps

- Buildings and roads come from OpenStreetMap's Overpass, as in the prototype. Place names are looked up with OpenStreetMap's Nominatim. Only place names or coordinates are sent to these two.
- Fetched maps are kept and reused. The same request is not repeated, and requests are sent one at a time.
- The radius is at most 1.2km (my call). Larger areas are decided after looking at performance.
- The result states the number of buildings without a height. The agent does not present estimated heights as fact.

## Safety

The design assumes an agent may be tricked into writing bad code, and blocks it.

- The frame gets only `sandbox="allow-scripts"`. `allow-same-origin` is not added.
- The frame's CSP opens no external address at all. The six addresses allowed for chat visuals are also removed. The parent passes everything that is needed.
- The parent accepts only messages of fixed shapes (ready, error, frame time, camera position, captured view) and checks the sending frame and its mark. Text is shown on screen only as text.
- `shot` briefly opens a browser space to capture. Only while capturing, the server hands out the scene document once on a temporary port on this computer and puts `sandbox allow-scripts` in the CSP of the response, so it is confined exactly as in the tab. Scene code is not run in Node or on Pitter's screens.
- Chat content, files and device names are not passed to scenes.

Remaining risk: a heavy scene can use a lot of GPU. The limits below reduce this, and a frozen frame is removed by closing its tab. A scene with an endless loop did not freeze the Pitter window (confirmed in S1 in the Mac app on Electron 45). After 15 seconds the frame is unloaded and the current version stays.

## Performance

- Tabs that are not visible stop drawing. After 5 minutes the frame is unloaded and only the camera position is remembered (my call).
- If it stays below 40fps, the resolution is lowered. This is how the prototype does it.
- On battery it is limited to 30fps (my call).

## Phone

The same kit runs in the phone app's WebView. Sending the view as video is not used. It is controlled with on-screen buttons and dragging, and starts at a light quality.

Speed on a real phone has not been measured yet. The first task of S3 measures it, and if it does not reach 30fps, building distance and reflections are reduced. If that is still not enough, drawing on the Mac and sending the result is considered again.

## Stages

After each stage, use it in the installed app before moving on.

| Stage | Content | Done when |
| --- | --- | --- |
| **S1 Scenes and tab** | Kit, storage and versions, `save`, `shot`, `pull`, `list`, 3D tab, isolation, Pangyo scene | When an agent edits and uploads the Pangyo scene, the tab changes while you stay in place |
| **S2 Any neighborhood** | `place`, time (day, sunset, night), weather (clear, snow, rain), skill, scene capture | One sentence, "Mohyeon-eup as a rainy night", makes it appear in a tab |
| **S3 Phone** | WebView, touch controls, light quality | The same scene can be walked around on a real phone |
| **S4 Video** | Set a camera path, save as MP4 and put it in a video engine episode | Designed separately |

The priority of hills, overpasses and cars that obey signals is decided after using S2.

## Tests

- Isolation: scenes that try to reach cookies, the parent screen, storage, the network or another address are all blocked.
- Storage: exceeding limits, paths outside the folder, symbolic links and disallowed files are refused. A failed save does not change the previous version.
- Tab: when a new version has an error, the current version stays. Hidden tabs do not draw. Shortcuts work after `Esc`.
- Map: tested with stored responses. Tests do not call the map services.
- Performance: the Pangyo scene runs at 55fps or more at 1920×1200 on an M3 Pro.

## To check before implementing

1. The size of the bundled kit.
2. Whether a capture from a hidden page matches the tab.
3. How to send requests within the terms of use of Nominatim and Overpass.
4. It overlaps with screen work in progress in `App.tsx` and `store.ts`. Build in a separate worktree and bring it in line after the earlier changes are merged.
