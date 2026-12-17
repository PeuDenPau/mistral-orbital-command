# Attribution

## Orbital data

- **TLE / two-line element sets**: NORAD / U.S. Space Command data, redistributed by [CelesTrak](https://celestrak.org/NORAD/elements/) (Dr. T.S. Kelso). U.S. Government works are public domain. The app fetches this data live in the browser; `src/data/fallback.js` is a snapshot of the same source.

## Imagery

- **Day texture** (`public/textures/earth_day.jpg`): NASA "Blue Marble" Earth imagery with clouds, as distributed in the [three.js examples](https://github.com/mrdoob/three.js) (`examples/textures/planets/earth_atmos_2048.jpg`). NASA imagery is public domain.
- **Night texture** (`public/textures/earth_night.jpg`): NASA "Black Marble" 2012 city-lights imagery, via the [three-globe](https://github.com/vasturiano/three-globe) example assets (`example/img/earth-night.jpg`). NASA imagery is public domain.
- Both textures were downscaled to 2048×1024 and re-encoded for web delivery.

## Software

- [three.js](https://threejs.org) — MIT License
- [satellite.js](https://github.com/shashwatak/satellite-js) — MIT License
- [Vite](https://vite.dev) — MIT License

## Branding disclaimer

This project is an **unofficial, fan-made styling exercise**. The "Mistral" name, pixel-bars wordmark homage and orange/amber palette are used descriptively to evoke a Mistral AI–style mission-control console. Mistral AI has not endorsed this project; any trademarks belong to their respective owners.
