/* StageSheet open chord charts (SSCharts): songs that arrive with their chords.
 *
 * Source: ChoCo, the Chord Corpus (github.com/smashub/choco, CC BY 4.0). Two kinds of chart:
 *   timed   ~1,200 songs, chords written down by people against the recording, in seconds.
 *           Lined up with timed lyrics, the chords land on the words.
 *   chart   ~32,000 songs as bars of chords with no lyrics timing. They import as a chord
 *           chart above the lyrics, for the user to place.
 *
 * chordindex.json (built by tools/build_chord_index.py) lists the songs; the chords for one
 * song are fetched when it is imported. This file registers itself as a source, so removing
 * it and its script tag removes the feature.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./net.js'), require('./sources.js'), require('./discovery.js'), require('./normalize.js'), require('./transcribe.js'));
  else root.SSCharts = factory(root.SSNet, root.SSSources, root.SSDiscovery, root.SSNormalize, root.SSTranscribe);
})(typeof self !== 'undefined' ? self : this, function (Net, Sources, Discovery, Norm, Transcribe) {
  'use strict';
  const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }, LET = 'CDEFGAB';
  const SH = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], FL = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const DEG = [0, 0, 2, 4, 5, 7, 9, 11];
  const pcOf = n => ((PC[n[0]] + [...n.slice(1)].reduce((a, c) => a + (c === '#' ? 1 : -1), 0)) % 12 + 12) % 12;
  const simple = n => n.length > 2 || /^(Cb|Fb|E#|B#)$/.test(n) ? (n[1] === 'b' ? FL : SH)[pcOf(n)] : n;

  /* ---------- chord names: 'A:min7/b3' → 'Am7/C' ---------- */
  const QUAL = { maj: '', '': '', 1: '', min: 'm', dim: 'dim', aug: 'aug', maj7: 'maj7', min7: 'm7', dim7: 'dim7', hdim7: 'm7b5', minmaj7: 'm(maj7)', maj6: '6', min6: 'm6', maj9: 'maj9', min9: 'm9', min11: 'm11', min13: 'm13', maj13: 'maj13' };
  function bassNote(root, deg) {
    const m = deg.match(/^([#b]*)(\d+)$/); if (!m) return '';
    const n = ((+m[2] - 1) % 7) + 1, alt = [...m[1]].reduce((a, c) => a + (c === '#' ? 1 : -1), 0);
    const pc = (pcOf(root) + DEG[n] + alt + 12) % 12, L = LET[(LET.indexOf(root[0]) + n - 1) % 7], d = ((pc - PC[L]) % 12 + 18) % 12 - 6;
    return Math.abs(d) < 2 ? simple(L + (d === 1 ? '#' : d === -1 ? 'b' : '')) : (/b/.test(root + deg) ? FL : SH)[pc];
  }
  function chordName(h) {
    const m = String(h || '').match(/^([A-G][#b]*)(?::([a-z0-9]*)(?:\(([^)]*)\))?)?(?:\/(.+))?$/i); if (!m) return null;
    const root = simple(m[1]); let q = m[2] || '', ext = (m[3] || '').split(',').filter(x => x && !/^\*/.test(x)); const has = (...x) => x.every(k => ext.includes(k)), drop = (...x) => { ext = ext.filter(k => !x.includes(k)) };
    if (m[4]) drop(m[4]);                                     // a bass note repeated as an added note
    if (!q && ext.length) {                                   // spelled out note by note
      if (has('b3')) q = has('b5') ? 'dim' : 'min'; else if (has('3') || has('b7')) q = 'maj'; else if (has('4')) q = 'sus4'; else if (has('2')) q = 'sus2'; else q = '5';
      if (has('b7')) q = q === 'min' ? 'min7' : q === 'dim' ? 'hdim7' : '7';
      const alt = q === '7' ? ext.filter(x => /^(b5|b9|#9|#11|b13)$/.test(x)) : []; ext = alt;
    }
    if (q === 'min7' && has('b5')) { q = 'hdim7'; drop('b5') }
    let name = q in QUAL ? QUAL[q] : q;
    if (/^sus/.test(q) && has('b7')) { name = (has('9') ? '9' : '7') + q; drop('b7', '9', '11', '13') }
    if (q === 'aug' && has('b7')) { name = '7#5'; drop('b7') }
    if (q === '7' || q === '9') { if (has('13')) { name = '13'; drop('13', '11', '9', '4') } }
    if (q === '7' && has('4')) { name = '7sus4'; drop('4') }
    if ((q === 'maj6' || q === 'min6') && has('9')) { name = (q === 'min6' ? 'm' : '') + '6add9'; drop('9') }
    if (q === '5') { name = '5'; ext = [] }
    if ((q === 'maj' || q === 'min' || q === '') && ext.length) { const a = ext.find(x => /^(9|2|4|11)$/.test(x)); if (a) name += 'add' + (a === '2' ? '9' : a) ; ext = [] }
    else name += ext.filter(x => /^[#b](5|9|11|13)$/.test(x)).slice(0, 2).join('');
    const b = m[4] ? bassNote(m[1], m[4]) : '';
    return root + name + (b && pcOf(b) !== pcOf(root) ? '/' + b : '');
  }

  /* ---------- key: the file's own when the chords agree with it, else the best fit ---------- */
  const NAMES = [['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'], ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B']];
  const FIT = [{ 0: 'M', 2: 'm', 4: 'm', 5: 'M', 7: 'M', 9: 'm', 11: 'd' }, { 0: 'm', 2: 'd', 3: 'M', 5: 'm', 7: 'x', 8: 'M', 10: 'M' }];
  function keyOf(chords, given) {
    const list = chords.map(c => { const m = c.name.match(/^([A-G][#b]?)(.*)$/); return { pc: pcOf(m[1]), q: /^m(?!aj)/.test(m[2]) ? (/b5/.test(m[2]) ? 'd' : 'm') : /^dim/.test(m[2]) ? 'd' : 'M', d: c.d || 1 } });
    if (!list.length) return '';
    const score = (tonic, minor) => list.reduce((a, c, i) => { const w = FIT[minor][(c.pc - tonic + 12) % 12], s = w === c.q || w === 'x' ? 1 : w ? .2 : -.5; return a + c.d * (s + ((c.pc === tonic && (c.q === 'm') === !!minor) ? .35 + (i === 0 || i === list.length - 1 ? .4 : 0) : 0)) }, 0);
    let best = null; for (let t = 0; t < 12; t++) for (const mi of [0, 1]) { const s = score(t, mi); if (!best || s > best.s) best = { t, mi, s } }
    const g = String(given || '').match(/^([A-G][#b]?)(?::?(maj|min)?.*)$/);
    if (g) { const t = pcOf(g[1]), mi = g[2] === 'min' ? 1 : 0; if (score(t, mi) >= best.s * .92) best = { t, mi } }
    return NAMES[best.mi][best.t] + (best.mi ? 'm' : '');
  }

  /* ---------- JAMS file → chart ---------- */
  function readJams(j, { timed, tempo = 0 } = {}) {
    const ann = n => (j.annotations || []).find(a => a.namespace === n && a.data && a.data.length);
    const src = ann('chord_harte') || ann('chord'); if (!src) throw new Error('No chords in that chart');
    const all = src.data.map(e => ({ t: +e.time, d: +e.duration || 0, name: chordName(e.value) }));
    const chords = all.filter(c => c.name), k = ann('key_mode'), ts = ann('timesig'), v = ts && ts.data[0].value;
    const key = keyOf(chords, k && k.data[0].value), flat = /^(F|Bb|Eb|Ab|Db|[DGCF]m|Bbm|Ebm)$/.test(key);
    /* spell accidentals the way the key does, so transposing and the chord picker agree */
    for (const c of chords) c.name = c.name.replace(/(^|\/)([A-G][#b])/g, (m, a, n) => a + (flat ? FL : SH)[pcOf(n)]);
    const seg = timed && ann('segment_open');
    return { timed: !!timed, key, bpm: tempo || '', time: v && v.numerator ? v.numerator + '/' + v.denominator : '', duration: +(j.file_metadata || {}).duration || 0, chords,
      sections: seg ? seg.data.map(s => ({ t: +s.time, name: String(s.value) })) : [] };
  }
  const heard = chart => { const n = new Map(); chart.chords.forEach(c => n.set(c.name, (n.get(c.name) || 0) + 1)); return [...n].sort((a, b) => b[1] - a[1]).map(x => x[0]) };
  /* bars of chords, four to a line; timed charts have no bars, so just the changes */
  function chartText(chart) {
    let cells;
    if (chart.timed) cells = chart.chords.filter((c, i, a) => !i || a[i - 1].name !== c.name).map(c => '[' + c.name + ']');
    else { const bars = new Map(); for (const c of chart.chords) { const b = Math.floor(c.t + 1e-6); bars.set(b, (bars.get(b) || []).concat(c.name)) } cells = [...bars.values()].map(b => b.map(n => '[' + n + ']').join(' ')) }
    const lines = []; for (let i = 0; i < cells.length; i += 4) lines.push('| ' + cells.slice(i, i + 4).join(' | ') + ' |');
    /* a passage played again right after itself is written once */
    const out = [];
    for (let i = 0; i < lines.length;) {
      let done = false;
      for (const n of [4, 2, 1]) {
        const blk = lines.slice(i, i + n).join('\n'); if (lines.length < i + 2 * n) continue;
        let r = 1; while (lines.slice(i + r * n, i + (r + 1) * n).join('\n') === blk) r++;
        if (r > 1) { out.push(blk, `{c: ${n > 1 ? 'Last ' + n + ' lines' : 'Line above'} x${r}}`); i += r * n; done = true; break }
      }
      if (!done) out.push(lines[i++]);
    }
    return '# Chord chart\n' + out.join('\n');
  }

  /* section names from the chart, put above the first line sung in each one */
  function addSections(body, sync, sections) {
    const nice = s => { const m = s.toLowerCase().match(/verse|refrain|chorus|bridge|intro|outro|solo|interlude|pre-?chorus/); return m ? (m[0] === 'refrain' ? 'Chorus' : m[0][0].toUpperCase() + m[0].slice(1)) : '' };
    const S = sections.map(s => ({ t: s.t, name: nice(s.name) })).filter(s => s.name); if (!S.length) return body;
    const bare = l => l.replace(/\[[^\]]*\]/g, '').trim(); let k = 0, last = null; const out = [];
    for (const l of body.split('\n')) {
      const j = bare(l) ? sync.findIndex((x, i) => i >= k && i < k + 4 && x.text.trim() === bare(l)) : -1;
      if (j >= 0) { k = j + 1; const s = S.filter(x => x.t <= sync[j].t + 1).pop(); if (s && s !== last && !/^#/.test(out[out.length - 1] || '')) { if (out.length && out[out.length - 1] !== '') out.push(''); out.push('# ' + s.name); last = s } }
      out.push(l);
    }
    return out.join('\n');
  }

  /* chart + lyrics → the finished sheet. placed: chords are on the words */
  const SAME = 4;   // seconds of difference before it must be another version of the recording
  function combine(chart, ly) {
    const fits = chart.timed && ly && ly.sync && ly.sync.length > 3 && (!ly.duration || !chart.duration || Math.abs(ly.duration - chart.duration) <= SAME);
    if (fits) {
      const uniq = chart.chords.filter((c, i, a) => !i || a[i - 1].name !== c.name);
      const r = Transcribe.addChordsToBody(ly.body, ly.sync, uniq, { replace: true });
      if (r.placed) return { body: addSections(r.body, ly.sync, chart.sections), sync: ly.sync, placed: true };
    }
    return { body: chartText(chart) + (ly && ly.body ? '\n\n# Lyrics\n' + ly.body : ''), sync: (ly && ly.sync) || [], placed: false };
  }

  /* ---------- the song list ---------- */
  let index = null, loading = null, loadJSON = () => fetch('chordindex.json').then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json() });
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’.]/g, '').replace(/\s*[([].*?[)\]]/g, '').replace(/\s+-\s+.*$/, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/^(the|a) /, '').trim();
  const words = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’.]/g, '').split(/[^\p{L}\p{N}]+/u).filter(w => w && !/^(the|and|feat|ft|with|a|of)$/.test(w));
  function load() {
    if (index) return Promise.resolve(index);
    return loading || (loading = loadJSON().then(d => {
      const by = new Map(); for (const s of d.songs) { const k = norm(s[0]); if (!by.has(k)) by.set(k, []); by.get(k).push(s) }
      return index = { d, by };
    }).finally(() => { loading = null }));
  }
  /* charts for a song, best first; needs load() to have finished */
  function match(song) {
    if (!index) return [];
    const want = words(song.artist);
    return (index.by.get(norm(song.title)) || []).map(s => {
      const got = words(s[1]), hit = want.filter(w => got.includes(w)).length, timed = index.d.parts[s[2][0]][1];
      return { s, timed, same: want.length ? hit / want.length >= .5 : false };
    }).sort((a, b) => b.same - a.same || b.timed - a.timed || (b.s[3] ? 1 : 0) - (a.s[3] ? 1 : 0));
  }
  /* for badges: 'timed', 'chart' or '' */
  function has(song) { if (!Sources.isReady('choco')) return ''; const m = match(song).filter(x => x.same); return !m.length ? '' : m[0].timed ? 'timed' : 'chart' }

  const strip = id => String(id).replace(/^choco:/, ''), entry = id => index && index.d.songs.find(s => s[2] === strip(id));
  const urlOf = id => { const c = strip(id); return 'https://raw.githubusercontent.com/smashub/choco/' + index.d.sha + '/' + index.d.parts[c[0]][0] + c.slice(1) + '.jams' };
  const describe = s => { const timed = index.d.parts[s[2][0]][1]; return { id: 'choco:' + s[2], provider: 'choco', source: 'Open chord charts', type: timed ? 'Chords, timed to the recording' : 'Chord chart', title: s[0], artist: s[1], album: '', url: urlOf(s[2]), directImport: true, hasChords: true, timed } };

  const provider = Sources.register({
    id: 'choco', name: 'Open chord charts', kind: 'arrangement', type: 'Chords', defaultOn: true,
    about: 'About 33,000 chord charts from ChoCo, an open research collection. Lyrics are added from LRCLIB.',
    supportsDirectImport: () => true,
    getSourceAttribution: () => ({ name: 'ChoCo', url: 'https://github.com/smashub/choco', text: 'Chords from ChoCo, the Chord Corpus (CC BY 4.0)' }),
    getImportPermissions: () => ({ directImport: true, reason: 'Published under CC BY 4.0, which allows reuse with credit.' }),
    async searchArrangements(song) {
      await load(); const m = match(song), same = m.filter(x => x.same);
      /* same title under another credit (often the songwriter) is offered only when nothing matches the artist */
      return (same.length ? same.slice(0, 3) : m.slice(0, 2)).map(x => ({ ...describe(x.s), otherCredit: !x.same }));
    },
    async getArrangementMetadata(id) { await load(); const s = entry(id); return s ? describe(s) : null },
    async getArrangementContent(id) {
      await load(); const s = entry(id); if (!s) throw new Error('Not found');
      const j = await Net.getJSON(urlOf(id), { cache: false }); if (!j) throw new Error('That chart is no longer available');
      const timed = index.d.parts[s[2][0]][1], chart = readJams(j, { timed, tempo: s[3] });
      return { raw: chartText(chart), format: 'auto', chart, meta: { title: s[0], artist: s[1] }, url: urlOf(id), provider: 'ChoCo' };
    }
  });

  /* add lyrics to a chart's content, using the lyrics source if it is switched on */
  async function withLyrics(content, song) {
    const { chart } = content; let ly = null, note = '';
    const L = Discovery.get('lrclib');
    if (L && Sources.isReady(L)) {
      try {
        const want = chart.duration || (song.durationMs || 0) / 1000;
        const found = (await L.searchArrangements({ title: song.title, artist: song.artist, durationMs: want * 1000 })).filter(a => a.directImport);
        const far = a => want ? Math.abs((a.durationS || 0) - want) : 0;
        const a = found.sort((x, y) => (chart.timed ? (y.timed && far(y) <= SAME) - (x.timed && far(x) <= SAME) : 0) || y.timed - x.timed || far(x) - far(y))[0];
        if (a) { const d = Norm.toDocument(await L.getArrangementContent(a.id)); ly = { body: d.body, sync: d.sync, duration: a.durationS } } else note = 'No lyrics found, so this is the chord chart alone.';
      } catch (e) { note = 'The lyrics source didn’t answer, so this is the chord chart alone.' }
    } else note = 'The lyrics source is off, so this is the chord chart alone.';
    const r = combine(chart, ly);
    if (!note) note = r.placed ? 'Chords are on the lyrics. Check a few by ear.' : 'The chord chart is above the lyrics. Drag chords into place, or use Add chords from a recording.';
    const raw = (chart.key ? '{key: ' + chart.key + '}\n' : '') + (chart.time ? '{time: ' + chart.time + '}\n' : '') + (chart.bpm ? '{tempo: ' + chart.bpm + '}\n' : '') + r.body;
    return { ...content, raw, sync: r.sync, heard: heard(chart), placed: r.placed, note, meta: { ...content.meta, title: song.title || content.meta.title, artist: song.artist || content.meta.artist, album: song.album || '' } };
  }

  return { provider, load, list: () => index && index.d.songs, has, match, withLyrics, chordName, keyOf, readJams, chartText, combine, _setIndex(f) { index = null; loading = null; loadJSON = f } };
});
