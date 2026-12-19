// 리허설용 가상 컵. 루프백에서 상태는 UDP, 음원은 TCP로 교환한다.
import {createSocket} from 'node:dgram';
import {createServer} from 'node:net';
import {makeBeat,makeVoice} from './fake-rec.mjs';
import {encode,digest,convertRecording} from './music.mjs';

import {blended} from '../src/water/cup-colors.js';

export async function simulate(base){
  const udp=createSocket('udp4'),host='127.0.0.1';
  let epoch=500,play=0,turns=0,order=0,start=0,last=0;
  let tracks=[],bank=[],song;
  let wipe=0,disconnected=false,drain=false,queued=false,listen=0,layerStart=0,playlist=[],tx=800;
  function reset(clear=true){
    epoch++;play=turns=order=start=last=0;
    tracks=Array(4).fill(null);song=null;
    if(clear){for(const t of bank)if(t)t.bytes.fill(0);bank=Array(4).fill(null);}
    else for(const t of bank)if(t)t.since=0;
    drain=queued=false;listen=layerStart=0;playlist=[];
  }
  reset();
  function replay(){play++;start=Date.now()+400;queued=false;}
  function tap(){
    if(!order)return;
    if(turns===8){
      if(!start && song)replay();
    }else if(!playlist.length){
      turns=0;
      playlist=tracks.map((t,i)=>({i,t})).filter(x=>x.t).sort((a,b)=>b.t.order-a.t.order);
      layerStart=Date.now();listen++;
    }
  }
  function mixColor(){return blended(tracks.reduce((m,t,i)=>t?m|(1<<i):m,0));}
  function advance(){
    const time=Date.now();
    if(start && song && time-start>=song.bytes.length/16)start=0;
    while(playlist.length && time-layerStart>=playlist[0].t.bytes.length/16)
      layerStart+=playlist.shift().t.bytes.length/16;
    const moves=bank.map((t,i)=>({t,i})).filter(x=>x.t?.since && time-x.t.since>=1200).sort((a,b)=>a.t.since-b.t.since);
    for(const {t,i} of moves){
      tracks[i]={bytes:t.bytes,tx:t.tx,order:++order};bank[i]=null;turns=0;
    }
  }
  function sub(id){
    const i=[id,id+2].find(k=>bank[k]), t=bank[i];
    if(!t)return [0,0,0,0,0,0,1];
    const pct=t.since?Math.min(75,25*Math.floor((Date.now()-t.since)/300)):0;
    return [0,1<<i,t.since?6:t.instrument?5:1,i+1,pct,0,1];
  }
  const describe=t=>t?[t.tx,t.bytes.length,digest(t.bytes),t.order]:[0,0,0,0];
  udp.on('message',(msg,peer)=>{
    const p=msg.toString().split(' ');
    if(disconnected||p[1]!=='P')return;
    advance();

    if(turns<8 && Date.now()-last>2500) turns=0;
    const pos=Date.now()-start;
    const top=playlist[0],soloPos=top?Math.floor(Date.now()-layerStart):0;
    const progress=Math.floor(Math.max(0,top?soloPos*1600/top.t.bytes.length:start?pos*1600/song.bytes.length:0));
    const data={v:3,seq:+p[2],epoch,boot:100,done:+(turns>=8),shake:turns,imu:1,tilt:0,
      slots:tracks.map(describe),subs:[0,1].map(sub),
      wipe,mix:mixColor(),drain:+drain,queued:+queued,layer:top?top.i+1:0,progress,listen,soloPos,
      song:describe(song).slice(0,3),play,pos:start&&song&&pos<song.bytes.length/16?pos:-99999,raw:0,waiting:+bank.some(Boolean)};
    udp.send(JSON.stringify(data),peer.port,peer.address);
  });
  const tcp=createServer(client=>{
    if(disconnected){client.destroy();return;}
    let buf=Buffer.alloc(0),header,tx,len,hash;
    client.setTimeout(5000,()=>client.destroy());client.on('error',()=>{});
    client.on('data',chunk=>{
      buf=Buffer.concat([buf,chunk]);
      if(!header){
        const nl=buf.indexOf(10);
        if(nl<0) return;
        header=buf.toString('ascii',0,nl).split(' ');buf=buf.subarray(nl+1);
        if(+header[1]!==epoch) return client.end('ERR epoch\n');
        switch(header[0]){
          case 'RESET': if(!+header[2]||+header[2]!==wipe){wipe=+header[2]||wipe+1;reset();} return client.end('NEW '+epoch+'\n');
          case 'REPLAY': if(song&&!drain) replay(); return client.end(song?'PLAY\n':'ERR song\n');
          case 'GET': {
            const t=+header[2]===5?song:tracks[+header[2]-1];
            if(t?.tx!==+header[3]) return client.end('ERR tx\n');
            client.write('DATA '+t.bytes.length+' '+digest(t.bytes)+'\n');
            return client.end(t.bytes);
          }
          case 'PUT':
            if(turns!==8 || +header[3]!==5) return client.end('ERR state\n');
            [tx,len,hash]=header.slice(4).map(Number);
            client.write('GO\n'); break;
          default:return client.end('ERR request\n');
        }
      }
      if(buf.length>=len){
        if(epoch!==+header[1]||buf.length!==len||digest(buf)!==hash) return client.end('ERR data\n');
        song={tx,bytes:buf};
        client.end('OK '+epoch+' 5 '+tx+'\n');
      }
    });
  });
  await Promise.all([new Promise(r=>udp.bind(base,host,r)),new Promise(r=>tcp.listen(base+1,host,r))]);
  return {
    get disconnected(){return disconnected;},
    audition(id){
      const entry=[id-1,id+1].map(i=>bank[i]).find(t=>t&&!t.since);
      return entry?.bytes??Buffer.alloc(0);
    },
    action(step,genre,picks){
      if(step==='link'){disconnected=!disconnected;return;}
      if(disconnected)return '리허설 연결을 복구하세요.';
      advance();
      if(step==='tilt'){reset(false);return;}
      if(step==='tap'){tap();return;}
      if(step==='shake'){
        if(turns===8)return;
        if(order<2)return '두 층 이상을 담아 주세요.';
        if(bank.some(t=>t?.since))return '옮기기가 끝날 때까지 기다려 주세요.';
        playlist=[];turns++;last=Date.now();return;
      }
      const id=Number(step.at(-1))-1;
      if(![0,1].includes(id))return '동작을 확인하세요.';
      const slot=[id,id+2].find(i=>bank[i]),t=bank[slot];
      if(t?.since)return '옮기기가 끝날 때까지 기다려 주세요.';
      if(/^clear[12]$/.test(step)){if(t){t.bytes.fill(0);bank[slot]=null;}return;}
      if(turns===8)return '메인컵을 먼저 비워 주세요.';
      if(/^record[12]$/.test(step)){
        if(t)return '이전 소리를 먼저 옮기거나 비워 주세요.';
        const i=[id,id+2].find(k=>!tracks[k]);
        if(i==null)return '이 서브컵의 두 악기가 모두 메인컵에 있어요.';
        const x=i%2?makeVoice(3,i+1):makeBeat(3,i+2);
        bank[i]={bytes:Buffer.from(Array.from(x,encode)),tx:++tx,instrument:false,since:0};
      }else if(!t)return '먼저 녹음하세요.';
      else if(/^convert[12]$/.test(step)){
        if(t.instrument)return '이미 악기로 바뀌었어요.';
        const result=convertRecording(t.bytes,slot+1,genre,picks);
        if(!result)return '음표를 찾지 못했어요.';
        t.bytes.fill(0);t.bytes=result.bytes;t.instrument=true;t.tx=++tx;
      }else if(/^pour[12]$/.test(step)){
        if(!t.instrument)return '서브컵을 흔들어 악기로 바꿔 주세요.';
        playlist=[];t.since=Date.now();
      }else return '동작을 확인하세요.';
    }
  };
}
