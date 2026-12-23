const test=require('node:test');const assert=require('node:assert');
const S=require('../src/staff.js');
const count=(svg,k)=>svg.split(require('../src/glyphs.js')[k]).length-1;
test('key signatures, major and minor',()=>{
  const n=k=>S.keySig(k).n;
  assert.deepEqual(['C','G','E','F#','F','Bb','Db','Am','Em','C#m','Dm','Ebm','G#','',"A minor",'Emaj'].map(n),[0,1,4,6,-1,-2,-5,0,1,4,-2+1,-6,-4,0,0,4]);
  assert.deepEqual(Object.keys(S.keySig('E').alt),['F','C','G','D']);
});
test('empty hook in E shows four sharps; both staves get them',()=>{
  assert.equal(count(S.render({notes:'',kn:true},{key:'E'}),'sharp'),4);
  const g=S.render({notes:'',bass:'',lh:true,kn:true},{key:'E'});
  assert.equal(count(g,'sharp'),8);assert.equal(count(g,'f'),1);assert.equal(count(g,'g'),1);
});
test('accidentals: key covers them, naturals shown once per bar',()=>{
  const c=(notes,k,kn=true)=>{const s=S.render({notes,kn},{key:k});return[count(s,'sharp')-Math.max(0,S.keySig(k).n),count(s,'nat')]};
  assert.deepEqual(c('F4q F#4q G4q','E'),[0,0]);
  assert.deepEqual(c('Fn4q Fn4q | Fn4q','E'),[0,2]);
  assert.deepEqual(c('Fn4q F4q','E'),[1,1]);
  assert.deepEqual(c('F4q','E',false),[0,1]);   // older hooks keep their pitch
});
test('measures: typed bars, automatic bars, trailing bar',()=>{
  const m=(n,t,o)=>S.measures(n,S.timeSig(t),4,o).list.map(x=>x.beats);
  assert.deepEqual(m('C4q D4q E4h F4w G4h'),[4,4,2]);
  assert.deepEqual(m('C4q D4q E4q F4h.','3/4'),[3,3]);
  assert.deepEqual(m('C4q|D4h|'),[1,2]);assert.deepEqual(m('C4q | ','4/4',true),[1,0]);
});
test('long hooks wrap and repeat the key signature',()=>{
  const s=S.render({notes:Array(8).fill('C4q E4q G4q B4q').join(' | '),kn:true},{key:'D',max:500});
  assert.ok(count(s,'g')>=3);assert.equal(count(s,'sharp'),count(s,'g')*2);
});
test('check explains problems',()=>{
  assert.equal(S.check({notes:'C4w | D4w'},'4/4'),'2 measures');
  assert.match(S.check({notes:'C4w | D4h | E4w'},'4/4'),/measure 2 has 2 of 4/);
  assert.match(S.check({notes:'C4w X9 '},'4/4'),/can’t read X9/);
  assert.match(S.check({notes:'C4q D4q E4q | C4h. C4q | C4q'},'6/8'),/measure 2 has 8 of 6/);
});
test('transposing spells for the new key, both hands, stacked notes',()=>{
  const h=S.transpose({notes:'F4q Fn4q rq | B4h.',bass:'E3+G3+B3w',lh:true,kn:true},1,'E','F');
  assert.equal(h.notes,'G4q Gb4q rq | C5h.');assert.equal(h.bass,'F3+A3+C4w');
  assert.equal(S.transpose({notes:'A4q'},1,'','F').notes,'Bb4q');
  assert.equal(S.transpose({notes:'E4q',kn:true},1,'F','F#').notes,'E#4q');
  assert.equal(S.transpose({notes:'C4q',kn:true},-1,'C','B').notes,'B3q');
});
test('older hooks keep their pitches when adopted',()=>{
  assert.deepEqual(S.adoptKey({notes:'F4q F#4q A4h'},'E'),{notes:'Fn4q F#4q A4h',kn:true});
});
test('unsafe text never reaches the drawing',()=>{
  assert.ok(!/<script|"onload|onload=/.test(S.render({notes:'<script>'},{key:'E"onload=x',time:'<script>/4'})));
});
