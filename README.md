# StageSheet

A personal lyric and chord sheet app for performing, built for iPad and iPhone. It works offline once it's added to the Home Screen.

- `src/app.html`: the app's source (the same file as the online Claude version).
- `python3 src/build.py`: builds `index.html`, `sw.js` and the icons at the repo root, which GitHub Pages serves.
- Songs are never stored here. They live on each device. Move them between devices with **Backup & sync**.

## Tests

`node --test test/*.test.js` runs all tests (no install needed, Node 18+). See docs/ARCHITECTURE.md for how it fits together.
