// Run with node tests/ble.mjs. No Bluetooth hardware, cloud calls or API credentials.
import assert from 'node:assert/strict';
import {Hub,cmd,digest,parseStatus,names,uuid} from '../src/ble/bridge.js';
import {readFileSync} from 'node:fs';
import {digest as serverHash} from '../tools/music.mjs';
const data=Uint8Array.from({length:8719},(_,i)=>(i*23+49)&255);
assert.equal(digest(data),serverHash(data));
const hash=digest(data),epoch=188,tx=3835887289;
assert.equal(uuid(3),'5c340003-9bb2-4454-bb66-238f960b6b83');
const base=id=>{
  const w=new Uint32Array(50);
  w[0]=0x53430050+id;w[1]=55+id;w[2]=epoch;w[4]=224;w[15]=id?0:-99999;
  return parseStatus(new DataView(w.buffer),id);
};
assert.equal(base(0).pos,-99999);assert.throws(()=>parseStatus(new DataView(new ArrayBuffer(200)),1));
for(const [id,name] of names.entries()){
  const role=id?'02_SubCup/SubCup'+id:'03_MainCup/MainCup';
  const file=path=>readFileSync(new URL('../../'+role+'/'+path,import.meta.url),'utf8');
  assert(file('Config.h').includes('"'+name+'"'));
  assert(!/WiFi|WiFiUDP|SoftAP/.test(file('Board.h')+file('CupBLE.h')+file(id?'Sub.hpp':'Main.hpp')));
}
let reply={epoch,chosen:true,pending:false,resetID:0,revision:1,missing:[0,0,0,0,0]};
let saves=0;
const hub=new Hub(async(path,input)=>{
  if(path==='/ble/report')return structuredClone(reply);
  if(path.startsWith('/ble/store')){++saves;assert.deepEqual(input,data);return {};}
  if(path.startsWith('/ble/convert')){assert.deepEqual(input,data);return data.slice();}
  throw Error(path);
});
const [a,b,c]=hub.nodes;
for(const node of hub.nodes){
  node.s=base(node.id);node.ops=[];
  node.ctrl=async x=>node.ops.push(x);
}
await hub.exchange();assert.equal(hub.current(),a.s);
for(const width of [20,112,224]){
  let offset=0,drop=true,frames=0;
  const saved=new Uint8Array(data.length);
  Object.assign(a.s,{cap:width,dest:1,rx:tx,offset:0});
  a.bulk=async packet=>{
    const v=new DataView(packet.buffer);assert(packet.length<=width);assert.equal(v.getUint32(4,true),tx);
    assert.equal(packet[0],4);assert.equal(packet[1],1);frames++;
    if(drop&&frames===3){drop=false;return;}
    if(v.getUint32(8,true)===offset){saved.set(packet.subarray(12),offset);offset+=packet.length-12;}
  };
  for(let i=0;i<100&&offset<data.length;i++){
    await hub.write(a,1,{bytes:data,tx,hash},'test');a.s.offset=offset;
  }
  assert.deepEqual(saved,data);assert(frames>Math.ceil(data.length/(width-12)));
}
console.log('PASS three roles, no cup Wi-Fi, 20/112/224-byte frames, dropped packet and offset retry');
a.s=base(0);Object.assign(b.s,{slot:1,tx,len:data.length,hash,mode:7,mask:1});
await hub.sub(b,a.s);
const notify=(off,n)=>{
  const buf=new Uint8Array(8+n);buf.set(cmd(0,0,tx,off).slice(4,12));
  buf.set(data.subarray(off,off+n),8);
  hub.receive(1,new DataView(buf.buffer));
};
notify(28,8);assert.equal(b.part.got,0);
const raw=b.part.bytes;
for(let i=0;i<80&&!hub.previews[0];i++){
  while(b.part.got<b.part.end)notify(b.part.got,Math.min(223,b.part.end-b.part.got));
  await hub.sub(b,a.s);
}
assert(raw.every(x=>!x));assert.deepEqual(hub.previews[0].bytes,data);
Object.assign(b.s,{instrument:1,mode:4});
await hub.main(a,a.s);assert.equal(a.ops.at(-1)[0],3);
assert(!b.ops.some(o=>o[0]===6));
a.s.stages[0]=tx;a.s.checks[0]=hash;
await hub.sub(b,a.s);assert.equal(b.ops.at(-1)[0],6);
b.s.mode=6;
for(const pct of [0,25,50,75]){
 b.s.pct=pct;await hub.main(a,a.s);assert(!a.ops.some(o=>o[0]===7));
}
b.s.pct=100;await hub.main(a,a.s);assert.equal(a.ops.at(-1)[0],7);
a.s.slots[0]=[tx,data.length,hash,1];a.s.used=1;
reply.missing[0]=tx;await hub.exchange();await hub.main(a,a.s);assert.equal(saves,1);
console.log('PASS raw buffer wiped, staging before pour, four silent LED steps before commit, local storage');
hub.stop(0);hub.invalidate();reply={...reply,epoch:0,pending:true,resetID:192};
await hub.exchange();await hub.step(b,b.s);assert.equal(b.ops.at(-1)[0],10);assert(hub.tracks.every(x=>!x));
const wipe=b.ops.at(-1);assert.equal(new DataView(wipe.buffer).getUint32(8,true),192);
c.s.wipe=192;await hub.step(c,c.s);assert(!c.ops.some(o=>o[0]===10));
console.log('PASS offline PC reset, early reconnect of a single sub and duplicate reset guard');
