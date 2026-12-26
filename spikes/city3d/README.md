# Real-time 3D neighborhood test

A prototype that builds a real neighborhood from map data and lets you ride around it on a bicycle in the browser. It was made to see whether a 3D screen can go into Pitter and whether an engine has to be built separately. It is not product code.

## Running

```sh
pnpm install --ignore-workspace
node server.mjs        # http://localhost:4630
```

| Control | Action |
| --- | --- |
| W A S D, arrow keys | Ride, stop, turn |
| Drag the screen | Look around |
| T | Autopilot |
| F, Q, E | Drone, down, up |

`?q=low` is a light screen, `?auto` starts with autopilot, and `?place=name` is another neighborhood.

Fetch another neighborhood with `node fetch.mjs latitude longitude radius name`. Write the name in lowercase English letters and digits.

## Real and staged

- From the map: building outlines and names, roads and lane counts, footpaths, crosswalks, positions of traffic lights and bus stops, and signs of shops that have a name.
- Building heights use the height or number of floors if the map has them, and are made up otherwise. The counts are printed when fetching.
- Made up: windows and outer walls, business names on the other signs, cars, people, trees, street lamps, snow, the direction of the sun.
- The ground is flat. There are no overpasses, underpasses or hills. Cars do not obey traffic lights.

## Structure

| File | Content |
| --- | --- |
| `fetch.mjs` | Fetches map data and reduces it to `data/*.json` |
| `src/world.js` | Collision checks for roads and buildings |
| `src/sky.js`, `src/ground.js` | Sunset and fog, wet road reflections, lane lines |
| `src/buildings.js` | Buildings, window shader, signs |
| `src/props.js`, `src/traffic.js` | Props and people, cars following the road network |
| `src/main.js` | Controls, screen processing, performance measurement (`city.bench()`) |

## Sources

Map data © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright). The same terms apply to the JSON in `data/`. 3D uses [three.js](https://threejs.org) (MIT). All 3D models were made in code.
