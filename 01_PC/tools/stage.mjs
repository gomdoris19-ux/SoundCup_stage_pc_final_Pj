import {wrap} from './ble-session.mjs';
import {createServer} from 'node:http';
import {createSocket} from 'node:dgram';
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync,unlinkSync,renameSync} from 'node:fs';
import {serveStatic} from './serve.mjs';
import {GENRES,defaultPicks,WATER} from '../src/water/config.js';
import {connectStage} from './suno/server.mjs';
import {encode,mixInstruments,digest,wav,convertRecording} from './music.mjs';
import {exchange} from './cup-wire.mjs';

const demo=process.argv.includes('--demo');
// Only the in-process rehearsal uses the legacy loopback simulator.
const host='127.0.0.1';
const base=Number(process.env.CUP_PORT || 17400);
const port=Number(process.env.PORT || (demo?8001:8000));
const virtual=demo ? await (await import('./stage-demo.mjs')).simulate(base) : null;
const send=(line,body,expected)=>exchange(host,base+1,line,body,expected);
const udp=demo?createSocket('udp4'):null;
let replay=0;
const saved=new URL('../.stage-picks.json',import.meta.url);
let chosen=false,genre='gugak',picks=defaultPicks(WATER),seq=0,seenSeq=0,stamp=0,s=null;
let clips=Array(4).fill(null),master=null,working=false,problem='',retryAt=0,job='';
const now=()=>performance.now();
const online=()=>!!s && now()-stamp<3600;
const uint=x=>Number.isInteger(x)&&x>=0&&x<=4294967295;
// 선택/음원과 초기화 요청은 따로 보관합니다. PC가 재시작돼도 초기화 요청부터 전송합니다.
const resetFile=new URL('../.stage-reset.json',import.meta.url);
const resetTemp=new URL('../.stage-reset.tmp',import.meta.url);
let resetID=0,pending=false,sending=false,nextAttempt=0,revision=0,ackEpoch=0,ackBoot=0;
let storageWarning='';
const finale=connectStage(()=>({s,revision,pending,online:online()}),
  {genres:GENRES,mixInstruments,wav,encode});
if(!demo) try{
  const q=JSON.parse(readFileSync(resetFile,'utf8'));
  if(uint(q.id)&&q.id){resetID=q.id;pending=q.pending===true;}
}catch(e){if(e.code!=='ENOENT') storageWarning='초기화 기록을 읽지 못했습니다. 다시 초기화해 주세요.';}
function remember(){
  if(demo)return;
  try{
    writeFileSync(resetTemp,JSON.stringify({id:resetID,pending}));
    renameSync(resetTemp,resetFile);
    storageWarning='';
  }catch{storageWarning='초기화 기록을 저장할 수 없습니다. 연결될 때까지 서버를 켜 두세요.';}
}
function forgetPicks(){
  if(!demo)try{unlinkSync(saved);}catch(e){if(e.code!=='ENOENT')storageWarning='이전 선택 정보를 지우지 못했습니다.';}
}
function resetPC(ticket){
  if(ticket===resetID)return;
  replay=0;resetID=ticket;pending=true;revision++;ackEpoch=ackBoot=0;nextAttempt=0;
  s=null; stamp=0; clips=Array(4).fill(null); master=null; chosen=false;
  genre='gugak'; picks=defaultPicks(WATER);problem=job='';retryAt=0;
  finale.observe(); seenSeq=seq; remember();forgetPicks();ping();
}
async function synchronizeReset(q){
  if(sending||now()<nextAttempt)return;
  sending=true;const id=resetID;
  try{
    const reply=await send('RESET '+q.epoch+' '+id);
    if(id===resetID&&pending&&/^NEW [0-9]+$/.test(reply)){
      ackEpoch=Number(reply.split(' ')[1]);ackBoot=q.boot;ping();
    }
  }catch{}finally{sending=false;nextAttempt=now()+650;}
}

