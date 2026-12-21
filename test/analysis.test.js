const test=require('node:test');const assert=require('node:assert');
const A=require('../src/analysis.js');
const sr=16000;
const midi=n=>440*2**((n-69)/12);
function synth(segments,bpm){ // segments: [{notes:[midi], sec}]
  const total=segments.reduce((a,s)=>a+s.sec,0),x=new Float32Array(Math.ceil(total*sr));let o=0;
  for(const s of segments){const n=Math.floor(s.sec*sr);for(let i=0;i<n;i++){let v=0;for(const m of s.notes){const f=midi(m);v+=Math.sin(2*Math.PI*f*i/sr)+0.4*Math.sin(4*Math.PI*f*i/sr)}x[o+i]=v*0.15}o+=n}
  // percussive clicks on the beat
  const p=60/bpm;for(let t=0;t<total;t+=p){const s=Math.floor(t*sr);for(let i=0;i<400&&s+i<x.length;i++)x[s+i]+=(Math.random()*2-1)*Math.exp(-i/60)*0.8}
  return x;
}
const C=[48,60,64,67],G=[43,55,59,62],Am=[45,57,60,64],F=[41,53,57,60];
test('finds key, tempo and chord changes on a synthetic I-V-vi-IV loop',async()=>{
  const seq=[];for(let r=0;r<3;r++)for(const c of[C,G,Am,F])seq.push({notes:c,sec:2});
  const x=synth(seq,120);
  const r=await A.analyze(x,sr);
  assert.equal(r.key,'C');
  assert.ok(Math.abs(r.bpm-120)<=3||Math.abs(r.bpm-60)<=2,'bpm '+r.bpm);
  const names=r.chords.map(c=>c.name).filter(n=>n!=='N');
  const firstEight=names.slice(0,8).join(' ');
  assert.match(firstEight,/C G Am F C G Am F/);
  const g=r.chords.find(c=>c.name==='G');assert.ok(Math.abs(g.t-2)<0.6,'G change at '+g.t);
});
test('minor key is detected',async()=>{
  const Dm=[50,62,65,69],Gm=[43,55,58,62],A7=[45,57,61,64],Bb=[46,58,62,65];
  const seq=[];for(let r=0;r<3;r++)for(const c of[Dm,Gm,A7,Dm,Bb,A7])seq.push({notes:c,sec:1.5});
  const r=await A.analyze(synth(seq,100),sr);
  assert.equal(r.key,'Dm');
});
test('fft of a pure tone peaks at the right bin',()=>{
  const N=1024,re=new Float64Array(N),im=new Float64Array(N);for(let i=0;i<N;i++)re[i]=Math.sin(2*Math.PI*32*i/N);
  A.fft(re,im);let b=0,bv=0;for(let k=0;k<N/2;k++){const m=Math.hypot(re[k],im[k]);if(m>bv){bv=m;b=k}}assert.equal(b,32);
});
