/* StageSheet document normalization (SSNormalize).
 * One place that turns any content into a StageSheet song document, whatever
 * it came from: an API (LRC timed lyrics), a link, a file, a paste.
 * The original text is always kept in source.raw so it can be re-parsed.
 *
 *   toDocument({ raw, format, meta, url, provider, filename, attribution })
 *     format: 'auto' | 'lrc' | 'plain' | 'chordpro' | 'chords-over-lyrics' | 'inline' | 'html'
 *   → { title, artist, album, key, capo, bpm, time, tuning, body, sync[], source{}, warnings[], attribution }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./parser.js'));
  else root.SSNormalize = factory(root.SSParse);
})(typeof self !== 'undefined' ? self : this, function (Parse) {
  'use strict';

  /* ---------- LRC (timed lyrics) ---------- */
  function parseLRC(lrc) {
    const lines = [];
    for (const l of String(lrc || '').split(/\r?\n/)) {
      const tags = [...l.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
      if (!tags.length) continue;
      const text = l.replace(/\[\d+:\d+(?:\.\d+)?\]/g, '').replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim();
      for (const t of tags) lines.push({ t: +t[1] * 60 + +t[2], text });
    }
    return lines.sort((a, b) => a.t - b.t);
  }
  const isLRC = raw => parseLRC(raw).length >= 2 && /^\s*\[\d+:\d+/m.test(raw);
  function lrcMeta(raw) {
    const m = {}, get = k => { const x = String(raw).match(new RegExp('^\\[' + k + ':([^\\]]*)\\]', 'mi')); return x ? x[1].trim() : '' };
    m.title = get('ti'); m.artist = get('ar'); m.album = get('al'); return m;
  }
  /* timed lines → body with blank lines at long gaps (likely section breaks) */
  function lrcToBody(timed) {
    const out = [], sync = [];
    for (let i = 0; i < timed.length; i++) {
      const gap = i ? timed[i].t - timed[i - 1].t : 0;
      if (!timed[i].text) { if (out.length && out[out.length - 1] !== '') out.push(''); continue }
      if (gap > 12 && out.length && out[out.length - 1] !== '') out.push('');
      out.push(timed[i].text); sync.push({ t: +timed[i].t.toFixed(2), text: timed[i].text });
    }
    return { body: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), sync };
  }

  /* ---------- HTML pages ---------- */
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
  const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e.toLowerCase()] ?? m));
  /* chord sheets on web pages are almost always in <pre>; use the biggest one,
   * otherwise the page text with line breaks kept */
  function htmlToText(html) {
    html = String(html || '');
    const pres = [...html.matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi)].map(m => m[1]);
    const strip = s => decode(s.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''));
    if (pres.length) return strip(pres.sort((a, b) => b.length - a.length)[0]);
    const body = (html.match(/<body\b[^>]*>([\s\S]*)<\/body>/i) || [, html])[1]
      .replace(/<(script|style|nav|header|footer|aside|noscript)\b[\s\S]*?<\/\1>/gi, '')
      .replace(/<\/(p|div|li|h\d|tr|section|article)>/gi, '\n');
    return strip(body).split('\n').map(l => l.replace(/\s+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  const titleFromHtml = html => { const m = String(html).match(/<title[^>]*>([^<]*)<\/title>/i); return m ? decode(m[1]).trim() : '' };

  function detect(raw, format, type) {
    if (format && format !== 'auto') return format;
    if (/html/.test(type || '') || /^\s*<(!doctype|html)/i.test(raw)) return 'html';
    if (isLRC(raw)) return 'lrc';
    return 'auto';
  }

  function toDocument(c) {
    c = c || {};
    const raw = String(c.raw || ''), meta = c.meta || {}, now = c.now || Date.now();
    let fmt = detect(raw, c.format, c.contentType);
    let doc;
    if (fmt === 'lrc') {
      const lm = lrcMeta(raw), { body, sync } = lrcToBody(parseLRC(raw));
      doc = { title: meta.title || lm.title || c.fallbackTitle || '', artist: meta.artist || lm.artist || '', album: meta.album || lm.album || '', key: '', capo: '', bpm: '', time: '', tuning: '', body, sync, warnings: sync.length ? [] : ['No timed lines found'] };
    } else {
      let text = raw, pageTitle = '';
      if (fmt === 'html') { text = htmlToText(raw); pageTitle = titleFromHtml(raw).replace(/\s*[|–—-]\s*[^|–—-]*$/, '') }
      const p = Parse.parse(text, { detectTitle: c.detectTitle !== false && !meta.title, filename: c.filename, url: c.url, fallbackTitle: meta.title || pageTitle || c.fallbackTitle || '', now });
      doc = { title: meta.title || p.title, artist: meta.artist || p.artist, album: meta.album || '', key: p.key, capo: p.capo, bpm: p.bpm || (meta.bpm ? String(meta.bpm) : ''), time: p.time, tuning: p.tuning, body: p.body, sync: c.sync || [], warnings: p.warnings };
      fmt = fmt === 'html' ? 'html:' + p.format : (fmt === 'auto' ? p.format : fmt);
    }
    if (!doc.bpm && meta.bpm) doc.bpm = String(meta.bpm);
    doc.source = { raw, format: fmt, url: c.url || '', filename: c.filename || '', provider: c.provider || '', importedAt: now, tuning: doc.tuning || '' };
    doc.attribution = c.attribution || null;
    if (!doc.body.trim() && !doc.warnings.some(w => /^No /.test(w))) doc.warnings.push('No song text was found');
    return doc;
  }

  return { toDocument, parseLRC, lrcToBody, isLRC, htmlToText, detect };
});
