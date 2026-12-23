// Stagesheet offline cache. Version changes on every build so updates arrive on next open.
const CACHE='stagesheet-629e2d70c9';
const SHELL=['./','./index.html','./manifest.webmanifest','./icon-180.png','./icon-192.png','./icon-512.png','./net.js','./sources.js','./glyphs.js','./staff.js','./chordedit.js','./parser.js','./normalize.js','./metadata.js','./discovery.js','./retrieval.js','./userimport.js','./analysis.js','./transcribe.js','./chordcharts.js','./suggest.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n!==CACHE&&n.startsWith('stagesheet-')).map(n=>caches.delete(n)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;
  const url=new URL(r.url);
  const isFont=/fonts\.(googleapis|gstatic)\.com$|cdnjs\.cloudflare\.com$|cdn\.jsdelivr\.net$/.test(url.hostname);
  if(url.origin!==location.origin&&!isFont)return;
  // cache first, refresh in the background
  e.respondWith(caches.open(isFont?'stagesheet-fonts':CACHE).then(async c=>{
    const hit=await c.match(r,{ignoreSearch:!isFont});
    const net=fetch(r).then(res=>{if(res&&(res.ok||res.type==='opaque'))c.put(r,res.clone());return res}).catch(()=>hit);
    return hit||net;
  }));
});
