# Mistral Orbital Command

A real-time 3D tracker of the satellites and space debris orbiting Earth, built from **live TLE (two-line element) data** and styled as a **Mistral mission-control console** — dark panels, amber/orange accents, pixel-bars wordmark, reticle target locking and live SGP4 telemetry.

![Mistral Orbital Command console](docs/screenshot.jpg)

> Unofficial fan-made project. Not affiliated with or endorsed by Mistral AI. "Mistral" branding here is a styling homage only.

## Features

- **Live orbital data** — fetches current TLE sets directly from [CelesTrak](https://celestrak.org/NORAD/elements/) (NORAD data) in the browser; no backend required. 19 catalog groups: space stations, weather, GEO belt, GPS/Galileo/BeiDou, debris clouds (Cosmos-2251, Iridium-33, Fengyun-1C), Starlink/OneWeb mega-constellations, and more.
- **Real SGP4/SDP4 propagation** — every object's position is computed in real time with `satellite.js`, including deep-space (GEO/MEO) objects. Positions are converted ECI → ECEF → scene coordinates, so satellites line up with the ground track correctly.
- **Day/night Earth** — custom GLSL shader blends NASA Blue Marble (day) and Black Marble (city lights) textures across a live terminator computed from the actual sun position, plus an atmospheric rim glow.
- **Target locking** — click any object (or search the catalog) to lock a reticle on it, draw its full orbit trail, ground marker and downlink beam, and stream live telemetry: altitude, velocity, lat/lon, inclination, period, apogee/perigee, eccentricity, mean motion and TLE epoch age.
- **TRACK mode** — camera follows the selected object as it orbits.
- **Simulation clock** — pause and run at 1× / 10× / 100× / 1000× speed, or sync back to real UTC. The terminator, Earth rotation and all orbits follow simulation time.
- **Offline resilience** — if CelesTrak is unreachable, the console degrades to an embedded TLE snapshot (regenerable via `npm run generate-fallback`) and says so in the status bar.
- **Adaptive performance** — position propagation automatically throttles when very large catalogs (e.g. Starlink, ~10.5k objects) are enabled.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
```

Production build (fully static — deploy `dist/` to any static host):

```bash
npm run build
npm run preview
```

## Deploying to GitHub Pages

The repo includes `.github/workflows/deploy.yml`, which builds the app and deploys `dist/` on every push to `main`. One-time setup in the repo:

**Settings → Pages → Build and deployment → Source → "GitHub Actions"**

Then the site is live at `https://<user>.github.io/<repo>/` and redeploys automatically on each push. (Do not use "Deploy from a branch" against `main` — that serves the unbuilt Vite sources.)

## Controls

| Input | Action |
| --- | --- |
| Drag / scroll | Orbit / zoom the globe |
| Click object | Lock target + telemetry |
| Search box | Find objects by name or NORAD ID (Enter selects first match) |
| `Space` | Pause / resume simulation |
| `Esc` | Clear selection |
| Catalog checkboxes | Toggle data groups (rows marked `LARGE` are heavy) |
| `◎ TRACK` | Camera follows the selected object |
| `↻ REFRESH TLE` | Re-fetch all enabled groups from CelesTrak |

A debug handle is exposed as `window.__orbitalCommand` (state, scene, camera, controls, swarms) for console tinkering.

## How the live data works

1. Each enabled catalog group is fetched from `https://celestrak.org/NORAD/elements/gp.php?GROUP=<id>&FORMAT=tle` (CelesTrak sends `Access-Control-Allow-Origin: *`, so this works from any static page). Requests are staggered to respect CelesTrak rate limits.
2. TLE text is parsed into `satrec` records; orbital metadata (period, inclination, apogee/perigee, epoch) is derived from the element set.
3. Every frame, each visible object is propagated with SGP4/SDP4 to the current simulation time, rotated from ECI to ECEF by GMST, and mapped into the 3D scene (1 scene unit = 1000 km).
4. If a fetch fails, the group falls back to `src/data/fallback.js` (an embedded snapshot) and the status bar shows `DEGRADED` / `OFFLINE CACHE`.

To refresh the embedded snapshot:

```bash
npm run generate-fallback
```

## Project layout

```
index.html               console skeleton (top bar, panels, overlays)
src/main.js              orchestration: data loading, render loop, UI, picking
src/config.js            CelesTrak group registry + category colors/sizes
src/lib/orbital.js       pure orbital math: TLE parsing, SGP4 wrappers, ECI→ECEF→scene, sun position, occlusion
src/lib/scene.js         three.js scene: day/night Earth shader, atmosphere, starfield
src/lib/swarm.js         per-group GPU point swarms + screen-space picking
src/style.css            mission-control styling
src/data/fallback.js     generated offline TLE snapshot
scripts/generate-fallback.mjs
test/orbital.test.mjs    node:test suite for the orbital math
public/textures/         NASA day/night Earth textures (see ATTRIBUTION.md)
```

## Testing

```bash
npm test     # node:test — TLE parsing, epoch math, propagation sanity, coordinate round-trips, sun vector, occlusion
npm run build
```

The app was additionally verified end-to-end in headless Chromium: live fetch path, offline fallback, viewport picking, search selection, TRACK mode, time acceleration, and a ~12k-object stress load.

## Performance notes

- Default catalog is ~1.4k objects and propagates every frame.
- Above 6k visible objects, propagation automatically throttles to ~20 Hz.
- Point sprites are GPU-rendered with additive blending; the Earth, atmosphere and stars are a handful of draw calls.

## Data & credits

See [ATTRIBUTION.md](ATTRIBUTION.md). TLE data: NORAD via CelesTrak. Imagery: NASA. Libraries: three.js, satellite.js, Vite (all MIT).
