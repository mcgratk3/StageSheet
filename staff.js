/* StageSheet hook notation (SSStaff): typed notes → staff SVG.
 *
 *   hook: { name, notes, bass, lh, kn }
 *     notes  right hand (treble), e.g. 'E4q G4q A4h | B4e A4e G4q'
 *     bass   left hand (bass clef), shown when lh is true
 *     kn     true: a letter with no accidental follows the key signature, as on paper
 *            (F in E major is F#; write Fn for F natural). Hooks saved before key
 *            signatures existed lack it, and their plain letters are naturals.
 *   token: letter, optional # b n, optional octave, optional length (w h q e s), optional dot.
 *          '+' stacks notes: C3+E3+G3h. 'rq' is a rest. '|' is a barline, '||' a double one.
 *
 * Bars come from typed '|'. If there are none, notes are split by the time signature
 * (4/4 when the song has no time set). A note that crosses a barline is tied over it. Both hands line up beat by beat.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./glyphs.js'));
  else root.SSStaff = factory(root.SSGlyphs);
})(typeof self !== 'undefined' ? self : this, function (GL) {
  'use strict';
  const LI = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 }, PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const DUR = { w: 4, h: 2, q: 1, e: .5, s: .25 };
  const SH = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], FL = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const PITCH = /^([A-Ga-g])(#|b|n|♯|♭|♮)?(\d)?$/, LEN = /^(.*?)([whqes])?(\.)?$/;
  const altOf = a => a ? (/[#♯]/.test(a) ? 1 : /[b♭]/.test(a) ? -1 : 0) : null;

  /* ---------- key and time ---------- */
  const FIFTHS = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, F: -1 };
  function keySig(key) {
    const m = String(key || '').trim().match(/^([A-Ga-g])(#|b|♯|♭)?\s*(.*)$/);
    if (!m) return { n: 0, alt: {}, known: false };
    const minor = /^(m(?!aj)|min|-)/.test(m[3]);
    let n = FIFTHS[m[1].toUpperCase()] + 7 * (altOf(m[2]) || 0) - (minor ? 3 : 0);
    if (n > 7) n -= 12; else if (n < -7) n += 12;       // G# major is written as Ab
    const alt = {}, order = n > 0 ? 'FCGDAEB' : 'BEADGCF';
    for (let i = 0; i < Math.abs(n); i++) alt[order[i]] = Math.sign(n);
    return { n, alt, known: true };
  }
  function timeSig(t) {
    const m = String(t || '').trim().match(/^(\d{1,2})\s*\/\s*(1|2|4|8|16)$/);
    return m && +m[1] ? { num: m[1], den: m[2], beats: +m[1] * 4 / +m[2], known: true } : { num: '', den: '', beats: 4, known: false };
  }

  /* ---------- text → events ---------- */
  /* {bar}|{rest}|{pitches:[{L,alt,oct}]} with beats; alt null means "nothing typed" */
  function parseToken(tk, st) {
    if (tk === '|' || tk === '||') return { bar: tk };
    let m = tk.match(/^r([whqes])?(\.)?$/i);
    if (m) { const d = (m[1] || 'q').toLowerCase(); return { rest: true, d, dot: !!m[2], beats: DUR[d] * (m[2] ? 1.5 : 1) } }
    const parts = tk.split('+'), ps = [];
    const lm = parts[parts.length - 1].match(LEN); parts[parts.length - 1] = lm[1];
    for (const p of parts) {
      m = p.match(PITCH); if (!m) return null;
      if (m[3]) st.oct = +m[3];
      ps.push({ L: m[1].toUpperCase(), alt: altOf(m[2]), oct: st.oct });
    }
    const d = lm[2] || 'q';
    return { pitches: ps, d, dot: !!lm[3], beats: DUR[d] * (lm[3] ? 1.5 : 1) };
  }
  const tokens = notes => String(notes || '').replace(/(\|+)/g, ' $1 ').trim().split(/\s+/).filter(Boolean);
  function parse(notes, oct = 4) {
    const st = { oct }, events = [], bad = [];
    for (const tk of tokens(notes)) {
      const e = parseToken(tk, st); if (e) events.push(e); else bad.push(tk);
    }
    return { events, bad };
  }
  /* a length as printable notes, longest first; null when it can't be written */
  const LENGTHS = [[6, 'w', 1], [4, 'w'], [3, 'h', 1], [2, 'h'], [1.5, 'q', 1], [1, 'q'], [.75, 'e', 1], [.5, 'e'], [.375, 's', 1], [.25, 's']];
  function pieces(beats) {
    const out = []; let left = beats;
    while (left > 1e-6) { const p = LENGTHS.find(l => l[0] <= left + 1e-6); if (!p) return null; out.push({ d: p[1], dot: !!p[2], beats: p[0] }); left -= p[0] }
    return out;
  }
  /* A note that runs past the end of a bar is split there and tied (cont: it continues the one before;
   * tie: it is held into the next one). Between typed barlines only the last note can cross: when more
   * notes follow it, the bar itself is too long, and it is left as written for check() to point out. */
  function measures(notes, time, oct, keepOpen) {
    const { events, bad } = parse(notes, oct), typed = events.some(e => e.bar), out = [], B = time.beats;
    let cur = { ev: [], beats: 0 }, crossed = false;
    const add = e => { e.at = cur.beats; cur.ev.push(e); cur.beats += e.beats };
    const close = () => { out.push(cur); cur = { ev: [], beats: 0 } };
    function split(e) {
      const room = B - cur.beats, head = pieces(room), groups = [head && head.reverse()];
      let left = e.beats - room;
      while (left > 1e-6) { groups.push(pieces(Math.min(B, left))); left -= B }
      if (groups.some(g => !g)) return false;
      const parts = groups.flat(), last = parts[parts.length - 1];
      groups.forEach(g => {
        for (const p of g) add({ ...e, ...p, cont: p !== parts[0], tie: !e.rest && p !== last });
        if (cur.beats >= B - 1e-6) close();
      });
      return true;
    }
    events.forEach((e, i) => {
      if (e.bar) {
        if (crossed) { crossed = false; if (e.bar === '||') out[out.length - 1].dbl = true; return }   // the split already ended this bar
        if (cur.ev.length || out.length) { cur.dbl = e.bar === '||'; close() }
        return;
      }
      const crosses = cur.beats < B - 1e-6 && cur.beats + e.beats > B + 1e-6, next = events[i + 1];
      if (crosses && (!typed || !next || next.bar) && split(e)) { crossed = typed; return }
      add(e);
      if (!typed && cur.beats >= B - 1e-6) close();
    });
    if (cur.ev.length || (keepOpen && typed)) out.push(cur);
    return { list: out, bad };
  }

  /* what to fix, in words; '' when all is well */
  function check(h, time) {
    const T = timeSig(time), hands = [['', h.notes, 4]]; if (h.lh) { hands[0][0] = 'Right hand: '; hands.push(['Left hand: ', h.bass, 3]) }
    const msg = [], count = []; let tied = false;
    for (const [who, txt, oct] of hands) {
      const r = measures(txt, T, oct); count.push(r.list.length); tied = tied || r.list.some(m => m.ev.some(e => e.cont));
      if (r.bad.length) msg.push(who + 'can’t read ' + r.bad.slice(0, 3).join(' '));
      if (T.known) r.list.forEach((m, i) => {
        const short = m.beats < T.beats - 1e-6, edge = i === 0 || i === r.list.length - 1;   // pickup and last bars may be short
        if (m.ev.length && (m.beats > T.beats + 1e-6 || (short && !edge))) {
          const held = m.ev.filter(e => e.cont).reduce((a, e) => a + e.beats, 0), n = b => +(b * T.den / 4).toFixed(2);
          msg.push(`${who}measure ${i + 1} has ${n(m.beats)} of ${T.num} beats${held ? ` (${n(held)} held over)` : ''}`);
        }
      });
    }
    const n = Math.max(...count);
    return (n ? n + ' measure' + (n > 1 ? 's' : '') + (tied && !T.known ? ', counted in 4/4' : '') : '') + (msg.length ? (n ? ' · ' : '') + msg.join(' · ') : '');
  }

  /* ---------- rewriting notes ---------- */
  const mapNotes = (notes, oct, f) => { const st = { oct }; return String(notes || '').replace(/[^\s|]+/g, t => { const e = parseToken(t, st); if (!e || !e.pitches) return t; const tail = t.match(/([whqes])?(\.)?$/)[0]; return e.pitches.map(f).join('+') + tail }) };
  const sign = a => a === 1 ? '#' : a === -1 ? 'b' : '';
  /* older hooks: make naturals explicit so they keep their pitch once plain letters follow the key */
  function adoptKey(h, key) {
    if (h.kn) return h;
    const { alt } = keySig(key), f = p => p.L + (p.alt === null ? (alt[p.L] ? 'n' : '') : p.alt === 0 ? 'n' : sign(p.alt)) + p.oct;
    return { ...h, notes: mapNotes(h.notes, 4, f), ...(h.bass ? { bass: mapNotes(h.bass, 3, f) } : {}), kn: true };
  }
  /* move a hook by k semitones and spell it for the new key */
  function transpose(h, k, oldKey, newKey) {
    const from = keySig(oldKey).alt, K = keySig(newKey), names = K.n < 0 ? FL : SH;
    const f = p => {
      const a = p.alt === null ? (h.kn ? from[p.L] || 0 : 0) : p.alt, midi = (p.oct + 1) * 12 + PC[p.L] + a + k, pc = ((midi % 12) + 12) % 12;
      let L = Object.keys(PC).find(x => (PC[x] + (K.alt[x] || 0) + 12) % 12 === pc), al;
      if (L) al = K.alt[L] || 0; else { const n = names[pc]; L = n[0]; al = altOf(n[1]) || 0 }
      return L + (al ? sign(al) : K.alt[L] ? 'n' : '') + (Math.floor((midi - al) / 12) - 1);
    };
    return { ...h, notes: mapNotes(h.notes, 4, f), ...(h.bass ? { bass: mapNotes(h.bass, 3, f) } : {}), kn: true };
  }

  /* ---------- drawing ---------- */
  const G = 10, U = G / 250, BASE = 108;
  const gl = (k, x, y) => `<path transform="translate(${r2(x)} ${r2(y)}) scale(${U} ${-U})" d="${GL[k]}"/>`;
  const r2 = n => Math.round(n * 100) / 100;
  const ln = (x1, y1, x2, y2, w) => `<line x1="${r2(x1)}" y1="${r2(y1)}" x2="${r2(x2)}" y2="${r2(y2)}" stroke="currentColor" stroke-width="${w}"/>`;
  const SIGPOS = { 1: [8, 5, 9, 6, 3, 7, 4], '-1': [4, 7, 3, 6, 2, 5, 1] };   // steps above the bottom line, treble

  /* steps above the bottom line, and which accidentals need drawing in this bar */
  function engrave(m, alt, kn, bass) {
    const state = {};
    for (const e of m.ev) {
      if (!e.pitches) continue;
      e.notes = e.pitches.map(p => {
        const a = p.alt === null ? (kn ? alt[p.L] || 0 : 0) : p.alt, id = p.L + p.oct, now = id in state ? state[id] : alt[p.L] || 0;
        if (e.cont) return { s: p.oct * 7 + LI[p.L] - (bass ? 18 : 30), acc: '' };   // the tie carries the accidental
        state[id] = a;
        return { s: p.oct * 7 + LI[p.L] - (bass ? 18 : 30), acc: a === now ? '' : a === 1 ? 'sharp' : a === -1 ? 'flat' : 'nat' };
      }).sort((x, y) => x.s - y.s);
      let col = 0, last = null;
      for (const n of e.notes) if (n.acc) { col = last !== null && n.s - last < 6 ? col + 1 : 0; n.col = col; last = n.s }
      e.accW = Math.max(0, ...e.notes.map(n => n.acc ? (n.col + 1) * 11 : 0));
      e.up = (e.notes[0].s + e.notes[e.notes.length - 1].s) / 2 < 4;
      const order = e.up ? e.notes : [...e.notes].reverse(); let prev = null;
      for (const n of order) { n.off = prev && Math.abs(n.s - prev.s) < 2 && !prev.off; prev = n }
      e.offW = e.notes.some(n => n.off) ? 11 : 0;
    }
  }
  function drawEvent(e, x, bot) {
    const Y = s => bot - s * G / 2, out = [];
    if (e.rest) {
      out.push(gl('r' + e.d, x, Y(e.d === 'w' ? 6 : 4)));
      if (e.dot) out.push(`<circle cx="${r2(x + 15)}" cy="${Y(5)}" r="1.8"/>`);
      return out.join('');
    }
    const lo = e.notes[0].s, hi = e.notes[e.notes.length - 1].s, W = e.d === 'w' ? 16.9 : 11.8;
    const xl = x - 4, xr = x + W + 4;
    for (let k = -2; k >= lo; k -= 2) out.push(ln(xl, Y(k), xr, Y(k), 1.4));
    for (let k = 10; k <= hi; k += 2) out.push(ln(xl, Y(k), xr, Y(k), 1.4));
    for (const n of e.notes) {
      const nx = x + (n.off ? (e.up ? W - 1 : 1 - W) : 0);
      if (n.acc) out.push(gl(n.acc, x - 11 * (n.col + 1) - (e.up ? 0 : e.offW), Y(n.s)));
      out.push(gl(e.d === 'w' ? 'nw' : e.d === 'h' ? 'nh' : 'nb', nx, Y(n.s)));
      if (e.dot) out.push(`<circle cx="${r2(x + W + 5 + (e.up ? e.offW : 0))}" cy="${Y(n.s % 2 === 0 ? n.s + 1 : n.s)}" r="1.8"/>`);
    }
    if (e.d !== 'w') {
      const sx = e.up ? x + W - .6 : x + .6, tip = e.up ? Math.min(Y(hi) - 35, Y(4)) : Math.max(Y(lo) + 35, Y(4));
      out.push(ln(sx, Y(e.up ? lo : hi), sx, tip, 1.3));
      const f = e.d === 'e' ? 'f8' : e.d === 's' ? 'f16' : '';
      if (f) out.push(gl(f + (e.up ? 'u' : 'd'), sx - .6, tip));
    }
    return out.join('');
  }

  /* ties: a curve between two heads, or two half curves when the second is on the next line */
  function drawTies(evs, rowEnds) {
    const out = [], curve = (x1, x2, y, dir) => {
      const h = Math.min(9, 4 + (x2 - x1) * .08), m = (x1 + x2) / 2;
      out.push(`<path class="tie" d="M${r2(x1)} ${r2(y)}Q${r2(m)} ${r2(y + dir * h * 1.5)} ${r2(x2)} ${r2(y)}Q${r2(m)} ${r2(y + dir * (h * 1.5 + 3))} ${r2(x1)} ${r2(y)}Z"/>`);
    };
    evs.forEach((e, i) => {
      const to = evs[i + 1]; if (!e.tie || !to) return;
      e.notes.forEach((n, k) => {
        const dir = e.notes.length === 1 ? (e.up ? 1 : -1) : k < e.notes.length / 2 ? 1 : -1;
        const y = b => b - n.s * G / 2 + dir * 6.5, x1 = e.x + (e.d === 'w' ? 14 : 9), x2 = to.x + 3;
        if (to.row === e.row) curve(x1, x2, y(e.bot), dir);
        else { curve(x1, Math.max(rowEnds[e.row] - 2, x1 + 10), y(e.bot), dir); curve(to.x - 10, x2, y(to.bot), dir) }
      });
    });
    return out.join('');
  }

  function render(h, { key = '', time = '', max = 640, edit = false } = {}) {
    const K = keySig(key), T = timeSig(time), grand = !!h.lh;
    const hands = [measures(h.notes, T, 4, edit).list]; if (grand) hands.push(measures(h.bass, T, 3, edit).list);
    const N = Math.max(1, ...hands.map(x => x.length)), some = hands.some(x => x.some(m => m.ev.length));
    const bars = [];
    for (let i = 0; i < N; i++) {
      const ms = hands.map(x => x[i] || { ev: [], beats: 0 });
      ms.forEach((m, j) => engrave(m, K.alt, h.kn, j === 1));
      /* one column per moment when something starts, shared by both hands */
      const at = [...new Set(ms.flatMap(m => m.ev.map(e => Math.round(e.at * 1000))))].sort((a, b) => a - b);
      const end = Math.max(...ms.map(m => m.beats)) * 1000;
      const cols = at.map((t, c) => {
        const es = ms.flatMap(m => m.ev.filter(e => Math.round(e.at * 1000) === t)), gap = ((c + 1 < at.length ? at[c + 1] : end) - t) / 1000;
        return { t, pre: Math.max(0, ...es.map(e => (e.accW || 0) + (e.pitches && !e.up ? e.offW : 0))), sp: 22 + gap * 16 + (es.some(e => e.dot) ? 6 : 0) + Math.max(0, ...es.map(e => e.up ? e.offW || 0 : 0)) };
      });
      const fix = 12 + cols.reduce((a, c) => a + c.pre, 0), flex = cols.length ? cols.reduce((a, c) => a + c.sp, 0) : 60;
      bars.push({ ms, cols, fix, flex, dbl: ms.some(m => m.dbl) });
    }
    /* vertical room for the highest and lowest notes */
    const ext = hands.map((_, j) => { let lo = 0, hi = 8; for (const b of bars) for (const e of b.ms[j].ev) if (e.notes) { const a = e.notes[0].s, z = e.notes[e.notes.length - 1].s; lo = Math.min(lo, e.up ? a : a - 7); hi = Math.max(hi, e.up ? z + 7 : z) } return { lo, hi } });
    const padT = Math.max(34, (ext[0].hi - 8) * 5 + 8), padB = Math.max(34, -ext[ext.length - 1].lo * 5 + 8), mid = grand ? Math.max(46, -ext[0].lo * 5 + (ext[1].hi - 8) * 5 + 12) : 0;
    const rowH = padT + 40 + (grand ? mid + 40 : 0) + padB, left = grand ? 12 : 0;
    const headW = first => left + 36 + Math.abs(K.n) * 9.5 + (Math.abs(K.n) ? 6 : 0) + (first && T.known ? 12 + Math.max(T.num.length, T.den.length) * 12 : 0);
    /* wrap into lines at barlines */
    const rows = []; let row = null;
    for (const b of bars) {
      const w = b.fix + b.flex;
      if (!row || row.w + w > max) { row = { bars: [], head: headW(!rows.length), w: headW(!rows.length) }; rows.push(row) }
      row.bars.push(b); row.w += w;
    }
    const rowEnds = [], W = rows.length > 1 ? Math.max(max, ...rows.map(r => r.w)) : Math.max(row.w, 170), out = [];
    rows.forEach((r, ri) => {
      const flex = r.bars.reduce((a, b) => a + b.flex, 0), last = ri === rows.length - 1;
      const f = last && rows.length > 1 && r.w < W * .65 ? 1 : (W - r.w + flex) / flex, w = r.w - flex + flex * f;
      const y0 = ri * rowH + padT, bots = [y0 + 40]; if (grand) bots.push(y0 + 40 + mid + 40);
      rowEnds.push(w);
      const topY = y0, botY = bots[bots.length - 1];
      bots.forEach((bot, j) => {
        for (let i = 0; i < 5; i++) out.push(`<line x1="${left}" x2="${r2(w)}" y1="${bot - i * G}" y2="${bot - i * G}" stroke="currentColor" stroke-width="1" opacity=".7"/>`);
        let x = left + 5;
        out.push(j ? gl('f', x, bot - 3 * G) : gl('g', x, bot - G)); x = left + 36;
        const pos = SIGPOS[Math.sign(K.n)] || [];
        out.push(`<g class="ksig" data-n="${K.n}">`);
        for (let i = 0; i < Math.abs(K.n); i++) { out.push(gl(K.n > 0 ? 'sharp' : 'flat', x, bot - (pos[i] - (j ? 2 : 0)) * G / 2)); x += 9.5 }
        out.push('</g>');
        if (K.n) x += 6;
        if (!ri && T.known) for (const [str, yy] of [[T.num, bot - 3 * G], [T.den, bot - G]]) [...str].forEach((c, i, a) => out.push(gl('t' + c, x + i * 12 + (Math.max(T.num.length, T.den.length) - a.length) * 6, yy)));
      });
      if (grand) {
        out.push(ln(left, topY, left, botY, 1.3));
        out.push(`<path transform="translate(1 ${botY}) scale(${r2(8 / 82)} ${-(botY - topY) / 997})" d="${GL.brace}"/>`);
      }
      let x = r.head;
      for (const b of r.bars) {
        const x0 = x; x += 8; const xs = {};
        for (const c of b.cols) { x += c.pre; xs[c.t] = x; x += c.sp * f }
        x = x0 + b.fix + b.flex * f;
        b.ms.forEach((m, j) => {
          for (const e of m.ev) { e.x = xs[Math.round(e.at * 1000)]; e.row = ri; e.bot = bots[j]; out.push(drawEvent(e, e.x, e.bot)) }
          if (!m.ev.length && some) out.push(gl('rw', (x0 + x) / 2 - 5, bots[j] - 3 * G));
        });
        if (b.dbl) { out.push(ln(x - 5, topY, x - 5, botY, 1.2), ln(x - 1.5, topY, x - 1.5, botY, 3)) } else out.push(ln(x - .6, topY, x - .6, botY, 1.2));
      }
    });
    for (const list of hands) out.push(drawTies(list.flatMap(m => m.ev), rowEnds));
    const H = rowH * rows.length;
    return `<svg class="staff" viewBox="0 0 ${r2(W)} ${r2(H)}" style="width:calc(var(--staff,92px) * ${r2(W / BASE)});aspect-ratio:${r2(W)}/${r2(H)}" fill="currentColor" role="img" aria-label="Hook notation, ${N} measure${N > 1 ? 's' : ''}${K.known && key ? ', key of ' + String(key).replace(/[^\w#♯♭ ]/g, '') : ''}${grand ? ', both hands' : ''}">${out.join('')}</svg>`;
  }

  return { keySig, timeSig, tokens, parse, measures, check, adoptKey, transpose, render };
});
