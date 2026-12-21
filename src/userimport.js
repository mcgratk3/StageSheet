/* StageSheet user-provided content import (SSUserImport).
 * Everything the user brings themselves: pasted text, files, recordings.
 * It reads the content and hands it to normalize.js; it never touches the network
 * except to load the PDF reader library once.
 *
 *   fromText(text)            → [doc]   (several songs when separated by a '---' line)
 *   fromFile(file, {onProgress}) → { kind: 'docs', docs } | { kind: 'audio', file }
 *   kindOf(file)              → 'pdf' | 'text' | 'audio' | 'unknown'
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./normalize.js'));
  else root.SSUserImport = factory(root.SSNormalize);
})(typeof self !== 'undefined' ? self : this, function (Norm) {
  'use strict';
  const TEXT_EXT = /\.(txt|text|cho|chordpro|chopro|crd|pro|lrc|md)$/i;
  const AUDIO_EXT = /\.(mp3|wav|m4a|aac|flac|ogg|opus|aiff?|caf|webm)$/i;
  let pdfReader = null;   // set by the app (needs pdf.js); tests can inject one

  function kindOf(file) {
    const n = file.name || '', t = file.type || '';
    if (/\.pdf$/i.test(n) || t === 'application/pdf') return 'pdf';
    if (AUDIO_EXT.test(n) || /^audio\//.test(t)) return 'audio';
    if (TEXT_EXT.test(n) || /^text\//.test(t) || !t) return 'text';
    return 'unknown';
  }
  function split(text) { return String(text || '').split(/^\s*---+\s*$/m).filter(x => x.trim()) }

  function fromText(text, opts = {}) {
    return split(text).map(chunk => Norm.toDocument({ raw: chunk, format: 'auto', provider: 'Pasted', ...opts }));
  }

  async function fromFile(file, { onProgress } = {}) {
    const k = kindOf(file), base = (file.name || '').replace(/\.[^.]+$/, '');
    if (k === 'audio') return { kind: 'audio', file };
    if (k === 'unknown') throw new Error('StageSheet can\'t read ' + (file.name || 'that file') + '. Use TXT, ChordPro, LRC, PDF or an audio file.');
    let text;
    if (k === 'pdf') {
      if (!pdfReader) throw new Error('PDF reader is not available');
      text = await pdfReader(file, onProgress);
      if (!text.trim()) throw new Error('No text in that PDF. It may be a scan, so paste the words instead.');
    } else {
      text = await file.text();
      if (!text.trim()) throw new Error('That file is empty.');
    }
    const fmt = /\.lrc$/i.test(file.name) ? 'lrc' : /\.(cho|chordpro|chopro|crd|pro)$/i.test(file.name) ? 'chordpro' : 'auto';
    const chunks = k === 'pdf' ? [text] : split(text);
    const docs = chunks.map((c, i) => Norm.toDocument({ raw: c, format: fmt === 'chordpro' ? 'auto' : fmt, filename: file.name, provider: 'File', fallbackTitle: chunks.length > 1 ? base + ' ' + (i + 1) : base }));
    return { kind: 'docs', docs };
  }

  return { fromText, fromFile, kindOf, split, setPdfReader(f) { pdfReader = f } };
});
