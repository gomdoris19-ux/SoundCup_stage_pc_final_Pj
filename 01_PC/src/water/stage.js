import {startRadio} from '../ble/radio.js';
let radio;
import {initPanel,updatePanel,pausePanel,clearPanel,fullUrl} from './finale.js';
import {pigments,tint,hex} from './cup-colors.js';
import {WATER,GENRES,GENRE_ORDER,setGenre,setPhys,defaultPicks} from './config.js';
import {poster} from './skins/poster.js';
import {esc} from './ui-common.js';
import {icon} from './icons.js';
import {guideFor} from './guide.js';
import {voiceFor} from './midi.js';

const $=id=>document.getElementById(id);
const cfg={...WATER},app={picks:defaultPicks(cfg),fontOn:false};
setPhys(cfg,2);
let screen='genre',snapshot=null,activeEpoch=null,previousTurns=0,layerKey='',timer;
function stored(key){try{return localStorage.getItem(key);}catch{return null;}}
let context,source,ticket=0,songKey='',previewing='',muted=stored('pcMuted')==='1';
function notice(text){
  $('notice').textContent=text;$('notice').hidden=false;
  clearTimeout(timer);timer=setTimeout(()=>$('notice').hidden=true,3600);
}
async function post(command,fields={}){
  const response=await fetch('/api/'+command,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({epoch:snapshot?.main?.epoch,...fields})});
  const result=await response.json();
  if(!response.ok) throw Error(result.error||'연결을 확인해 주세요.');
}
function unlock(){
  context??=new AudioContext();
  if(context.state==='suspended') context.resume().catch(()=>{});
}
document.addEventListener('click',unlock,true);
let wholeKey='';
function stop(){
  wholeKey='';
  ticket++;
  if(source){source.onended=null;try{source.stop();}catch{} source=null;}
  previewing='';
}
async function play(urls,limit=0,position=0,label='',fullKey=''){
  stop();
  pausePanel();
  if(muted||!context||context.state!=='running'&&!limit) return false;
  wholeKey=fullKey;
  const id=ticket,started=performance.now(); previewing=label;
  try{
    const buffers=await Promise.all(urls.map(async url=>{
      const r=await fetch(url);
      if(!r.ok) throw Error('음원 대기');
      return context.decodeAudioData(await r.arrayBuffer());
    }));
    if(id!==ticket) return false;
    const at=limit?0:(position+performance.now()-started)/1000;
    const group=context.createGain();
    group.gain.value=.87/Math.sqrt(buffers.length);group.connect(context.destination);
    const nodes=[];
    for(const buffer of buffers){
      if(at>=buffer.duration) continue;
      const player=context.createBufferSource();player.buffer=buffer;player.connect(group);
      const offset=Math.max(0,at),length=Math.min(buffer.duration-offset,limit||Infinity);
      player.start(context.currentTime+Math.max(0,-at),offset,length);
      nodes.push(player);
    }
    if(!nodes.length){wholeKey='';return true;}
    source={stop(){for(const x of nodes) x.stop();group.disconnect();}};
    nodes[0].onended=()=>{if(id===ticket){wholeKey='';previewing='';if(screen==='pick')poster.updatePick(ui);}};
    return true;
  }catch{
    if(id===ticket){wholeKey='';previewing='';notice('음원을 열지 못했어요. Chrome 또는 Edge에서 다시 시도해 주세요.');}
    return false;
  }
}
function look(){
  const theme=poster.look(ui);
  for(const [k,v] of Object.entries(theme.vars)) document.body.style.setProperty(k,v);
  document.body.dataset.dark=String(theme.dark);
}
function show(page){
  stop();screen=page;document.body.dataset.screen=page;
  ['genre','pick','play'].forEach((id,i)=>{
    $('s-'+id).hidden=id!==page;
    document.querySelectorAll('.flow li')[i].classList.toggle('now',page===id);
  });
  $('back').hidden=page==='genre';$('home').hidden=page==='play';
  $('back').textContent=page==='pick'?'← 장르 고르기':'← 악기 고르기';
  if(page==='pick') poster.renderPick(ui,$('s-pick'));
  if(page==='genre') poster.genreChanged(ui);
  if(page==='play'){build();render();}
}
const stem=v=>'/dummy/stems/'+v.stem+'.ogg';
const ui={cfg,app,GENRES,GENRE_ORDER,show,
  genre:()=>GENRES[cfg.GENRE],
  variantOf(id){const c=cfg.ROLES.find(x=>x.id===id);return c.variants.find(v=>v.id===app.picks[id])??c.variants[0];},
  isPlaying:(id,v)=>previewing===id+'-'+v,
  chooseGenre(id){
    setGenre(cfg,id);app.picks=defaultPicks(cfg);app.fontOn=true;
    look();poster.genreChanged(ui);play(cfg.ROLES.map(c=>stem(ui.variantOf(c.id))),4.5);
  },
  pickVariant(id,v){
    app.picks[id]=v;play([stem(ui.variantOf(id))],3.8,0,id+'-'+v);poster.updatePick(ui);
  },
  async placeOrder(){
    stop();
    if(snapshot?.pending||localReset){notice('컵 초기화가 끝난 뒤 시작해 주세요.');return;}
    if(!snapshot?.online){notice('상단 Bluetooth 연결에서 메인컵을 연결해 주세요.');return;}
    try{
      const reqSerial=serial;await post('order',{genre:cfg.GENRE,picks:app.picks});
      if(reqSerial===serial)show('play');
    }catch(e){notice(e.message);}
  }
};
function build(){
  layerKey='';$('layers').replaceChildren();previousTurns=0;
  $('beats').innerHTML='<i></i>'.repeat(8);
  let melody=0;
  const contents=cfg.ROLES.map((c,i)=>{
    const v=ui.variantOf(c.id),voice=voiceFor(cfg.GENRE,c.id,v);
    const gd=guideFor(cfg.GENRE,ui.genre(),voice,melody);
    if(gd.role==='melody') melody++;
    const tip=gd.role==='beat'?'손뼉이나 책상 두드리기':gd.role==='bass'?'낮게 둥, 높게 짝':gd.what;
    return '<button disabled class="slot" id="slot'+i+'" style="--c:'+hex(pigments[i])+'"><span class="drop">'+icon(v.icon)+'</span>'+
      '<span><small>'+(i<2?'첫 번째':'두 번째')+' 녹음</small><b>'+v.name+'</b><em data-guide="'+esc(tip)+'"></em></span></button>';
  });
  ['left','right'].forEach((id,k)=>{
    $(id).innerHTML='<h2>서브컵 '+(k+1)+'</h2>'+contents[k]+contents[k+2]+'<div class="telemetry" id="tele'+k+'"></div>';
  });
  cfg.ROLES.forEach((c,i)=>$('slot'+i).onclick=()=>play(['/api/clip/'+(i+1)+'?e='+activeEpoch],20));
}
function render(){
  if(!snapshot) return;
  const {main:m,online,demo,ready,kinds,problem,job,suno}=snapshot;
  updatePanel(suno);
  const live=online&&m;
  const connected=live?m.subs.filter(x=>x[0]<3500).length:0;
  $('connection').disabled=!!demo;
  $('connection').classList.toggle('online',!!live);
  $('connection').textContent=snapshot.storageWarning|| (snapshot.pending?'초기화 대기 · 재연결':
    live?(demo?'리허설 · 가상 컵':'Bluetooth '+(1+connected)+'/3'):'Bluetooth 연결');
  $('demoLink').hidden=!demo;
  $('demoLink').textContent=snapshot.simDisconnected?'다시 연결':'연결 끊기';
  $('home').hidden=screen==='play';
  if(screen!=='play'||!m) return;
  $('simulation').hidden=!demo;
  const parts=m.slots.map(([tx,,,order],i)=>({tx,i,order})).filter(o=>o.tx).sort((a,b)=>a.order-b.order);
  const mixed='#'+(m.mix||0).toString(16).padStart(6,'0');
  const top=parts.find(p=>p.i===m.layer-1);
  const key=parts.map(o=>o.tx).join('-')+'-'+m.done;
  if(key!==layerKey){
    $('layers').innerHTML=m.done?'<i class="blended"></i>':parts.map(()=>'<i></i>').join('');
    layerKey=key;
  }

  [...$('layers').children].forEach((el,k)=>{
    if(m.done){
      el.style.setProperty('--c',mixed);
      el.style.height='100%';
    }else{
      const part=parts[k],color=hex(tint(part.i));
      const blend=Math.min(1,m.shake/8);
      const rgb=[1,3,5].map(j=>Math.round((1-blend)*parseInt(color.slice(j,j+2),16)+blend*parseInt(mixed.slice(j,j+2),16)));
      el.style.setProperty('--c','rgb('+rgb.join(',')+')');
      el.style.height='24%';
      el.classList.toggle('sounding',part===top);
    }
  });
  const subHas=(...codes)=>m.subs.some(r=>r[0]<3500&&codes.includes(r[2]));
  const playing=ready && m.pos!==-99999 && m.pos<m.song[1]/16;
  const whole=!!(live&&ready&&wholeKey&&wholeKey===m.epoch+'-mix-'+m.play);
  $('jar').classList.toggle('playing',playing||whole);
  $('jar').classList.toggle('awaiting',!!m.done&&!ready);
  if(m.shake!==previousTurns){
    $('jar').classList.remove('mix');void $('jar').offsetWidth;$('jar').classList.add('mix');previousTurns=m.shake;
  }
  [...$('beats').children].forEach((b,i)=>b.classList.toggle('hit',i<m.shake));
  $('counter').textContent=m.done?ui.genre().name+' · '+parts.length+'개 악기':parts.length+' / 4 담김';
  m.subs.forEach(([age,mask,mode,slot,pct,tilt,imu],k)=>{
    const onlineSub=live&&age<3500;
    const status=['비어 있음','원음 · 톡 쳐서 듣기','녹음 중','원음 재생','전송 준비','악기 · 톡 쳐서 듣기','옮기는 중','MIDI 변환 중','악기 재생','원음 보관 중','전송 대기'][mode]||'대기 중';
    $('tele'+k).textContent=!onlineSub?'연결 대기':status+([2,3,6,8].includes(mode)?' '+pct+'%':'')+(imu?'  ·  '+tilt+'°':'  ·  기울기 센서 확인');
    for(const i of [k,k+2]){
      const el=$('slot'+i),txt=el.querySelector('em'),moved=m.slots[i][0],has=mask&(1<<i),current=slot===i+1;
      const pc=!!kinds[i],instrument=!!moved||current&&[4,5,6,8,10].includes(mode);
      const fill=Math.min(4,1+Math.floor(pct/25));
      const level=moved?0:current&&mode===6?100-pct:current&&mode===2?25*fill:has?100:0;
      el.style.setProperty('--c',hex(instrument?tint(i):pigments[i]));
      el.style.setProperty('--h',level+'%');
      el.classList.toggle('flowing',current&&mode===6);
      txt.textContent=moved?(pc?m.slots[i][3]+'층 · 악기 듣기':'메인컵에 담김'):
        current&&mode?status:m.done?'이번 곡에서 쉬어요':txt.dataset.guide;
      el.disabled=!pc||!!playing||!!whole||!!top||muted||!live;
    }
  });
  let title='서브컵에 소리를 녹음해 보세요',hint='버튼을 짧게 눌러 녹음을 시작하고, 한 번 더 눌러 마쳐요.';
  if(!live){title='메인컵을 찾고 있어요';hint='처음으로를 누르면 PC가 먼저 초기화되고, 연결되면 컵도 비워져요.';}
  else if(m.done&&!ready){
    title=suno?.id?suno.headline:'악기 소리를 모으고 있어요';
    hint=suno?.error?'위쪽의 Suno 확인을 열어 기존 작업을 확인해 주세요.':
      suno?.phase==='key'?'위쪽의 Suno 설정에서 키를 넣거나 이번에만 기존 합주를 선택하세요.':
      suno?.phase==='confirm'?'위쪽의 생성 시작을 열어 이번 곡을 요청하세요.':
      '메인컵의 불빛이 일정해지면 툭 쳐 주세요. 기다리는 동안에는 컵을 세워 두세요.';
  }
  else if(m.done&&suno?.phase==='ready'){
    title=whole||playing?'우리가 만든 '+ui.genre().name+' 연주곡':'Suno 연주곡이 완성됐어요';
    hint=whole?'PC에서 완성곡을 재생 중이에요. 컵을 기울이면 곡이 지워져요.':
      '메인컵을 툭 쳐 보세요. PC와 컵에서 최대 20초의 완성곡이 함께 재생돼요.';
  }
  else if(m.done){
    title=playing||m.raw?'우리가 만든 '+ui.genre().name+' 한 곡':'한 가지 색으로 섞였어요';
    hint=playing||m.raw?'다시 들으려면 연주가 끝난 뒤 메인컵을 톡 쳐요.':'메인컵을 톡 치면 완성곡을 들을 수 있어요.';
  }else if(subHas(4,6)){title='악기를 한 층에 옮기고 있어요';hint='불이 위에서부터 꺼지기 시작하면 컵을 바로 세워도 돼요.';}
  else if(subHas(7)){title='녹음을 MIDI 악기 소리로 바꾸고 있어요';hint='색이 살짝 밝아지면 변환 완료예요. 톡 치면 바뀐 소리를 들을 수 있어요.';}
  else if(subHas(9)){title='서브컵에 원음이 남아 있어요';hint='연결을 확인한 뒤 다시 흔들어 주세요. 음이 잡히지 않으면 비우고 다시 녹음해요.';}
  else if(subHas(10)){title='악기가 서브컵에 남아 있어요';hint='연결을 확인하고 버튼을 꾹 누른 채 다시 기울여 주세요.';}
  else if(subHas(2)){title='빨간 불이 켜지면 녹음해 보세요';hint='5초마다 한 층씩 차올라요. 버튼을 한 번 더 누르면 녹음이 끝나요. 최대 20초예요.';}
  else if(subHas(1,3)){title='툭 치면 녹음한 원음이 나와요';hint='서브컵을 좌우로 3번 흔들면 원음이 지워지고 악기 소리만 남아요.';}
  else if(subHas(5,8)){title='버튼을 꾹 누른 채 기울여 주세요';hint='툭 치면 바뀐 악기를 듣고, 버튼을 누른 채 기울이면 소리 없이 메인컵으로 옮겨요.';}
  else if(top){title='메인컵의 위층부터 듣고 있어요';hint=top.order+'층 · '+ui.variantOf(cfg.ROLES[top.i].id).name+' 소리예요.';}
  else if(parts.length>=2){title='메인컵을 흔들어 섞어 보세요  '+m.shake+' / 8';hint='섞기 전에는 툭 치면 맨 위층부터 악기 소리가 나와요. 섞은 뒤에는 완성곡을 들어요.';}
  else if(parts.length){title='악기를 한 층 더 담아 보세요';hint='메인컵을 툭 치면 지금 담긴 악기 소리를 들을 수 있어요.';}
  else if(!connected){title='서브컵을 연결해 주세요';hint='컵을 세워 두고 서브컵 연결 상태를 확인해 주세요.';}
  if(!demo&&live&&!m.done&&!connected&&!parts.length){
    title='서브컵을 연결해 주세요';
    hint='위쪽 Bluetooth 버튼을 눌러 서브컵 1과 2를 차례로 연결하세요.';
  }
  $('title').textContent=title;$('hint').textContent=hint;
  const extra=suno?.busy?'Suno 연주곡 · '+suno.elapsed+'초 경과 · PC와 인터넷 연결을 유지하세요.':
    suno?.phase==='ready'?'위쪽의 완성곡 듣기에서 초기화 전에 WAV로 저장할 수 있어요.':'';
  $('detail').textContent=problem||job||radio?.summary()||extra||(!m.imu?'메인컵의 흔들기와 기울기 센서를 확인하세요.':'')||
    '버튼 없이 기울이면 그 컵의 소리와 불빛이 모두 사라져요.';
  $('back').hidden=!!m.done||!!parts.length||subHas(1,2,3,4,5,6,7,8,9,10);
  $('replay').hidden=!live||!ready;
  $('replay').textContent=m.play?'다시 듣기':'완성곡 듣기';
  $('sound').textContent=muted?'PC 소리 꺼짐':context?.state==='running'?'PC 소리 켜짐':'PC 소리 허용';
  if((playing||top&&kinds[top.i])&&live&&!muted&&context?.state==='running'){
    const k=top?m.epoch+'-instrument-'+m.listen+'-'+m.layer:m.epoch+'-mix-'+m.play;
    if(songKey!==k){
      songKey=k;
      const full=!top&&suno?.phase==='ready'&&suno.audio;
      const path=full?fullUrl(suno):(top?'/api/clip/'+m.layer:'/api/song.wav')+'?e='+m.epoch;
      play([path],0,top?m.soloPos:m.pos,'',full?k:'').then(ok=>{if(!ok&&songKey===k)songKey='';});
    }
  } else if((!live||(!playing&&!top&&!whole)||muted) && songKey){songKey='';stop();}
}
// 브라우저와 로컬 서버에 같은 요청 번호를 남깁니다. 회차 전환 중 늦은 응답은 무시합니다.
const resetKey='soundcup-reset-v3';
let localReset=Number(stored(resetKey))||0,flushing=false,serial=0,retryAfter=0;
function home(){
  clearPanel();
  serial++;stop();activeEpoch=null;previousTurns=0;songKey=layerKey='';
  app.fontOn=false;app.cTapped=false;setGenre(cfg,'gugak');app.picks=defaultPicks(cfg);
  clearTimeout(timer);$('notice').hidden=true;
  $('layers').replaceChildren();$('simulation').hidden=true;
  look();show('genre');$('home').hidden=false;
}
async function flushReset(){
  if(!localReset||flushing||Date.now()<retryAfter)return;
  const id=localReset;flushing=true;
  const abort=new AbortController(),timeout=setTimeout(()=>abort.abort(),2400);
  try{
    const r=await fetch('/api/reset',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id,offline:true}),signal:abort.signal});
    const result=await r.json();
    if(r.ok&&result.id===id&&localReset===id){
      localReset=0;try{localStorage.removeItem(resetKey);}catch{}
      if(result.storageWarning)notice(result.storageWarning);
    }
  }catch{retryAfter=Date.now()+1000;}
  finally{clearTimeout(timeout);flushing=false;}
}
function resetAll(){
  if(!confirm('녹음과 완성곡을 모두 지우고 처음으로 돌아갈까요? 연결이 끊긴 컵은 재연결 시 비워집니다.'+
      (snapshot?.suno?.busy?' 이미 접수된 Suno 작업은 크레딧이 사용될 수 있습니다.':'')))return;
  radio?.reset();
  localReset=crypto.getRandomValues(new Uint32Array(1))[0]||1;
  try{localStorage.setItem(resetKey,String(localReset));}catch{}
  retryAfter=0;
  snapshot={demo:snapshot?.demo,simDisconnected:snapshot?.simDisconnected,main:null,pending:true,online:false};
  home();render();flushReset();
}
async function poll(){
  const current=serial;
  const abort=new AbortController(),timeout=setTimeout(()=>abort.abort(),2200);
  try{
    if(localReset){await flushReset();if(localReset)return;}
    const res=await fetch('/api/state',{cache:'no-store',signal:abort.signal});
    const data=await res.json();
    if(current!==serial||localReset)return;
    const wasPending=snapshot?.pending;
    snapshot=data;
    if(!data.demo&&!radio)radio=startRadio(notice);
    if(data.pending){
      if(screen!=='genre'||activeEpoch!==null)home();
      render();return;
    }
    const m=snapshot.main;
    if(m && (m.epoch!==activeEpoch || m.done&&screen!=='play')){
      const first=activeEpoch===null;
      activeEpoch=m.epoch;songKey='';
      if(snapshot.chosen||m.done){
        setGenre(cfg,snapshot.genre);app.picks=snapshot.picks;app.fontOn=true;look();show('play');
      }else if(!first||wasPending){home();activeEpoch=m.epoch;}
    }
    render();
  }catch(err){
    if(current!==serial)return;
    if(snapshot)snapshot.online=false;
    if(songKey){stop();songKey='';}
    $('connection').textContent='전시 서버 연결 대기';
  }finally{clearTimeout(timeout);setTimeout(poll,150);}
}
$('back').onclick=()=>show(screen==='pick'?'genre':'pick');
$('again').onclick=$('home').onclick=resetAll;
$('demoLink').onclick=()=>post('demo',{step:'link'}).catch(e=>notice(e.message));
$('replay').onclick=()=>post('replay').catch(e=>notice(e.message));
$('sound').onclick=()=>{
  muted=$('sound').textContent==='PC 소리 켜짐';try{localStorage.setItem('pcMuted',muted?'1':'0');}catch{}
  if(muted){stop();pausePanel();}render();
};
async function rehearsal(step){
  const match=/^listen([12])$/.exec(step);
  const serialAt=serial;
  if(match){
    const res=await fetch('/api/audition',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({id:+match[1],epoch:activeEpoch})});
    if(serialAt!==serial)return;
    if(!res.ok)throw Error('서브컵에 담긴 소리가 없어요.');
    const url=URL.createObjectURL(await res.blob());
    try{if(serialAt===serial)await play([url],25,0,'sub'+match[1]);}finally{URL.revokeObjectURL(url);}
    return;
  }
  if(/^(convert|clear|pour)/.test(step)&&previewing==='sub'+step.at(-1))stop();
  if(step==='tilt'||step==='shake'&&!snapshot?.main?.done||step==='tap'&&snapshot?.main?.pos===-99999||step.startsWith('pour')){stop();songKey='';}
  await post('demo',{step});
}
document.querySelectorAll('[data-step]').forEach(b=>b.onclick=()=>rehearsal(b.dataset.step).catch(e=>notice(e.message)));
initPanel(stop);
look();poster.renderGenre(ui,$('s-genre'));poll();
