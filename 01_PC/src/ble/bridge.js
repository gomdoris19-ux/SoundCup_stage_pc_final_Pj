// SC5 · All physical links use BLE. HTTP requests go only to the local Stage process.
export const names=['SoundCup-Main','SoundCup-Sub1','SoundCup-Sub2'];
export const uuid=n=>'5c34000'+n+'-9bb2-4454-bb66-238f960b6b83';
const PING=1,SYNC=2,BEGIN=3,PART=4,READ=5,DRAIN=6,COMMIT=7,FAIL=8,REPLAY=9,RESET=10,DROP=11;
export function digest(bytes){
  let h=2166136261;
  for(const x of bytes)h=Math.imul(h^x,16777619);
  return h>>>0;
}
export function cmd(op,slot=0,epoch=0,tx=0,n=0,hash=0){
  const b=new Uint8Array(20),v=new DataView(b.buffer);
  b[0]=op;b[1]=slot;[epoch,tx,n,hash].forEach((z,i)=>v.setUint32(i*4+4,z,true));return b;
}
export function parseStatus(v,id){
  if(v.byteLength!==200||v.getUint32(0,true)!==0x53430050+id)
    throw Error('보드 번호 또는 펌웨어 버전을 확인하세요.');
  const w=Array.from({length:50},(_,i)=>v.getUint32(i*4,true));
  const s={boot:w[1],epoch:w[2],wipe:w[3],cap:w[4],rx:w[5],offset:w[6],dest:w[7],
    drops:w[8],tilt:w[9],imu:w[10],at:performance.now()};
  if(!s.boot||s.cap<20||s.cap>224)throw Error('BLE 상태를 읽을 수 없습니다.');
  if(id)return {...s,mode:w[11],slot:w[12],pct:w[13],tx:w[14],len:w[15],hash:w[16],instrument:w[17],mask:w[18]};
  return {...s,done:w[11],shake:w[12],mix:w[13],play:w[14],pos:w[15]|0,layer:w[16],progress:w[17],
    listen:w[18],soloPos:w[19],slots:[20,24,28,32].map(k=>w.slice(k,k+4)),song:w.slice(36,39),
    stages:w.slice(40,44),checks:w.slice(44,48),replay:w[48],used:w[49]};
}
const alive=(s,t=performance.now())=>s&&t-s.at<3000;
const keyOf=s=>s.boot+'-'+s.epoch;
const same=(buf,tx,n,hash)=>!!buf&&buf.tx===tx&&buf.bytes.length===n&&buf.hash===hash;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const pcError='PC 프로그램에 다시 연결하고 있습니다.';
function erase(p){if(p?.raw)p.bytes.fill(0);}
export class Hub {
  constructor(call,alert=()=>{}){
    this.call=call;this.alert=alert;
    this.nodes=names.map((name,id)=>({id,name,s:null,info:'',part:null,lastSync:0,flags:'',active:false}));
    this.discard();
  }
  discard(){
    this.tracks=Array(5).fill(null);this.previews=Array(4).fill(null);this.failed=Array(4).fill(0);
    for(const node of this.nodes){erase(node.part);node.part=null;node.flags='';node.info='';}
    this.stamp='';this.binding=null;this.reportAt=0;
  }
  stop(id){
    const node=this.nodes[id];erase(node.part);node.part=null;node.s=null;node.lastSync=0;node.flags='';node.info='';
    if(id===0)this.binding=null;
  }
  receive(id,v){
    const part=this.nodes[id].part;
    if(!part||v.byteLength<=8||v.getUint32(0,true)!==part.tx||v.getUint32(4,true)!==part.got)return;
    const data=new Uint8Array(v.buffer,v.byteOffset+8,v.byteLength-8);
    if(part.got+data.length>part.end||part.got+data.length>part.bytes.length)return;
    part.bytes.set(data,part.got);part.got+=data.length;part.last=performance.now();
  }
  report(){
    const now=performance.now(),[main,...subs]=this.nodes.map(o=>alive(o.s,now)?o.s:null);
    const active=this.nodes.some(n=>alive(n.s,now));
    if(!main)return {active};
    const rows=subs.map(s=>s?[Math.round(now-s.at),s.mask,s.mode,s.slot,s.pct,s.tilt,s.imu]:[999999,0,0,0,0,0,0]);
    const {boot,epoch,wipe,done,shake,imu,tilt,mix,play,slots,song,layer,progress,listen,replay}=main;
    const elapsed=Math.round(now-main.at);
    const pos=main.pos===-99999?-99999:main.pos+elapsed;
    return {active,main:{v:3,boot,epoch,wipe,done,shake,imu,tilt,mix,play,slots,song,layer,progress,listen,replay,
      pos,soloPos:layer?main.soloPos+elapsed:0,raw:0,waiting:+subs.some(s=>[4,6,7].includes(s?.mode)),
      drain:0,queued:0,clients:1+subs.filter(Boolean).length,subs:rows}};
  }
  async exchange(){
    const outgoing=this.report();
    if(!outgoing.active){this.binding=null;return;}
    const marker=this.version;
    const reply=await this.call('/ble/report',outgoing);
    if(marker!==this.version)return;
    const m=this.nodes[0].s;
    if(reply.pending||this.reset!==undefined&&reply.resetID!==this.reset)this.discard();
    this.reset=reply.resetID;this.pending=reply.pending;
    this.reportAt=performance.now();this.binding=null;
    if(!reply.pending&&m&&reply.epoch===m.epoch&&outgoing.main?.boot===m.boot){
      const stamp=keyOf(m)+'-'+reply.revision;
      if(this.stamp!==stamp){this.discard();this.stamp=stamp;this.reportAt=performance.now();}
      this.binding=reply;
    }
  }
  invalidate(){
    this.version=(this.version||0)+1;this.discard();this.reset=undefined;this.pending=true;
  }
  current(){
    const m=this.nodes[0].s;
    return alive(m)&&this.binding?.epoch===m.epoch&&this.stamp===keyOf(m)+'-'+this.binding.revision&&
      performance.now()-this.reportAt<3600?m:null;
  }
  percentage(n,total){return Math.min(100,Math.floor(100*n/Math.max(1,total)))+'%';}
  async read(node,slot,tx,len,hash,raw=false){
    if(!tx||len<8000||len>(slot===5?448000:320000))throw Error('음원 길이가 올바르지 않습니다.');
    let p=node.part;
    if(!same(p,tx,len,hash)||p.slot!==slot||p.raw!==raw){
      erase(p);node.part=p={tx,slot,hash,raw,bytes:new Uint8Array(len),got:0,end:0,last:0};
    }
    node.info=(raw?'녹음 읽기 ':'음원 복구 ')+this.percentage(p.got,len);
    if(p.got===len){
      node.part=null;
      if(digest(p.bytes)!==hash){erase(p);node.info='검사 재시도';return null;}
      return p;
    }
    if(p.got<p.end&&performance.now()-p.last<420){await pause(10);return null;}
    const size=Math.min(8192,28*(node.s.cap-8),len-p.got);
    p.end=p.got+size;p.last=performance.now();
    await node.ctrl(cmd(READ,slot,node.s.epoch,tx,p.got,size));
    return null;
  }
  async write(node,slot,buf,title){
    const {s}=node,{bytes,tx,hash}=buf;
    const offset=s.rx===tx&&s.dest===slot?s.offset:0;
    node.info=title+' '+this.percentage(offset,bytes.length);
    if(s.rx!==tx||s.dest!==slot||offset>=bytes.length){
      await node.ctrl(cmd(BEGIN,slot,s.epoch,tx,bytes.length,hash));return;
    }
    const at=performance.now(),width=Math.min(s.cap,node.limit||224)-12;
    for(let pos=offset,i=0;pos<bytes.length&&i<24;i++){
      if(!this.current()||this.pending||node.s!==s||performance.now()-at>330)break;
      const amount=Math.min(bytes.length-pos,width),b=new Uint8Array(12+amount),v=new DataView(b.buffer);
      b[0]=PART;b[1]=slot;v.setUint32(4,tx,true);v.setUint32(8,pos,true);
      b.set(bytes.subarray(pos,pos+amount),12);
      if(await node.bulk(b)===false)break;
      pos+=amount;
    }
  }
  path(kind,slot,tx,hash=0){
    return '/ble/'+kind+'?e='+this.binding.epoch+'&rev='+this.binding.revision+'&slot='+slot+'&tx='+tx+'&hash='+hash;
  }
  async convert(node,s,i){
    if(this.failed[i]===s.tx){await node.ctrl(cmd(FAIL,i+1,s.epoch,s.tx));return;}
    if(this.previews[i]?.tx!==s.tx){
      const original=await this.read(node,i+1,s.tx,s.len,s.hash,true);
      if(!original)return;
      const stamp=this.stamp;
      try{
        node.info='MIDI 변환';
        const bytes=await this.call(this.path('convert',i+1,s.tx,s.hash),original.bytes);
        if(this.stamp!==stamp||node.s!==s)return;
        this.previews[i]={bytes,tx:s.tx,hash:digest(bytes)};
      }catch(e){
        if(this.stamp===stamp&&e.status===422){this.failed[i]=s.tx;this.alert(e.message);}
        else throw e;
      }finally{erase(original);}
      return;
    }
    await this.write(node,i+1,this.previews[i],'악기 받기');
  }
  async sub(node,m){
    const s=node.s,i=s.slot-1;
    const spec=m.slots[i]||[];
    const needSync=cmd(SYNC,s.slot,m.epoch,spec[0],spec[2],m.wipe);
    needSync[2]=m.done|(this.binding.chosen?2:0);needSync[3]=m.used;
    const flags=needSync.join('.');
    if(node.flags!==flags||performance.now()-node.lastSync>760||s.epoch!==m.epoch){
      await node.ctrl(needSync);node.lastSync=performance.now();node.flags=flags;
      if(s.epoch!==m.epoch||spec[0]||m.done)return;
    }
    for(const k of [node.id-1,node.id+1]){
      if(k!==i||!s.tx){this.previews[k]=null;this.failed[k]=0;}
    }
    if(node.part&&(node.part.tx!==s.tx||node.part.raw&&s.mode!==7)){erase(node.part);node.part=null;}
    if(m.done||!s.tx||i<0||i>3||i%2!==node.id-1||spec[0])return;
    if(s.mode!==7)this.failed[i]=0;
    if(s.mode===7&&!s.instrument&&this.binding.chosen)return this.convert(node,s,i);
    if(!s.instrument)return;
    if(!same(this.previews[i],s.tx,s.len,s.hash)){
      const data=await this.read(node,s.slot,s.tx,s.len,s.hash);
      if(data)this.previews[i]=data;
      return;
    }
    const staged=m.stages[i]===s.tx&&m.checks[i]===s.hash;
    if(s.mode===4&&staged)await node.ctrl(cmd(DRAIN,s.slot,m.epoch,s.tx,s.len,s.hash));
    if([4,6].includes(s.mode))node.info=staged?'옮기는 중':'메인컵 전송 대기';
  }
  async main(node,m){
    const subs=this.nodes.slice(1).map(n=>alive(n.s)&&n.s.epoch===m.epoch?n.s:null);
    const ping=cmd(PING,(subs[0]?1:0)|(subs[1]?2:0),m.epoch);
    subs.forEach((s,k)=>{if(s)ping.set([s.mode,s.slot,s.pct],8+k*3);});
    const flags=ping.join('.');
    if(node.flags!==flags||performance.now()-node.lastSync>760){
      await node.ctrl(ping);node.lastSync=performance.now();node.flags=flags;
    }
    const b=this.binding;
    if(!b||!this.current())return;
    if(b.replay&&m.replay!==b.replay&&m.song[0]){await node.ctrl(cmd(REPLAY,5,m.epoch,b.replay));return;}
    // A completed drain outranks preloading and PC cache recovery.
    const staged=s=>m.stages[s.slot-1]===s.tx&&m.checks[s.slot-1]===s.hash;
    const parts=subs.filter(s=>s?.tx&&s.instrument&&s.slot&&!m.slots[s.slot-1][0]);
    if(!m.done){
      for(const s of parts)if(s.mode===6&&s.pct===100&&staged(s)){
        await node.ctrl(cmd(COMMIT,s.slot,m.epoch,s.tx,s.len,s.hash));return;
      }
    }
    for(let i=0;i<5;i++){
      const spec=i===4?m.song:m.slots[i];
      if(!spec[0]||b.missing[i]!==spec[0])continue;
      let buf=this.tracks[i]||this.previews[i];
      if(!same(buf,...spec))buf=await this.read(node,i+1,...spec.slice(0,3));
      if(buf){
        this.tracks[i]=buf;
        await this.call(this.path('store',i+1,buf.tx,buf.hash),buf.bytes);
        if(this.binding===b)b.missing[i]=0;
      }
      return;
    }
    if(m.done){
      if(!m.song[0]&&b.song){
        const [tx,n,hash]=b.song;
        if(!same(this.tracks[4],tx,n,hash)){
          const stamp=this.stamp;
          const bytes=await this.call(this.path('song',5,tx),new Uint8Array());
          if(this.stamp!==stamp)return;
          if(bytes.length!==n||digest(bytes)!==hash)throw Error('PC 완성곡 검사 재시도');
          this.tracks[4]={tx,hash,bytes};
          return;
        }
        await this.write(node,5,this.tracks[4],'완성곡 전송');
      }
      return;
    }
    // Recover even if a browser was refreshed while the subcup was emptying.
    const pending=parts.filter(s=>!staged(s)&&same(this.previews[s.slot-1],s.tx,s.len,s.hash));
    const next=pending.find(s=>s.tx===m.rx&&s.slot===m.dest)||pending.find(s=>s.mode===4)||pending[0];
    if(next)return this.write(node,next.slot,this.previews[next.slot-1],next.slot+'번 악기 준비');
    for(let i=0;i<4;i++){
      const s=subs[i%2],id=m.stages[i]||(m.dest===i+1?m.rx:0);
      if(id&&s&&(s.slot!==i+1||id!==s.tx||!s.instrument)){await node.ctrl(cmd(DROP,i+1,m.epoch,id));return;}
    }
  }
  async step(node,s){
    node.s=s;node.info='';
    if(this.reportAt&&performance.now()-this.reportAt<3600&&this.reset&&s.wipe!==this.reset){
      node.info='초기화 중';await node.ctrl(cmd(RESET,0,0,this.reset));return;
    }
    const m=this.current();
    if(!m||this.pending)return;
    if(node.id===0)await this.main(node,m);else await this.sub(node,m);
  }
}
export function localBridge(){
  const id=crypto.randomUUID();
  return async(path,data)=>{
    const json=path==='/ble/report';
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8500);
    try{
      const r=await fetch(path,{method:'POST',cache:'no-store',signal:controller.signal,
        headers:{'X-Cup-Tab':id,'Content-Type':json?'application/json':'application/octet-stream'},
        body:json?JSON.stringify(data):data});
      if(!r.ok){
        const msg=(await r.json().catch(()=>({}))).error;
        throw Object.assign(Error(msg||(r.status===423?'다른 전시 탭을 먼저 닫아 주세요.':pcError)),{status:r.status});
      }
      return json||path.startsWith('/ble/store')?await r.json():new Uint8Array(await r.arrayBuffer());
    }finally{clearTimeout(timer);}
  };
}
