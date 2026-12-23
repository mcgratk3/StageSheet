# Changes

Each feature is its own commit. To undo one: `git revert <commit>`, `python3 src/build.py`, commit, push. Built files are in separate "Build site" commits.

## 2026-12-23

| Change | Commit | Main files | To undo |
|---|---|---|---|
| Change a chord everywhere at once | 7b92109 | src/chordedit.js | revert it alone |
| Hooks: notes tie across barlines | e860294 | src/staff.js | revert it alone |
| Live song suggestions | e66d411 | src/suggest.js | revert it alone |
| Chords no longer overlap in Tap & drag | 5c11edf | src/app.html | revert it alone |
| Import songs with chords | 1d0138f | src/chordcharts.js, src/chordindex.json | revert Live song suggestions first (it uses the chart list) |
| Confirm before removing a hook | ff0e0fa | src/app.html | revert it alone |
| Hooks: key signature, measures, bass clef | 87c0ba6 | src/staff.js, src/glyphs.js | revert notes tie across barlines, then Confirm before removing, first |
