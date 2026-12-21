const test=require('node:test');const assert=require('node:assert');
const P=require('../src/parser.js');

test('chords above lyrics are anchored to the right characters',()=>{
  const r=P.parse('My Song - Me\n\nVerse 1\nG          C\nHeading down the road\n');
  assert.equal(r.title,'My Song');assert.equal(r.artist,'Me');
  assert.equal(r.body,'# Verse 1\n[G]Heading dow[C]n the road');
  assert.equal(r.format,'chords-over');
});
test('chord after the end of the lyric pads the line',()=>{
  assert.equal(P.mergeChords('G        D','Hi'),'[G]Hi       [D]');
});
test('Ultimate Guitar copy: tags, [Verse] labels, capo and key',()=>{
  const r=P.parse('Wonder Song\nCapo: 2\nKey: Em\nTuning: E A D G B E\n\n[Intro]\n[ch]Em7[/ch]  [ch]G[/ch]\n\n[Verse 1]\n[tab]Em7          G\nToday is gonna be the day[/tab]');
  assert.equal(r.capo,'2');assert.equal(r.key,'Em');assert.equal(r.tuning,'E A D G B E');
  assert.match(r.body,/# Intro\n\[Em7\] \[G\]/);
  assert.match(r.body,/# Verse 1\n\[Em7\]Today is gonn\[G\]a be the day/);
});
test('ChordPro directives become metadata and sections',()=>{
  const r=P.parse('{title: Song A}\n{artist: Band}\n{key: D}\n{tempo: 96}\n{time: 3/4}\n{soc}\n[D]Sing it [A]loud\n{eoc}\n{start_of_verse: Verse 2}\n[G]More\n{eov}\n{c: Slow down}');
  assert.equal(r.format,'chordpro');
  assert.deepEqual([r.title,r.artist,r.key,r.bpm,r.time],['Song A','Band','D','96','3/4']);
  assert.equal(r.body,'# Chorus\n[D]Sing it [A]loud\n# Verse 2\n[G]More\n{c: Slow down}');
});
test('inline chords pass through untouched',()=>{
  const r=P.parse('[G]Hello [C]world',{detectTitle:false});
  assert.equal(r.body,'[G]Hello [C]world');assert.equal(r.format,'inline');
});
test('instrumental progression line stays a chord line',()=>{
  const r=P.parse('Solo\n| Am | F | C | G |',{detectTitle:false});
  assert.equal(r.body,'# Solo\n| [Am] | [F] | [C] | [G] |');
});
test('tab blocks are detected and kept verbatim',()=>{
  const tab='e|-----0-----|\nB|---1---1---|\nG|-2-------2-|';
  const r=P.parse('Riff\n'+tab+'\nVerse\nwords',{detectTitle:false});
  assert.equal(r.body,'# Riff\n{sot}\n'+tab+'\n{eot}\n# Verse\nwords');
});
test('ChordPro tab directives',()=>{
  const r=P.parse('{sot: Intro riff}\ne|--0--|\n{eot}',{detectTitle:false});
  assert.equal(r.body,'# Intro riff\n{sot}\ne|--0--|\n{eot}');
});
test('repeat instructions become notes',()=>{
  const r=P.parse('Chorus\nHey hey (x2)\nRepeat chorus',{detectTitle:false});
  assert.equal(r.body,'# Chorus\nHey hey\n{c: x2}\n{c: Repeat chorus}');
});
test('plain lyrics with no chords',()=>{
  const r=P.parse('Just Words\n\nline one\nline two');
  assert.equal(r.format,'plain');assert.equal(r.title,'Just Words');assert.equal(r.body,'line one\nline two');
});
test('original text is kept for re-parsing',()=>{
  const src='T\nG\nla';const r=P.parse(src,{filename:'a.txt'});
  assert.equal(r.source.raw,src);assert.equal(r.source.filename,'a.txt');
});
test('nbsp and tabs from Notes are normalized',()=>{
  const r=P.parse('G\u00a0\u00a0\u00a0C\nab\u00a0cdef',{detectTitle:false});
  assert.equal(r.body,'[G]ab c[C]def');
});
test('unknown directives produce a warning, not lost text silently',()=>{
  const r=P.parse('{weird: x}\nla',{detectTitle:false});
  assert.ok(r.warnings.some(w=>/weird/.test(w)));
});
test('pdf items rebuild chord columns',()=>{
  const items=[{str:'G',width:6,transform:[1,0,0,1,10,700]},{str:'C',width:6,transform:[1,0,0,1,40,700]},{str:'Hello there',width:66,transform:[1,0,0,1,10,686]}];
  const t=P.linesFromPdfItems(items);assert.equal(t,'G    C\nHello there');
  assert.equal(P.parse(t,{detectTitle:false}).body,'[G]Hello[C] there');
});
