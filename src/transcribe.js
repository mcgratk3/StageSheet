/* StageSheet audio -> lyric sheet.
 * wordsToSheet(): pure function (tested) that turns timed words + chord changes
 *   into StageSheet body markup, a per-line timing list, and review flags.
 * transcribeFile(): browser only. Decodes audio, runs Whisper in a Web Worker
 *   through transformers.js (model downloaded once, then cached by the browser),
 *   runs SSAnalysis for key/tempo/chords, and calls wordsToSheet.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SSTranscribe = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const NOISE = /^\s*[\[\(]?\s*(music|instrumental|applause|laughs?|inaudible|silence|♪+|blank_audio|no speech)\s*[\]\)]?\s*$/i;
  const norm = s => s.toLowerCase().replace(/[^a-z0-9' ]/g, '').replace(/\s+/g, ' ').trim();

  /* words: [{text, start, end, p?}] (p = probability if the model gives it)
     chords: [{t, name, conf}] from SSAnalysis
     returns { body, sync:[{t,text}], flags:[{line, reason}], sections } */
  function wordsToSheet(words, chords = [], opts = {}) {
    const gapLine = opts.gapLine ?? 0.55, gapBlock = opts.gapBlock ?? 2.6, gapInst = opts.gapInst ?? 8, maxWords = opts.maxWords ?? 10;
    const W = words.map(w => ({ text: String(w.text || '').trim(), start: +w.start, end: +(w.end ?? w.start), p: w.p }))
      .filter(w => w.text && !NOISE.test(w.text) && isFinite(w.start)).sort((a, b) => a.start - b.start);
    // 1) group words into lines, lines into blocks
    const blocks = []; let block = null, line = null;
    for (let i = 0; i < W.length; i++) {
      const w = W[i], prev = W[i - 1], gap = prev ? w.start - prev.end : Infinity;
      const endPunct = prev && /[.!?,;:]$/.test(prev.text) && gap > 0.25;
      if (!block || gap >= gapBlock) { block = { lines: [], gapBefore: prev ? gap : w.start, start: w.start }; blocks.push(block); line = null }
      if (!line || gap >= gapLine || endPunct || line.words.length >= maxWords) { line = { words: [] }; block.lines.push(line) }
      line.words.push(w);
    }
    // 2) review flags
    const flags = [];
    for (const b of blocks) {
      let run = 1;
      b.lines.forEach((l, i) => {
        l.text = l.words.map(w => w.text).join(' ').replace(/\s+([,.!?;:])/g, '$1');
        const dur = l.words[l.words.length - 1].end - l.words[0].start;
        l.reasons = [];
        if (l.words.some(w => typeof w.p === 'number' && w.p < 0.45)) l.reasons.push('low confidence words');
        if (l.words.length > 3 && dur / l.words.length < 0.09) l.reasons.push('words too fast to be sung');
        if (/[^\x00-\u024f\u2018-\u201d\s]/.test(l.text)) l.reasons.push('unusual characters');
        if (i && norm(l.text) === norm(b.lines[i - 1].text)) { run++; if (run >= 4) l.reasons.push('repeated line, may be a transcription loop') } else run = 1;
      });
    }
    // 3) section guesses from repeated blocks
    const sig = b => b.lines.map(l => norm(l.text)).join('|');
    const counts = new Map(); blocks.forEach(b => { if (b.lines.length >= 2) counts.set(sig(b), (counts.get(sig(b)) || 0) + 1) });
    let chorusSig = null, cBest = 1;
    for (const [k, v] of counts) if (v > cBest || (v === cBest && chorusSig && k.length > chorusSig.length)) { cBest = v; chorusSig = k }
    // fuzzy: a block that shares most lines with the chorus is also a chorus
    const sim = (a, b) => { const A = new Set(a.split('|')), B = b.split('|'); return B.filter(x => A.has(x)).length / Math.max(A.size, B.length) };
    let verseN = 0;
    blocks.forEach(b => {
      if (chorusSig && b.lines.length >= 2 && (sig(b) === chorusSig || sim(chorusSig, sig(b)) >= 0.6)) b.name = 'Chorus';
      else b.name = 'Verse ' + (++verseN);
    });
    if (verseN === 1) blocks.forEach(b => { if (b.name === 'Verse 1') b.name = 'Verse' });
    // 4) chords onto words
    const C = chords.filter(c => c.name && c.name !== 'N').sort((a, b) => a.t - b.t);
    const chordsIn = (a, z) => C.filter(c => c.t >= a && c.t < z);
    const out = [], sync = [];
    const firstStart = W.length ? W[0].start : Infinity;
    const intro = chordsIn(0, firstStart - 0.3);
    if (intro.length && firstStart > 4) { out.push('# Intro', progression(intro), ''); }
    blocks.forEach((b, bi) => {
      const prevEnd = bi ? last(blocks[bi - 1]).end : 0;
      if (bi && b.start - prevEnd >= gapInst) {
        const mid = chordsIn(prevEnd + 0.3, b.start - 0.3);
        out.push('# Instrumental'); if (mid.length) out.push(progression(mid)); out.push('');
      }
      out.push('# ' + b.name);
      b.lines.forEach((l, li) => {
        const a = l.words[0].start - (li === 0 ? 0.8 : 0.25);
        const nextLine = b.lines[li + 1] || (blocks[bi + 1] && blocks[bi + 1].lines[0]);
        const z = nextLine ? nextLine.words[0].start - 0.25 : Infinity;
        let text = '', marks = [];
        l.words.forEach((w, wi) => { if (wi) text += ' '; w.pos = text.length; text += w.text });
        for (const c of chordsIn(a, z)) {
          // chord goes on the word sung when it changes
          let w = l.words.find(w => w.end > c.t) || l.words[l.words.length - 1];
          if (c.t > l.words[l.words.length - 1].end + 0.3) { marks.push({ pos: text.length, name: c.name, tail: true }); continue }
          marks.push({ pos: w.pos, name: c.name });
        }
        // one chord per position: keep the later change
        const byPos = new Map(); marks.forEach(m => byPos.set(m.pos, m));
        let s = text; [...byPos.values()].sort((x, y) => y.pos - x.pos).forEach(m => { s = s.slice(0, m.pos) + (m.tail ? ' ' : '') + '[' + m.name + ']' + s.slice(m.pos) });
        out.push(s);
        sync.push({ t: +l.words[0].start.toFixed(2), text: l.text });
        if (l.reasons.length) { out.push('{c: Check this line: ' + l.reasons.join(', ') + '}'); flags.push({ line: l.text, t: l.words[0].start, reason: l.reasons.join(', ') }) }
      });
      out.push('');
    });
    const lastEnd = W.length ? W[W.length - 1].end : 0;
    const outro = chordsIn(lastEnd + 0.5, Infinity);
    if (outro.length) out.push('# Outro', progression(outro));
    if (!W.length) flags.push({ line: '', t: 0, reason: 'No singing was recognised' });
    return { body: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), sync, flags, sections: blocks.map(b => ({ name: b.name, t: +b.start.toFixed(2) })) };
    function last(b) { const l = b.lines[b.lines.length - 1]; return l.words[l.words.length - 1] }
    function progression(cs) { const names = []; cs.forEach(c => { if (names[names.length - 1] !== c.name) names.push(c.name) }); return '| ' + names.slice(0, 16).map(n => '[' + n + ']').join(' | ') + ' |' }
  }


  /* Put detected chords onto lyrics that already have line timings (e.g. LRCLIB timed lyrics).
     Words inside a timed line are spread over the line's sung time (about 0.42 s a word, never
     past the next line). Existing chords are kept unless replace is true. */
  function addChordsToBody(body, sync, chords, { replace = false } = {}) {
    const C = chords.filter(c => c.name && c.name !== 'N').sort((a, b) => a.t - b.t);
    const norm = t => String(t || '').toLowerCase().replace(/\[[^\]]*\]/g, '').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
    const lines = String(body || '').split('\n');
    const S = [...sync].sort((a, b) => a.t - b.t);
    let k = 0, placed = 0, matched = 0;
    const out = lines.map(raw => {
      const plain = raw.replace(/\[[^\]]*\]/g, '');
      if (!norm(plain) || /^\s*(#|\{)/.test(raw)) return raw;
      let hit = -1;
      for (let j = k; j < Math.min(S.length, k + 6); j++) { const a = norm(S[j].text), b = norm(plain); if (a && (a === b || a.startsWith(b.slice(0, 12)) || b.startsWith(a.slice(0, 12)))) { hit = j; break } }
      if (hit < 0) return raw;
      k = hit + 1; matched++;
      const t0 = S[hit].t, tNext = S[hit + 1] ? S[hit + 1].t : t0 + 6;
      // word start positions in the plain text
      const words = [...plain.matchAll(/\S+/g)].map(m => ({ pos: m.index })), tail = [];
      if (!words.length) return raw;
      const per = Math.min(0.42, Math.max(0.15, (tNext - t0 - 0.2) / words.length));
      words.forEach((w, i) => { w.t = t0 + i * per });
      const from = t0 - (hit === 0 ? 1.2 : 0.3), to = tNext - 0.3;
      const marks = new Map();
      for (const c of C) if (c.t >= from && c.t < to) {
        let w = words[0]; for (const x of words) if (x.t <= c.t + 0.1) w = x;
        /* several changes after the last word: keep them in order at the end of the line */
        if (w === words[words.length - 1] && marks.has(w.pos)) { if (tail[tail.length - 1] !== c.name) tail.push(c.name) }
        else marks.set(w.pos, c.name);
      }
      // carry the chord sounding at the start of the line if none lands on its first word
      if (!marks.has(words[0].pos)) { const before = C.filter(c => c.t < from).pop(); if (before && !marks.size) marks.set(words[0].pos, before.name) }
      if (!marks.size) return raw;
      if (!replace && /\[[^\]]+\]/.test(raw)) return raw;
      let txt = plain;
      [...marks.entries()].sort((a, b) => b[0] - a[0]).forEach(([pos, name]) => { txt = txt.slice(0, pos) + '[' + name + ']' + txt.slice(pos); placed++ });
      placed += tail.length;
      if (!tail.length) return txt;
      const cells = tail.map(n => '[' + n + ']');
      return tNext - words[words.length - 1].t > 6 && tail.length > 2 ? txt + '\n| ' + cells.slice(0, 16).join(' | ') + ' |' : txt + ' ' + cells.slice(0, 4).join(' ');
    });
    let result = out.join('\n');
    const first = S.length ? S[0].t : 0, intro = C.filter(c => c.t < first - 0.5);
    if (intro.length && first > 4 && !/^# Intro/m.test(result)) {
      const names = []; intro.forEach(c => { if (names[names.length - 1] !== c.name) names.push(c.name) });
      result = '# Intro\n| ' + names.slice(0, 12).map(n => '[' + n + ']').join(' | ') + ' |\n\n' + result;
    }
    return { body: result, placed, matched };
  }

  /* ---------------- browser runner ---------------- */
  const TJS = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';
  const MODELS = { fast: 'onnx-community/whisper-base_timestamped', accurate: 'onnx-community/whisper-small_timestamped' };
  const workerSrc = `
    import { pipeline, env } from '${TJS}';
    env.allowLocalModels = false;
    let asr = null, loaded = '';
    self.onmessage = async ({ data }) => {
      try {
        if (data.type === 'load') {
          if (loaded !== data.model) {
            let device = 'wasm';
            try { if (data.webgpu && navigator.gpu && await navigator.gpu.requestAdapter()) device = 'webgpu' } catch (e) {}
            asr = await pipeline('automatic-speech-recognition', data.model, {
              device, dtype: device === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
              progress_callback: p => self.postMessage({ type: 'dl', p })
            });
            loaded = data.model;
            self.postMessage({ type: 'loaded', device });
          } else self.postMessage({ type: 'loaded', device: 'cached' });
        }
        if (data.type === 'run') {
          const o = { return_timestamps: 'word', chunk_length_s: 30 };
          if (data.language) { o.language = data.language; o.task = 'transcribe' }
          const r = await asr(data.audio, o);
          self.postMessage({ type: 'done', id: data.id, chunks: r.chunks || [], text: r.text || '' });
        }
      } catch (e) { self.postMessage({ type: 'error', id: data.id, message: String(e && e.message || e) }) }
    };`;
  let worker = null;
  function getWorker() {
    if (!worker) worker = new Worker(URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' })), { type: 'module' });
    return worker;
  }
  function cancel() { if (worker) { worker.terminate(); worker = null } }
  function call(msg, onMsg) {
    return new Promise((ok, no) => {
      const w = getWorker();
      const h = ({ data }) => {
        if (data.type === 'dl' || data.type === 'progress') { onMsg && onMsg(data); return }
        if (data.type === 'error') { w.removeEventListener('message', h); no(new Error(data.message)); return }
        if ((msg.type === 'load' && data.type === 'loaded') || (msg.type === 'run' && data.type === 'done' && data.id === msg.id)) { w.removeEventListener('message', h); ok(data) }
      };
      w.addEventListener('message', h);
      w.addEventListener('error', e => no(new Error(e.message || 'Worker failed to start')), { once: true });
      w.postMessage(msg, msg.audio ? [msg.audio.buffer] : []);
    });
  }
  async function decode(file, sr) {
    const buf = await file.arrayBuffer();
    const AC = self.AudioContext || self.webkitAudioContext;
    const ac = new AC();
    let audio;
    try { audio = await ac.decodeAudioData(buf.slice(0)) } finally { try { ac.close() } catch (e) {} }
    const len = Math.ceil(audio.duration * sr);
    const off = new OfflineAudioContext(1, len, sr);
    const src = off.createBufferSource(); src.buffer = audio; src.connect(off.destination); src.start();
    const r = await off.startRendering();
    return { pcm: r.getChannelData(0), duration: audio.duration };
  }
  /* onStage(stage, fraction, text) */
  async function transcribeFile(file, { quality = 'fast', language = '', analyze = true, onStage = () => {} } = {}) {
    onStage('decode', 0, 'Reading the audio…');
    const { pcm, duration } = await decode(file, 16000);
    onStage('decode', 1, `Audio is ${Math.floor(duration / 60)}:${String(Math.round(duration % 60)).padStart(2, '0')} long`);
    let music = null;
    if (analyze && self.SSAnalysis) {
      onStage('analyze', 0, 'Listening for key, tempo and chords…');
      music = await self.SSAnalysis.analyze(pcm, 16000, p => onStage('analyze', p, 'Listening for key, tempo and chords…'));
    }
    const model = MODELS[quality] || MODELS.fast;
    const files = {};
    onStage('model', 0, 'Loading the speech model (downloads once, then it is saved on this device)…');
    const ld = await call({ type: 'load', model, webgpu: true }, m => {
      const p = m.p || {}; if (p.file && p.total) { files[p.file] = [p.loaded || 0, p.total]; const L = Object.values(files).reduce((a, b) => a + b[0], 0), T = Object.values(files).reduce((a, b) => a + b[1], 0); onStage('model', T ? L / T : 0, `Downloading the speech model: ${(L / 1e6).toFixed(0)} of ${(T / 1e6).toFixed(0)} MB`) }
    });
    // transcribe in 30 s windows (2 s overlap) so progress is visible
    const win = 30 * 16000, step = 28 * 16000, words = [];
    const total = Math.max(1, Math.ceil((pcm.length - 2 * 16000) / step));
    for (let s = 0, n = 0; s < pcm.length; s += step, n++) {
      onStage('transcribe', n / total, `Transcribing part ${n + 1} of ${total}${ld.device === 'webgpu' ? '' : ' (no GPU here, so this is slower)'}…`);
      const seg = pcm.slice(s, Math.min(pcm.length, s + win));
      if (seg.length < 8000) break;
      const r = await call({ type: 'run', id: n, audio: seg, language });
      const t0 = s / 16000, keepFrom = n ? t0 + 1 : 0, keepTo = s + win >= pcm.length ? Infinity : t0 + 29;
      for (const c of r.chunks) {
        const [a, b] = c.timestamp || [];
        if (a == null) continue;
        const st = t0 + a, en = t0 + (b ?? a + 0.3);
        if (st >= keepFrom && st < keepTo) words.push({ text: c.text, start: +st.toFixed(2), end: +en.toFixed(2) });
      }
      if (s + win >= pcm.length) break;
    }
    onStage('transcribe', 1, 'Building the sheet…');
    const sheet = wordsToSheet(words, music ? music.chords : []);
    return { ...sheet, words, music, duration, model, device: ld.device };
  }
  return { wordsToSheet, addChordsToBody, transcribeFile, cancel, decode, MODELS };
});
