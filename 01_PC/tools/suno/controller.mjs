import {makeFinal} from './master.mjs';
export {cupAudio} from './master.mjs';
import {callbackTunnel} from './callback.mjs';
import {randomUUID} from 'node:crypto';
import {callbackAddress,createProvider,explain,GuideError} from './provider.mjs';

const captions={
  idle:'첫 소리를 기다려요', armed:'흔들면 연주곡을 만들어요', key:'API 키를 설정하세요',
  confirm:'이번 합주를 보낼 준비가 됐어요', upload:'악기 합주를 전송하고 있어요',submit:'Suno에 편곡을 요청했어요',
  waiting:'가사 없는 연주곡을 만들고 있어요',download:'연주곡을 받고 있어요',decode:'최대 20초로 완성곡을 정리하고 있어요',
  send:'메인컵으로 보내고 있어요', ready:'완성됐어요. 메인컵을 툭 쳐 보세요',
  local:'기존 합주를 메인컵으로 보내고 있어요', localReady:'기존 합주가 준비됐어요',error:'작업을 확인하세요'
};
const busy=new Set(['upload','submit','waiting','download','decode']);
function genreStyle(g,genre,picks,clips){
  const words=[];
  for(let i=0;i<4;i++){
    if(!clips[i])continue;
    const c=g.cups[i],v=c?.variants.find(x=>x.id===picks?.[c.id])||c?.variants[0];
    const word=v?.word||v?.name;
    if(word && !/vocals?|choir|rap\b|singing|voice|보컬|노래|합창/i.test(word))words.push(word);
  }
  const name=({gugak:'Korean traditional gugak',ballad:'lyrical piano ballad',rock:'rock',hiphop:'hip hop beat',
    electronic:'electronic dance',lofi:'lo-fi jazz',trot:'Korean trot',jazz:'jazz',bossa:'bossa nova',
    kpop:'K-pop dance instrumental',citypop:'city pop',classical:'classical chamber music'})[genre]||genre;
  return ['Pure instrumental ensemble',name,g.BPM+' BPM',...words,
    'Arrange a concise 20-second instrumental with a musical ending by 20 seconds. Preserve the uploaded rhythm, accents and melodic motifs. Start immediately with the main theme. Let the instruments carry every melody. No human voice, no vocals, no lyrics, no humming, no rap, no spoken words.'].join(', ');
}
// 8마디 합주를 통째로 반복해 약 32초 이상을 준비합니다. 원음 버퍼를 받지 않습니다.
function makeSource(bytes,wav){
  if(!Buffer.isBuffer(bytes)||bytes.length<8000||bytes.length>448000)throw new GuideError('악기 합주의 길이를 확인하세요.');
  const repeats=Math.ceil(32*16000/bytes.length);
  return wav(Buffer.concat(Array(repeats).fill(bytes)));
}
export class Session {
  #key='';
  #callback=callbackAddress('');
  constructor(provider=createProvider(),tunnel=callbackTunnel()){
    this.tunnel=tunnel;
    this.provider=provider;this.round=null;this.mark=null;this.autoFor=null;
    this.online=false;this.busyConfig=false;this.balance=null;
  }
  watch(mark,done,online,reset,masterId){
    this.online=online;this.done=done;
    if(reset||mark!==this.mark){
      this.clear();this.mark=reset?null:mark;
    }
    if(reset||mark===null)return;
    if(!done && online){
      if(this.round)this.clear();
      this.autoFor=this.#key?mark:null;
    }
    const r=this.round;
    if(r && masterId && r.tx===masterId)r.phase=r.phase==='local'||r.phase==='localReady'?'localReady':'ready';
  }
  clear(){
    this.round?.abort?.abort();this.round=null;this.autoFor=null;
  }
  async setKey(raw,callback){
    if(this.busyConfig||busy.has(this.round?.phase))throw new GuideError('현재 작업이 끝난 다음 바꿀 수 있습니다.');
    const key=String(raw||'').trim().replace(/^Bearer\s+/i,'');
    if(!/^[\x21-\x7e]{6,512}$/.test(key))throw new GuideError('SunoAPI.org에서 발급받은 API 키를 입력하세요.');
    const url=callbackAddress(String(callback||'').trim());
    this.busyConfig=true;
    try{
      const credit=await this.provider.balance(key);
      if(busy.has(this.round?.phase))throw new GuideError('작업 중에는 키를 바꿀 수 없습니다.');
      if(!url)await this.tunnel.open();
      else this.tunnel.stop();
      this.#key=key;this.#callback=url;this.balance=credit;
      if(this.round?.phase==='key')this.round.phase='confirm';
      if(this.online&&this.mark&&!this.round&&!this.done)this.autoFor=this.mark;
      return credit;
    } finally {this.busyConfig=false;}
  }
  forget(){
    if(this.busyConfig||busy.has(this.round?.phase))throw new GuideError('작업 중에는 키를 지울 수 없습니다.');
    this.tunnel.stop();
    this.#key='';this.#callback=callbackAddress('');this.balance=null;this.autoFor=null;
    if(this.round?.phase==='confirm')this.round.phase='key';
  }
  select({mark,clips,g,genre,picks,makeMix,wav,encode}){
    if(mark!==this.mark||!this.online||!mark)return null;
    if(!this.done)return null;
    if(!this.round){
      const active=clips.filter(Boolean);
      if(active.length<2||active.some(x=>x.kind!=='instrument'||!x.data?.length))return null;
      const auto=this.autoFor===mark&&!!this.#key;
      const {bytes}=makeMix();
      this.round={id:randomUUID(),phase:this.#key?'confirm':'key',error:'',created:Date.now(),
        title:'SoundCup '+(g.name||genre),count:active.length,style:genreStyle(g,genre,picks,clips),
        source:makeSource(bytes,wav),local:bytes,encode,full:null,task:'',tx:0,output:null};
      this.autoFor=null;
      if(auto&&!this.busyConfig)this.run(false);
    }
    return this.round.output;
  }
  assigned(tx){if(this.round)this.round.tx=tx;}
  async run(resume){
    const r=this.round;
    if(!r||!this.#key||!this.online||r.output||busy.has(r.phase))return;
    if(resume!==!!r.task)return;
    const abort=new AbortController(); r.abort=abort;
    const live=()=>this.round===r&&r.abort===abort&&!abort.signal.aborted;
    const onPhase=p=>{if(live())r.phase=p;};
    r.started=Date.now();r.error='';r.terminal=false;r.phase=resume?'waiting':'upload';
    const opts={key:this.#key,callback:this.#callback,signal:abort.signal,onPhase};
    try{
      if(!resume) {
        if(!opts.callback)opts.callback=await this.tunnel.open();
        if(!live())return;
        const id=await this.provider.create({...opts,wav:r.source,title:r.title,style:r.style});
        if(!live())return;
        r.task=id;this.balance=null;
      }
      if(!live())return;
      const result=await this.provider.collect(r.task,opts);
      if(!live())return;
      r.decoding=result;r.phase='decode';r.decodeId=randomUUID();
    }catch(e){
      if(live()){
        r.error=explain(e)+(r.phase==='submit'?' 접수 여부가 불확실하면 재요청 전에 서비스 작업 내역을 확인하세요.':'');
        r.terminal=!!e.terminal;r.phase='error';
      }
    }
  }
  action(id,act){
    const r=this.round;
    if(!r||r.id!==id||r.output||busy.has(r.phase))throw new GuideError('진행 상태가 바뀌었습니다. 다시 확인하세요.');
    if(act==='local'){
      r.abort?.abort(); r.output=r.local;r.full=null;r.decoding=null;r.phase='local';r.error='';return;
    }
    if(this.busyConfig)throw new GuideError('키 확인이 끝나면 다시 시도하세요.');
    if(!this.#key||!this.online)throw new GuideError('키와 메인컵 연결을 먼저 확인하세요.');
    if(act==='start'&&(!r.task||r.terminal)){
      r.task='';this.run(false);
    }else if(act==='resume'&&r.task&&!r.terminal){
      this.run(true);
    }else throw new GuideError('이 작업은 다시 생성할 수 없습니다.');
  }
  receive(id,nonce,pcm){
    const r=this.round;
    if(!r||r.id!==id||r.phase!=='decode'||r.decodeId!==nonce)return false;
    r.decoding=null;
    if(!pcm){
      r.phase='error';r.error='브라우저에서 곡을 읽지 못했습니다. Chrome이나 Edge에서 기존 작업을 다시 조회하세요.';
      return false;
    }
    try{
      const final=makeFinal(pcm,r.encode);
      r.full=final.full;r.output=final.output;
      r.phase='send';return true;
    }
    catch(e){r.phase='error';r.error=explain(e);return false;}
  }
  state(){
    const r=this.round,phase=r?.phase||(this.#key?'armed':'idle');
    return {id:r?.id||'',phase,online:this.online,key:!!this.#key,balance:this.balance,temporary:!!this.#key&&!this.#callback,
      headline:captions[phase],busy:busy.has(phase),task:r?.task||'',count:r?.count||0,
      title:r?.title||'',error:r?.error||'',terminal:!!r?.terminal,
      elapsed:r?.started?Math.floor((Date.now()-r.started)/1000):0,
      nonce:phase==='decode'?r.decodeId:'',audio:!!r?.full,
      ext:'wav',
      seconds:r?.output?r.output.length/16000:0};
  }
}
