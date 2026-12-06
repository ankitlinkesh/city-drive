# City Drive

Small free-roam driving game in plain three.js (r187, vendored in `lib/`). No build step: the folder is the website.

- Drive a city made from the Crayon City asset packs (buildings, street props, road tiles).
- AI cars, trucks and buses drive on the left, stop at traffic lights and keep distance.
- Pedestrians walk the sidewalks and step aside when you drive at them.
- Vehicles, people and trees are modelled in code (`js/models.js`).
- Day and night, switched with the Time button or N: sun, moon, stars, lit street lamps, headlights and tail-lights.
- AI vehicles use indicators before turning and changing lane.

## Screenshots

<table>
<tr>
<td align="center"><img src="docs/media/drive-day.jpg" width="100%"><br>Day</td>
<td align="center"><img src="docs/media/drive-night.jpg" width="100%"><br>Night</td>
</tr>
<tr>
<td align="center"><img src="docs/media/city-top-day.jpg" width="100%"><br>Top view, day</td>
<td align="center"><img src="docs/media/city-top-night.jpg" width="100%"><br>Top view, night</td>
</tr>
</table>

<table>
<tr>
<td align="center"><img src="docs/media/cars.jpg" width="100%"><br>Cars</td>
<td align="center"><img src="docs/media/truck.jpg" width="100%"><br>Trucks</td>
<td align="center"><img src="docs/media/bus.jpg" width="100%"><br>Buses</td>
</tr>
</table>

## Driving

<img src="docs/media/driving-day.webp" width="100%">

Day. [Full quality MP4](docs/media/driving-day.mp4)

<img src="docs/media/driving-night.webp" width="100%">

Night. [Full quality MP4](docs/media/driving-night.mp4)

## Controls
Keyboard: W/S or arrows to drive and brake/reverse, A/D to steer, Space handbrake, C camera, R reset, N day/night.
Phone: on-screen buttons (left thumb steers; right thumb GAS / BRAKE / HB).

## Performance
Roads are 4 lanes (2 each way, left-hand traffic). Static scenery is merged into vertex-coloured meshes per 50 m chunk, and fleets/people are instanced.
Quality starts at High on laptops and Medium on phones, and steps down on its own if the frame rate drops below ~38 fps.
The Quality button overrides it.

## Run locally
Tests: `node test/check.mjs` and `node test/physics.mjs`.

Any static server works, e.g. `python -m http.server 8000` in this folder, then open http://localhost:8000.
(Opening index.html directly from disk does not work: ES modules need http.)

## Deploy to Render (free)
1. Push this folder to a GitHub repo.
2. Render dashboard: New > Static Site, pick the repo.
3. Build command: leave empty. Publish directory: `.`
   (Or use New > Blueprint and Render reads `render.yaml`.)

Netlify, Vercel, Cloudflare Pages and GitHub Pages also work the same way: no build, publish the root.

## Credits
Crayon City Architecture and Crayon City Props by Crayon (free licence, see their LICENSE.txt). three.js MIT, see `lib/THREE-LICENSE.txt`.
