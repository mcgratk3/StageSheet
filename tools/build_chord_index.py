"""Builds src/chordindex.json, the song list for the open chord charts source (src/chordcharts.js).

  git clone --depth 1 --filter=blob:none --no-checkout https://github.com/smashub/choco.git /tmp/choco
  python3 tools/build_chord_index.py /tmp/choco

Only titles, artists and file numbers are stored here. The chords are fetched one song at a time
from the collection itself. Partitions with non-commercial terms, or whose readme says they can't
be redistributed (chordify, jaah, mozart, biab), are left out.
"""
import csv, io, json, os, re, subprocess, sys
repo = sys.argv[1]
git = lambda *a: subprocess.run(['git', '-C', repo, '-c', 'core.quotepath=off', *a], check=True, capture_output=True, text=True).stdout
sha = git('rev-parse', 'HEAD').strip()
files = set(git('ls-tree', '-r', '--name-only', 'HEAD', 'partitions').split('\n'))
# code: (folder, file prefix, title column, artist column, timed to a recording?)
PARTS = {
    'b': ('billboard/choco', 'billboard_', 'track_title', 'track_performer', True),
    'i': ('isophonics/choco', 'isophonics_', 'file_title', 'file_performer', True),
    'u': ('uspop2002/choco', 'uspop2002_', 'file_title', 'file_performer', True),
    'w': ('robbie-williams/choco', 'robbie-williams_', 'file_title', 'file_performer', True),
    'k': ('rock-corpus/choco', 'rock-corpus_', 'title', 'performers', False),
    'f': ('ireal-pro/choco/forum', 'ireal-pro-forum_', 'title', 'artists', False),
    'p': ('ireal-pro/choco/playlists', 'ireal-pro_', 'title', 'artists', False),
}
norm = lambda s: re.sub(r'[^a-z0-9]+', ' ', s.lower()).strip()
clean = lambda s: re.sub(r'\s+', ' ', s or '').strip()
songs, seen = [], {}
for code, (folder, prefix, tc, ac, timed) in PARTS.items():
    sub = 'jams' if timed else 'jams-converted'
    rows = list(csv.DictReader(io.StringIO(git('show', f'HEAD:partitions/{folder}/meta.csv'))))
    tempo = lambda r: int(float(r.get('tempo') or 0)) if 40 <= float(r.get('tempo') or 0) <= 220 else 0
    rows.sort(key=lambda r: not tempo(r))                       # charts with a real tempo first
    for r in rows:
        num = r['id'][len(prefix):]
        title, artist = clean(r[tc]), clean(r[ac])
        if not title or f'partitions/{folder}/{sub}/{prefix}{num}.jams' not in files: continue
        key = (norm(title), ' '.join(sorted(norm(artist).split())))
        if seen.get((key, timed), 0) >= (1 if timed else 2): continue
        seen[(key, timed)] = seen.get((key, timed), 0) + 1
        songs.append([title, artist, code + num] + ([tempo(r)] if tempo(r) else []))
songs.sort(key=lambda x: (norm(x[0]), norm(x[1])))
out = {'sha': sha, 'parts': {c: [f'partitions/{f}/' + ('jams/' if t else 'jams-converted/') + p, t] for c, (f, p, _, _, t) in PARTS.items()}, 'songs': songs}
path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'chordindex.json')
json.dump(out, open(path, 'w'), ensure_ascii=False, separators=(',', ':'))
print(len(songs), 'songs,', os.path.getsize(path) // 1024, 'KB')
