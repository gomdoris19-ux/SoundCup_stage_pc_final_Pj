// node tests/secure.mjs. Offline tests, no hardware, user audio or API credentials.
import {createCipheriv,createDecipheriv,randomBytes,webcrypto} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {wrap} from '../tools/ble-session.mjs';
import {session} from '../src/ble/secure.js';
if(!globalThis.crypto)Object.defineProperty(globalThis,'crypto',{value:webcrypto});
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const iv=(id,mode,n)=>{
  const v=Buffer.alloc(12);v.set([83,67,5,id,mode]);v.writeUInt32LE(n,8);return v;
};
function decrypt(key,iv,data,aad){
  const d=createDecipheriv('aes-256-gcm',key,iv);
  if(aad)d.setAAD(aad);
  d.setAuthTag(data.subarray(-16));
  return Buffer.concat([d.update(data.subarray(0,-16)),d.final()]);
}
const dirs=['03_MainCup/MainCup','02_SubCup/SubCup1','02_SubCup/SubCup2'];
for(const [id,path] of dirs.entries()){
  const text=readFileSync(new URL('../../'+path+'/CupKey.h',import.meta.url),'utf8');
  const root=Buffer.from(text.match(/0x[0-9a-f]{2}/g).map(Number));
  assert.equal(root.length,32);
  const hello=Buffer.concat([Buffer.from([83,67,5,id]),randomBytes(16)]);
  let key;
  const link=await session(id,{
    readValue:async()=>view(hello),
    writeValueWithResponse:async packet=>{
      assert.equal(packet.length,60);
      key=decrypt(root,packet.subarray(0,12),packet.subarray(12),hello);
      assert.equal(key.length,32);
      const changed=Buffer.from(hello);changed[8]^=1;
      assert.throws(()=>decrypt(root,packet.subarray(0,12),packet.subarray(12),changed));
    }
  },async(path,data)=>{assert.equal(path,'/ble/session');return wrap(data);},x=>x,()=>true);
  for(let n=1;n<=3;n++){
    const p=randomBytes(n===1?20:224);
    const frame=await link.seal(p);
    assert.equal(frame.length,p.length+20);assert.equal(view(frame).getUint32(0,true),n);
    assert(decrypt(key,iv(id,2,n),frame.subarray(4)).equals(p));
  }
  for(const kind of [1,3]){
    const p=randomBytes(kind===1?200:224);
    const c=createCipheriv('aes-256-gcm',key,iv(id,kind,1));
    const encrypted=Buffer.concat([Buffer.from([1,0,0,0]),c.update(p),c.final(),c.getAuthTag()]);
    const wrong=Buffer.from(encrypted);wrong[7]^=1;
    await assert.rejects(link.open(kind,view(wrong)));
    const v=await link.open(kind,view(encrypted));
    assert(Buffer.from(v.buffer).equals(p));
    await assert.rejects(link.open(kind,view(encrypted)));
  }
  root.fill(0);key.fill(0);
}
console.log('PASS SC5 session setup, protected commands, status and audio, replay and tamper rejection for all cups');
