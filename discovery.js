/* StageSheet arrangement discovery (SSDiscovery): given a song, list the places
 * where lyrics, chords and tabs for it exist. It describes them, it does not
 * fetch their content (that is retrieval.js, which checks permissions first).
 *
 * Every arrangement provider has the same interface:
 *   searchArrangements(song) → [{ id, provider, source, type, title, artist, url, directImport, preview, ... }]
 *   getArrangementMetadata(id)
 *   getArrangementContent(id) → { raw, format, meta, url, attribution, permissions }
 *   supportsDirectImport()
 *   getSourceAttribution() → { name, url, text }
 *   getImportPermissions() → { directImport, reason }
 *
 * Built in:
 *   lrclib       timed and plain lyrics, open API, direct import
 *   ug, songsterr, chordify, echords, chordpro-web   link-out only (reasons in getImportPermissions)
 *   user templates from Settings > Sources           link-out only
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./net.js'), require('./sources.js'));
  else root.SSDiscovery = factory(root.SSNet, root.SSSources);
})(typeof self !== 'undefined' ? self : this, function (Net, Sources) {
  'use strict';
  const enc = encodeURIComponent;

  /* ---------- LRCLIB: open lyrics database ---------- */
  const lrclib = Sources.register({
    id: 'lrclib', name: 'LRCLIB', kind: 'arrangement', defaultOn: true, type: 'Lyrics',
    about: 'Free lyrics database with line timings, so lyrics can follow a recording.',
    supportsDirectImport: () => true,
    getSourceAttribution: () => ({ name: 'LRCLIB', url: 'https://lrclib.net', text: 'Lyrics from LRCLIB, a free community lyrics database' }),
    getImportPermissions: () => ({ directImport: true, reason: 'Open API that allows automated access. Lyrics stay copyrighted by their writers: for your own practice and performance prep.' }),
    normalize(r) {
      return {
        id: 'lrclib:' + r.id, provider: 'lrclib', source: 'LRCLIB', type: r.syncedLyrics ? 'Timed lyrics' : (r.instrumental ? 'Instrumental' : 'Lyrics'),
        title: r.trackName, artist: r.artistName, album: r.albumName || '', key: '', tuning: '', duration: r.duration ? Net.fmtDur(r.duration * 1000) : '',
        durationS: r.duration || 0, url: 'https://lrclib.net/api/get/' + r.id, directImport: !r.instrumental, timed: !!r.syncedLyrics,
        preview: String(r.plainLyrics || '').split('\n').slice(0, 4).join('\n')
      };
    },
    async searchArrangements(song) {
      const u = 'https://lrclib.net/api/search?track_name=' + enc(song.title) + (song.artist ? '&artist_name=' + enc(song.artist) : '');
      const d = await Net.getJSON(u);
      let list = (d || []).map(lrclib.normalize);
      /* closest length to the chosen recording first, timed lyrics before plain */
      const want = (song.durationMs || 0) / 1000;
      list.sort((a, b) => (b.timed - a.timed) * 30 + (want ? Math.abs(a.durationS - want) - Math.abs(b.durationS - want) : 0));
      return list.slice(0, 8);
    },
    async getArrangementMetadata(id) { const d = await Net.getJSON('https://lrclib.net/api/get/' + enc(String(id).replace(/^lrclib:/, ''))); return d ? lrclib.normalize(d) : null },
    async getArrangementContent(id) {
      const d = await Net.getJSON('https://lrclib.net/api/get/' + enc(String(id).replace(/^lrclib:/, '')));
      if (!d) throw new Error('Not found');
      return {
        raw: d.syncedLyrics || d.plainLyrics || '', format: d.syncedLyrics ? 'lrc' : 'plain',
        meta: { title: d.trackName, artist: d.artistName, album: d.albumName || '' },
        url: 'https://lrclib.net/api/get/' + d.id, provider: 'LRCLIB',
        attribution: lrclib.getSourceAttribution(), permissions: lrclib.getImportPermissions()
      };
    }
  });

  /* ---------- link-out sources ---------- */
  function linkProvider({ id, name, type, url, reason, about, defaultOn = true, user = false }) {
    const fill = s => (typeof url === 'function' ? url(s) : Sources.fillTemplate(url, s));
    const home = (() => { try { return new URL(fill({ title: 'x', artist: 'y' })).origin } catch (e) { return '' } })();
    return {
      id, name, kind: 'arrangement', type, about, defaultOn, user, linkOnly: true,
      supportsDirectImport: () => false,
      getSourceAttribution: () => ({ name, url: home, text: name }),
      getImportPermissions: () => ({ directImport: false, reason }),
      async searchArrangements(song) {
        return [{ id: id + ':' + song.title, provider: id, source: name, type, title: song.title, artist: song.artist, url: fill(song), directImport: false, reason }];
      },
      async getArrangementMetadata() { return null },
      async getArrangementContent() { const e = new Error(name + ': ' + reason + ' Open the page, copy what you need, and paste it in.'); e.code = 'link-only'; throw e }
    };
  }
  const q2 = s => enc((s.title + ' ' + (s.artist || '')).trim());
  const builtins = [
    { id: 'ug', name: 'Ultimate Guitar', type: 'Chords and tabs', url: s => 'https://www.ultimate-guitar.com/search.php?search_type=title&value=' + q2(s),
      about: 'Largest chord and tab site.', reason: 'Its terms forbid automated copying, and it has no public API.' },
    { id: 'songsterr', name: 'Songsterr', type: 'Tabs', url: s => 'https://www.songsterr.com/?pattern=' + q2(s),
      about: 'Interactive guitar and bass tabs.', reason: 'Licensed tab player with no public import API.' },
    { id: 'chordify', name: 'Chordify', type: 'Chord chart', url: s => 'https://chordify.net/search/' + q2(s),
      about: 'Auto-detected chords for many recordings.', reason: 'Terms forbid copying; StageSheet can detect chords from a recording itself.' },
    { id: 'echords', name: 'E-Chords', type: 'Chords', url: s => 'https://www.e-chords.com/search-all/' + q2(s),
      about: 'Chord sheets.', reason: 'No public API, and its terms don\'t allow automated copying.' },
    { id: 'chordpro-web', name: 'ChordPro files', type: 'ChordPro', url: s => 'https://duckduckgo.com/?q=' + q2(s) + '+filetype%3Acho+OR+chordpro',
      about: 'Web search for ChordPro files people have shared. Open ones can be imported with Import from a link.', reason: 'This is a web search, not a source.' }
  ].map(o => Sources.register(linkProvider(o)));

  /* user-added chord sites become link providers too */
  function userProviders() {
    return Sources.templates().map(t => linkProvider({ id: t.id, name: t.name, type: t.kind || 'Chords', url: t.url, user: true, about: 'Your link', reason: 'Added by you as a link. StageSheet only opens it.' }));
  }
  function providers({ all = false } = {}) {
    const reg = Sources.list('arrangement', { all });
    const tpl = userProviders().filter(p => all || Sources.isEnabled(p));
    return reg.concat(tpl);
  }
  function get(id) { return Sources.get(id) || userProviders().find(p => p.id === id) }

  async function searchArrangements(song, { list } = {}) {
    const ps = list || providers();
    const out = await Net.settleAll(ps.map(p => ({ name: p.name, run: () => p.searchArrangements(song) })));
    return { results: out.results, errors: out.errors, direct: out.results.filter(r => r.directImport), links: out.results.filter(r => !r.directImport) };
  }

  return { searchArrangements, providers, get, linkProvider, builtins: { lrclib, links: builtins } };
});
