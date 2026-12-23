/* StageSheet network layer (SSNet).
 * Every module that talks to the internet goes through here, so caching,
 * rate limits, timeouts and "this site blocks browser access" errors are
 * handled the same way everywhere. No server: calls go from the browser.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SSNet = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DAY = 24 * 3600 * 1000;
  const mem = new Map();
  const store = (() => { try { return typeof localStorage !== 'undefined' ? localStorage : null } catch (e) { return null } })();
  let fetchImpl = (typeof fetch !== 'undefined') ? fetch.bind(globalThis) : null;
  let jsonpImpl = null;
  /* per-host spacing between requests (MusicBrainz asks for 1 per second) */
  const SPACING = { 'musicbrainz.org': 1100 };
  const last = new Map();

  class NetError extends Error {
    constructor(message, code, status) { super(message); this.code = code; this.status = status || 0 }
  }

  function cacheGet(k, ttl) {
    if (mem.has(k)) { const v = mem.get(k); if (Date.now() - v.t < ttl) return v.d }
    try { const v = store && JSON.parse(store.getItem('ss.cache.' + k) || 'null'); if (v && Date.now() - v.t < ttl) { mem.set(k, v); return v.d } } catch (e) {}
    return undefined;
  }
  function cacheSet(k, d, persist = true) {
    const v = { t: Date.now(), d }; mem.set(k, v);
    if (!persist) return;
    try { store && store.setItem('ss.cache.' + k, JSON.stringify(v)) } catch (e) { pruneCache() }
  }
  /* if storage fills up, drop the oldest cached responses (never user data) */
  function pruneCache() {
    if (!store) return;
    try {
      const keys = []; for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k && k.startsWith('ss.cache.')) keys.push(k) }
      keys.map(k => { let t = 0; try { t = JSON.parse(store.getItem(k)).t } catch (e) {} return { k, t } }).sort((a, b) => a.t - b.t).slice(0, Math.ceil(keys.length / 2)).forEach(x => store.removeItem(x.k));
    } catch (e) {}
  }
  async function pace(url) {
    let host = ''; try { host = new URL(url).hostname.replace(/^www\./, '') } catch (e) { return }
    const gap = SPACING[host]; if (!gap) return;
    const now = Date.now(), next = Math.max(now, (last.get(host) || 0) + gap);
    last.set(host, next);
    if (next > now) await new Promise(r => setTimeout(r, next - now));
  }
  /* one request with timeout and clear error codes:
   *  blocked  the site doesn't allow pages on other sites to read it (CORS)
   *  offline  no connection
   *  timeout  too slow
   *  http     the site answered with an error status */
  async function request(url, { headers = {}, method = 'GET', body, timeout = 15000 } = {}) {
    if (!fetchImpl) throw new NetError('No network in this view', 'offline');
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new NetError('You are offline', 'offline');
    await pace(url);
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = ctl && setTimeout(() => ctl.abort(), timeout);
    let r;
    try { r = await fetchImpl(url, { method, headers, body, signal: ctl && ctl.signal }) }
    catch (e) {
      if (e && e.name === 'AbortError') throw new NetError('Timed out', 'timeout');
      if (e instanceof NetError) throw e;
      throw new NetError('That site does not allow apps to read it directly', 'blocked');
    } finally { t && clearTimeout(t) }
    return r;
  }
  async function getJSON(url, { cache = true, ttl = 7 * DAY, headers = {}, timeout } = {}) {
    if (cache) { const c = cacheGet(url, ttl); if (c !== undefined) return c }
    const r = await request(url, { headers: { Accept: 'application/json', ...headers }, timeout });
    if (r.status === 404) return null;
    if (!r.ok) throw new NetError('HTTP ' + r.status, 'http', r.status);
    const d = await r.json();
    if (cache) cacheSet(url, d);
    return d;
  }
  async function getText(url, { cache = false, ttl = DAY, headers = {}, timeout } = {}) {
    if (cache) { const c = cacheGet('t:' + url, ttl); if (c !== undefined) return c }
    const r = await request(url, { headers, timeout });
    if (!r.ok) throw new NetError('HTTP ' + r.status, 'http', r.status);
    const type = (r.headers && r.headers.get && r.headers.get('content-type')) || '';
    const text = await r.text();
    const out = { text, type };
    if (cache) cacheSet('t:' + url, out);
    return out;
  }
  async function getBytes(url, { timeout = 30000 } = {}) {
    const r = await request(url, { timeout });
    if (!r.ok) throw new NetError('HTTP ' + r.status, 'http', r.status);
    return r.arrayBuffer();
  }
  async function postForm(url, data, { headers = {} } = {}) {
    const body = Object.entries(data).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
    const r = await request(url, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers } });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new NetError((d && (d.error_description || d.error)) || 'HTTP ' + r.status, 'http', r.status);
    return d;
  }
  /* JSONP for APIs that don't send CORS headers but do support callbacks (iTunes, Deezer) */
  function jsonp(url, { cache = true, ttl = 7 * DAY, param = 'callback', persist = true } = {}) {
    if (cache) { const c = cacheGet(url, ttl); if (c !== undefined) return Promise.resolve(c) }
    if (jsonpImpl) return Promise.resolve(jsonpImpl(url)).then(d => { if (cache) cacheSet(url, d, persist); return d });
    if (typeof document === 'undefined') return Promise.reject(new NetError('No network in this view', 'offline'));
    return new Promise((ok, no) => {
      const cb = 'ssjp' + Math.random().toString(36).slice(2);
      const s = document.createElement('script');
      const t = setTimeout(() => { cleanup(); no(new NetError('Timed out', 'timeout')) }, 12000);
      function cleanup() { clearTimeout(t); delete window[cb]; s.remove() }
      window[cb] = d => { cleanup(); if (cache) cacheSet(url, d, persist); ok(d) };
      s.onerror = () => { cleanup(); no(new NetError('Could not reach the service', 'blocked')) };
      s.src = url + (url.includes('?') ? '&' : '?') + param + '=' + cb;
      document.head.append(s);
    });
  }
  /* run several providers at once; keep whatever succeeds, report the rest */
  async function settleAll(tasks) {
    const settled = await Promise.allSettled(tasks.map(t => Promise.resolve().then(t.run)));
    const results = [], errors = [];
    settled.forEach((s, i) => {
      if (s.status === 'fulfilled') results.push(...(s.value || []));
      else errors.push({ provider: tasks[i].name, message: (s.reason && s.reason.message) || 'failed', code: s.reason && s.reason.code });
    });
    return { results, errors };
  }

  return {
    NetError, request, getJSON, getText, getBytes, postForm, jsonp, settleAll,
    enc: encodeURIComponent,
    fmtDur: ms => { if (!ms) return ''; const s = Math.round(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') },
    _setFetch(f) { fetchImpl = f }, _setJsonp(f) { jsonpImpl = f }, _clearCache() { mem.clear(); last.clear() }, _spacing: SPACING
  };
});
