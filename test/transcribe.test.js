const test=require('node:test');const assert=require('node:assert');
const T=require('../src/transcribe.js');const P=require('../src/parser.js');
// helper: words from "text@start" with 0.3s per word
function W(spec){const out=[];for(const[line,t0]of spec){line.split(' ').forEach((w,i)=>out.push({text:w,start:+(t0+i*0.35).toFixed(2),end:+(t0+i*0.35+0.3).toFixed(2)}))}return out}
test('lines break on pauses, blocks on long gaps, chorus found by repetition',()=>{
  const words=W([['I walked along the river',5],['under the morning sun',7.5],['Sing it loud tonight',13],['sing it all night long',15.2],['Another verse begins here',21],['with brand new words',23.3],['Sing it loud tonight',29],['sing it all night long',31.2]]);
  const r=T.wordsToSheet(words,[]);
  const lines=r.body.split('\n');
  assert.deepEqual(lines.filter(l=>l.startsWith('#')),['# Verse 1','# Chorus','# Verse 2','# Chorus']);
  assert.ok(lines.includes('I walked along the river'));
  assert.equal(r.sync[0].t,5);assert.equal(r.sync.length,8);
  assert.equal(r.flags.length,0);
});
test('chords land on the word being sung when they change',()=>{
  const words=W([['Hello there my friend',10]]); // Hello 10, there 10.35, my 10.7, friend 11.05
  const r=T.wordsToSheet(words,[{t:9.6,name:'G'},{t:10.72,name:'C'}]);
  assert.match(r.body,/\[G\]Hello there \[C\]my friend/);
  // and the result parses as normal editable inline chords
  const p=P.parse(r.body,{detectTitle:false});assert.equal(p.format,'inline');
});
test('intro, instrumental break and outro get chord progressions',()=>{
  const words=W([['first line here',8],['second part now',30]]);
  const chords=[{t:0,name:'Am'},{t:2,name:'F'},{t:4,name:'C'},{t:16,name:'G'},{t:20,name:'Em'},{t:40,name:'D'}];
  const r=T.wordsToSheet(words,chords);
  assert.match(r.body,/^# Intro\n\| \[Am\] \| \[F\] \| \[C\] \|/);
  assert.match(r.body,/# Instrumental\n\| \[G\] \| \[Em\] \|/);
  assert.match(r.body,/# Outro\n\| \[D\] \|$/);
});
test('suspicious output is flagged for review, not hidden',()=>{
  const loop=W([['na na na',1],['na na na',2.7],['na na na',4.4],['na na na',6.1]]);
  const r=T.wordsToSheet([...loop,{text:'mumble',start:8,end:8.2,p:0.2}],[]);
  assert.ok(r.flags.some(f=>/loop/.test(f.reason)));
  assert.ok(r.flags.some(f=>/low confidence/.test(f.reason)));
  assert.match(r.body,/\{c: Check this line: low confidence words\}/);
});
test('noise tokens are dropped and empty audio is reported',()=>{
  const r=T.wordsToSheet([{text:'[Music]',start:0,end:3},{text:'♪',start:3,end:4}],[]);
  assert.equal(r.body,'');assert.match(r.flags[0].reason,/No singing/);
});
test('chords from a recording land on timed lyrics',()=>{
  const body='First line of the song\nSecond line here\n\n# Chorus\nSing it out';
  const sync=[{t:10,text:'First line of the song'},{t:13,text:'Second line here'},{t:20,text:'Sing it out'}];
  const chords=[{t:2,name:'Am'},{t:4,name:'F'},{t:9.8,name:'C'},{t:11.3,name:'G'},{t:13,name:'Am'},{t:20,name:'F'}];
  const r=T.addChordsToBody(body,sync,chords);
  const L=r.body.split('\n');
  assert.equal(L[0],'# Intro');
  assert.match(r.body,/\[C\]First line of \[G\]the song/);
  assert.match(r.body,/\[Am\]Second line here/);
  assert.match(r.body,/# Chorus\n\[F\]Sing it out/);
  assert.equal(r.matched,3);
});
test('existing chords are kept unless replacing',()=>{
  const r=T.addChordsToBody('[D]Hello world',[{t:1,text:'Hello world'}],[{t:1,name:'G'}]);
  assert.equal(r.body,'[D]Hello world');
  assert.equal(T.addChordsToBody('[D]Hello world',[{t:1,text:'Hello world'}],[{t:1,name:'G'}],{replace:true}).body,'[G]Hello world');
});
test('chord changes after the last word are kept in order; long breaks get their own line',()=>{
  const T=require('../src/transcribe.js');const c=(...a)=>a.map(([t,name])=>({t,name}));
  const sync=[{t:1,text:'one two'},{t:5,text:'three four'},{t:20,text:'five'}];
  const r=T.addChordsToBody('one two\nthree four\nfive',sync,c([1,'C'],[3,'F'],[4,'G'],[5,'Am'],[8,'F'],[10,'C'],[12,'G'],[14,'F'],[20,'C']));
  assert.equal(r.body,'[C]one [F]two [G]\n[Am]three [F]four\n| [C] | [G] | [F] |\n[C]five');
});
