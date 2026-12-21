const test=require('node:test');const assert=require('node:assert');
const N=require('../src/normalize.js');const U=require('../src/userimport.js');
test('LRC: timing kept, gaps become blank lines, metadata tags read',()=>{
  const lrc='[ti:T]\n[ar:A]\n[00:12.50]First line\n[00:15.00]Second line\n[00:40.00]\n[00:45.10]Third line';
  assert.deepEqual(N.parseLRC(lrc).map(x=>x.t),[12.5,15,40,45.1]);
  const d=N.toDocument({raw:lrc});
  assert.equal(d.title,'T');assert.equal(d.artist,'A');assert.equal(d.source.format,'lrc');
  assert.equal(d.body,'First line\nSecond line\n\nThird line');assert.equal(d.sync.length,3);
});
test('meta from the provider wins over guesses; raw kept',()=>{
  const d=N.toDocument({raw:'G     C\nHello there',meta:{title:'Real Title',artist:'Real Artist',bpm:96},provider:'X'});
  assert.equal(d.title,'Real Title');assert.equal(d.bpm,'96');assert.equal(d.body,'[G]Hello [C]there');assert.equal(d.source.raw,'G     C\nHello there');
});
test('html without <pre> keeps line breaks and drops scripts',()=>{
  assert.equal(N.htmlToText('<body><script>x()</script><p>Line one</p><p>Line &amp; two</p></body>'),'Line one\nLine & two');
});
test('user import: paste with several songs',()=>{
  const docs=U.fromText('Song A - X\nG\nHi\n---\nSong B\nC\nYo');
  assert.deepEqual(docs.map(d=>d.title),['Song A','Song B']);assert.equal(docs[0].artist,'X');assert.equal(docs[1].body,'[C]Yo');
});
test('user import: files routed by type',async()=>{
  const f=(name,text,type='')=>({name,type,text:async()=>text});
  assert.equal(U.kindOf({name:'a.mp3'}),'audio');assert.equal(U.kindOf({name:'a.pdf'}),'pdf');assert.equal(U.kindOf({name:'a.cho'}),'text');assert.equal(U.kindOf({name:'a.docx',type:'application/x'}),'unknown');
  const a=await U.fromFile({name:'x.m4a',type:'audio/mp4'});assert.equal(a.kind,'audio');
  const l=await U.fromFile(f('My Song.lrc','[00:01.00]one\n[00:03.00]two'));assert.equal(l.docs[0].title,'My Song');assert.equal(l.docs[0].sync.length,2);
  const c=await U.fromFile(f('s.cho','{t: Chord Pro}\n[Am]La'));assert.equal(c.docs[0].title,'Chord Pro');
  U.setPdfReader(async()=>'Pdf Song\nG\nWords');const p=await U.fromFile({name:'p.pdf',type:'application/pdf'});assert.equal(p.docs[0].title,'Pdf Song');
  await assert.rejects(U.fromFile(f('e.txt','  ')),/empty/);
  await assert.rejects(U.fromFile({name:'a.docx',type:'application/x'}),/can't read/);
});