function validSelection(x){
  return Object.hasOwn(GENRES,x.genre) && GENRES[x.genre].cups.every(c=>c.variants.some(v=>v.id===x.picks?.[c.id]));
}
function startRound(q){
  revision++;replay=0; job='';
  clips=Array(4).fill(null);master=null;problem='';retryAt=0;
  if(chosen && s?.boot===q.boot && s.wipe===q.wipe){
    // 메인컵만 기울인 경우에 악기 선택과 아직 붓지 않은 소리는 유지합니다.
    if(!demo)try{writeFileSync(saved,JSON.stringify({epoch:q.epoch,boot:q.boot,genre,picks}));}catch{}
    return;
  }
  chosen=false;genre='gugak';picks=defaultPicks(WATER);
  if(!demo) try{
    const x=JSON.parse(readFileSync(saved,'utf8'));
    if(x.epoch===q.epoch && x.boot===q.boot && validSelection(x)){
      genre=x.genre;picks=x.picks;chosen=true;
    }
  }catch{}
}
function check(q){
  const data=(a,max)=>Array.isArray(a)&&a.length>=3&&a.every(uint)&&a[1]<=max&&(!a[0]||a[1]);
  return q?.v===3 && uint(q.seq)&&q.seq>seenSeq&&q.seq<=seq&&seq-q.seq<30 &&
    uint(q.boot)&&q.boot&&uint(q.epoch)&&q.epoch && Array.isArray(q.slots)&&q.slots.length===4&&
    q.slots.every(a=>data(a,320000)&&a.length===4)&&data(q.song,448000)&&
    Array.isArray(q.subs)&&q.subs.length===2&&q.subs.every(a=>Array.isArray(a)&&a.length===7&&a.every(uint))&&
    [q.play,q.shake,q.done,q.imu,q.tilt,q.raw,q.waiting].every(uint)&&Number.isInteger(q.pos);
}
function ping(){
  if(!demo)return;
  const colors='ff2020 205aff 08cc7a a344ff';
  const msg=['SC1 P',++seq,s?.epoch||0,colors].join(' ');
  udp.send(msg,base,host,()=>{});
}
udp?.on('error',e=>console.warn('리허설',e.message));
udp?.on('message',(b,peer)=>{
  if(peer.address!==host||peer.port!==base||b.length>1024) return;
  let q;
  try{q=JSON.parse(b);}catch{return;}
  accept(q);
});
function accept(q){
  if(!check(q))return;
  seenSeq=q.seq;
  if(pending){
    // 확인이 올 때까지 과거 회차를 화면, 재생기, 변환기에 노출하지 않습니다.
    const done=q.wipe===resetID || (q.wipe==null && q.boot===ackBoot && q.epoch===ackEpoch);
    if(!done){if(demo)synchronizeReset(q);return;}
    pending=false;remember();forgetPicks();
  }
  if(s?.epoch!==q.epoch || s?.boot!==q.boot) startRound(q);
  s=q;stamp=now();finale.observe();
  if(demo)syncTracks();
  else {
    if(replay===q.replay)replay=0;
    if(q.done&&!q.song[0]&&!master&&q.slots.filter(([tx])=>tx).length>=2){
      const bytes=finale.mix(clips,genre,picks);
      if(bytes){
        master={bytes,tx:randomBytes(4).readUInt32BE()||1,hash:digest(bytes)};
        finale.assigned(master.tx);
      }
    }
  }
}
async function syncTracks(){
  if(working||pending||!online()||now()<retryAt) return;
  working=true;
  const e=s.epoch,rev=revision;
  const current=()=>!pending && rev===revision && s?.epoch===e;
  try {
    const needed=s.slots.findIndex(([tx],i)=>tx && clips[i]?.tx!==tx);
    if(needed!==-1){
      const spec=s.slots[needed];
      job=(needed+1)+'번 악기 소리를 메인컵에서 받는 중';
      const data=await send('GET '+e+' '+(needed+1)+' '+spec[0],null,spec);
      if(current() && s.slots[needed][0]===spec[0]) clips[needed]={tx:spec[0],data,kind:'instrument'};
    } else if(s.song[0] && master?.tx!==s.song[0]){
      job='메인컵에서 완성곡을 다시 받는 중';
      const spec=s.song, bytes=await send('GET '+e+' 5 '+spec[0],null,spec);
      if(current() && s.song[0]===spec[0]) master={bytes,tx:spec[0],weak:[]};
    } else if(s.done && !s.song[0] && clips.filter(Boolean).length>=2){
      job='완성곡을 메인컵으로 보내는 중';
      if(!master){
        const audio=finale.mix(clips,genre,picks);
        if(!audio){problem='';return;}
        master={bytes:audio,tx:randomBytes(4).readUInt32BE()||1};
        finale.assigned(master.tx);
      }
      const {bytes,tx}=master;
      const reply=await send(['PUT',e,0,5,tx,bytes.length,digest(bytes)].join(' '),bytes);
      if(reply!=='OK '+e+' 5 '+tx) throw Error('완성곡 확인 대기');
      if(current())retryAt=now()+400;
    }
    if(current())problem='';
  } catch(err){
    if(current()){problem='전송 재시도 중 · '+err.message;retryAt=now()+850;}
  } finally {working=false;job='';}
}
function state(){
  const elapsed=Math.max(0,Math.round(now()-stamp));
  return {suno:finale.state(),demo,simDisconnected:!!virtual?.disconnected,online:online(),pending,resetID,storageWarning,chosen,genre,picks,job,problem,
    kinds:clips.map(c=>c?.kind??''),weak:master?.weak??[],
    ready:!!(s?.song[0] && master?.tx===s.song[0]),
    main:s?{...s,soloPos:s.layer?(s.soloPos||0)+elapsed:0,pos:s.pos===-99999?s.pos:s.pos+elapsed,
       subs:s.subs.map(([age,...rest])=>[age+elapsed,...rest])}:null};
}
// The Bluetooth client is the active local Chrome tab. No LAN sockets or cloud proxy.
let tab='',leaseAt=-Infinity;
async function bridge(req,res,url,json){
  const path=url.pathname,who=req.headers['x-cup-tab'];
  if(req.method!=='POST'||req.headers.origin!=='http://'+req.headers.host||
      !/^[a-f0-9-]{36}$/i.test(who||''))return json({},403);
  const report=path==='/ble/report',session=path==='/ble/session';
  if(req.headers['content-type']!==(report?'application/json':'application/octet-stream'))return json({},415);
  const chunks=[];let n=0;
  for await(const x of req){
    n+=x.length;if(n>(report?3500:session?20:448000))return json({},413);
    chunks.push(x);
  }
  const data=Buffer.concat(chunks);
  if(session){
    if(n!==20||data[0]!==83||data[1]!==67||data[2]!==5||data[3]>2)return json({},400);
    let packet;
    try{packet=wrap(data);}
    catch{return json({error:'같은 ZIP의 01_PC와 컵 폴더를 함께 두고 새 start.bat을 실행하세요.'},503);}
    res.writeHead(200,{'Cache-Control':'no-store','Content-Type':'application/octet-stream',
      'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Content-Length':packet.length});
    res.end(packet,()=>packet.fill(0));return;
  }
  if(report){
    const body=JSON.parse(data.toString('utf8'));
    if(body.active&&tab!==who&&now()-leaseAt<4000)return json({occupied:true},423);
    if(body.active){
      tab=who;leaseAt=now();
      if(body.main){
        const q=body.main;q.seq=++seq;
        if(!check(q)||!uint(q.wipe)||!uint(q.replay))return json({},400);
        accept(q);
      }
    }
    const current=!!(body.main&&online()&&!pending&&s.epoch===body.main.epoch&&s.boot===body.main.boot);
    return json({resetID,pending,epoch:current?s.epoch:0,chosen,revision,
      replay:current?replay:0,
      missing:current?[...s.slots.map(([tx],i)=>tx&&clips[i]?.tx!==tx?tx:0),s.song[0]&&master?.tx!==s.song[0]?s.song[0]:0]:[],
      song:current&&master&&!s.song[0]?[master.tx,master.bytes.length,master.hash]:null});
  }
  const arg=k=>Number(url.searchParams.get(k));
  const epoch=arg('e'),slot=arg('slot'),tx=arg('tx');
  const binary=b=>res.writeHead(200,{'Cache-Control':'no-store','Content-Type':'application/octet-stream','Content-Length':b.length}).end(b);
  try{
    if(who!==tab||now()-leaseAt>4500||pending||!online()||epoch!==s.epoch||arg('rev')!==revision||!uint(tx)||!tx)
      return json({},409);
    if(path==='/ble/song'&&s.done&&master?.tx===tx)return binary(master.bytes);
    if(!uint(slot)||slot<1||slot>5||n<8000||n>(slot===5?448000:320000)||digest(data)!==arg('hash'))return json({},400);
    if(path==='/ble/convert'&&slot<=4&&chosen&&!s.done&&!s.slots[slot-1][0]){
      const result=convertRecording(data,slot,genre,picks);
      if(!result)return json({error:'음표를 찾지 못했습니다. 원음은 서브컵에 남아 있어요.'},422);
      return binary(result.bytes);
    }
    if(path==='/ble/store'){
      const spec=slot===5?s.song:s.slots[slot-1];
      if(spec[0]!==tx||spec[1]!==n||spec[2]!==arg('hash'))return json({},409);
      if(slot===5)master={tx,bytes:data,hash:spec[2]};
      else clips[slot-1]={tx,data,kind:'instrument'};
      return json({ok:true});
    }
    return json({},409);
  }finally{
    if(path==='/ble/convert'){data.fill(0);for(const x of chunks)x.fill(0);}
  }
}

