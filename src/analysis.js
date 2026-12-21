/* StageSheet music analysis, plain JavaScript, no dependencies.
 * Estimates tempo, beats, key, time signature and a chord per beat from mono audio.
 * Methods: spectral-flux onsets + autocorrelation (tempo), chroma + Krumhansl-Schmuckler
 * profiles (key), chroma triad templates with smoothing (chords).
 * These are suggestions for the editor, not authoritative notation.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SSAnalysis = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const SH = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], FL = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const KS_MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const KS_MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]];[im[i], im[j]] = [im[j], im[i]] } }
    for (let len = 2; len <= n; len <<= 1) {
      const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let j = 0; j < len / 2; j++) {
          const ur = re[i + j], ui = im[i + j], k = i + j + len / 2;
          const vr = re[k] * cr - im[k] * ci, vi = re[k] * ci + im[k] * cr;
          re[i + j] = ur + vr; im[i + j] = ui + vi; re[k] = ur - vr; im[k] = ui - vi;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
  }
  const corr = (a, b) => { const n = a.length; const ma = a.reduce((x, y) => x + y) / n, mb = b.reduce((x, y) => x + y) / n; let s = 0, sa = 0, sb = 0; for (let i = 0; i < n; i++) { s += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2 } return s / Math.sqrt(sa * sb || 1) };
  const rot = (p, k) => p.map((_, i) => p[(i - k + 12) % 12]);

  /* frames -> chroma and onset strength */
  async function features(x, sr, onProgress, N = 4096, hop = 2048) {
    const win = new Float32Array(N).map((_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    const frames = Math.max(1, Math.floor((x.length - N) / hop) + 1);
    const chroma = [], flux = new Float32Array(frames), energy = new Float32Array(frames);
    const re = new Float64Array(N), im = new Float64Array(N);
    let prev = null;
    const kLo = Math.ceil(55 * N / sr), kHi = Math.min(N / 2 - 1, Math.floor(2100 * N / sr));
    const pcOf = new Int8Array(N / 2).fill(-1);
    for (let k = kLo; k <= kHi; k++) { const f = k * sr / N; pcOf[k] = ((Math.round(69 + 12 * Math.log2(f / 440)) % 12) + 12) % 12 }
    for (let f = 0; f < frames; f++) {
      const o = f * hop;
      for (let i = 0; i < N; i++) { re[i] = (x[o + i] || 0) * win[i]; im[i] = 0 }
      fft(re, im);
      const mag = new Float32Array(N / 2), c = new Float32Array(12);
      let fl = 0, en = 0;
      for (let k = 1; k < N / 2; k++) {
        const m = Math.log1p(10 * Math.hypot(re[k], im[k]));
        mag[k] = m; en += m;
        if (prev) { const d = m - prev[k]; if (d > 0) fl += d }
        if (pcOf[k] >= 0) c[pcOf[k]] += m;
      }
      prev = mag; flux[f] = fl; energy[f] = en / (N / 2); chroma.push(c);
      if (onProgress && f % 200 === 0) { onProgress(f / frames); await new Promise(r => setTimeout(r, 0)) }
    }
    return { chroma, flux, energy, hopS: hop / sr, frames };
  }
  function tempo(flux, hopS) {
    const n = flux.length, m = flux.reduce((a, b) => a + b, 0) / n;
    const o = Array.from(flux, v => Math.max(0, v - m));
    const ac = lag => { let s = 0; for (let i = lag; i < n; i++) s += o[i] * o[i - lag]; return s / (n - lag) };
    const minLag = Math.max(1, Math.floor(60 / 200 / hopS)), maxLag = Math.ceil(60 / 55 / hopS);
    let best = minLag, bv = -1; const vals = {};
    for (let L = minLag; L <= maxLag; L++) {
      const bpm = 60 / (L * hopS);
      const w = Math.exp(-0.5 * (Math.log2(bpm / 115) / 0.9) ** 2); // prefer common tempos
      const v = (ac(L) + 0.5 * ac(2 * L)) * w; vals[L] = ac(L);
      if (v > bv) { bv = v; best = L }
    }
    const y0 = vals[best - 1] ?? vals[best], y1 = vals[best], y2 = vals[best + 1] ?? vals[best];
    const off = (y0 - y2) / (2 * (y0 - 2 * y1 + y2) || 1);
    const lag = best + (Math.abs(off) < 1 ? off : 0);
    const period = lag; // in frames
    // beat phase: offset that lines up with the strongest onsets
    let ph = 0, pv = -1;
    for (let p = 0; p < period; p++) { let s = 0; for (let t = p; t < n; t += period) s += o[Math.round(t)] || 0; if (s > pv) { pv = s; ph = p } }
    const beats = []; for (let t = ph; t < n; t += period) beats.push(t * hopS);
    // meter: compare grouping in 3 vs 4 beats
    const bar = k => ac(Math.round(k * period)) || 0;
    const time = bar(3) > bar(4) * 1.25 ? '3/4' : '4/4';
    return { bpm: Math.round(60 / (lag * hopS)), beats, time, periodS: lag * hopS };
  }
  function key(chroma) {
    const tot = new Array(12).fill(0);
    for (const c of chroma) for (let i = 0; i < 12; i++) tot[i] += c[i];
    let best = { r: -2 }, second = -2;
    for (let k = 0; k < 12; k++) for (const [minor, prof] of [[false, KS_MAJ], [true, KS_MIN]]) {
      const r = corr(tot, rot(prof, k));
      if (r > best.r) { second = best.r; best = { r, k, minor } } else if (r > second) second = r;
    }
    const flat = best.minor ? [5, 10, 3, 8, 0, 7].includes(best.k) : [5, 10, 3, 8, 1, 6].includes(best.k);
    const name = (flat ? FL : SH)[best.k] + (best.minor ? 'm' : '');
    return { name, root: best.k, minor: best.minor, flat, confidence: Math.max(0, Math.min(1, (best.r - second) * 5 + best.r * 0.5)) };
  }
  function chords(chroma, energy, beats, hopS, k) {
    const T = [];
    for (let r = 0; r < 12; r++) { T.push({ r, q: '', v: [0, 4, 7].map(i => (r + i) % 12) }); T.push({ r, q: 'm', v: [0, 3, 7].map(i => (r + i) % 12) }) }
    const scale = (k.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]).map(i => (k.root + i) % 12);
    const eMax = Math.max(...energy);
    const out = [];
    const edges = beats.length > 1 ? beats : Array.from({ length: Math.ceil(chroma.length * hopS / 0.5) }, (_, i) => i * 0.5);
    for (let b = 0; b < edges.length; b++) {
      const a = Math.floor(edges[b] / hopS), z = Math.max(a + 1, Math.floor((edges[b + 1] ?? edges[b] + 0.5) / hopS));
      const c = new Array(12).fill(0); let e = 0, n = 0;
      for (let f = a; f < z && f < chroma.length; f++) { for (let i = 0; i < 12; i++) c[i] += chroma[f][i]; e += energy[f]; n++ }
      if (!n) continue;
      const tot = c.reduce((x, y) => x + y, 0) || 1;
      const cn = c.map(v => v / tot);
      let best = null, bs = -1;
      for (const t of T) {
        let s = 0; for (const i of t.v) s += cn[i];
        s -= 0.15 * cn[(t.r + (t.q ? 4 : 3)) % 12]; // penalize the other third
        if (scale.includes(t.r)) s += 0.03;
        if (s > bs) { bs = s; best = t }
      }
      const quiet = e / n < eMax * 0.18;
      out.push({ t: +edges[b].toFixed(2), name: quiet ? 'N' : (k.flat ? FL : SH)[best.r] + best.q, conf: +Math.min(1, Math.max(0, (bs - 0.25) * 2)).toFixed(2) });
    }
    // smoothing: a chord must last 2 beats unless it is confident
    for (let i = 1; i < out.length - 1; i++) if (out[i].name !== out[i - 1].name && out[i].name !== out[i + 1].name && out[i].conf < 0.6) out[i].name = out[i - 1].name;
    const changes = [];
    for (const c of out) if (!changes.length || changes[changes.length - 1].name !== c.name) changes.push({ ...c }); else changes[changes.length - 1].conf = Math.max(changes[changes.length - 1].conf, c.conf);
    return changes;
  }
  async function analyze(x, sr, onProgress) {
    const F = await features(x, sr, p => onProgress && onProgress(p * 0.8));
    const tp = tempo(F.flux, F.hopS);
    const k = key(F.chroma);
    let ch = chords(F.chroma, F.energy, tp.beats, F.hopS, k);
    // relative major/minor share notes: decide by which tonic chord the song leans on
    const relRoot = k.minor ? (k.root + 3) % 12 : (k.root + 9) % 12, relMinor = !k.minor;
    const dur = (root, minor) => { let s = 0; ch.forEach((c, i) => { const end = ch[i + 1] ? ch[i + 1].t : c.t + 2; const m = c.name.match(/^([A-G][#b]?)(m?)$/); if (m && ((SH.indexOf(m[1]) + 12) % 12 === root || (FL.indexOf(m[1]) + 12) % 12 === root) && !!m[2] === minor) s += end - c.t }); const real = ch.filter(c => c.name !== 'N'); const edge = [real[0], real[real.length - 1]].filter(Boolean).filter(c => { const m = c.name.match(/^([A-G][#b]?)(m?)$/); return m && (SH.indexOf(m[1]) === root || FL.indexOf(m[1]) === root) && !!m[2] === minor }).length; return s + edge * 2 };
    if (dur(relRoot, relMinor) > dur(k.root, k.minor) * 1.15) {
      const flat = relMinor ? [5, 10, 3, 8, 0, 7].includes(relRoot) : [5, 10, 3, 8, 1, 6].includes(relRoot);
      Object.assign(k, { root: relRoot, minor: relMinor, flat, name: (flat ? FL : SH)[relRoot] + (relMinor ? 'm' : ''), confidence: k.confidence * 0.8 });
      ch = chords(F.chroma, F.energy, tp.beats, F.hopS, k);
    }
    onProgress && onProgress(1);
    return { bpm: tp.bpm, time: tp.time, beats: tp.beats.map(b => +b.toFixed(2)), key: k.name, keyConfidence: +k.confidence.toFixed(2), chords: ch };
  }
  return { analyze, features, tempo, key, chords, fft };
});
