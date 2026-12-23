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
- Content pipeline, one module per job. Each works in the browser (`window.SSx`) and in Node for tests:
  - `src/net.js` (`SSNet`): every network call. Cache (7 days, `ss.cache.*`), per-host spacing (MusicBrainz 1/s), timeouts, JSONP, and error codes (`blocked` = the site doesn't allow browser access, `offline`, `timeout`, `http`).
  - `src/sources.js` (`SSSources`): registry of providers plus user config in `ss.sources` (on/off per source, keys, user link templates). Device only: never synced or backed up.
  - `src/metadata.js` (`SSMetadata`): song lookup. Which song is it? Title, artist, album, artwork, ISRC, preview, tempo. Never lyrics.
  - `src/discovery.js` (`SSDiscovery`): where arrangements exist for a song. Lists them with permissions; doesn't download.
  - `src/retrieval.js` (`SSRetrieval`): downloads only what a source allows (`getContent`), links the user supplies (`fetchUrl`), and catalogue previews (`fetchPreview`). Refuses restricted sites with the reason.
  - `src/userimport.js` (`SSUserImport`): paste, TXT/ChordPro/LRC/PDF files, routing audio to transcription.
  - `src/normalize.js` (`SSNormalize`): any content (LRC, ChordPro, chords-over-lyrics, inline, plain, HTML) → song document. Keeps the original in `source.raw`.
- `src/chordcharts.js` (`SSCharts`): open chord charts. Matches songs against `src/chordindex.json` (titles and file numbers only, built by `tools/build_chord_index.py`), fetches one chart on import, translates chord names, and combines them with lyrics. Registers itself as a source.
- `src/chordedit.js` (`SSChordEdit`): change or remove every instance of a chord.
- `src/suggest.js` (`SSSuggest`): live suggestions under the song search box. On-device matches first, then Deezer (Apple Music as backup), with waiting between keystrokes and late answers dropped.
- `src/staff.js` (`SSStaff`), `src/glyphs.js` (`SSGlyphs`): hook notation (key signature, measures, grand staff, transposing) and the symbol outlines it draws with.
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

Each one can be switched off in Settings → Sources. Results from all enabled sources are merged and de-duplicated; if one fails, the others still show, with a note.

Song lookup (`SSMetadata`):

| Provider | How | Key? | Notes |
|---|---|---|---|
| Apple Music (iTunes Search) | JSONP | none | artwork, 30 s preview |
| Deezer | JSONP | none | 30 s preview, BPM on track lookup, ISRC lookup |
| MusicBrainz | JSON + CORS | none | ISRC, cover art, 1 request/s |
| YouTube Data API v3 | JSON + CORS | user's own browser key | live versions, covers. Restrict the key to the Pages site |
| Spotify Web API | Authorization Code + PKCE, no secret | user's own app Client ID + sign-in | search capped at 10 results (2026 dev-mode rules). Spotify requires the app owner to have Premium |
| Spotify / YouTube links without keys | oEmbed → title → search | none | always available |

Arrangements (`SSDiscovery`; all implement `searchArrangements, getArrangementMetadata, getArrangementContent, supportsDirectImport, getSourceAttribution, getImportPermissions`):

| Provider | Import | Reason |
|---|---|---|
| ChoCo chord corpus (`src/chordcharts.js`) | direct (chords) | published under CC BY 4.0. About 1,200 songs are timed to the recording, so chords are placed on LRCLIB's timed lyrics; about 32,000 are bar charts, imported above the lyrics |
| LRCLIB | direct (lyrics, timed when available) | open API that allows automated access |
| Ultimate Guitar | link, then paste | terms forbid automated copying; no public API |
| Songsterr | link | licensed tab player, no import API |
| Chordify | link | terms forbid copying; StageSheet detects chords from audio itself |
| E-Chords | link | no API; terms don't allow automated copying |
| ChordPro web search | link, then Import from a link | finds shared .cho files |
| Your own sites (Settings → Sources → Add a chord site) | link | URL template with `{query}`, `{title}`, `{artist}` |

Not used, and why:
- Chordonomicon (666,000 chord progressions): openly published, but its authors scraped it from Ultimate Guitar, whose terms forbid that.
- ChoCo's Chordify, JAAH, Mozart and Band-in-a-Box parts: non-commercial terms, or can't be redistributed.
- Genius API: returns song metadata but not lyrics; the lyrics are only on its web pages, which forbid scraping.
- Musixmatch: lyrics are licensed for display in approved apps with a server-side key; free tier gives 30% of the lyrics.
- Spotify audio features (key, tempo): closed to new apps since November 2024.

User-supplied links (`SSRetrieval.fetchUrl`): https only. GitHub/Gist/Dropbox share links are turned into raw-file links. HTML pages use the largest `<pre>` block (where chord sheets live). Restricted sites (list in `NO_FETCH`) are refused with the reason. Sites that don't send CORS headers can't be read by any web page; the app says so and offers the page link to copy from.

Previews (`fetchPreview`): the 30 s Apple Music / Deezer clip is analysed for key, tempo and the set of chords heard. They fill in key and tempo and lead the chord picker. A preview is a random 30 s, so chords aren't placed on lyrics from it; for that, use **Add chords from a recording**.

To add a source: call `SSSources.register({...})` with `kind: 'metadata'` (and a `search(q)` returning normalized songs) or `kind: 'arrangement'` (the six functions above). Use `needs` for keys. The screens and Settings pick it up automatically.

## Audio pipeline

1. Decode with Web Audio and resample to 16 kHz mono (MP3, WAV, M4A/AAC, FLAC, OGG, whatever the browser decodes).
2. `SSAnalysis.analyze`: tempo and beats, key (Krumhansl profiles, relative major/minor decided by tonic-chord time), chord per beat (triad templates, 2-beat smoothing).
3. Whisper (`onnx-community/whisper-base_timestamped` for Fast, `whisper-small_timestamped` for Accurate) in a module Worker. WebGPU when available, otherwise WASM. It runs in 30 s windows with 2 s overlap so progress is visible. Word timestamps.
4. `wordsToSheet`: line breaks on pauses and punctuation, blocks on long gaps, Chorus = most repeated block, Intro/Instrumental/Outro from chord-only stretches, chords placed on the word sung at each change, `{c: Check this line: …}` notes for suspicious output (low confidence, repeated loops, impossibly fast words, odd characters).

Chords for lyrics-only imports: `addChordsToBody(body, sync, chords)` takes timed lyrics (LRCLIB) and any recording of the song, runs `SSAnalysis`, and places each chord change on the word sung at that moment (words spread across the line's timing). In the editor it's under **Add chords from a recording**.

Not included: Demucs vocal isolation. Its smallest browser builds are hundreds of MB and too slow on an iPad. It is the first thing a future server would add.

## Setup

No environment variables, and no keys in the code. The keyless sources work out of the box. Optional keys (YouTube API key, Spotify Client ID) are entered in Settings → Sources and stored only on that device.

1. GitHub repo → Settings → Pages → deploy from `main`, `/ (root)`. Free accounts need the repo to be public.
2. After changing `src/`, run `python3 src/build.py` and commit.
3. Tests: `node --test test/*.test.js` (Node 18+).

## Undoing a change

Each feature is one commit that touches only source files. Built files (`index.html`, `sw.js` and the copied scripts in the repo root) are committed separately as "Build site", so reverts don't clash with them:

1. `git revert <commit>`
2. `python3 src/build.py`, run the tests, commit and push.

`CHANGELOG.md` lists each change with its commit and files.
