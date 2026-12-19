// PC와 컵에 같은 구간을 사용합니다. 전체 생성 파일은 디코딩할 때만 읽습니다.
import {FINAL_RATE,stereoPCM} from './final-format.js';
const $=id=>document.getElementById(id);
const dialog=$('sunoDialog'),frame=dialog.querySelector('iframe');
const post=action=>frame.contentWindow.postMessage({soundCup:action},location.origin);
let converting='',controller,fullID='',onPause=()=>{};
export const fullUrl=s=>'/suno/full?id='+encodeURIComponent(s.id);
export function initPanel(stop){
  onPause=stop;
  $('openSuno').onclick=()=>{dialog.showModal();post('open');};
  dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close();});
  dialog.addEventListener('close',()=>{post('hide');$('openSuno').focus();});
  frame.addEventListener('load',()=>{if(dialog.open)post('open');});
  window.addEventListener('message',e=>{
    if(e.origin!==location.origin||e.source!==frame.contentWindow)return;
    if(e.data?.soundCup==='close')dialog.close();
    if(e.data?.soundCup==='listen')onPause();
  });
}
export function pausePanel(){post('stop');}
export function clearPanel(){
  controller?.abort();converting='';fullID='';post('reset');
  if(dialog.open)dialog.close();
}
export function updatePanel(s){
  if(!s)return;
  const label=s.phase==='ready'?'완성곡 듣기':s.busy?'Suno 작업 중':
     s.phase==='error'?'Suno 확인':s.phase==='confirm'?'생성 시작':s.key?'Suno 켜짐':'Suno 설정';
  $('sunoLabel').textContent=label;
  $('openSuno').classList.toggle('on',s.key&&s.phase!=='error');
  if(fullID && fullID!==s.id)post('reset');
  fullID=s.id;
  if(s.phase==='decode'&&converting!==s.nonce){
    controller?.abort();controller=new AbortController();
    converting=s.nonce;
    convert(s,controller.signal).finally(()=>{if(converting===s.nonce)converting='';});
  }else if(s.phase!=='decode'&&converting){controller?.abort();converting='';}
}
async function convert(s,signal){
  const headers={'X-SoundCup':'1'};
  let pcm;
  try{
    const file=await fetch('/suno/source?id='+encodeURIComponent(s.id)+'&nonce='+encodeURIComponent(s.nonce),
      {method:'POST',headers,signal,cache:'no-store'});
    if(!file.ok)throw Error('full');
    const ctx=new OfflineAudioContext(2,1,FINAL_RATE);
    const buffer=await ctx.decodeAudioData(await file.arrayBuffer());
    if(signal.aborted)return;
    pcm=stereoPCM(buffer);
    const result=await fetch('/suno/preview?id='+encodeURIComponent(s.id)+'&nonce='+encodeURIComponent(s.nonce),
      {method:'POST',headers:{...headers,'Content-Type':'application/octet-stream'},body:pcm,signal});
    if(!result.ok&&result.status!==409)throw Error('완성곡 전송 실패');
  }catch{
    if(!signal.aborted)await fetch('/suno/decode-error',{method:'POST',signal,
      headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({id:s.id,nonce:s.nonce})}).catch(()=>{});
    return;
  }
}
