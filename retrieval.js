/* StageSheet authorized content retrieval (SSRetrieval).
 * The only module that downloads song content. Before fetching it checks that
 * the source allows it; when it doesn't, it says why and returns the page link
 * so the user can open it and paste (user import handles the rest).
 *
 *   getContent(arrangement)   content from a discovery result (provider must allow direct import)
 *   fetchUrl(url)             a ChordPro / text / page link the user supplies
 *   fetchPreview(url)         a 30-second catalogue preview, for key and chord detection
 * Every result is raw content: { raw, format, meta, url, provider, attribution, permissions }.
 * Turning it into a song is normalize.js.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./net.js'), require('./discovery.js'));
  else root.SSRetrieval = factory(root.SSNet, root.SSDiscovery);
})(typeof self !== 'undefined' ? self : this, function (Net, Discovery) {
  'use strict';

  class RetrievalError extends Error {
    constructor(message, code, url) { super(message); this.code = code; this.url = url || '' }
  }

  async function getContent(a) {
    const p = Discovery.get(a.provider);
    if (!p) throw new RetrievalError('That source is no longer set up', 'missing');
    if (!p.supportsDirectImport() || !a.directImport) {
      const perm = p.getImportPermissions();
      throw new RetrievalError(p.name + ': ' + perm.reason + ' Open the page, copy what you need, and paste it in.', 'link-only', a.url);
    }
    const c = await p.getArrangementContent(a.id);
    return { ...c, permissions: c.permissions || p.getImportPermissions(), attribution: c.attribution || p.getSourceAttribution() };
  }

  /* Sites whose terms forbid automated copying. StageSheet won't fetch them even
   * if the user pastes a link; it explains and offers copy and paste instead. */
  const NO_FETCH = [
    [/(^|\.)ultimate-guitar\.com$/, 'Ultimate Guitar\'s terms forbid automated copying'],
    [/(^|\.)songsterr\.com$/, 'Songsterr\'s tabs are licensed and its terms forbid copying'],
    [/(^|\.)chordify\.net$/, 'Chordify\'s terms forbid copying its charts'],
    [/(^|\.)e-chords\.com$/, 'E-Chords\' terms don\'t allow automated copying'],
    [/(^|\.)genius\.com$/, 'Genius doesn\'t allow automated copying of lyrics'],
    [/(^|\.)azlyrics\.com$/, 'AZLyrics forbids automated access'],
    [/(^|\.)musixmatch\.com$/, 'Musixmatch lyrics are licensed for its own apps only'],
    [/(^|\.)(open\.)?spotify\.com$/, 'Spotify links identify a song; use them in Find a song'],
    [/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube links identify a song; use them in Find a song']
  ];
  /* rewrite share links to the raw file so ChordPro on GitHub, Gist and Dropbox imports cleanly */
  function rawUrl(u) {
    let m;
    if ((m = u.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/))) return 'https://raw.githubusercontent.com/' + m[1] + '/' + m[2] + '/' + m[3];
    if ((m = u.match(/^https:\/\/gist\.github\.com\/([^/]+)\/([0-9a-f]+)\/?$/))) return 'https://gist.githubusercontent.com/' + m[1] + '/' + m[2] + '/raw';
    if (/^https:\/\/(www\.)?dropbox\.com\//.test(u)) return u.replace(/([?&])dl=0/, '$1dl=1').replace(/^https:\/\/(www\.)?dropbox\.com/, 'https://dl.dropboxusercontent.com');
    return u;
  }
  function checkUrl(url) {
    let u; try { u = new URL(String(url || '').trim()) } catch (e) { throw new RetrievalError('That isn\'t a web link', 'invalid') }
    if (u.protocol !== 'https:') throw new RetrievalError('Use a secure (https) link', 'invalid');
    for (const [re, why] of NO_FETCH) if (re.test(u.hostname)) throw new RetrievalError(why + '. Open the page, copy the sheet, and paste it in.', 'not-allowed', u.href);
    return u.href;
  }
  const extFormat = u => /\.(cho|chopro|chordpro|crd|pro)(\?|$)/i.test(u) ? 'chordpro' : /\.lrc(\?|$)/i.test(u) ? 'lrc' : 'auto';

  async function fetchUrl(url) {
    const orig = checkUrl(url), target = rawUrl(orig);
    let r;
    try { r = await Net.getText(target, { timeout: 15000 }) }
    catch (e) {
      if (e.code === 'blocked') throw new RetrievalError('That site doesn\'t let other apps read its pages (a browser safety rule). Open it, copy the sheet, and paste it in.', 'blocked', orig);
      if (e.code === 'http' && (e.status === 401 || e.status === 403)) throw new RetrievalError('That page needs a sign-in or is private.', 'denied', orig);
      if (e.code === 'http' && e.status === 404) throw new RetrievalError('Nothing at that link.', 'missing', orig);
      throw new RetrievalError(e.message || 'Could not load that link', e.code || 'failed', orig);
    }
    if (/^(audio|video|image)\//.test(r.type)) throw new RetrievalError('That link is ' + r.type.split('/')[0] + ', not a song sheet. Save it and use Open a file or From a recording.', 'type', orig);
    if (/application\/pdf/.test(r.type)) throw new RetrievalError('That link is a PDF. Download it, then use Open a file.', 'type', orig);
    if (!r.text.trim()) throw new RetrievalError('That page is empty.', 'empty', orig);
    let host = ''; try { host = new URL(orig).hostname.replace(/^www\./, '') } catch (e) {}
    return {
      raw: r.text, contentType: r.type, format: /html/.test(r.type) ? 'html' : extFormat(target), meta: {}, url: orig, provider: host,
      attribution: { name: host, url: orig, text: 'Imported from ' + host }, permissions: { directImport: true, reason: 'A link you chose to import.' }
    };
  }

  /* catalogue previews (Apple Music, Deezer): bytes for decoding, or a clear reason */
  async function fetchPreview(url) {
    if (!/^https:\/\//.test(url || '')) throw new RetrievalError('This song has no preview', 'missing');
    try { return await Net.getBytes(url, { timeout: 30000 }) }
    catch (e) {
      if (e.code === 'blocked') throw new RetrievalError('The preview server doesn\'t let apps read its audio. Use Add chords from a recording with your own copy of the song.', 'blocked', url);
      throw new RetrievalError('Could not load the preview: ' + (e.message || e), e.code || 'failed', url);
    }
  }

  return { getContent, fetchUrl, fetchPreview, checkUrl, rawUrl, RetrievalError, NO_FETCH };
});
