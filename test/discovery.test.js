const test=require('node:test');const assert=require('node:assert');
const Net=require('../src/net.js');const Src=require('../src/sources.js');const D=require('../src/discovery.js');const R=require('../src/retrieval.js');const N=require('../src/normalize.js');
function mockFetch(map){return async url=>{for(const[k,v]of Object.entries(map))if(url.includes(k)){if(v instanceof Error)throw v;if(v&&v.__text!==undefined)return{ok:true,status:200,headers:{get:()=>v.type||'text/plain'},text:async()=>v.__text};return{ok:true,status:200,json:async()=>v}}return{ok:false,status:404,json:async()=>null,headers:{get:()=>''},text:async()=>''}}}
test.beforeEach(()=>{Net._clearCache();Src._reset()});
const lr={id:5,trackName:'Hey Song',artistName:'The Band',albumName:'LP',duration:215,plainLyrics:'First line\nSecond line',syncedLyrics:'[00:12.50]First line\n[00:15.00]Second line'};

test('every arrangement provider implements the full interface',()=>{
  Src.addTemplate({name:'Mine',url:'https://x.example/{query}'});
  for(const p of D.providers({all:true}))for(const f of['searchArrangements','getArrangementMetadata','getArrangementContent','supportsDirectImport','getSourceAttribution','getImportPermissions'])assert.equal(typeof p[f],'function',p.id+'.'+f);
});
test('LRCLIB results plus link-only sources, timed first',async()=>{
  Net._setFetch(mockFetch({'lrclib.net/api/search':[{...lr,id:4,syncedLyrics:null},lr]}));
  const r=await D.searchArrangements({title:'Hey Song',artist:'The Band',durationMs:215000});
  assert.equal(r.direct[0].type,'Timed lyrics');assert.equal(r.direct.length,2);
  const ug=r.links.find(x=>x.provider==='ug');assert.match(ug.url,/ultimate-guitar\.com\/search\.php.*Hey%20Song/);assert.match(ug.reason,/terms/);
});
test('user link templates show up and can be switched off',async()=>{
  const t=Src.addTemplate({name:'Mine',url:'https://x.example/s?q={title}'});
  Net._setFetch(mockFetch({'lrclib.net':[]}));
  let r=await D.searchArrangements({title:'Hey',artist:''});
  assert.equal(r.links.find(x=>x.source==='Mine').url,'https://x.example/s?q=Hey');
  Src.setEnabled(t.id,false);Src.setEnabled('ug',false);
  r=await D.searchArrangements({title:'Hey',artist:''});
  assert.ok(!r.links.some(x=>x.source==='Mine'||x.provider==='ug'));
});
test('lyrics source down: error reported, links still listed',async()=>{
  Net._setFetch(mockFetch({'lrclib.net':new Error('offline')}));
  const r=await D.searchArrangements({title:'X',artist:''});
  assert.equal(r.errors[0].provider,'LRCLIB');assert.ok(r.links.length>=5);
});
test('retrieval: direct import goes through, link-only explains why',async()=>{
  Net._setFetch(mockFetch({'lrclib.net/api/get/5':lr}));
  const c=await R.getContent({id:'lrclib:5',provider:'lrclib',directImport:true});
  assert.equal(c.format,'lrc');assert.equal(c.attribution.name,'LRCLIB');assert.equal(c.permissions.directImport,true);
  const d=N.toDocument(c);
  assert.equal(d.body,'First line\nSecond line');assert.deepEqual(d.sync,[{t:12.5,text:'First line'},{t:15,text:'Second line'}]);assert.equal(d.title,'Hey Song');assert.equal(d.source.provider,'LRCLIB');
  await assert.rejects(R.getContent({id:'ug:x',provider:'ug',directImport:false,url:'https://u'}),e=>e.code==='link-only'&&/terms forbid/.test(e.message)&&e.url==='https://u');
});
test('retrieval: link import of a ChordPro file on GitHub',async()=>{
  Net._setFetch(mockFetch({'raw.githubusercontent.com/me/songs/main/hey.cho':{__text:'{title: Hey Song}\n{artist: The Band}\n{key: G}\n[G]Hello [C]there'}}));
  const c=await R.fetchUrl('https://github.com/me/songs/blob/main/hey.cho');
  assert.equal(c.format,'chordpro');assert.equal(c.url,'https://github.com/me/songs/blob/main/hey.cho');
  const d=N.toDocument(c);assert.equal(d.title,'Hey Song');assert.equal(d.key,'G');assert.equal(d.body,'[G]Hello [C]there');
});
test('retrieval: HTML page uses the <pre> chord sheet',async()=>{
  Net._setFetch(mockFetch({'songs.example.org':{__text:'<html><head><title>Hey Song - The Band | Songbook</title></head><body><nav>menu</nav><pre>G        C\nHello my friend</pre></body></html>',type:'text/html; charset=utf-8'}}));
  const d=N.toDocument(await R.fetchUrl('https://songs.example.org/hey'));
  assert.equal(d.body,'[G]Hello my [C]friend');assert.equal(d.title,'Hey Song - The Band');assert.match(d.source.format,/^html:/);
});
test('retrieval: restricted sites and CORS blocks get specific reasons',async()=>{
  await assert.rejects(R.fetchUrl('https://tabs.ultimate-guitar.com/tab/x'),e=>e.code==='not-allowed'&&/Ultimate Guitar/.test(e.message));
  await assert.rejects(R.fetchUrl('http://x.com/a'),/https/);
  Net._setFetch(async()=>{throw new TypeError('Failed to fetch')});
  await assert.rejects(R.fetchUrl('https://somesite.example/song'),e=>e.code==='blocked'&&/copy the sheet/.test(e.message));
});
test('retrieval: preview blocked by the server falls back with a reason',async()=>{
  Net._setFetch(async()=>{throw new TypeError('Failed to fetch')});
  await assert.rejects(R.fetchPreview('https://cdn/x.mp3'),e=>e.code==='blocked'&&/Add chords from a recording/.test(e.message));
  await assert.rejects(R.fetchPreview(''),e=>e.code==='missing');
});
