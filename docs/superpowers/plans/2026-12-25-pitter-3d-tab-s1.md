# 3D tab S1 plan

- Date: 2026-12-25
- Design: [3D tab design](../specs/2026-12-25-pitter-3d-tab-design.md)
- Branch: `feat/3d-tab`
- Done when: an agent edits and uploads the Pangyo scene, and it changes in the 3D tab while keeping the place being viewed

## Order

| Number | To do | Check |
| --- | --- | --- |
| 1 | `packages/scene`: move the prototype to a TypeScript kit and bundle it into one file. Ship the Pangyo map with it | Type check, bundle size |
| 2 | Frame document and messages: the parent passes files and the frame runs them. Reports ready, errors, frames and camera | Isolation test in real Chrome |
| 3 | `packages/protocol`: checks of `scene.json` and the folder, versions, messages | Unit tests |
| 4 | `packages/server`: storage and versions, screen routes and command routes, `shot` | Unit tests, temporary data folder |
| 5 | `packages/cli`: `pitter scene save·shot·pull·list`, skill `pitter-3d` | Unit tests |
| 6 | `apps/web`: 3D tab and scene list, new tab menu | Unit tests, real screen |
| 7 | `apps/desktop`: ship the kit in the app | End to end in an app started with an isolated data folder |

## Not in S1

Finding places, times and weather other than sunset and snow, attaching a scene shot to the composer, the phone and video are the next stage. Commands from other devices also open in S2.
