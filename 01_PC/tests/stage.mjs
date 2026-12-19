// node tests/stage.mjs — 리허설용 서버를 별도 포트에 열었다가 자동 종료합니다.
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {GENRES,defaultPicks,WATER} from '../src/water/config.js';
import {encode,decode,convertRecording,mixInstruments,digest} from '../tools/music.mjs';
import {makeBeat,makeVoice} from '../tools/fake-rec.mjs';
const port=23182;
const child=spawn(process.execPath,['tools/stage.mjs','--demo'],{env:{...process.env,PORT:port,CUP_PORT:23183},stdio:'inherit'});
const base='http://127.0.0.1:'+port;
async function state(){return (await fetch(base+'/api/state')).json();}
async function wait(fn){
  let last;
  for(let i=0;i<230;i++){
    try{last=await state();if(fn(last))return last;}catch{}
    await sleep(80);
  }
  throw Error('timeout '+JSON.stringify(last));
}
try{
  const s=await wait(x=>x.online);
  const send=(name,obj={})=>fetch(base+'/api/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({epoch:s.main.epoch,...obj})});
  async function step(step){assert.equal((await send('demo',{step})).status,200);}
  assert(s.demo);
  assert.equal((await send('order',{genre:'bad',picks:{}})).status,409);
  assert.equal((await send('order',{genre:'jazz',picks:defaultPicks(WATER,'jazz')})).status,200);
  assert.equal((await fetch(base+'/')).status,200);
  await step('record1');await step('record2');
  await wait(x=>x.main.subs[0][1]===1&&x.main.subs[1][1]===2);
  const audition=async ()=>{
    const response=await send('audition',{id:1});
    assert.equal(response.status,200);
    const a=Buffer.from(await response.arrayBuffer());assert.equal(a.toString('ascii',0,4),'RIFF');
    return a;
  };
  const original=await audition();
  assert.equal((await send('demo',{step:'pour1'})).status,409);
  await step('convert1');await step('convert2');
  const solo=await audition();
  assert(original.length>1000 && solo.length>1000 && !solo.equals(original));
  assert((await state()).main.slots.every(x=>!x[0]));
  await step('pour1');
  let a=await wait(x=>x.main.subs[0][4]>=25);
  assert.equal(a.main.slots[0][0],0);assert.equal(a.main.play,0);assert.equal(a.main.layer,0);
  await wait(x=>x.kinds[0]);
  assert.equal((await send('audition',{id:1})).status,409);
  const layer=Buffer.from(await (await fetch(base+'/api/clip/1?e='+s.main.epoch)).arrayBuffer());
  assert(layer.equals(solo));
  await step('pour2');await wait(x=>x.kinds[1]);
  assert.equal((await state()).main.mix,0xffe000);
  await step('record1');await step('record2');await step('convert1');await step('convert2');
  await step('pour2');await wait(x=>x.kinds[3]);await step('pour1');
  a=await wait(x=>x.kinds.every(Boolean));assert.deepEqual(a.main.slots.map(x=>x[3]),[1,2,4,3]);
  await step('tap');await wait(x=>x.main.layer===3);
  await wait(x=>x.main.layer===4);
  for(let i=0;i<8;i++)await step('shake');
  a=await wait(x=>x.suno.phase==='key');
  assert(!a.ready&&!a.suno.key);
  const choice=await fetch(base+'/suno/action',{method:'POST',headers:{
    'Content-Type':'application/json','Origin':base,'X-SoundCup':'1'},
    body:JSON.stringify({action:'local',id:a.suno.id})});
  assert(choice.ok);
  a=await wait(x=>x.ready);
  assert.equal(a.main.shake,8);
  assert.equal(a.main.play,0);
  assert.equal(a.main.pos,-99999);assert(a.main.mix>0);
  await step('tap');await wait(x=>x.main.play===1);
  assert.equal(a.genre,'jazz');
  const wav=Buffer.from(await (await fetch(base+'/api/song.wav?e='+a.main.epoch)).arrayBuffer());
  assert.equal(wav.toString('ascii',0,4),'RIFF');
  assert.equal(wav.length,44+2*a.main.song[1]);
  const raw=Buffer.alloc((wav.length-44)/2);
  for(let i=0;i<raw.length;i++) raw[i]=encode(wav.readInt16LE(44+i*2)/32768);
  assert(raw.some(x=>Math.abs(decode(x))>5000));
  assert.equal((await send('replay')).status,200); await wait(x=>x.main.play===2);
  assert.equal((await send('reset')).status,200);
  a=await wait(x=>x.main&&x.main.epoch!==s.main.epoch);
  assert(!a.ready&&!a.chosen&&!a.main.done&&!a.kinds.some(Boolean));
  assert.equal((await send('reset')).status,409);
  assert.equal((await fetch(base+'/api/song.wav?e='+s.main.epoch)).status,409);
  console.log('PASS original / MIDI / silent transfer / 4 instruments / silent shake / tap / replay / reset');
  const e=a.main.epoch;
  async function action(step){assert.equal((await send('demo',{step,epoch:e})).status,200);}
  for(const x of ['record1','convert1','pour1','record2'])await action(x);
  await wait(x=>x.main.slots[0][0]);
  await action('tap');await wait(x=>x.main.layer===1);
  await action('tilt');a=await wait(x=>x.main.epoch!==e);
  assert(a.main.slots.every(t=>!t[0])&&!a.main.layer&&!a.main.play&&a.main.subs[1][1]===2);
  await send('demo',{epoch:a.main.epoch,step:'clear2'});await wait(x=>!x.main.subs[1][1]);
  const epoch=a.main.epoch;
  await send('order',{epoch,genre:'jazz',picks:defaultPicks(WATER,'jazz')});
  await send('demo',{epoch,step:'record1'});await wait(x=>x.main.subs[0][1]===1);
  await action('link');await wait(x=>!x.online);
  const id=123450987;
  assert.equal((await send('reset',{offline:true,id})).status,200);
  a=await state();assert(a.pending&&!a.main&&!a.ready&&!a.chosen);
  await action('link');
  a=await wait(x=>x.online&&!x.pending&&x.main.wipe===id);
  assert(!a.main.subs[0][1]&&!a.main.subs[1][1]&&!a.main.done);
  await send('demo',{epoch:a.main.epoch,step:'record1'});
  await wait(x=>x.main.subs[0][1]===1);
  await send('reset',{offline:true,id});
  assert.equal((await state()).main.subs[0][1],1);
  console.log('PASS top-down layers / tilt / offline reset / reconnect / duplicate reset');
  const inputs=[makeBeat(2.4),makeVoice(2.8)].map(x=>Buffer.from(Array.from(x,encode)));
  assert.equal(convertRecording(Buffer.alloc(16000,255),1,'jazz',defaultPicks(WATER,'jazz')),null);
  const ids=new Set();
  for(const [id,g] of Object.entries(GENRES)){
    const clips=inputs.map((x,i)=>{
      const r=convertRecording(x,i+1,id,defaultPicks(WATER,id));
      assert.equal(Buffer.from(r.midi).toString('ascii',0,4),'MThd');
      assert(r.bytes.length<=320000&&r.bytes.some(k=>Math.abs(decode(k))>5000));
      return {kind:'instrument',data:r.bytes};
    });
    const {bytes}=mixInstruments(clips,id);
    assert.equal(bytes.length,Math.round(16000*32*60/g.BPM));
    assert(bytes.length<=448000&&bytes.some(x=>Math.abs(decode(x))>6000));ids.add(digest(bytes));
  }
  assert.equal(ids.size,12);console.log('PASS all 12 genres · 2-track mixes');
}finally{child.kill();}
