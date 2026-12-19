// No online requests, tokens or third-party packages. Run from 01_PC with node tests/suno.mjs.
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {createProvider,callbackAddress} from '../tools/suno/provider.mjs';
import {Session,cupAudio} from '../tools/suno/controller.mjs';
import {callbackTunnel} from '../tools/suno/callback.mjs';
import {GENRES,defaultPicks,WATER} from '../src/water/config.js';
import {encode,wav,mixInstruments} from '../tools/music.mjs';

import {stereoPCM} from '../src/water/final-format.js';
import {makeFinal} from '../tools/suno/master.mjs';

// Shorter tracks keep their length, even with opposite-polarity channels.
for (const channels of [1,2]) {
  const length=48000*3, wave=Float32Array.from({length},(_,i)=>.4*Math.cos(2*Math.PI*440*i/48000));
  const stereo=stereoPCM({sampleRate:48000,numberOfChannels:channels,length,
    getChannelData:i=>i?wave.map(x=>-x):wave});
  assert.equal(stereo.byteLength,length*4);
  const {output,full}=makeFinal(Buffer.from(stereo),encode);
  assert.equal(output.length,3*16000);
  assert.equal(full.audio.length,44+length*4);
  assert.equal(full.audio.readInt16LE(44),0);
  assert.equal(full.audio.readInt16LE(44+48000*4),13107);
  assert.equal(full.audio.readInt16LE(46+48000*4),channels===1?13107:-13107);
  assert.equal(full.audio.readUInt32LE(44+length*4-4),0);
}
console.log('PASS 3s mono and opposite-polarity stereo, WAV fade and no padding');
const key=randomUUID(),callback='https://hooks.example.org/cups';
const clips=[250,470].map(hz=>({kind:'instrument',data:Buffer.from(Array.from({length:16000},(_,i)=>encode(Math.sin(2*Math.PI*i*hz/16000)*.4)))}));
clips.push(null,null);
const input={mark:'a',genre:'rock',g:GENRES.rock,clips,picks:defaultPicks(WATER,'rock'),
  makeMix:()=>mixInstruments(clips,'rock'),encode,wav};
