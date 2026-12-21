/* StageSheet discovery providers.
 * Two kinds:
 *  - metadata providers: find a song (title, artist, album, artwork, duration, release, links)
 *  - arrangement providers: find lyrics / chords / tabs for a chosen song
 * Every arrangement provider has the same shape, so new sources can be added
 * without touching the editor or the search screen:
 *   id, name, kind, searchArrangements(song), getArrangementMetadata(id),
 *   getArrangementContent(id), supportsDirectImport(), getSourceAttribution(),
 *   getImportPermissions()
 * Network calls go straight from the browser (no server, no keys). Results are
 * cached on the device for a week to avoid repeat calls.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SSProviders = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const TTL = 7 * 24 * 3600 * 1000;
  const mem = new Map();
  const store = (() => { try { return typeof localStorage !== 'undefined' ? localStorage : null } catch (e) { return null } })();
  let fetchImpl = (typeof fetch !== 'undefined') ? fetch.bind(globalThis) : null;
  let jsonpImpl = null;

  function cacheGet(k) {
    if (mem.has(k)) return mem.get(k);
    try { const v = store && JSON.parse(store.getItem('ss.cache.' + k) || 'null'); if (v && Date.now() - v.t < TTL) { mem.set(k, v.d); return v.d } } catch (e) {}
    return undefined;
  }
  function cacheSet(k, d) { mem.set(k, d); try { store && store.setItem('ss.cache.' + k, JSON.stringify({ t: Date.now(), d })) } catch (e) {} }
  async function getJSON(url, { cache = true } = {}) {
    if (cache) { const c = cacheGet(url); if (c !== undefined) return c }
    if (!fetchImpl) throw new Error('No network in this view');
    const r = await fetchImpl(url, { headers: { Accept: 'application/json' } });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    if (cache) cacheSet(url, d);
    return d;
  }
  /* JSONP for APIs that don't send CORS headers (iTunes Search) */
  function jsonp(url) {
    if (jsonpImpl) return jsonpImpl(url);
    const c = cacheGet(url); if (c !== undefined) return Promise.resolve(c);
    return new Promise((ok, no) => {
      const cb = 'ssjp' + Math.random().toString(36).slice(2);
      const s = document.createElement('script');
      const t = setTimeout(() => { cleanup(); no(new Error('Timed out')) }, 12000);
      function cleanup() { clearTimeout(t); delete window[cb]; s.remove() }
      window[cb] = d => { cleanup(); cacheSet(url, d); ok(d) };
      s.onerror = () => { cleanup(); no(new Error('Could not reach the service')) };
      s.src = url + (url.includes('?') ? '&' : '?') + 'callback=' + cb;
      document.head.append(s);
    });
  }
  const enc = encodeURIComponent;
  const fmtDur = ms => { if (!ms) return ''; const s = Math.round(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') };

  /* ---------- query understanding ---------- */
  function parseQuery(q) {
    q = String(q || '').trim();
    let m;
    if ((m = q.match(/open\.spotify\.com\/(?:intl-\w+\/)?track\/([A-Za-z0-9]+)/))) return { kind: 'url', platform: 'spotify', id: m[1], url: q };
    if ((m = q.match(/(?:youtube\.com\/watch\?[^#]*v=|youtu\.be\/|music\.youtube\.com\/watch\?[^#]*v=|youtube\.com\/shorts\/)([\w-]{6,})/))) return { kind: 'url', platform: 'youtube', id: m[1], url: q };
    if ((m = q.match(/music\.apple\.com\/.*[?&]i=(\d+)/)) || (m = q.match(/music\.apple\.com\/.*\/song\/[^/]+\/(\d+)/))) return { kind: 'url', platform: 'apple', id: m[1], url: q };
    if ((m = q.match(/musicbrainz\.org\/recording\/([0-9a-f-]{36})/))) return { kind: 'url', platform: 'musicbrainz', id: m[1], url: q };
    if (/^https?:\/\//i.test(q)) return { kind: 'url', platform: 'other', url: q };
    if ((m = q.match(/^(.+?)\s+(?:-|–|—|by)\s+(.+)$/i))) return { kind: 'text', q, title: m[1].trim(), artist: m[2].trim() };
    return { kind: 'text', q };
  }
  /* clean "Artist - Title (Official Video)" style names from video/oEmbed titles */
  function cleanTitle(t) {
    return String(t || '').replace(/\s*[\(\[](official|lyric|lyrics|audio|video|music video|visualizer|hd|4k|remaster(ed)?( \d{4})?|live)[^)\]]*[\)\]]/ig, '').replace(/\s+/g, ' ').trim();
  }

  /* ---------- metadata providers ---------- */
  const itunes = {
    id: 'itunes', name: 'Apple Music',
    normalize(r) {
      return {
        id: 'itunes:' + r.trackId, provider: 'itunes', title: r.trackName, artist: r.artistName, album: r.collectionName || '',
        artwork: (r.artworkUrl100 || '').replace('100x100bb', '300x300bb'), duration: fmtDur(r.trackTimeMillis), durationMs: r.trackTimeMillis || 0,
        released: (r.releaseDate || '').slice(0, 4), genre: r.primaryGenreName || '', isrc: '',
        links: [{ name: 'Apple Music', url: r.trackViewUrl }].filter(l => l.url), preview: r.previewUrl || ''
      };
    },
    async search(q) {
      const term = q.title && q.artist ? q.title + ' ' + q.artist : q.q;
      const d = await jsonp('https://itunes.apple.com/search?media=music&entity=song&limit=15&term=' + enc(term));
      return (d && d.results || []).filter(r => r.kind === 'song').map(itunes.normalize);
    },
    async lookup(id) {
      const d = await jsonp('https://itunes.apple.com/lookup?entity=song&id=' + enc(id));
      return (d && d.results || []).filter(r => r.kind === 'song').map(itunes.normalize);
    }
  };
  const musicbrainz = {
    id: 'musicbrainz', name: 'MusicBrainz',
    normalize(r) {
      const rel = (r.releases || [])[0] || {};
      return {
        id: 'mb:' + r.id, provider: 'musicbrainz', title: r.title, artist: (r['artist-credit'] || []).map(a => a.name + (a.joinphrase || '')).join('') || '',
        album: rel.title || '', artwork: rel.id ? 'https://coverartarchive.org/release/' + rel.id + '/front-250' : '',
        duration: fmtDur(r.length), durationMs: r.length || 0, released: (r['first-release-date'] || rel.date || '').slice(0, 4), genre: '',
        isrc: (r.isrcs || [])[0] || '', links: [{ name: 'MusicBrainz', url: 'https://musicbrainz.org/recording/' + r.id }], preview: ''
      };
    },
    async search(q) {
      const parts = [];
      if (q.title) parts.push('recording:"' + q.title.replace(/"/g, '') + '"');
      if (q.artist) parts.push('artist:"' + q.artist.replace(/"/g, '') + '"');
      const query = parts.length ? parts.join(' AND ') : q.q;
      const d = await getJSON('https://musicbrainz.org/ws/2/recording?fmt=json&limit=10&query=' + enc(query));
      return (d && d.recordings || []).map(musicbrainz.normalize);
    },
    async lookup(id) {
      const d = await getJSON('https://musicbrainz.org/ws/2/recording/' + enc(id) + '?fmt=json&inc=artist-credits+releases+isrcs');
      return d ? [musicbrainz.normalize(d)] : [];
    }
  };
  /* oEmbed turns a Spotify / YouTube link into a title without any key */
  async function oembedTitle(p) {
    const url = p.platform === 'spotify' ? 'https://open.spotify.com/oembed?url=' + enc(p.url)
      : p.platform === 'youtube' ? 'https://www.youtube.com/oembed?format=json&url=' + enc('https://www.youtube.com/watch?v=' + p.id) : null;
    if (!url) return null;
    const d = await getJSON(url);
    if (!d) return null;
    return { title: cleanTitle(d.title), artist: (d.author_name || '').replace(/\s*-\s*Topic$/, '').replace(/VEVO$/i, '') };
  }
  /* run every metadata provider, merge, de-duplicate; report which ones failed */
  async function searchSongs(query) {
    const p = typeof query === 'string' ? parseQuery(query) : query;
    const errors = [];
    let q = p, note = '';
    if (p.kind === 'url') {
      if (p.platform === 'apple') { try { const r = await itunes.lookup(p.id); if (r.length) return { results: r, errors, note: 'Found from the Apple Music link' } } catch (e) { errors.push({ provider: 'Apple Music', message: e.message }) } }
      if (p.platform === 'musicbrainz') { try { const r = await musicbrainz.lookup(p.id); if (r.length) return { results: r, errors, note: 'Found from the MusicBrainz link' } } catch (e) { errors.push({ provider: 'MusicBrainz', message: e.message }) } }
      if (p.platform === 'spotify' || p.platform === 'youtube') {
        try { const t = await oembedTitle(p); if (t && t.title) { q = { kind: 'text', q: (t.title + ' ' + t.artist).trim(), title: /\s-\s/.test(t.title) ? '' : t.title, artist: /\s-\s/.test(t.title) ? '' : t.artist }; if (/\s-\s/.test(t.title)) q.q = t.title; note = 'Read “' + t.title + '” from the ' + (p.platform === 'spotify' ? 'Spotify' : 'YouTube') + ' link' } }
        catch (e) { errors.push({ provider: p.platform === 'spotify' ? 'Spotify link' : 'YouTube link', message: e.message }) }
      }
      if (q.kind === 'url') return { results: [], errors, note: 'Could not read a song from that link. Type the title and artist instead.' };
    }
    const settled = await Promise.allSettled([itunes.search(q), musicbrainz.search(q)]);
    const names = ['Apple Music', 'MusicBrainz'];
    let all = [];
    settled.forEach((s, i) => { if (s.status === 'fulfilled') all = all.concat(s.value); else errors.push({ provider: names[i], message: s.reason && s.reason.message || 'failed' }) });
    const seen = new Map();
    for (const r of all) {
      const k = (r.title + '|' + r.artist).toLowerCase().replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/[^a-z0-9|]/g, '');
      const ex = seen.get(k);
      if (!ex) seen.set(k, { ...r, links: [...r.links] });
      else { ex.links.push(...r.links.filter(l => !ex.links.some(x => x.url === l.url))); if (!ex.artwork) ex.artwork = r.artwork; if (!ex.isrc) ex.isrc = r.isrc }
    }
    return { results: [...seen.values()].slice(0, 20), errors, note };
  }

  /* ---------- arrangement providers ---------- */
  const lrclib = {
    id: 'lrclib', name: 'LRCLIB', kind: 'lyrics',
    supportsDirectImport: () => true,
    getSourceAttribution: () => ({ name: 'LRCLIB', url: 'https://lrclib.net', text: 'Lyrics from LRCLIB, a free community lyrics database' }),
    getImportPermissions: () => ({ directImport: true, note: 'Open API that allows automated access. Lyrics stay copyrighted by their writers: for your own practice and performance prep.' }),
    normalize(r) {
      return {
        id: 'lrclib:' + r.id, provider: 'lrclib', source: 'LRCLIB', type: r.syncedLyrics ? 'Timed lyrics' : (r.instrumental ? 'Instrumental' : 'Lyrics'),
        title: r.trackName, artist: r.artistName, album: r.albumName || '', key: '', tuning: '', duration: r.duration ? fmtDur(r.duration * 1000) : '',
        url: 'https://lrclib.net/api/get/' + r.id, directImport: !r.instrumental, preview: String(r.plainLyrics || '').split('\n').slice(0, 4).join('\n'),
        _raw: r
      };
    },
    async searchArrangements(song) {
      const u = 'https://lrclib.net/api/search?track_name=' + enc(song.title) + (song.artist ? '&artist_name=' + enc(song.artist) : '');
      const d = await getJSON(u);
      return (d || []).slice(0, 8).map(lrclib.normalize);
    },
    async getArrangementMetadata(id) { const d = await getJSON('https://lrclib.net/api/get/' + enc(String(id).replace(/^lrclib:/, ''))); return d ? lrclib.normalize(d) : null },
    async getArrangementContent(id) {
      const d = await getJSON('https://lrclib.net/api/get/' + enc(String(id).replace(/^lrclib:/, '')));
      if (!d) throw new Error('Not found');
      return lrcToArrangement(d);
    }
  };
  /* sources that don't allow automated import: shown as search results with a link */
  function linkProvider(id, name, kind, urlFn, note) {
    return {
      id, name, kind,
      supportsDirectImport: () => false,
      getSourceAttribution: () => ({ name, url: urlFn({ title: '', artist: '' }).split('/').slice(0, 3).join('/') }),
      getImportPermissions: () => ({ directImport: false, note }),
      async searchArrangements(song) {
        return [{ id: id + ':' + song.title, provider: id, source: name, type: kind, title: song.title, artist: song.artist, url: urlFn(song), directImport: false, preview: '' }];
      },
      async getArrangementMetadata() { return null },
      async getArrangementContent() { throw new Error(name + ' does not allow automatic import. Open the page, copy what you need, and paste it in.') }
    };
  }
  const q2 = s => enc((s.title + ' ' + (s.artist || '')).trim());
  const links = [
    linkProvider('ug', 'Ultimate Guitar', 'Chords and tabs', s => 'https://www.ultimate-guitar.com/search.php?search_type=title&value=' + q2(s), 'Their terms forbid automated copying. Open, copy, paste.'),
    linkProvider('songsterr', 'Songsterr', 'Tabs', s => 'https://www.songsterr.com/?pattern=' + q2(s), 'Tab player site. Open and copy by hand.'),
    linkProvider('chordify', 'Chordify', 'Chord chart', s => 'https://chordify.net/search/' + q2(s), 'Auto-generated chords. View only.'),
    linkProvider('echords', 'E-Chords', 'Chords', s => 'https://www.e-chords.com/search-all/' + q2(s), 'Open, copy, paste.'),
    linkProvider('web', 'Web search', 'Chords, lyrics, ChordPro', s => 'https://duckduckgo.com/?q=' + q2(s) + '+chords+OR+chordpro', 'Look for public-domain or openly licensed sheets.')
  ];
  const arrangementProviders = [lrclib, ...links];

  async function searchArrangements(song, providers = arrangementProviders) {
    const settled = await Promise.allSettled(providers.map(p => p.searchArrangements(song)));
    const results = [], errors = [];
    settled.forEach((s, i) => { if (s.status === 'fulfilled') results.push(...s.value); else errors.push({ provider: providers[i].name, message: s.reason && s.reason.message || 'failed' }) });
    return { results, errors };
  }

  /* LRC timed lyrics -> body + per-line timing */
  function parseLRC(lrc) {
    const lines = [];
    for (const l of String(lrc || '').split(/\r?\n/)) {
      const tags = [...l.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
      if (!tags.length) continue;
      const text = l.replace(/\[\d+:\d+(?:\.\d+)?\]/g, '').trim();
      for (const t of tags) lines.push({ t: +t[1] * 60 + +t[2], text });
    }
    return lines.sort((a, b) => a.t - b.t);
  }
  function lrcToArrangement(d) {
    const timed = parseLRC(d.syncedLyrics);
    let body, sync = [];
    if (timed.length) {
      const out = [];
      for (let i = 0; i < timed.length; i++) {
        const gap = i ? timed[i].t - timed[i - 1].t : 0;
        if (!timed[i].text) { if (out.length && out[out.length - 1] !== '') out.push(''); continue }
        if (gap > 12 && out.length && out[out.length - 1] !== '') out.push('');
        out.push(timed[i].text); sync.push({ t: +timed[i].t.toFixed(2), text: timed[i].text });
      }
      body = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    } else body = String(d.plainLyrics || '').trim();
    return {
      title: d.trackName, artist: d.artistName, album: d.albumName || '', body, sync,
      source: { raw: d.syncedLyrics || d.plainLyrics || '', format: timed.length ? 'lrc' : 'plain', url: 'https://lrclib.net/api/get/' + d.id, provider: 'LRCLIB', importedAt: Date.now() },
      attribution: lrclib.getSourceAttribution()
    };
  }

  return {
    parseQuery, cleanTitle, searchSongs, searchArrangements, arrangementProviders, metadataProviders: [itunes, musicbrainz],
    parseLRC, lrcToArrangement, providers: { itunes, musicbrainz, lrclib },
    _setFetch(f) { fetchImpl = f }, _setJsonp(f) { jsonpImpl = f }, _clearCache() { mem.clear() }
  };
});
