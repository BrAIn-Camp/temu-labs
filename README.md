# Flower Dome

A dome of drifting flowers for lying back and looking up at, in a VR headset or a desktop browser.
Flowers bud, bloom, shed their petals and die through a year of seasons, mirrored in the floor below.

**Open it:** https://brain-camp.github.io/temu-labs/

- **Meta Quest:** open the link in the headset's browser and press **Enter VR**.
- **PC:** open the link, drag to look around. `H` hides the settings panel, `F` shows the flat dome picture.

Settings (brightness, drift, season pace, closeness, bloom and death length, flower counts, detail)
are in the panel and are remembered per device. It ships silent: play your own music alongside.

Built with plain WebGL2 and WebXR: two files, no build step. To run locally:

    python -m http.server 8123

then open http://localhost:8123/.
