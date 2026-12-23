const test=require('node:test');const assert=require('node:assert');const C=require('../src/chordedit.js');
const body='# Verse\n[Am]one [Am7]two [Am/G]three\n| [Am] | [F] |\n{c: play [Am] softly}\n{sot}\ne|--[Am]--|\n{eot}\n[Am]end';
test('changes every exact match and nothing else',()=>{
  const r=C.replaceAll(body,'Am','C');assert.equal(r.count,3);
  assert.equal(r.body,'# Verse\n[C]one [Am7]two [Am/G]three\n| [C] | [F] |\n{c: play [Am] softly}\n{sot}\ne|--[Am]--|\n{eot}\n[C]end');
});
test('counts, removes, and treats ♭ and b alike',()=>{
  assert.equal(C.count(body,'Am'),3);assert.equal(C.count(body,'G'),0);assert.equal(C.count(body,''),0);
  assert.equal(C.replaceAll('[G]a [C]b [G]c','G','').body,'a [C]b c');
  assert.equal(C.replaceAll('[B♭]a [Bb]b','Bb','F').count,2);
  assert.equal(C.replaceAll('[G]a','G','D$&]x').body,'[D$&x]a');
});
