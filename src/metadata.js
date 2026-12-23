/* StageSheet song lookup (SSMetadata): find which song the user means.
 * Answers title, artist, album, artwork, duration, release year, ISRC,
 * links, a 30-second preview when the catalogue offers one, and tempo when known.
 * It never returns lyrics or chords: that is discovery.js and retrieval.js.
 *
 * Providers (each can be switched off in Settings > Sources):
 *   itunes       Apple Music catalogue, no key (JSONP)
 *   deezer       Deezer catalogue, no key (JSONP), has previews and often BPM
 *   musicbrainz  open music database, no key (CORS), ISRCs
 *   youtube      YouTube Data API, needs the user's own browser key
 *   spotify      Spotify Web API, needs the user's own app client ID and a sign-in (PKCE, no secret)
 * Links (Spotify, YouTube, Apple Music, Deezer, MusicBrainz) are resolved first.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./net.js'), require('./sources.js'));
  else root.SSMetadata = factory(root.SSNet, root.SSSources);
})(typeof self !== 'undefined' ? self : this, function (Net, Sources) {
  'use strict';
  const enc = encodeURIComponent, fmtDur = Net.fmtDur;
  const store = (() => { try { return typeof localStorage !== 'undefined' ? localStorage : null } catch (e) { return null } })();
  const sess = (() => { try { return typeof sessionStorage !== 'undefined' ? sessionStorage : null } catch (e) { return null } })();

  /* ---------- query understanding ---------- */
  function parseQuery(q) {
    q = String(q || '').trim();
    let m;
    if ((m = q.match(/open\.spotify\.com\/(?:intl-\w+\/)?track\/([A-Za-z0-9]+)/)) || (m = q.match(/^spotify:track:([A-Za-z0-9]+)$/))) return { kind: 'url', platform: 'spotify', id: m[1], url: q.startsWith('spotify:') ? 'https://open.spotify.com/track/' + m[1] : q };
    if ((m = q.match(/(?:youtube\.com\/watch\?[^#]*v=|youtu\.be\/|music\.youtube\.com\/watch\?[^#]*v=|youtube\.com\/shorts\/)([\w-]{6,})/))) return { kind: 'url', platform: 'youtube', id: m[1], url: q };
    if ((m = q.match(/music\.apple\.com\/.*[?&]i=(\d+)/)) || (m = q.match(/music\.apple\.com\/.*\/song\/[^/]+\/(\d+)/))) return { kind: 'url', platform: 'apple', id: m[1], url: q };
    if ((m = q.match(/deezer\.com\/(?:\w{2}\/)?track\/(\d+)/))) return { kind: 'url', platform: 'deezer', id: m[1], url: q };
    if ((m = q.match(/musicbrainz\.org\/recording\/([0-9a-f-]{36})/))) return { kind: 'url', platform: 'musicbrainz', id: m[1], url: q };
    if (/^https?:\/\//i.test(q)) return { kind: 'url', platform: 'other', url: q };
    if ((m = q.match(/^(.+?)\s+(?:-|–|—|by)\s+(.+)$/i))) return { kind: 'text', q, title: m[1].trim(), artist: m[2].trim() };
    return { kind: 'text', q };
  }
  function cleanTitle(t) {
    return String(t || '').replace(/\s*[\(\[](official|lyric|lyrics|audio|video|music video|visualizer|hd|4k|remaster(ed)?( \d{4})?|live)[^)\]]*[\)\]]/ig, '').replace(/\s+/g, ' ').trim();
  }
  const term = q => (q.title && q.artist ? q.title + ' ' + q.artist : q.q || [q.title, q.artist].filter(Boolean).join(' '));
  const song = o => ({ album: '', artwork: '', duration: '', durationMs: 0, released: '', genre: '', isrc: '', bpm: 0, preview: '', links: [], ...o });

  /* ---------- Apple Music (iTunes Search) ---------- */
  const itunes = Sources.register({
    id: 'itunes', name: 'Apple Music', kind: 'metadata', defaultOn: true,
    about: 'Song catalogue with artwork and 30-second previews. No account needed.',
    normalize(r) {
      return song({
        id: 'itunes:' + r.trackId, provider: 'itunes', title: r.trackName, artist: r.artistName, album: r.collectionName || '',
        artwork: (r.artworkUrl100 || '').replace('100x100bb', '300x300bb'), duration: fmtDur(r.trackTimeMillis), durationMs: r.trackTimeMillis || 0,
        released: (r.releaseDate || '').slice(0, 4), genre: r.primaryGenreName || '',
        links: [{ name: 'Apple Music', url: r.trackViewUrl }].filter(l => l.url), preview: r.previewUrl || ''
      });
    },
    async search(q, opts) {
      const d = await Net.jsonp('https://itunes.apple.com/search?media=music&entity=song&limit=15&term=' + enc(term(q)), opts);
      return (d && d.results || []).filter(r => r.kind === 'song').map(itunes.normalize);
    },
    async lookup(id) {
      const d = await Net.jsonp('https://itunes.apple.com/lookup?entity=song&id=' + enc(id));
      return (d && d.results || []).filter(r => r.kind === 'song').map(itunes.normalize);
    }
  });

  /* ---------- Deezer ---------- */
  const deezer = Sources.register({
    id: 'deezer', name: 'Deezer', kind: 'metadata', defaultOn: true,
    about: 'Song catalogue with previews, and tempo for many tracks. No account needed.',
    normalize(r) {
      return song({
        id: 'deezer:' + r.id, provider: 'deezer', title: r.title, artist: (r.artist || {}).name || '', album: (r.album || {}).title || '',
        artwork: (r.album || {}).cover_medium || '', duration: fmtDur((r.duration || 0) * 1000), durationMs: (r.duration || 0) * 1000,
        released: (r.release_date || '').slice(0, 4), isrc: r.isrc || '', bpm: r.bpm > 0 ? Math.round(r.bpm) : 0,
        links: [{ name: 'Deezer', url: r.link }].filter(l => l.url), preview: r.preview || ''
      });
    },
    async search(q, opts) {
      const qs = q.title && q.artist ? 'track:"' + q.title.replace(/"/g, '') + '" artist:"' + q.artist.replace(/"/g, '') + '"' : term(q);
      const d = await Net.jsonp('https://api.deezer.com/search?output=jsonp&limit=12&q=' + enc(qs), opts);
      if (d && d.error) throw new Error(d.error.message || 'Deezer error');
      return (d && d.data || []).map(deezer.normalize);
    },
    async lookup(id) {
      const d = await Net.jsonp('https://api.deezer.com/track/' + String(id).replace(/[^\w:]/g, '') + '?output=jsonp');
      if (!d || d.error) return [];
      return [deezer.normalize(d)];
    }
  });

  /* ---------- MusicBrainz ---------- */
  const musicbrainz = Sources.register({
    id: 'musicbrainz', name: 'MusicBrainz', kind: 'metadata', defaultOn: true,
    about: 'Open music database: release years, ISRC codes, alternate versions.',
    normalize(r) {
      const rel = (r.releases || [])[0] || {};
      return song({
        id: 'mb:' + r.id, provider: 'musicbrainz', title: r.title, artist: (r['artist-credit'] || []).map(a => a.name + (a.joinphrase || '')).join('') || '',
        album: rel.title || '', artwork: rel.id ? 'https://coverartarchive.org/release/' + rel.id + '/front-250' : '',
        duration: fmtDur(r.length), durationMs: r.length || 0, released: (r['first-release-date'] || rel.date || '').slice(0, 4),
        isrc: (r.isrcs || [])[0] || '', links: [{ name: 'MusicBrainz', url: 'https://musicbrainz.org/recording/' + r.id }]
      });
    },
    async search(q) {
      const parts = [];
      if (q.title) parts.push('recording:"' + q.title.replace(/"/g, '') + '"');
      if (q.artist) parts.push('artist:"' + q.artist.replace(/"/g, '') + '"');
      const query = parts.length ? parts.join(' AND ') : q.q;
      const d = await Net.getJSON('https://musicbrainz.org/ws/2/recording?fmt=json&limit=10&query=' + enc(query));
      return (d && d.recordings || []).map(musicbrainz.normalize);
    },
    async lookup(id) {
      const d = await Net.getJSON('https://musicbrainz.org/ws/2/recording/' + enc(id) + '?fmt=json&inc=artist-credits+releases+isrcs');
      return d ? [musicbrainz.normalize(d)] : [];
    }
  });

  /* ---------- YouTube (user's own API key) ---------- */
  const youtube = Sources.register({
    id: 'youtube', name: 'YouTube', kind: 'metadata', defaultOn: true,
    about: 'Finds live versions, covers and lesson videos. Needs your own free YouTube Data API key.',
    needs: [{ key: 'apiKey', label: 'API key', secret: true, help: 'Google Cloud console → enable "YouTube Data API v3" → Credentials → API key. Restrict it to the website mcgratk3.github.io.' }],
    normalize(id, sn, dur) {
      const t = cleanTitle(sn.title || ''), m = t.match(/^(.+?)\s+[-–—]\s+(.+)$/);
      const ch = (sn.channelTitle || '').replace(/\s*-\s*Topic$/, '').replace(/VEVO$/i, '');
      return song({
        id: 'yt:' + id, provider: 'youtube', title: m ? m[2] : t, artist: m ? m[1] : ch,
        artwork: ((sn.thumbnails || {}).medium || {}).url || '', released: (sn.publishedAt || '').slice(0, 4),
        duration: dur || '', links: [{ name: 'YouTube', url: 'https://www.youtube.com/watch?v=' + id }]
      });
    },
    async search(q) {
      const k = Sources.keysOf('youtube').apiKey;
      const d = await Net.getJSON('https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10&maxResults=8&q=' + enc(term(q)) + '&key=' + enc(k));
      return (d && d.items || []).filter(i => i.id && i.id.videoId).map(i => youtube.normalize(i.id.videoId, i.snippet || {}));
    },
    async lookup(id) {
      const k = Sources.keysOf('youtube').apiKey;
      const d = await Net.getJSON('https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&id=' + enc(id) + '&key=' + enc(k));
      const v = d && d.items && d.items[0]; if (!v) return [];
      const m = ((v.contentDetails || {}).duration || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
      const ms = m ? ((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 1000 : 0;
      const s = youtube.normalize(id, v.snippet || {}, fmtDur(ms)); s.durationMs = ms; return [s];
    }
  });

  /* ---------- Spotify (user's own app, PKCE sign-in, no secret) ---------- */
  const SP_TOKEN = 'ss.spotify.token', SP_PKCE = 'ss.spotify.pkce';
  const spToken = () => { try { return JSON.parse((store && store.getItem(SP_TOKEN)) || 'null') } catch (e) { return null } };
  const spSave = t => { try { t ? store.setItem(SP_TOKEN, JSON.stringify(t)) : store.removeItem(SP_TOKEN) } catch (e) {} };
  const redirectUri = () => (typeof location !== 'undefined' ? location.origin + location.pathname : '');
  const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  async function spAccess() {
    const t = spToken(); if (!t) throw new Error('Sign in to Spotify in Settings > Sources');
    if (Date.now() < t.exp - 60000) return t.access;
    const cid = Sources.keysOf('spotify').clientId;
    const d = await Net.postForm('https://accounts.spotify.com/api/token', { grant_type: 'refresh_token', refresh_token: t.refresh, client_id: cid });
    const n = { access: d.access_token, refresh: d.refresh_token || t.refresh, exp: Date.now() + d.expires_in * 1000 }; spSave(n); return n.access;
  }
  async function spGet(path) {
    const a = await spAccess();
    const d = await Net.getJSON('https://api.spotify.com/v1/' + path, { headers: { Authorization: 'Bearer ' + a }, ttl: 24 * 3600 * 1000 });
    return d;
  }
  const spotify = Sources.register({
    id: 'spotify', name: 'Spotify', kind: 'metadata', defaultOn: true,
    about: 'Search the Spotify catalogue. Needs your own Spotify developer app (free; Spotify requires Premium for developer apps) and a sign-in.',
    needs: [{ key: 'clientId', label: 'Client ID', help: 'developer.spotify.com → Dashboard → Create app → Web API. Add the redirect URI https://mcgratk3.github.io/StageSheet/ and paste the Client ID here. No secret is needed.' }],
    ready: () => !!spToken(),
    signIn: {
      label: 'Sign in to Spotify',
      signedIn: () => !!spToken(),
      signOut: () => spSave(null),
      async start() {
        const cid = Sources.keysOf('spotify').clientId; if (!cid) throw new Error('Add your Client ID first');
        const v = b64url(crypto.getRandomValues(new Uint8Array(48)));
        const ch = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
        const state = b64url(crypto.getRandomValues(new Uint8Array(12)));
        sess && sess.setItem(SP_PKCE, JSON.stringify({ v, state }));
        location.assign('https://accounts.spotify.com/authorize?response_type=code&client_id=' + enc(cid) + '&redirect_uri=' + enc(redirectUri()) + '&code_challenge_method=S256&code_challenge=' + ch + '&state=' + state);
      }
    },
    /* call once on load: finishes the sign-in when Spotify sends the user back */
    async handleRedirect() {
      if (typeof location === 'undefined') return false;
      const u = new URL(location.href), code = u.searchParams.get('code'), state = u.searchParams.get('state'), err = u.searchParams.get('error');
      if (!code && !err) return false;
      let p = null; try { p = JSON.parse((sess && sess.getItem(SP_PKCE)) || 'null') } catch (e) {}
      ['code', 'state', 'error'].forEach(k => u.searchParams.delete(k)); history.replaceState(null, '', u.pathname + (u.search || '') + u.hash);
      if (err) throw new Error('Spotify sign-in was cancelled');
      if (!p || p.state !== state) return false;
      sess.removeItem(SP_PKCE);
      const d = await Net.postForm('https://accounts.spotify.com/api/token', { grant_type: 'authorization_code', code, redirect_uri: redirectUri(), client_id: Sources.keysOf('spotify').clientId, code_verifier: p.v });
      spSave({ access: d.access_token, refresh: d.refresh_token, exp: Date.now() + d.expires_in * 1000 });
      return true;
    },
    normalize(r) {
      const al = r.album || {};
      return song({
        id: 'spotify:' + r.id, provider: 'spotify', title: r.name, artist: (r.artists || []).map(a => a.name).join(', '), album: al.name || '',
        artwork: ((al.images || [])[1] || (al.images || [])[0] || {}).url || '', duration: fmtDur(r.duration_ms), durationMs: r.duration_ms || 0,
        released: (al.release_date || '').slice(0, 4), isrc: (r.external_ids || {}).isrc || '',
        links: [{ name: 'Spotify', url: (r.external_urls || {}).spotify }].filter(l => l.url), preview: r.preview_url || ''
      });
    },
    async search(q) {
      const qs = q.title && q.artist ? 'track:' + q.title + ' artist:' + q.artist : term(q);
      const d = await spGet('search?type=track&limit=10&q=' + enc(qs));   // Spotify capped limit at 10 in 2026
      return (d && d.tracks && d.tracks.items || []).map(spotify.normalize);
    },
    async lookup(id) { const d = await spGet('tracks/' + enc(id)); return d ? [spotify.normalize(d)] : [] }
  });

  /* oEmbed: read a title from a Spotify / YouTube link with no key */
  async function oembedTitle(p) {
    const url = p.platform === 'spotify' ? 'https://open.spotify.com/oembed?url=' + enc(p.url)
      : p.platform === 'youtube' ? 'https://www.youtube.com/oembed?format=json&url=' + enc('https://www.youtube.com/watch?v=' + p.id) : null;
    if (!url) return null;
    const d = await Net.getJSON(url);
    if (!d) return null;
    return { title: cleanTitle(d.title), artist: (d.author_name || '').replace(/\s*-\s*Topic$/, '').replace(/VEVO$/i, '') };
  }

  const dedupeKey = r => (r.title + '|' + r.artist).toLowerCase().replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/[^a-z0-9|]/g, '');
  function merge(all) {
    const seen = new Map();
    for (const r of all) {
      const k = dedupeKey(r), ex = seen.get(k);
      if (!ex) { seen.set(k, { ...r, links: [...r.links], providers: [r.provider], ids: { [r.provider]: r.id } }); continue }
      if (!ex.ids[r.provider]) ex.ids[r.provider] = r.id;
      ex.links.push(...r.links.filter(l => !ex.links.some(x => x.url === l.url)));
      if (!ex.providers.includes(r.provider)) ex.providers.push(r.provider);
      for (const f of ['artwork', 'isrc', 'preview', 'album', 'released', 'genre', 'duration']) if (!ex[f] && r[f]) ex[f] = r[f];
      if (!ex.bpm && r.bpm) ex.bpm = r.bpm;
      if (!ex.durationMs && r.durationMs) ex.durationMs = r.durationMs;
    }
    return [...seen.values()];
  }
  const label = id => (Sources.get(id) || {}).name || id;

  async function resolveLink(p, errors) {
    const direct = { apple: 'itunes', deezer: 'deezer', musicbrainz: 'musicbrainz', spotify: 'spotify', youtube: 'youtube' }[p.platform];
    const prov = direct && Sources.get(direct);
    if (prov && Sources.isReady(prov) && p.id) {
      try { const r = await prov.lookup(p.id); if (r.length) return { results: r, note: 'Found from the ' + prov.name + ' link' } }
      catch (e) { errors.push({ provider: prov.name, message: e.message, code: e.code }) }
    }
    if (p.platform === 'spotify' || p.platform === 'youtube') {
      try {
        const t = await oembedTitle(p);
        if (t && t.title) {
          const dash = /\s[-–—]\s/.test(t.title);
          return { query: { kind: 'text', q: dash ? t.title : (t.title + ' ' + t.artist).trim(), title: dash ? '' : t.title, artist: dash ? '' : t.artist }, note: 'Read “' + t.title + '” from the ' + (p.platform === 'spotify' ? 'Spotify' : 'YouTube') + ' link' };
        }
      } catch (e) { errors.push({ provider: p.platform === 'spotify' ? 'Spotify link' : 'YouTube link', message: e.message, code: e.code }) }
    }
    return { note: p.platform === 'other' ? 'That looks like a web page, not a song link. To bring in a chord sheet from a page you may use, try Import from a link.' : 'Could not read a song from that link. Type the title and artist instead.' };
  }

  /* search every enabled, ready provider; merge and de-duplicate; report failures */
  async function searchSongs(query, { providers } = {}) {
    let q = typeof query === 'string' ? parseQuery(query) : query;
    const errors = []; let note = '';
    if (q.kind === 'url') {
      const r = await resolveLink(q, errors);
      if (r.results) return { results: r.results, errors, note: r.note };
      note = r.note || '';
      if (!r.query) return { results: [], errors, note };
      q = r.query;
    }
    const list = providers || Sources.list('metadata');
    if (!list.length) return { results: [], errors, note: 'All song sources are switched off. Turn one on in Settings > Sources.' };
    const out = await Net.settleAll(list.map(p => ({ name: p.name, run: () => p.search(q) })));
    errors.push(...out.errors);
    return { results: merge(out.results).slice(0, 24), errors, note, searched: list.map(p => p.name) };
  }

  /* fill in tempo / preview / ISRC from other catalogues for a chosen song */
  async function enrich(s) {
    const out = { ...s };
    if (Sources.isReady('deezer') && (!out.bpm || !out.preview)) {
      try {
        let d = null;
        const dz = (out.ids && out.ids.deezer) || (out.provider === 'deezer' ? out.id : '');
        if (dz) d = (await deezer.lookup(String(dz).replace(/^deezer:/, '')))[0];
        else if (out.isrc) d = (await deezer.lookup('isrc:' + out.isrc))[0];
        if (d) { if (!out.bpm && d.bpm) out.bpm = d.bpm; if (!out.preview && d.preview) out.preview = d.preview; if (!out.isrc && d.isrc) out.isrc = d.isrc }
      } catch (e) {}
    }
    if (!out.preview && Sources.isReady('itunes')) {
      try { const r = await itunes.search({ title: out.title, artist: out.artist }); const m = r.find(x => dedupeKey(x) === dedupeKey(out)); if (m && m.preview) out.preview = m.preview } catch (e) {}
    }
    return out;
  }

  return { parseQuery, cleanTitle, searchSongs, enrich, merge, providers: { itunes, deezer, musicbrainz, youtube, spotify }, label };
});
