/* StageSheet source registry (SSSources).
 * Every provider registers here with a description of what it does and what
 * it needs. The user can switch each one on or off, enter keys, and add their
 * own chord-site links. Settings live on this device only ('ss.sources'):
 * keys are never synced, backed up or put in the code.
 *
 * Provider shape:
 *   id, name, kind: 'metadata' | 'arrangement'
 *   about: one line shown in Settings
 *   defaultOn: boolean
 *   needs: [{ key, label, help, secret }]   values the user must enter
 *   signIn: optional { label, start(), signedIn(), signOut() }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SSSources = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const KEY = 'ss.sources';
  const store = (() => { try { return typeof localStorage !== 'undefined' ? localStorage : null } catch (e) { return null } })();
  const reg = new Map();
  const listeners = new Set();
  let cfg = load();

  function load() {
    let c = {};
    try { c = JSON.parse((store && store.getItem(KEY)) || '{}') || {} } catch (e) {}
    return { enabled: c.enabled || {}, keys: c.keys || {}, templates: Array.isArray(c.templates) ? c.templates : [] };
  }
  function save() {
    try { store && store.setItem(KEY, JSON.stringify(cfg)) } catch (e) {}
    listeners.forEach(f => { try { f() } catch (e) {} });
  }

  function register(p) {
    if (!p || !p.id || !p.kind) throw new Error('Provider needs id and kind');
    reg.set(p.id, p);
    return p;
  }
  function unregister(id) { reg.delete(id) }
  const get = id => reg.get(id);
  function keysOf(id) { return cfg.keys[id] || {} }
  function missing(p) { return (p.needs || []).filter(n => !String(keysOf(p.id)[n.key] || '').trim()) }
  function isEnabled(p) { p = typeof p === 'string' ? reg.get(p) : p; if (!p) return false; return p.id in cfg.enabled ? !!cfg.enabled[p.id] : p.defaultOn !== false }
  /* ready = switched on and has everything it needs */
  function isReady(p) { p = typeof p === 'string' ? reg.get(p) : p; return !!p && isEnabled(p) && !missing(p).length && (!p.ready || p.ready()) }
  function status(p) {
    if (!isEnabled(p)) return { state: 'off', text: 'Off' };
    const m = missing(p); if (m.length) return { state: 'needs', text: 'Needs ' + m.map(x => x.label).join(', ') };
    if (p.ready && !p.ready()) return { state: 'needs', text: (p.signIn && p.signIn.label) || 'Not ready' };
    return { state: 'on', text: 'On' };
  }
  function list(kind, { all = false } = {}) {
    const out = [...reg.values()].filter(p => !kind || p.kind === kind);
    return all ? out : out.filter(isReady);
  }
  function setEnabled(id, on) { cfg.enabled[id] = !!on; save() }
  function setKey(id, key, value) { cfg.keys[id] = { ...keysOf(id), [key]: String(value || '').trim() }; if (!cfg.keys[id][key]) delete cfg.keys[id][key]; save() }

  /* user link templates: https URL with {query} {title} {artist} */
  function validTemplate(url) { return /^https:\/\/[^\s{}]+\.[^\s]*\{(query|title|artist)\}/.test(String(url || '')) }
  function addTemplate({ name, url, kind = 'Chords' }) {
    name = String(name || '').trim(); url = String(url || '').trim();
    if (!name) throw new Error('Give the site a name');
    if (!validTemplate(url)) throw new Error('Use an https link containing {query}, {title} or {artist}');
    const t = { id: 'tpl-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, url, kind };
    cfg.templates.push(t); save(); return t;
  }
  function removeTemplate(id) { cfg.templates = cfg.templates.filter(t => t.id !== id); save() }
  const templates = () => cfg.templates.slice();
  function fillTemplate(url, song) {
    const e = encodeURIComponent, t = song.title || '', a = song.artist || '';
    return url.replace(/\{query\}/g, e((t + ' ' + a).trim())).replace(/\{title\}/g, e(t)).replace(/\{artist\}/g, e(a));
  }

  return {
    register, unregister, get, list, isEnabled, isReady, status, missing, setEnabled, setKey, keysOf,
    addTemplate, removeTemplate, templates, fillTemplate, validTemplate,
    onChange(f) { listeners.add(f); return () => listeners.delete(f) },
    _reset(c) { cfg = c ? { enabled: {}, keys: {}, templates: [], ...c } : { enabled: {}, keys: {}, templates: [] } },
    _reload() { cfg = load() }
  };
});
