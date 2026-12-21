const test=require('node:test');const assert=require('node:assert');
const Net=require('../src/net.js');const Src=require('../src/sources.js');const M=require('../src/metadata.js');
Net._spacing['musicbrainz.org']=0;
const itunesFix={results:[{kind:'song',trackId:1,trackName:'Hey Song',artistName:'The Band',collectionName:'LP',artworkUrl100:'https://a/100x100bb.jpg',trackTimeMillis:215000,releaseDate:'2001-05-01T00:00:00Z',trackViewUrl:'https://music.apple.com/x',previewUrl:'https://p'}]};
const mbFix={recordings:[{id:'11111111-1111-1111-1111-111111111111',title:'Hey Song',length:215500,'first-release-date':'2001-05-01','artist-credit':[{name:'The Band'}],releases:[{id:'r1',title:'LP'}],isrcs:['US123']},{id:'22222222-2222-2222-2222-222222222222',title:'Other',length:100000,'artist-credit':[{name:'X'}],releases:[]}]};
const dzTrack={id:77,title:'Hey Song',link:'https://www.deezer.com/track/77',duration:215,preview:'https://cdn-preview/x.mp3',artist:{name:'The Band'},album:{title:'LP',cover_medium:'https://dz/c.jpg'}};
const dzFix={data:[dzTrack]};
function mockFetch(map,log=[]){return async(url,o)=>{log.push({url,o});for(const[k,v]of Object.entries(map))if(url.includes(k)){if(v instanceof Error)throw v;return{ok:true,status:200,json:async()=>v}}return{ok:false,status:404,json:async()=>null}}}
function jsonp(map){return async url=>{for(const[k,v]of Object.entries(map))if(url.includes(k)){if(v instanceof Error)throw v;return v}return{}}}
test.beforeEach(()=>{Net._clearCache();Src._reset()});

