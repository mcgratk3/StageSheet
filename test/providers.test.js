const test=require('node:test');const assert=require('node:assert');
const S=require('../src/providers.js');
const itunesFix={results:[{kind:'song',trackId:1,trackName:'Hey Song',artistName:'The Band',collectionName:'LP',artworkUrl100:'https://a/100x100bb.jpg',trackTimeMillis:215000,releaseDate:'2001-05-01T00:00:00Z',trackViewUrl:'https://music.apple.com/x',previewUrl:'https://p'}]};
const mbFix={recordings:[{id:'11111111-1111-1111-1111-111111111111',title:'Hey Song',length:215500,'first-release-date':'2001-05-01','artist-credit':[{name:'The Band'}],releases:[{id:'r1',title:'LP'}],isrcs:['US123']},{id:'22222222-2222-2222-2222-222222222222',title:'Other',length:100000,'artist-credit':[{name:'X'}],releases:[]}]};
function mockFetch(map){return async url=>{for(const[k,v]of Object.entries(map))if(url.includes(k)){if(v instanceof Error)throw v;return{ok:true,status:200,json:async()=>v}}return{ok:false,status:404,json:async()=>null}}}
test.beforeEach(()=>{S._clearCache()});

test('parses query kinds',()=>{
  assert.equal(S.parseQuery('https://open.spotify.com/track/abc123?si=x').platform,'spotify');
  assert.equal(S.parseQuery('https://youtu.be/dQw4w9WgXcQ').id,'dQw4w9WgXcQ');
  assert.equal(S.parseQuery('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3').platform,'youtube');
  assert.equal(S.parseQuery('https://music.apple.com/us/album/x/123?i=456').id,'456');
  assert.deepEqual(S.parseQuery('Hey Song - The Band'),{kind:'text',q:'Hey Song - The Band',title:'Hey Song',artist:'The Band'});
  assert.equal(S.parseQuery('just words').kind,'text');
});
test('cleans video titles',()=>{assert.equal(S.cleanTitle('Hey Song (Official Music Video) [HD]'),'Hey Song')});

test('merges providers and removes duplicates',async()=>{
  S._setJsonp(async()=>itunesFix);S._setFetch(mockFetch({'musicbrainz.org':mbFix}));
  const r=await S.searchSongs('Hey Song - The Band');
  assert.equal(r.errors.length,0);
  assert.equal(r.results.length,2);
  const a=r.results[0];
  assert.equal(a.title,'Hey Song');assert.equal(a.duration,'3:35');assert.equal(a.released,'2001');
  assert.equal(a.artwork,'https://a/300x300bb.jpg');assert.equal(a.isrc,'US123');
  assert.deepEqual(a.links.map(l=>l.name),['Apple Music','MusicBrainz']);
});
test('one provider failing still returns the others (partial success)',async()=>{
  S._setJsonp(async()=>{throw new Error('blocked')});S._setFetch(mockFetch({'musicbrainz.org':mbFix}));
  const r=await S.searchSongs('Hey Song');
  assert.equal(r.results.length,2);assert.equal(r.errors[0].provider,'Apple Music');
});
test('Spotify link resolves through oEmbed then searches',async()=>{
  let term='';S._setJsonp(async u=>{term=u;return itunesFix});
  S._setFetch(mockFetch({'open.spotify.com/oembed':{title:'Hey Song',author_name:'The Band'},'musicbrainz.org':{recordings:[]}}));
  const r=await S.searchSongs('https://open.spotify.com/track/abc');
  assert.match(r.note,/Spotify/);assert.match(decodeURIComponent(term),/Hey Song The Band/);assert.equal(r.results.length,1);
});
test('unreadable link gives a clear note, no fake results',async()=>{
  S._setFetch(mockFetch({}));S._setJsonp(async()=>({results:[]}));
  const r=await S.searchSongs('https://example.com/song');
  assert.equal(r.results.length,0);assert.match(r.note,/Type the title/);
});
test('LRC parsing and import keeps timing',()=>{
  const lrc='[00:12.50]First line\n[00:15.00]Second line\n[00:40.00]\n[00:45.10]Third line';
  assert.deepEqual(S.parseLRC(lrc).map(x=>x.t),[12.5,15,40,45.1]);
  const a=S.lrcToArrangement({id:9,trackName:'T',artistName:'A',syncedLyrics:lrc,plainLyrics:'x'});
  assert.equal(a.body,'First line\nSecond line\n\nThird line');
  assert.deepEqual(a.sync,[{t:12.5,text:'First line'},{t:15,text:'Second line'},{t:45.1,text:'Third line'}]);
  assert.equal(a.source.format,'lrc');assert.equal(a.attribution.name,'LRCLIB');
});
test('arrangement search: LRCLIB results plus link-only sources',async()=>{
  S._setFetch(mockFetch({'lrclib.net/api/search':[{id:5,trackName:'Hey Song',artistName:'The Band',albumName:'LP',duration:215,plainLyrics:'a\nb',syncedLyrics:'[00:01.00]a'}]}));
  const r=await S.searchArrangements({title:'Hey Song',artist:'The Band'});
  const l=r.results.find(x=>x.provider==='lrclib');
  assert.equal(l.type,'Timed lyrics');assert.equal(l.directImport,true);assert.equal(l.duration,'3:35');
  const ug=r.results.find(x=>x.provider==='ug');
  assert.equal(ug.directImport,false);assert.match(ug.url,/ultimate-guitar\.com\/search\.php.*Hey%20Song/);
  await assert.rejects(S.arrangementProviders.find(p=>p.id==='ug').getArrangementContent('x'),/does not allow automatic import/);
});
test('every arrangement provider implements the full interface',()=>{
  for(const p of S.arrangementProviders)for(const f of['searchArrangements','getArrangementMetadata','getArrangementContent','supportsDirectImport','getSourceAttribution','getImportPermissions'])assert.equal(typeof p[f],'function',p.id+'.'+f);
});
test('lyrics provider down: error reported, link sources still listed',async()=>{
  S._setFetch(mockFetch({'lrclib.net':new Error('offline')}));
  const r=await S.searchArrangements({title:'X',artist:''});
  assert.equal(r.errors[0].provider,'LRCLIB');assert.ok(r.results.length>=5);
});
