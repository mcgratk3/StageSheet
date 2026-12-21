# StageSheet architecture

StageSheet is a static web app with no server and no build tools. Everything runs in the browser.

## Two copies, one source

| | Claude page (online) | Home Screen app (GitHub Pages) |
|---|---|---|
| Source | `src/app.html` + `src/*.js` | the same files, built by `src/build.py` |
| Songs stored in | your Claude account (artifact database), synced across devices | this device only (localStorage + IndexedDB for audio) |
| Works offline | no | yes (service worker `sw.js`) |
| Song search, lyrics lookup, transcription | **no**: Claude pages may not call other websites or download models | yes |
| Moving songs between them | Backup & sync → Copy everything → Paste & replace | same |

## Files

- `src/app.html`: the UI, editor, perform view, settings, storage and sync. Plain script, no framework.
- `src/parser.js` (`SSParse`): turns any text (chords above lyrics, inline `[chords]`, ChordPro, plain lyrics, tab blocks, repeat notes, PDF text) into the song body format below. Keeps the original text in `song.source.raw` so it can be re-parsed.
- `src/providers.js` (`SSProviders`): song search and arrangement discovery adapters.
- `src/analysis.js` (`SSAnalysis`): key, tempo, time signature and chord-per-beat estimates from audio (FFT, chroma, onset autocorrelation). Suggestions only.
- `src/transcribe.js` (`SSTranscribe`): audio decode, Whisper in a Web Worker (transformers.js), and `wordsToSheet()` which builds lines, sections, chord placement, timing and review flags.
- `src/build.py`: writes `index.html`, `sw.js`, `manifest.webmanifest` and copies the scripts to the repo root for GitHub Pages.
- `test/`: Node tests (`node --test test/*.test.js`).

## Song body format

Plain text, one line per lyric line:

- `[G]word`: chord anchored to the next character (not to spacing). Moving or transposing chords never depends on fonts.
- `# Chorus`: section label. `{c: Repeat x2}`: note line.
- `{sot}` … `{eot}`: tablature block, kept fixed-width.
- `{hook: Name}`: places a hook staff from `song.hooks`.

## Song record

`{id, title, artist, album, key, capo, bpm, time, arr, grp, body, hooks[], pin, ly, ch, speed, tr, cols, sync[{t,text}], source{raw, format, filename, url, provider, importedAt, audio{words, chords}}, updated}`

- `grp` + `arr`: arrangements of the same song share a `grp` id.
- `sync`: line start times (from transcription or LRCLIB timed lyrics). With a recording attached on the device, the perform view highlights the current line and you can tap a line to jump to it.

## Providers

Song search (metadata):

| Provider | How | Notes |
|---|---|---|
| Apple Music (iTunes Search API) | JSONP, no key | title, artist, album, artwork, duration, release year |
| MusicBrainz | JSON + CORS, no key | ISRC and cover art (Cover Art Archive). 1 request a second is allowed, and we make one per search |
| Spotify links | oEmbed (no key) → title → search above | Full Spotify Web API needs a secret key and a server, so it is not used |
| YouTube links | oEmbed (no key) → title → search above | YouTube Data API needs a key, so it is not used |

Arrangements (all implement `searchArrangements, getArrangementMetadata, getArrangementContent, supportsDirectImport, getSourceAttribution, getImportPermissions`):

| Provider | Import | Why |
|---|---|---|
| LRCLIB | direct (lyrics, timed when available) | open API that allows automated access |
| Ultimate Guitar, Songsterr, Chordify, E-Chords, web search | link only, then paste | their terms don't allow automated copying, or they have no public API |

To add a source, add an object with those six functions to `arrangementProviders` in `providers.js`. The editor and the search screen need no changes.

Results are cached on the device for 7 days (`ss.cache.*` in localStorage).

## Audio pipeline

1. Decode with Web Audio and resample to 16 kHz mono (MP3, WAV, M4A/AAC, FLAC, OGG, whatever the browser decodes).
2. `SSAnalysis.analyze`: tempo and beats, key (Krumhansl profiles, relative major/minor decided by tonic-chord time), chord per beat (triad templates, 2-beat smoothing).
3. Whisper (`onnx-community/whisper-base_timestamped` for Fast, `whisper-small_timestamped` for Accurate) in a module Worker. WebGPU when available, otherwise WASM. It runs in 30 s windows with 2 s overlap so progress is visible. Word timestamps.
4. `wordsToSheet`: line breaks on pauses and punctuation, blocks on long gaps, Chorus = most repeated block, Intro/Instrumental/Outro from chord-only stretches, chords placed on the word sung at each change, `{c: Check this line: …}` notes for suspicious output (low confidence, repeated loops, impossibly fast words, odd characters).

Chords for lyrics-only imports: `addChordsToBody(body, sync, chords)` takes timed lyrics (LRCLIB) and any recording of the song, runs `SSAnalysis`, and places each chord change on the word sung at that moment (words spread across the line's timing). In the editor it's under **Add chords from a recording**.

Not included: Demucs vocal isolation. Its smallest browser builds are hundreds of MB and too slow on an iPad. It is the first thing a future server would add.

## Setup

No environment variables or API keys. All providers used are keyless.

1. GitHub repo → Settings → Pages → deploy from `main`, `/ (root)`. Free accounts need the repo to be public.
2. After changing `src/`, run `python3 src/build.py` and commit.
3. Tests: `node --test test/*.test.js` (Node 18+).
