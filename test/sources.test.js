const test=require('node:test');const assert=require('node:assert');
const Src=require('../src/sources.js');require('../src/metadata.js');require('../src/discovery.js');
test.beforeEach(()=>Src._reset());

test('providers register with kind and on/off state',()=>{
  const meta=Src.list('metadata',{all:true}).map(p=>p.id);
  for(const id of['itunes','deezer','musicbrainz','youtube','spotify'])assert.ok(meta.includes(id),id);
  const ready=Src.list('metadata').map(p=>p.id);
  assert.deepEqual(ready.sort(),['deezer','itunes','musicbrainz']);   // youtube needs a key, spotify needs id + sign-in
  assert.equal(Src.status(Src.get('youtube')).state,'needs');
});
test('switching off and adding a key changes readiness',()=>{
  Src.setEnabled('deezer',false);assert.equal(Src.isReady('deezer'),false);assert.equal(Src.status(Src.get('deezer')).text,'Off');
  Src.setKey('youtube','apiKey','  abc ');assert.equal(Src.keysOf('youtube').apiKey,'abc');assert.equal(Src.isReady('youtube'),true);
  Src.setKey('youtube','apiKey','');assert.equal(Src.isReady('youtube'),false);
});
test('Spotify needs a client ID and a sign-in',()=>{
  Src.setKey('spotify','clientId','cid');assert.equal(Src.isReady('spotify'),false);
  assert.match(Src.status(Src.get('spotify')).text,/Sign in/);
});
test('user link templates are validated and filled',()=>{
  assert.throws(()=>Src.addTemplate({name:'X',url:'http://x.com/{query}'}),/https/);
  assert.throws(()=>Src.addTemplate({name:'X',url:'https://x.com/search'}),/\{query\}/);
  const t=Src.addTemplate({name:'My site',url:'https://chords.example.com/s?q={query}&a={artist}'});
  assert.equal(Src.fillTemplate(t.url,{title:'Hey Song',artist:'The Band'}),'https://chords.example.com/s?q=Hey%20Song%20The%20Band&a=The%20Band');
  assert.equal(Src.templates().length,1);Src.removeTemplate(t.id);assert.equal(Src.templates().length,0);
});
