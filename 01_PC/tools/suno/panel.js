'use strict';
const $=id=>document.getElementById(id);
let state={},sending=false,lastAudio='',opened=false,init=false;
const embedded=window.parent!==window;
$('close').hidden=!embedded;
function parentMessage(action){if(embedded)parent.postMessage({soundCup:action},location.origin);}
function closePanel(){
  $('key').value='';$('consent').checked=false;
  $('audio').pause();
  parentMessage('close');
}
$('close').onclick=closePanel;
document.addEventListener('keydown',e=>{if(e.key==='Escape')closePanel();});
$('audio').onplay=()=>parentMessage('listen');
const minutes=t=>Math.floor(t/60)+'분 '+String(t%60).padStart(2,'0')+'초';
function draw(s){
  const phase=s.phase;
  const before=state;
  state=s;
  $('link').textContent=s.online?(s.count?s.title+' · 악기 '+s.count+'개':'메인컵 연결'):'메인컵 연결 대기';
  $('time').textContent=s.busy?minutes(s.elapsed):'';
  $('headline').textContent=s.headline;
  $('message').textContent=s.error||({
    idle:'키를 먼저 입력하면 마지막 흔들기에서 자동으로 생성합니다. 키가 없으면 섞은 뒤 기존 합주를 선택할 수 있어요.',
    armed:'악기를 두 층 이상 담고 메인컵을 8번 흔들어 주세요. 섞을 때마다 크레딧을 사용합니다.',
    key:'악기 소리는 준비됐어요. 아래에 키를 적용한 다음 이번 합주의 생성을 눌러 주세요.',
    confirm:'이번 합주에 한해 아래 버튼으로 생성을 시작하세요. 크레딧을 사용합니다.',
    upload:'선택한 악기 소리만 모아 보내고 있어요.',
    submit:'한 번만 요청합니다. 잠시 기다려 주세요.',
    waiting:'PC를 인터넷에 연결한 채 기다리세요. 설정 패널을 닫아도 작업은 계속됩니다.',
    download:'음원 파일을 PC에서 확인하고 있어요.',
    decode:'전시 화면을 계속 열어 두세요.',
    send:s.online?'전송이 끝나면 컵의 불빛이 일정해져요.':'연결이 돌아오면 준비한 곡을 보냅니다.',
    local:'합주를 컵에 담고 있어요.',
    localReady:'Suno 생성을 건너뛰었습니다. 컵을 툭 치면 기존 합주가 나옵니다.',
    ready:'완성곡은 '+Number(s.seconds.toFixed(2))+'초예요. PC와 메인컵에서 같은 구간을 들어요. 초기화 전에 WAV 파일로 저장하세요.'
  })[phase];
  $('meter').hidden=!s.busy;
  $('badge').textContent=s.key?'자동 생성 켜짐':'키 없음';
  $('badge').classList.toggle('on',s.key);
  if(!init||s.key!==before.key){$('settings').open=!s.key;init=true;}
  $('usage').hidden=!s.key;
  $('credit').textContent=(s.temporary?'임시 콜백':'내 콜백')+(s.balance===null?'':' · 확인 시 '+s.balance+' 크레딧');
  $('start').hidden=!(s.key&&(phase==='confirm'||phase==='error'&&(!s.task||s.terminal)));
  $('start').textContent=phase==='error'?'새로 생성 · 크레딧 사용':'이번 합주로 생성';
  $('resume').hidden=!(phase==='error'&&s.task&&!s.terminal&&s.key);
  $('local').hidden=!['error','key','confirm'].includes(phase);
  $('task').hidden=!s.task;$('task').textContent=s.task?'접수 번호  '+s.task:'';
  $('player').hidden=!s.audio;
  const file=s.audio?'/suno/full?id='+encodeURIComponent(s.id):'';
  if(file!==lastAudio){
    $('audio').pause();$('audio').removeAttribute('src');$('audio').load();
    if(file){$('audio').src=file;$('save').href=file+'&save=1';}
    lastAudio=file;
  }
  $('activate').disabled=$('forget').disabled=!!s.busy||sending;
  for(const id of ['start','resume','local']) $(id).disabled=sending||!s.online;
}
async function submit(route,body){
  if(sending)return;
  sending=true;draw(state);
  $('note').textContent=route==='activate'?'키와 크레딧을 확인하고 콜백을 준비합니다. 최대 45초 정도 걸립니다.':'';
  try{
    const res=await fetch('/suno/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-SoundCup':'1'},body:JSON.stringify(body)});
    const result=await res.json();
    if(!res.ok)throw Error(result.error||'요청을 확인하세요.');
    $('note').textContent='';
    if(route==='activate'){$('key').value='';$('consent').checked=false;$('settings').open=false;}
    if(route==='forget'){$('key').value='';$('callback').value='';$('consent').checked=false;}
    if(route==='action'||route==='activate')window.scrollTo(0,0);
  }catch(e){$('note').textContent=e.message||'연결을 확인하세요.';}
  finally{sending=false;await refresh();}
}
$('activate').onclick=()=>{
  if(!$('key').value.trim()){$('note').textContent='SunoAPI.org 키를 입력해 주세요.';return;}
  if(!$('consent').checked){$('note').textContent='외부 전송과 크레딧 사용 안내를 확인해 주세요.';return;}
  const key=$('key').value;$('key').value='';
  submit('activate',{key,callback:$('callback').value});
};
$('forget').onclick=()=>submit('forget',{});
for(const action of ['local','resume','start']) $(action).onclick=()=>{
  if(action==='start'&&!confirm('이 합주를 Suno에 보내 새 곡을 요청할까요? 생성 크레딧을 사용합니다.'))return;
  if(action==='local'&&!confirm('이번 컵은 기존 합주로 완성할까요? 다음 체험에서 다시 Suno를 사용할 수 있습니다.'))return;
  submit('action',{action,id:state.id});
};
let seq=0;
async function refresh(){
  const n=++seq;
  try{
    const r=await fetch('/suno/status',{cache:'no-store'});if(!r.ok)throw Error();
    const s=await r.json();if(n===seq)draw(s);
  } catch{$('link').textContent='PC 서버를 확인하세요.';}
}
window.addEventListener('message',e=>{
  if(e.origin!==location.origin||e.source!==parent)return;
  if(e.data?.soundCup==='open'){opened=true;refresh();$('close').focus();}
  if(e.data?.soundCup==='reset'){
    ++seq;lastAudio='';$('audio').pause();$('audio').removeAttribute('src');$('audio').load();
    $('save').removeAttribute('href');$('player').hidden=true;$('task').hidden=true;
    if(opened)refresh();
  }
  if(e.data?.soundCup==='stop')$('audio').pause();
  if(e.data?.soundCup==='hide'){opened=false;$('key').value='';$('consent').checked=false;$('audio').pause();}
});
refresh();setInterval(()=>{if(!embedded||opened)refresh();},850);
