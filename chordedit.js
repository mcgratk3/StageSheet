/* StageSheet whole-sheet chord edits (SSChordEdit).
 *   count(body, 'Am')               how many times that exact chord is written
 *   replaceAll(body, 'Am', 'C')     → { body, count }; an empty new name removes them
 * Only the exact chord matches: Am leaves Am7 and Am/G alone. Section labels, notes, hooks and
 * tab blocks are skipped.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SSChordEdit = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const norm = c => String(c || '').trim().replace(/♯/g, '#').replace(/♭/g, 'b');
  function replaceAll(body, from, to) {
    const want = norm(from), name = String(to || '').replace(/[[\]\n]/g, '').trim(); let n = 0, tab = false;
    if (!want) return { body: String(body || ''), count: 0 };
    const out = String(body || '').split('\n').map(line => {
      const t = line.trim();
      if (/^\{\s*(sot|start_of_tab)\b/i.test(t)) tab = true;
      if (/^\{\s*(eot|end_of_tab)\b/i.test(t)) { tab = false; return line }
      if (tab || /^(#|\{)/.test(t)) return line;
      return line.replace(/\[([^\]]*)\]/g, (m, c) => { if (norm(c) !== want) return m; n++; return name ? '[' + name + ']' : '' });
    });
    return { body: out.join('\n'), count: n };
  }
  return { replaceAll, count: (body, chord) => replaceAll(body, chord, chord).count };
});
