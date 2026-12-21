/* StageSheet arrangement parser.
 * Turns pasted or imported text (chords above lyrics, inline [chords], ChordPro,
 * plain lyrics, tab blocks) into StageSheet's song body markup:
 *   [G]lyric      chord placed on the following character (semantic anchor, not spacing)
 *   # Chorus      section label
 *   {c: Repeat x2} note line
 *   {sot} ... {eot} tablature block, kept as fixed-width text
 *   {hook: Name}  hook staff placement
 * Works in the browser (window.SSParse) and in Node (module.exports) for tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SSParse = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const CH_RE = /^\(?[A-G](#|b|♯|♭)?(maj|min|m|M|dim|aug|sus|add|°|ø|\+|-)?\d*((sus|add|maj|no|b|#)\d+)*(\([^)]*\))?(\/[A-G](#|b|♯|♭)?)?\)?$/;
  const FILL = /^(\||\|\||\|:|:\||N\.?C\.?|x\d+|\(x\d+\)|%|-|\/|\.\.\.?)$/i;
  const SECTION = /^(intro|verse|chorus|pre-?chorus|post-?chorus|bridge|outro|hook|refrain|solo|interlude|tag|instrumental|break|coda|ending|turnaround|riff|breakdown|vamp)\b[^\[\]{}]{0,28}$/i;
  const TABLINE = /^\s*([eEBGDAa]|[eEBGDAa][#b]?)?\s*[|:]?[-–0-9hpbrsvx~\/\\|()^.*\s<>]{6,}\|?\s*$/;
  const REPEAT = /^\(?\s*(?:x\s*\d+|\d+\s*x|repeat\b.*|\(?repeat.*\)?)\s*\)?:?$/i;

  const isChord = t => CH_RE.test(String(t).trim());
  function isChordLine(l) {
    const t = l.trim().split(/\s+/).filter(Boolean);
    return t.length > 0 && t.some(isChord) && t.every(x => isChord(x) || FILL.test(x));
  }
  function isTabLine(l) { return TABLINE.test(l) && (l.match(/-/g) || []).length >= 6; }
  function sectionOf(s) {
    let m;
    const t = s.trim();
    if ((m = t.match(/^#\s*(.+)$/))) return m[1].trim();
    if ((m = t.match(/^\[([^\]]+)\]:?$/)) && !isChord(m[1])) return m[1].trim();
    if (SECTION.test(t)) return t.replace(/:$/, '').trim();
    return null;
  }
  function normalize(text) {
    return String(text || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[\u00a0\u2007\u202f]/g, ' ')
      .replace(/\t/g, '    ')
      .replace(/\[\/?(ch|tab)\]/gi, '')       // Ultimate Guitar copy tags
      .replace(/[\u2018\u2019]/g, "'");
  }
  /* put each chord of a chord line onto the lyric character below it */
  function mergeChords(chordLine, lyric) {
    const toks = [...chordLine.matchAll(/\S+/g)].map(m => ({ p: m.index, t: m[0] })).filter(x => !FILL.test(x.t));
    let ly = lyric.replace(/\s+$/, '');
    const maxp = toks.length ? toks[toks.length - 1].p : 0;
    if (ly.length < maxp) ly = ly.padEnd(maxp, ' ');
    for (let j = toks.length - 1; j >= 0; j--) ly = ly.slice(0, toks[j].p) + '[' + toks[j].t + ']' + ly.slice(toks[j].p);
    return ly.replace(/\s+$/, '');
  }
  function chordOnly(l) {
    return l.trim().split(/\s+/).map(t => isChord(t) ? '[' + t + ']' : t).join(' ');
  }
  function detectFormat(text) {
    const s = normalize(text);
    if (/^\s*\{\s*(title|t|soc|start_of_\w+|sov|eoc|c|comment|key|artist|subtitle|st)\b/im.test(s)) return 'chordpro';
    const lines = s.split('\n');
    let inline = 0, over = 0, tab = 0;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (/\[[A-G][^\]]*\]\S/.test(l) && [...l.matchAll(/\[([^\]]+)\]/g)].some(m => isChord(m[1]))) inline++;
      if (l.trim() && isChordLine(l)) over++;
      if (isTabLine(l)) tab++;
    }
    if (inline > over) return 'inline';
    if (over) return 'chords-over';
    if (tab) return 'tab';
    return 'plain';
  }

  function parse(text, opts = {}) {
    const raw = String(text || '');
    const format = detectFormat(raw);
    const L = normalize(raw).split('\n');
    const meta = { title: '', artist: '', key: '', capo: '', bpm: '', time: '', tuning: '' };
    const out = [];
    const warnings = [];
    let inTab = false, autoTab = false;

    // title from first non-empty line (when it isn't music or a directive)
    let i0 = 0;
    while (i0 < L.length && !L[i0].trim()) i0++;
    if (opts.detectTitle !== false && i0 < L.length) {
      const f = L[i0].trim();
      if (f.length < 90 && !isChordLine(f) && !sectionOf(f) && !/^\{/.test(f) && !/\[[^\]]+\]/.test(f) && !isTabLine(f) && !/^(capo|key|tuning|tempo|bpm|time)\b/i.test(f)) {
        const m = f.match(/^(.+?)\s+(?:-|–|—|by)\s+(.+)$/i);
        if (m) { meta.title = m[1].trim(); meta.artist = m[2].trim(); } else meta.title = f;
        i0++;
        if (i0 < L.length && /^\s*(by|artist:)\s+/i.test(L[i0])) { meta.artist = L[i0].replace(/^\s*(by|artist:)\s+/i, '').trim(); i0++; }
      }
    }
    const push = s => out.push(s);
    for (let i = i0; i < L.length; i++) {
      const line = L[i].replace(/\s+$/, '');
      const t = line.trim();
      let m;
      // ChordPro directives
      if ((m = t.match(/^\{\s*([a-z_]+)\s*(?::\s*(.*?))?\s*\}$/i))) {
        const d = m[1].toLowerCase(), v = (m[2] || '').trim();
        if (d === 'title' || d === 't') { meta.title = meta.title || v; continue; }
        if (d === 'subtitle' || d === 'st' || d === 'artist') { meta.artist = meta.artist || v; continue; }
        if (d === 'key') { meta.key = v; continue; }
        if (d === 'capo') { meta.capo = v; continue; }
        if (d === 'tempo') { meta.bpm = v; continue; }
        if (d === 'time') { meta.time = v; continue; }
        if (/^(c|comment|ci|comment_italic|cb|comment_box|highlight)$/.test(d)) { push('{c: ' + v + '}'); continue; }
        if (/^(sot|start_of_tab)$/.test(d)) { if (v) push('# ' + v); push('{sot}'); inTab = true; continue; }
        if (/^(eot|end_of_tab)$/.test(d)) { push('{eot}'); inTab = false; continue; }
        if ((m = d.match(/^(?:start_of_|so)(chorus|verse|bridge|c|v|b|grid|g)$/))) {
          const name = v || ({ c: 'Chorus', v: 'Verse', b: 'Bridge', g: 'Grid', grid: 'Grid' }[m[1]] || m[1][0].toUpperCase() + m[1].slice(1));
          push('# ' + name); continue;
        }
        if (/^(end_of_|eo)/.test(d)) continue;
        if (d === 'hook') { push(t); continue; }
        if (d === 'chorus') { push('{c: Chorus' + (v ? ' ' + v : '') + '}'); continue; }
        warnings.push('Skipped unknown directive {' + d + '}');
        continue;
      }
      if (inTab) { push(line); continue; }
      // plain metadata lines
      if ((m = t.match(/^capo\s*[:\-]?\s*(\d+)/i))) { meta.capo = m[1]; continue; }
      if (/^capo\s*:?\s*(no capo|none|0)\s*$/i.test(t)) continue;
      if ((m = t.match(/^key\s*[:\-]\s*([A-G][#b]?m?)\b/i))) { meta.key = m[1]; continue; }
      if ((m = t.match(/^(?:tempo|bpm)\s*[:\-]?\s*(\d{2,3})/i))) { meta.bpm = m[1]; continue; }
      if ((m = t.match(/^time(?: signature)?\s*[:\-]\s*(\d+\/\d+)/i))) { meta.time = m[1]; continue; }
      if ((m = t.match(/^tuning\s*:\s*(.+)$/i))) { meta.tuning = m[1].trim(); continue; }
      if (/^(difficulty|author|strumming)\s*:/i.test(t)) continue;
      // tablature without directives
      if (isTabLine(line)) {
        if (!autoTab) { push('{sot}'); autoTab = true; }
        push(line);
        if (!(L[i + 1] !== undefined && isTabLine(L[i + 1]))) { push('{eot}'); autoTab = false; }
        continue;
      }
      if (!t) { push(''); continue; }
      const sec = sectionOf(line);
      if (sec) { push('# ' + sec); continue; }
      if (REPEAT.test(t)) { push('{c: ' + t.replace(/^\(|\)$/g, '') + '}'); continue; }
      // a chord line above a lyric line
      if (isChordLine(line) && !/\[[^\]]+\]/.test(line)) {
        const nx = L[i + 1] !== undefined ? L[i + 1].replace(/\s+$/, '') : '';
        if (nx.trim() && !isChordLine(nx) && !sectionOf(nx) && !/\[[^\]]+\]/.test(nx) && !isTabLine(nx) && !/^\{/.test(nx.trim())) {
          push(mergeChords(line, nx)); i++;
        } else push(chordOnly(line));
        continue;
      }
      // lyric line with a trailing repeat note, e.g. "Hey hey (x2)"
      if ((m = line.match(/^(.*\S)\s+\(?(x\s*\d+|\d+\s*x)\)?$/i)) && !isChord(m[2])) { push(m[1]); push('{c: ' + m[2].replace(/\s+/g, '') + '}'); continue; }
      push(line);
    }
    if (inTab || autoTab) { push('{eot}'); warnings.push('Closed an unfinished tab block'); }
    // tidy: no more than one blank line in a row, none at the ends
    const body = out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
    if (!body.trim()) warnings.push('No lyrics or chords found');
    return {
      title: meta.title || opts.fallbackTitle || 'Untitled',
      artist: meta.artist, key: meta.key, capo: meta.capo, bpm: meta.bpm, time: meta.time, tuning: meta.tuning,
      body, format, warnings,
      source: { raw, format, filename: opts.filename || '', url: opts.url || '', importedAt: opts.now || Date.now() }
    };
  }

  /* re-run the chords-above-lyrics conversion on an existing body (editor button) */
  function convertBody(body) {
    return parse(body, { detectTitle: false }).body;
  }

  /* rebuild text lines from PDF.js text items (x/y positions) so chord columns survive */
  function linesFromPdfItems(items) {
    const rows = [];
    for (const it of items) {
      if (!it.str) continue;
      const y = Math.round(it.transform[5]), x = it.transform[4];
      let r = rows.find(r => Math.abs(r.y - y) < 3);
      if (!r) rows.push(r = { y, parts: [] });
      r.parts.push({ x, s: it.str, w: it.width || 0 });
    }
    rows.sort((a, b) => b.y - a.y);
    // character width: median width per char across items
    const cw = (() => { const ws = items.filter(i => i.str && i.width).map(i => i.width / i.str.length).sort((a, b) => a - b); return ws[Math.floor(ws.length / 2)] || 5; })();
    const xs = rows.flatMap(r => r.parts.map(p => p.x)); const minX = xs.length ? Math.min(...xs) : 0;
    const lines = [];
    let lastY = null;
    for (const r of rows) {
      if (lastY !== null && lastY - r.y > 22) lines.push('');
      lastY = r.y;
      r.parts.sort((a, b) => a.x - b.x);
      let line = '';
      for (const p of r.parts) {
        const col = Math.max(0, Math.round((p.x - minX) / cw));
        if (col > line.length) line = line.padEnd(col, ' ');
        else if (line && !/\s$/.test(line) && !/^\s/.test(p.s)) line += ' ';
        line += p.s;
      }
      lines.push(line.replace(/\s+$/, ''));
    }
    return lines.join('\n');
  }

  return { parse, detectFormat, convertBody, isChord, isChordLine, isTabLine, sectionOf, mergeChords, linesFromPdfItems, normalize };
});