const tick=async(s,phase)=>{
  for(let i=0;i<120;i++){
    if(s.state().phase===phase)return s.state();
    await sleep(4);
  }
  assert.fail(JSON.stringify(s.state()));
};
const result={mime:'audio/mpeg',audio:Buffer.alloc(1001,42)};
const ok=data=>Response.json({code:200,data});
let submitted=0,polls=0,uploaded=0;
const provider=createProvider({
  interval:1,
  request:async(url,options)=>{
    assert.equal(options.headers.Authorization,'Bearer '+key);
    assert.equal(options.redirect,'error');
    if(url.endsWith('/credit'))return ok(10);
    if(url.endsWith('/file-stream-upload')){
      ++uploaded;
      const data=Buffer.from(await options.body.get('file').arrayBuffer());
      assert.equal(data.toString('ascii',0,4),'RIFF');
      assert(data.length>=32*32000+44);
      assert(data.subarray(44,44+input.makeMix().bytes.length*2).equals(wav(input.makeMix().bytes).subarray(44)));
      return ok({downloadUrl:'https://cdn.example.org/test.wav'});
    }
    if(url.endsWith('/upload-cover')){
      ++submitted;
      const b=JSON.parse(options.body);
      assert.equal(b.callBackUrl,callback);assert.equal(b.instrumental,true);assert.equal(b.model,'V6');
      assert(!('lyrics'in b||'prompt'in b));assert.match(b.style,/120 BPM/);assert.match(b.style,/20-second/);assert.match(b.style,/rock drums/);
      return ok({taskId:'only-one'});
    }
    assert(url.endsWith('record-info?taskId=only-one'));
    if(++polls===1)return Response.json({code:429,msg:key});
    if(polls===2)return ok({status:'PENDING'});
    return ok({status:'FIRST_SUCCESS',taskId:'only-one',response:{suno_data:[{audio_url:'https://music.example.org/complete.mp3'}]}});
  },
  download:async url=>{assert.equal(url,'https://music.example.org/complete.mp3');return result;}
});
const s=new Session(provider);
s.watch('a',false,true,false,0);
await s.setKey(key,callback);
assert.equal(s.select(input),null);assert.equal(s.state().phase,'armed');
s.watch('a',true,true,false,0);
assert.equal(s.select({...input,clips:[{...clips[0],kind:'raw'},...clips.slice(1)]}),null);
assert.equal(s.round,null);
for(let i=0;i<8;i++)s.select(input);
const error=await tick(s,'error');
assert(!JSON.stringify(error).includes(key));assert.equal(error.task,'only-one');
assert.throws(()=>s.action(error.id,'start'));
s.action(error.id,'resume');assert.throws(()=>s.action(error.id,'resume'));
const dec=await tick(s,'decode');
assert.deepEqual([uploaded,submitted,polls],[1,1,3]);
assert.equal(s.receive(dec.id,'wrong',Buffer.alloc(20000)),false);
assert.throws(()=>cupAudio(Buffer.alloc(900000),encode));assert.throws(()=>cupAudio(Buffer.alloc(16000),encode));
assert.equal(dec.audio,false);
assert(s.receive(dec.id,dec.nonce,Buffer.alloc(48000*32*4,8)));
assert.equal(s.select(input).length,320000);
assert.equal(s.state().seconds,20);
assert.equal(s.state().ext,'wav');assert.equal(s.round.decoding,null);
assert.equal(s.round.full.audio.length,48000*4*20+44);
assert.equal(s.round.full.audio.readUInt32LE(24),48000);
assert.equal(s.round.full.audio.readUInt16LE(22),2);
assert.equal(s.round.full.audio.readUInt32LE(s.round.full.audio.length-4),0);
s.assigned(712);s.watch('a',true,true,false,712);assert.equal(s.state().phase,'ready');
s.watch('b',false,true,false,0);assert(!s.state().audio);assert(!s.round);
assert(!s.receive(dec.id,dec.nonce,Buffer.alloc(16000,1)));
s.forget();assert.equal(s.state().key,false);
console.log('PASS instrument-only WAV, instrumental V6, one paid request, resume, title, preview and reset');

let finish;
const delayed=new Session({balance:async()=>20,create:async()=>'pending',
  collect:async()=>new Promise(resolve=>{finish=resolve;})});
delayed.watch('a',true,true,false,0);delayed.select(input);
assert.equal(delayed.state().phase,'key');await delayed.setKey(key,callback);
assert.equal(delayed.state().phase,'confirm');
delayed.action(delayed.state().id,'start');await sleep(2);
assert(finish);const old=delayed.round;
delayed.watch(null,false,false,true,0);assert(old.abort.signal.aborted);
finish(result);await sleep(2);assert(!delayed.round&&!delayed.state().audio);
for(const url of ['http://server.example.org','https://localhost','https://user:pass@example.org','https://127.0.0.1/','https://site.invalid/'])assert.throws(()=>callbackAddress(url));
await assert.rejects(createProvider({request:async()=>ok(0)}).balance(key),/크레딧/);
console.log('PASS late key confirmation, stale completion ignored, callbacks and credit checks');

// A mock client prints a test URL. Only the isolated local receiver is exercised.
let local,count=0,killed=false;
const tunnel=callbackTunnel((command,args)=>{
  ++count;local=args.at(-1);
  const proc=new EventEmitter();
  Object.assign(proc,{stdout:new EventEmitter(),stderr:new EventEmitter(),exitCode:null,kill:()=>{killed=true;}});
  queueMicrotask(()=>proc.stderr.emit('data','| https://local-test.trycloudflare.com |'));
  return proc;
});
try{
  const [a,b]=await Promise.all([tunnel.open(),tunnel.open()]);
  assert.equal(a,b);assert.equal(count,1);
  const endpoint=local+new URL(a).pathname;
  assert.equal((await fetch(local+'/api/state')).status,404);
  assert.equal((await fetch(local+'/suno/status')).status,404);
  assert.equal((await fetch(endpoint)).status,404);
  assert.equal((await fetch(endpoint,{method:'POST',body:'{}'})).status,200);
}finally{tunnel.stop();}
assert(killed);console.log('PASS isolated callback responder and tunnel shutdown');