test('parses query kinds',()=>{
  assert.equal(M.parseQuery('https://open.spotify.com/track/abc123?si=x').platform,'spotify');
  assert.equal(M.parseQuery('spotify:track:abc123').url,'https://open.spotify.com/track/abc123');
  assert.equal(M.parseQuery('https://youtu.be/dQw4w9WgXcQ').id,'dQw4w9WgXcQ');
  assert.equal(M.parseQuery('https://music.apple.com/us/album/x/123?i=456').id,'456');
  assert.equal(M.parseQuery('https://www.deezer.com/en/track/3135556').id,'3135556');
  assert.deepEqual(M.parseQuery('Hey Song - The Band'),{kind:'text',q:'Hey Song - The Band',title:'Hey Song',artist:'The Band'});
});
test('cleans video titles',()=>{assert.equal(M.cleanTitle('Hey Song (Official Music Video) [HD]'),'Hey Song')});
test('merges Apple Music, Deezer and MusicBrainz and removes duplicates',async()=>{
  Net._setJsonp(jsonp({'itunes.apple.com':itunesFix,'api.deezer.com/search':dzFix}));Net._setFetch(mockFetch({'musicbrainz.org':mbFix}));
  const r=await M.searchSongs('Hey Song - The Band');
  assert.equal(r.errors.length,0);assert.equal(r.results.length,2);
  const a=r.results[0];
  assert.equal(a.title,'Hey Song');assert.equal(a.duration,'3:35');assert.equal(a.released,'2001');assert.equal(a.isrc,'US123');
  assert.deepEqual(a.links.map(l=>l.name),['Apple Music','Deezer','MusicBrainz']);
  assert.deepEqual(a.providers,['itunes','deezer','musicbrainz']);
});
test('switched-off provider is not called',async()=>{
  const calls=[];Net._setJsonp(async u=>{calls.push(u);return u.includes('deezer')?dzFix:itunesFix});Net._setFetch(mockFetch({'musicbrainz.org':{recordings:[]}}));
  Src.setEnabled('deezer',false);
  await M.searchSongs('Hey Song');
  assert.ok(!calls.some(u=>u.includes('deezer')));
});
test('everything off gives a clear note',async()=>{
  for(const id of['itunes','deezer','musicbrainz'])Src.setEnabled(id,false);
  const r=await M.searchSongs('x');assert.match(r.note,/switched off/);
});
test('one provider failing still returns the others',async()=>{
  Net._setJsonp(async()=>{throw new Error('blocked')});Net._setFetch(mockFetch({'musicbrainz.org':mbFix}));
  const r=await M.searchSongs('Hey Song');
  assert.equal(r.results.length,2);assert.deepEqual(r.errors.map(e=>e.provider).sort(),['Apple Music','Deezer']);
});
test('Spotify link without sign-in falls back to oEmbed',async()=>{
  let term='';Net._setJsonp(async u=>{if(u.includes('itunes'))term=u;return u.includes('deezer')?{data:[]}:itunesFix});
  Net._setFetch(mockFetch({'open.spotify.com/oembed':{title:'Hey Song',author_name:'The Band'},'musicbrainz.org':{recordings:[]}}));
  const r=await M.searchSongs('https://open.spotify.com/track/abc');
  assert.match(r.note,/Spotify/);assert.match(decodeURIComponent(term),/Hey Song The Band/);assert.equal(r.results.length,1);
});
test('Deezer link looks the track up directly',async()=>{
  Net._setJsonp(jsonp({'api.deezer.com/track/77':{...dzTrack,bpm:118.4,isrc:'US9'}}));
  const r=await M.searchSongs('https://www.deezer.com/track/77');
  assert.equal(r.results[0].bpm,118);assert.equal(r.results[0].isrc,'US9');assert.match(r.note,/Deezer link/);
});
test('YouTube search uses the stored key',async()=>{
  Src.setKey('youtube','apiKey','K1');for(const id of['itunes','deezer','musicbrainz'])Src.setEnabled(id,false);
  const log=[];Net._setFetch(mockFetch({'googleapis.com/youtube/v3/search':{items:[{id:{videoId:'v1'},snippet:{title:'The Band - Hey Song (Live)',channelTitle:'TheBandVEVO',publishedAt:'2019-01-01'}}]}},log));
  const r=await M.searchSongs('Hey Song');
  assert.match(log[0].url,/key=K1/);assert.equal(r.results[0].title,'Hey Song');assert.equal(r.results[0].artist,'The Band');
});
test('Spotify search sends the bearer token and caps limit at 10',async()=>{
  const store=new Map();global.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  delete require.cache[require.resolve('../src/metadata.js')];
  // reload with storage present
  const M2=require('../src/metadata.js');
  Src.setKey('spotify','clientId','cid');store.set('ss.spotify.token',JSON.stringify({access:'TOK',refresh:'R',exp:Date.now()+3600e3}));
  assert.equal(Src.isReady('spotify'),true);
  const log=[];Net._setFetch(mockFetch({'api.spotify.com/v1/search':{tracks:{items:[{id:'s1',name:'Hey Song',artists:[{name:'The Band'}],album:{name:'LP',images:[{url:'big'},{url:'mid'}],release_date:'2001-01-01'},duration_ms:215000,external_ids:{isrc:'US1'},external_urls:{spotify:'https://open.spotify.com/track/s1'}}]}}},log));
  const r=await M2.searchSongs('Hey Song',{providers:[M2.providers.spotify]});
  assert.equal(log[0].o.headers.Authorization,'Bearer TOK');assert.match(log[0].url,/limit=10/);
  assert.equal(r.results[0].artwork,'mid');assert.equal(r.results[0].isrc,'US1');
  delete global.localStorage;
});
test('enrich adds tempo and preview from Deezer by ISRC',async()=>{
  Net._setJsonp(jsonp({'api.deezer.com/track/isrc:US123':{...dzTrack,bpm:120}}));
  const s=await M.enrich({id:'mb:1',provider:'musicbrainz',title:'Hey Song',artist:'The Band',isrc:'US123',bpm:0,preview:''});
  assert.equal(s.bpm,120);assert.equal(s.preview,'https://cdn-preview/x.mp3');
});
test('a web page link gives a pointer to Import from a link',async()=>{
  const r=await M.searchSongs('https://example.com/song');
  assert.equal(r.results.length,0);assert.match(r.note,/Import from a link/);
});
test('enrich uses the Deezer id kept from a merged result',async()=>{
  Net._setJsonp(jsonp({'itunes.apple.com':itunesFix,'api.deezer.com/search':dzFix,'api.deezer.com/track/77':{...dzTrack,bpm:101}}));Net._setFetch(mockFetch({'musicbrainz.org':{recordings:[]}}));
  const r=await M.searchSongs('Hey Song - The Band');assert.equal(r.results[0].ids.deezer,'deezer:77');
  assert.equal((await M.enrich(r.results[0])).bpm,101);
});
