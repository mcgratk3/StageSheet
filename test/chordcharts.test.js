const test=require('node:test');const assert=require('node:assert');
const Net=require('../src/net.js');const Src=require('../src/sources.js');const C=require('../src/chordcharts.js');const D=require('../src/discovery.js');const R=require('../src/retrieval.js');const N=require('../src/normalize.js');const P=require('../src/parser.js');
const idx={sha:'abc',parts:{i:['partitions/iso/jams/iso_',true],f:['partitions/ireal/jams-converted/ir_',false]},songs:[['Hey Song','The Band','i1'],['Hey Song','Band The (Writer)','f2',96],['Hey Song (Live)','Someone Else','f3'],['Other Tune','Pat Writer','f4']]};
const obs=l=>l.map(([time,duration,value])=>({time,duration,value}));
const timed={file_metadata:{duration:20},annotations:[{namespace:'chord',data:obs([[0,1,'N'],[1,2,'G:maj'],[3,2,'G:maj'],[5,2.4,'C:maj'],[7.4,2.6,'D:7'],[10,8,'G:maj/3']])},{namespace:'key_mode',data:obs([[0,20,'G']])},{namespace:'segment_open',data:obs([[0,5,'verse'],[9,8,'refrain']])}]};
const chart={file_metadata:{duration:null},annotations:[{namespace:'chord_harte',data:obs([[0,4,'G:maj'],[1,2,'C:maj'],[1.3,2,'D:7'],[2,4,'G:maj'],[3,4,'G:maj']])},{namespace:'key_mode',data:obs([[0,16,'C:major']])}]};
const lrc=d=>({id:9,trackName:'Hey Song',artistName:'The Band',duration:d,plainLyrics:'x',syncedLyrics:'[00:01.00]one two three\n[00:05.00]four five six\n[00:10.00]seven eight nine\n[00:14.00]ten eleven'});
let lyr;const net=()=>Net._setFetch(async u=>{const ok=d=>({ok:true,status:200,json:async()=>d});if(u.includes('/iso_1.jams'))return ok(timed);if(u.includes('/ir_2.jams'))return ok(chart);if(u.includes('lrclib.net/api/search'))return ok(lyr?[lyr]:[]);if(u.includes('lrclib.net/api/get/9'))return ok(lyr);return{ok:false,status:404}});
test.beforeEach(()=>{Net._clearCache();Src._reset();C._setIndex(async()=>idx);lyr=lrc(21);net()});
const song={title:'Hey Song',artist:'The Band',durationMs:20000};
async function get(id){return C.withLyrics(await R.getContent({provider:'choco',id,directImport:true}),song)}

test('finds charts by title and artist, timed first; other credits only as a fallback',async()=>{
  const r=await C.provider.searchArrangements(song);
  assert.deepEqual(r.map(x=>x.id),['choco:i1','choco:f2']);assert.equal(r[0].timed,true);
  const o=await C.provider.searchArrangements({title:'Other Tune',artist:'Famous Singer'});assert.equal(o[0].otherCredit,true);
  assert.equal(C.has(song),'timed');assert.equal(C.has({title:'Other Tune',artist:'Famous Singer'}),'');assert.equal(C.has({title:'Nope',artist:'X'}),'');
  Src.setEnabled('choco',false);assert.equal(C.has(song),'');
});
test('shows up in arrangement search like any source',async()=>{
  const r=await D.searchArrangements(song);assert.ok(r.direct.some(x=>x.provider==='choco'&&x.hasChords)&&r.direct.some(x=>x.provider==='lrclib'));
});
test('timed chart + timed lyrics: chords land on the words, with sections and key',async()=>{
  const c=await get('choco:i1');assert.equal(c.placed,true);
  const d=N.toDocument(c);
  assert.equal(d.key,'G');assert.equal(d.title,'Hey Song');assert.equal(d.sync.length,4);
  assert.equal(d.body,'# Verse\n[G]one two three\n[C]four five [D7]six\n\n# Chorus\n[G/B]seven eight nine\n[G/B]ten eleven');
});
test('a different version of the recording is not lined up',async()=>{
  lyr=lrc(60);const c=await get('choco:i1');assert.equal(c.placed,false);assert.match(c.raw,/# Chord chart[\s\S]*# Lyrics\none two three/);assert.match(c.note,/above the lyrics/);
});
test('bar chart: bars kept, wrong key in the file corrected, tempo from the list',async()=>{
  const c=await get('choco:f2'),d=N.toDocument(c);
  assert.match(d.body,/\| \[G\] \| \[C\] \[D7\] \| \[G\] \| \[G\] \|/);assert.equal(d.key,'G');assert.equal(d.bpm,'96');assert.deepEqual(c.heard,['G','C','D7']);
});
test('no lyrics or lyrics source off: the chart still imports, and says so',async()=>{
  lyr=null;assert.match((await get('choco:f2')).note,/No lyrics found/);
  Src.setEnabled('lrclib',false);const c=await get('choco:i1');assert.match(c.note,/off/);assert.match(c.raw,/\[G\/B\]/);
});
test('chord names are readable by the editor',()=>{
  const t={'A:min7/b3':'Am7/C','Bb:maj/3':'Bb/D','C:sus4(b7)':'C7sus4','D:7(b9)':'D7b9','G:maj(9)':'Gadd9','C:aug(b7)':'C7#5','F#:hdim7':'F#m7b5','E:(1,5)':'E5','F:maj(9)/9':'F/G','G:9(13,11)':'G13','C:min/b3':'Cm/Eb'};
  for(const[a,b]of Object.entries(t)){assert.equal(C.chordName(a),b);assert.ok(P.isChord(b),b)}
  assert.equal(C.chordName('N'),null);assert.equal(C.chordName('X'),null);
});
test('the shipped song list is well formed',()=>{
  const d=require('../src/chordindex.json');assert.ok(d.songs.length>30000);assert.match(d.sha,/^[0-9a-f]{40}$/);
  assert.ok(d.songs.every(s=>s[0]&&d.parts[s[2][0]]&&/^[a-z]\d+$/.test(s[2])));
});
