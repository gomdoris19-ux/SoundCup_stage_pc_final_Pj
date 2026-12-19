// SunoAPI.org용 어댑터. 토큰은 두 개의 고정된 서비스에만 사용합니다.
import {randomUUID} from 'node:crypto';
import {lookup as resolve} from 'node:dns';
import https from 'node:https';
import {setTimeout as sleep} from 'node:timers/promises';
const API='https://api.sunoapi.org/api/v1/generate';
const UPLOAD='https://sunoapiorg.redpandaai.co/api/file-stream-upload';
const AUDIO_LIMIT=32*1024*1024;
export class GuideError extends Error{}
export const explain=e=>e instanceof GuideError?e.message:'네트워크 연결을 확인하세요. PC에서 인터넷 Wi-Fi 또는 유선 인터넷을 확인하세요.';
function assertOk(code){
  if(code===200) return;
  let why=({
    400:'요청 형식을 거절했습니다. API 모델과 콜백 주소를 확인하세요.',
    401:'API 키가 올바르지 않습니다. SunoAPI.org 키를 다시 입력하세요.',
    402:'사용 가능한 크레딧을 확인하세요.',403:'이 키의 API 사용 권한을 확인하세요.',
    404:'해당 작업 또는 서비스 주소를 찾을 수 없습니다.',
    405:'요청 빈도가 높습니다. 잠시 후 다시 확인하세요.',
    413:'악기 합주 파일이 업로드 한도를 넘었습니다.',
    422:'서비스가 요청을 거절했습니다. 형식과 콜백 주소를 확인하세요.',
    429:'크레딧 잔액과 요청 횟수 제한을 확인하세요.',
    451:'서비스가 원본 합주 파일을 읽을 수 없습니다.'
  })[code];
  throw new GuideError(why||'서비스 응답 오류 ('+(Number.isInteger(code)?code:'확인 필요')+').');
}
function safeUrl(value){
  let url;
  try{url=new URL(value);}catch{}
  if(!url||url.protocol!=='https:'||url.username||url.password||url.port||!url.hostname.includes('.')||url.hostname.length>250||
    !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname)||url.hostname.endsWith('.local')||url.hostname.endsWith('.localhost'))
    throw new GuideError('공개 HTTPS 오디오 주소를 확인할 수 없습니다.');
  return url;
}
export function callbackAddress(s){
  if(!s)return '';
  if(typeof s!=='string'||s.length>1000)throw new GuideError('콜백 주소가 너무 깁니다.');
  try{
    const u=safeUrl(s);
    if(u.hash||/\.(invalid|example|test)$/.test(u.hostname))throw Error();
    return u.href;
  }catch{throw new GuideError('직접 관리하는 HTTPS 콜백 주소를 사용하세요.');}
}
function bounded(signal,ms){
  const controller=new AbortController();
  const stop=()=>controller.abort();
  if(signal?.aborted)stop();
  signal?.addEventListener('abort',stop,{once:true});
  const timer=setTimeout(stop,ms);
  return {signal:controller.signal,release(){clearTimeout(timer);signal?.removeEventListener('abort',stop);}};
}
// CDN 요청에는 키를 포함하지 않습니다. 실제 연결에도 검사한 IPv4 주소를 사용합니다.
function publicV4(address){
  const [a,b,c]=address.split('.').map(Number);
  return a>0&&a<224&&![10,127].includes(a)&&!(a===100&&b>=64&&b<128)&&
    !(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&[0,168].includes(b))&&
    !(a===198&&[18,19].includes(b))&&!(a===198&&b===51&&c===100)&&!(a===203&&b===0&&c===113);
}
function publicLookup(host,opts,cb){
  resolve(host,{all:true,family:4},(err,ips)=>{
    const ip=ips?.find(x=>publicV4(x.address));
    if(err||!ip) return cb(new GuideError('음원 서버에 연결할 수 없습니다.'));
    opts.all?cb(null,[ip]):cb(null,ip.address,4);
  });
}
async function downloadAudio(value,signal,depth=0){
  const url=safeUrl(value);
  if(depth>4) throw new GuideError('음원 주소가 너무 여러 번 바뀌었습니다.');
  const res=await new Promise((resolve,reject)=>{
    https.get(url,{signal,agent:false,family:4,lookup:publicLookup,headers:{Accept:'audio/*,application/octet-stream'}},resolve).on('error',reject);
  });
  if([301,302,303,307,308].includes(res.statusCode)&&res.headers.location){
    const next=new URL(res.headers.location,url).href;
    res.destroy();return downloadAudio(next,signal,depth+1);
  }
  if(res.statusCode!==200||Number(res.headers['content-length'])>AUDIO_LIMIT||
    /text\/|application\/(json|xml|javascript)/i.test(res.headers['content-type']||'')){
    res.destroy(); throw new GuideError('완성곡 다운로드를 확인하세요. 파일 한도는 32 MB입니다.');
  }
  let n=0;const blocks=[];
  for await(const x of res){
    n+=x.length;if(n>AUDIO_LIMIT) throw new GuideError('완성곡 파일이 32 MB를 넘었습니다.');
    blocks.push(x);
  }
  const audio=Buffer.concat(blocks);
  if(n<1000) throw new GuideError('받은 음원 파일이 너무 짧습니다.');
  const mime=audio.toString('ascii',0,4)==='RIFF'?'audio/wav':
    audio.toString('ascii',4,8)==='ftyp'?'audio/mp4':audio.toString('ascii',0,4)==='OggS'?'audio/ogg':'audio/mpeg';
  return {audio,mime};
}
function stopIfStale(s){
  if(s.aborted) throw new GuideError('초기화로 작업을 중단했습니다.');
}
export function createProvider({request=globalThis.fetch,download=downloadAudio,interval=7500,wait=sleep,maxWait=600000}={}){
  async function api(url,key,signal,body){
    const bound=bounded(signal,body?65000:18000);
    try{
      const form=body instanceof FormData;
      const headers={Authorization:'Bearer '+key,Accept:'application/json'};
      if(body&&!form)headers['Content-Type']='application/json';
      const res=await request(url,{method:body?'POST':'GET',headers,body:form?body:JSON.stringify(body),
                                redirect:'error',signal:bound.signal});
      if(!res.ok){res.body?.cancel?.().catch(()=>{});assertOk(res.status);}
      const data=await res.json();
      assertOk(Number(data.code??(data.success===true?200:0)));
      return data.data;
    }finally{bound.release();}
  }
  return {
    async balance(key,signal){
      const d=await api(API+'/credit',key,signal);
      const val=Number(d?.credits??d?.credit??d);
      if(!Number.isFinite(val)||d===null)throw new GuideError('잔여 크레딧을 확인할 수 없습니다.');
      if(val<=0)throw new GuideError('남은 크레딧이 없습니다. 충전 후 다시 확인하세요.');
      return val;
    },
    async create({wav,title,style,key,callback,signal,onPhase}){
      stopIfStale(signal);
      if(!callback)throw new GuideError('공개 HTTPS 콜백 주소가 필요합니다.');
      onPhase('upload');
      const file='cups-'+randomUUID()+'.wav';
      const data=new FormData();
      data.append('file',new Blob([wav],{type:'audio/wav'}),file);
      data.append('uploadPath','audio/soundcup');data.append('fileName',file);
      const upload=await api(UPLOAD,key,signal,data);
      stopIfStale(signal);
      const uploadUrl=safeUrl(upload?.downloadUrl||upload?.fileUrl).href;
      onPhase('submit');
      const result=await api(API+'/upload-cover',key,signal,{
        uploadUrl,model:'V6',callBackUrl:callback,instrumental:true,
        title:title.slice(0,75),style:style.slice(0,950),audioWeight:0.82,
        styleWeight:0.53,weirdnessConstraint:0.24
      });
      const id=result?.taskId;
      if(typeof id!=='string'||!id||id.length>220)throw new GuideError('접수 번호가 없습니다. 다시 생성하기 전에 서비스 작업 내역을 확인하세요.');
      return id;
    },
    async collect(id,{key,signal,onPhase}){
      const until=Date.now()+maxWait;
      let failures=0;
      onPhase('waiting');
      do{
        stopIfStale(signal);
        let result;
        try{result=await api(API+'/record-info?taskId='+encodeURIComponent(id),key,signal);failures=0;}
        catch(e){
          if(e instanceof GuideError||++failures>=4||signal.aborted)throw e;
          await wait(interval,undefined,{signal});continue;
        }
        stopIfStale(signal);
        const status=String(result?.status||'').toUpperCase();
        if(result?.taskId && result.taskId!==id)throw new GuideError('접수 번호가 일치하지 않아 결과를 버렸습니다.');
        const tracks=result?.response?.sunoData??result?.response?.suno_data??[];
        const link=Array.isArray(tracks)&&tracks.map(x=>x?.audioUrl||x?.audio_url).find(Boolean);
        if(link && ['SUCCESS','FIRST_SUCCESS','CALLBACK_EXCEPTION'].includes(status)){
          onPhase('download');
          const bound=bounded(signal,75000);
          try{return await download(safeUrl(link).href,bound.signal);}finally{bound.release();}
        }
        if(/FAILED|ERROR|EXCEPTION|CANCELLED|REJECT/.test(status)){
          const terminal=/^CREATE_TASK_FAILED|^GENERATE_AUDIO_FAILED|^SENSITIVE_WORD_ERROR|^FAILED$/.test(status);
          const e=new GuideError(terminal?'서비스에서 생성에 실패했습니다. 작업 내역을 확인하세요.':'결과 전송에 문제가 있습니다. 기존 작업을 다시 조회하세요.');
          e.terminal=terminal;throw e;
        }
        if(status==='SUCCESS'&&!link)throw new GuideError('완료된 작업의 음원 주소가 없습니다. 기존 작업을 다시 조회하세요.');
        await wait(interval,undefined,{signal});
      }while(Date.now()<until);
      throw new GuideError('10분 동안 기다렸습니다. 기존 작업을 다시 조회할 수 있습니다.');
    }
  };
}
