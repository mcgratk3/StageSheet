const test=require('node:test');const assert=require('node:assert');
const Net=require('../src/net.js');const Src=require('../src/sources.js');const C=require('../src/chordcharts.js');const G=require('../src/suggest.js');
const w=ms=>new Promise(r=>setTimeout(r,ms));
const dz=(...t)=>({data:t.map(([title,name],id)=>({id,title,artist:{name},album:{title:''},duration:100}))});
const mk=o=>{const seen=[];const s=G.create({wait:10,slowWait:20,onUpdate:l=>seen.push(l),...o});return{s,seen,last:()=>seen[seen.length-1].map(x=>x.kind+':'+x.title)}};
test.beforeEach(async()=>{Net._clearCache();Src._reset();C._setIndex(async()=>({sha:'x',parts:{f:['p',false]},songs:[['Hallelujah','Cohen Leonard','f1'],['Halo','Beyonce','f2']]}));await C.load()});

test('matches the start of words in title or artist',()=>{
  assert.ok(G.score('let it b','Let It Be','The Beatles')>G.score('let it b','Do Not Let It Bother You','X'));
  assert.ok(G.score('beat let','Let It Be','The Beatles')>0);assert.equal(G.score('eat','Let It Be','The Beatles'),0);
  assert.ok(G.score('dont st','Don’t Stop','Y')>0);assert.ok(G.score('beyonce','Halo','Beyoncé')>0);
});
test('shows local songs at once, then the catalogue; the same song appears once',async()=>{
  Net._setJsonp(async()=>dz(['Hallelujah','Leonard Cohen'],['Hall of Fame','The Script']));
  const m=mk({library:()=>[{id:'1',title:'Hallway',artist:'Me'}]});
  m.s.type('hal');assert.deepEqual(m.last(),['mine:Hallway','chart:Halo','chart:Hallelujah']);
  await w(40);assert.deepEqual(m.last(),['mine:Hallway','found:Hallelujah','found:Hall of Fame','chart:Halo']);
});
test('fast typing sends one request, and late answers are ignored',async()=>{
  const asked=[];Net._setJsonp(async u=>{const q=decodeURIComponent(u.split('q=')[1]);asked.push(q);await w(q==='le'?60:5);return dz([q==='le'?'Leaving':'Let It Be','A'])});
  const m=mk({});m.s.type('le');await w(25);m.s.type('let');m.s.type('let i');m.s.type('let it');await w(90);
  assert.deepEqual(asked,['le','let it']);assert.deepEqual(m.last(),['found:Let It Be']);
});
test('Apple Music steps in when Deezer fails; everything down leaves local results',async()=>{
  Net._setJsonp(async u=>{if(u.includes('deezer'))throw new Error('x');return{results:[{kind:'song',trackId:1,trackName:'Halfway',artistName:'B'}]}});
  const m=mk({});m.s.type('half');await w(60);assert.deepEqual(m.last(),['found:Halfway']);
  Net._clearCache();Net._setJsonp(async()=>{throw new Error('x')});m.s.type('halo');await w(60);assert.deepEqual(m.last(),['chart:Halo']);
});
test('links and single letters get no suggestions; offline stays local',async()=>{
  let n=0;Net._setJsonp(async()=>{n++;return dz()});
  const m=mk({online:()=>false});for(const t of['h','https://open.spotify.com/track/1','halo'])m.s.type(t);await w(30);
  assert.deepEqual(m.seen.map(x=>x.length),[0,0,1]);assert.equal(n,0);
});
test('matches a chart credit to a catalogue credit',()=>{
  assert.ok(G.sameSong({title:'Hallelujah',artist:'Leonard Cohen'},{title:'Hallelujah',artist:'Cohen Leonard'}));
  assert.ok(!G.sameSong({title:'Hallelujah',artist:'Jeff Buckley'},{title:'Hallelujah',artist:'Cohen Leonard'}));
});
