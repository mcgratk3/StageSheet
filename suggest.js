/* StageSheet live song suggestions (SSSuggest): possible songs on every keystroke.
 *
 * Instant, on the device: the user's own songs, then the open chord chart list once loaded.
 * A moment later: one music catalogue (Deezer, or Apple Music when Deezer is off or not answering).
 * Apple allows about 20 searches a minute, so it waits longer between keystrokes.
 *
 *   const s = SSSuggest.create({ library: () => [songs], onUpdate: list => draw(list) });
 *   s.type('let it b');  s.stop();
 * Each suggestion: { kind: 'mine' | 'found' | 'chart', title, artist, song }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./metadata.js'), require('./sources.js'), require('./chordcharts.js'));
  else root.SSSuggest = factory(root.SSMetadata, root.SSSources, root.SSCharts);
})(typeof self !== 'undefined' ? self : this, function (Meta, Sources, Charts) {
  'use strict';
  const flat = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const tokens = s => flat(s).split(' ').filter(Boolean);

  /* 0 = no match. Every typed word must start a word in the title or artist */
  function score(q, title, artist) {
    const want = tokens(q); if (!want.length) return 0;
    const t = flat(title), a = flat(artist), T = ' ' + t, A = ' ' + a;
    let inTitle = 0;
    for (const w of want) { if (T.includes(' ' + w)) inTitle++; else if (!A.includes(' ' + w)) return 0 }
    const s = want.join(' ');
    return 1 + inTitle / want.length * 2 + (t === s ? 4 : t.startsWith(s) ? 3 : a.startsWith(s) ? 1.5 : 0) - Math.min(1, t.length / 60);
  }
  const best = (q, list, n) => list.map(x => ({ x, s: score(q, x.title, x.artist) })).filter(y => y.s).sort((p, r) => r.s - p.s).slice(0, n).map(y => y.x);
  /* same song even when an artist is written "Cohen Leonard" */
  const same = x => flat(String(x.title).replace(/\s*[([].*?[)\]]/g, '')) + '|' + tokens(String(x.artist).replace(/\s*\(.*?\)/g, '')).sort().join(' ');

  function create({ library = () => [], onUpdate = () => {}, max = 8, wait = 180, slowWait = 500, online = () => true } = {}) {
    let seq = 0, timer = null, charts = null, last = [];   // last: catalogue results still worth showing while the next ones load
    function chartList() {
      if (charts) return charts;
      const list = Sources.isReady('choco') ? Charts.list() : null; if (!list) return [];
      const seen = new Set(); charts = [];
      for (const s of list) { const o = { title: s[0], artist: s[1] }, k = same(o); if (!seen.has(k)) { seen.add(k); charts.push(o) } }
      return charts;
    }
    function build(q, found) {
      const out = [], seen = new Set(), add = (kind, x, song) => { const k = kind === 'mine' ? 'mine' + x.id : same(x); if (seen.has(k) || out.length >= max) return; seen.add(k); out.push({ kind, title: x.title, artist: x.artist || '', song: song || x }) };
      best(q, library(), 2).forEach(x => add('mine', x));
      found.forEach(x => add('found', x));
      if (out.length < max) best(q, chartList(), max).forEach(x => add('chart', x));
      return out;
    }
    async function ask(q) {
      const errors = [];
      for (const id of ['deezer', 'itunes']) {
        if (!Sources.isReady(id)) continue;
        if (id === 'itunes') await new Promise(r => setTimeout(r, slowWait - wait));
        if (q.my !== seq) return null;
        try { return await Meta.providers[id].search({ kind: 'text', q: q.text }, { persist: false }) } catch (e) { errors.push(e) }
      }
      return [];
    }
    function type(text) {
      const my = ++seq, q = String(text || '').trim(); clearTimeout(timer);
      if (q.length < 2 || /^(https?:|spotify:)/i.test(q)) { last = []; onUpdate([], q); return }
      const words = q.replace(/\s+[-–—]\s+/g, ' ');
      onUpdate(build(words, last.filter(x => score(words, x.title, x.artist))), q);
      if (!online()) return;
      timer = setTimeout(async () => {
        const r = await ask({ my, text: words }); if (my !== seq || !r) return;
        last = Meta.merge(r); onUpdate(build(words, last), q);
      }, wait);
    }
    return { type, stop() { seq++; clearTimeout(timer) } };
  }
  /* titles equal, and most of one artist credit found in the other */
  function sameSong(x, y) {
    if (same(x).split('|')[0] !== same(y).split('|')[0]) return false;
    const a = tokens(x.artist), b = tokens(y.artist), hit = a.filter(w => b.includes(w)).length;
    return hit > 0 && hit >= Math.min(a.length, b.length) / 2;
  }
  return { create, score, sameSong };
});