const server=createServer(async(req,res)=>{
  const json=(data,status=200)=>res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}).end(JSON.stringify(data));
  try{
    const url=new URL(req.url,'http://127.0.0.1');
    const path=url.pathname;
    if(!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host)) return json({error:'로컬 주소를 사용하세요.'},403);
    if(!demo&&path.startsWith('/ble/'))return await bridge(req,res,url,json);
    if(path.startsWith('/suno/')) return await finale.route(req,res);
    if(req.method==='GET'){
      if(path==='/api/state') return json(state());
      if(path==='/api/song.wav'||/^\/api\/clip\/[1-4]$/.test(path)){
        if(!s||Number(url.searchParams.get('e'))!==s.epoch) return json({},409);
        const data=path.endsWith('.wav')?(master?.tx===s.song[0]?master.bytes:null):clips[Number(path.at(-1))-1]?.data;
        if(!data) return json({},404);
        return res.writeHead(200,{'Content-Type':'audio/wav','Cache-Control':'no-store'}).end(wav(data));
      }
      if(path==='/') req.url='/stage.html';
      if(req.url==='/stage.html'){
        res.setHeader('X-Frame-Options','DENY');
        res.setHeader('Referrer-Policy','no-referrer');
      }
      return await serveStatic(req,res);
    }
    if(req.method!=='POST'||req.headers['content-type']!=='application/json'||
      (req.headers.origin && req.headers.origin!=='http://'+req.headers.host)) return json({},403);
    let body='';
    for await(const chunk of req){body+=chunk;if(body.length>2048) return json({},413);}
    const input=JSON.parse(body);
    if(path==='/api/reset'){
      const id=uint(input.id)&&input.id?input.id:(randomBytes(4).readUInt32BE()||1);
      if(id!==resetID && !input.offline && online() && input.epoch && s.epoch!==input.epoch)
        return json({error:'이미 새 회차입니다.'},409);
      resetPC(id);return json({ok:true,id,pending,storageWarning});
    }
    if(path==='/api/demo' && demo && input.step==='link'){
      virtual.action('link'); return json({ok:true});
    }
    if(pending || !online() || s.epoch!==input.epoch) return json({error:'메인컵 연결과 현재 회차를 확인해 주세요.'},409);
    if(path==='/api/audition' && demo && [1,2].includes(input.id)){
      const audio=virtual.audition(input.id);
      if(!audio.length)return json({error:'먼저 서브컵에 녹음해 주세요.'},409);
      return res.writeHead(200,{'Content-Type':'audio/wav','Cache-Control':'no-store'}).end(wav(audio));
    }
    if(path==='/api/order' && !s.done && validSelection(input)){
      if(chosen && (s.slots.some(t=>t[0])||s.subs.some(t=>t[0]<3500&&t[1])) &&
          (input.genre!==genre || GENRES[genre].cups.some(c=>input.picks[c.id]!==picks[c.id])))
        return json({error:'악기를 변경하려면 먼저 컵을 비워 주세요.'},409);
      genre=input.genre;
      picks=Object.fromEntries(GENRES[genre].cups.map(c=>[c.id,input.picks[c.id]]));
      chosen=true;
      if(!demo) try{writeFileSync(saved,JSON.stringify({epoch:s.epoch,boot:s.boot,genre,picks}));}catch{}
      ping();
    } else if(path==='/api/replay' && s.song[0] && !s.drain){
      if(!demo)replay=randomBytes(4).readUInt32BE()||1;
      else if(await send('REPLAY '+input.epoch)!=='PLAY') throw Error('재생 대기');
    } else if(path==='/api/demo' && demo){
      const error=virtual.action(input.step,genre,picks);
      if(error)return json({error},409);
    }
    else return json({error:'현재 단계에서 사용할 수 없는 동작입니다.'},409);
    json({ok:true});
  }catch(err){json({error:err.message},503);}
});
server.on('error',err=>{console.error('전시 서버 시작 실패',err.message);process.exit(1);});
server.listen(port,'127.0.0.1',()=>{
  udp?.bind(0,'127.0.0.1',()=>{ping();setInterval(ping,135);});
  const url='http://127.0.0.1:'+port+'/';
  console.log('SoundCup · '+url+' · '+(demo?'장비 없는 리허설':'Bluetooth LE · Chrome에서 세 컵을 연결하세요')+' · 종료 Ctrl+C');
  if(process.argv.includes('--open')){
    const chrome=process.platform==='win32'&&[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA]
      .filter(Boolean).map(root=>join(root,'Google','Chrome','Application','chrome.exe')).find(existsSync);
    const [app,args]=chrome?[chrome,[url]]:process.platform==='win32'?['cmd.exe',['/c','start','',url]]:process.platform==='darwin'?['open',[url]]:['xdg-open',[url]];
    const child=spawn(app,args,{detached:true,stdio:'ignore'});
    child.on('error',()=>console.log('브라우저에서 '+url+' 열기')); child.unref();
  }
});
