// Each direction has a separate IV domain. Gaps are allowed, replays are not.
// Only the 60-byte wrapped key travels over GATT during session setup.
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const bytes=b=>new Uint8Array(b.buffer,b.byteOffset,b.byteLength);
function iv(id,kind,seq){
  const v=Uint8Array.of(83,67,5,id,kind,0,0,0,0,0,0,0);
  view(v).setUint32(8,seq,true);return v;
}
export async function session(id,handshake,call,timed,current){
  if(!globalThis.crypto?.subtle)throw Error('Chrome에서 127.0.0.1 주소로 여세요.');
  let hello;
  for(let i=0;i<4;i++){
    hello=bytes(await timed(handshake.readValue())).slice();
    if(!current())throw Error('연결을 중지했습니다.');
    if(hello.length!==20||hello[0]!==83||hello[1]!==67||hello[3]!==id)throw Error('컵 종류와 3.4.1 업로드 파일을 확인하세요.');
    if(hello[2]===5)break;
    if(hello[2]!==0)throw Error('컵 버전을 확인하세요.');
    if(i===3)throw Error('ATT MTU가 63보다 작습니다. PC Bluetooth 어댑터를 확인하세요.');
    await new Promise(resolve=>setTimeout(resolve,350));
  }
  const data=await call('/ble/session',hello);
  if(data.length!==92)throw Error('새 통합본의 start.bat으로 실행하세요.');
  let key;
  try{
    key=await crypto.subtle.importKey('raw',data.subarray(0,32),{name:'AES-GCM'},false,['encrypt','decrypt']);
    if(!current())throw Error('연결을 중지했습니다.');
    await timed(handshake.writeValueWithResponse(data.slice(32)),10000);
  }finally{data.fill(0);}
  let counter=0;
  const received=[0,0,0,0];
  return {
    async seal(plain){
      if(!plain.length||plain.length>224||counter>=0xffffffff)throw Error('컵에 다시 연결하세요.');
      const seq=++counter;
      const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv:iv(id,2,seq),tagLength:128},key,plain);
      const result=new Uint8Array(4+ct.byteLength);
      view(result).setUint32(0,seq,true);result.set(new Uint8Array(ct),4);return result;
    },
    async open(kind,frame){
      if((kind!==1&&kind!==3)||frame.byteLength<21||frame.byteLength>244)throw Error('BLE 패킷 길이 오류');
      const seq=frame.getUint32(0,true);
      if(!seq||seq<=received[kind])throw Error('이미 처리한 BLE 패킷입니다.');
      const payload=await crypto.subtle.decrypt({name:'AES-GCM',iv:iv(id,kind,seq),tagLength:128},key,bytes(frame).subarray(4));
      if(seq<=received[kind])throw Error('패킷 순서 오류');
      received[kind]=seq;
      return new DataView(payload);
    }
  };
}
