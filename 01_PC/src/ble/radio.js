import {session} from './secure.js';
import {Hub,names,uuid,localBridge,parseStatus} from './bridge.js';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const $=id=>document.getElementById(id);
const types=['메인컵','서브컵 1','서브컵 2'];
const remember=(id,value)=>{try{if(value)localStorage.setItem('SC5-confirmed-'+id,value);else localStorage.removeItem('SC5-confirmed-'+id);}catch{}};
const recall=id=>{try{return localStorage.getItem('SC5-confirmed-'+id);}catch{return null;}};
async function timed(op,ms=7500){
  let timer;
  try{return await Promise.race([op,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('응답 지연')),ms);})]);}
  finally{clearTimeout(timer);}
}
function explain(e){
  if(e.name==='NotFoundError')return '선택 취소됨 · 컵이 안 보이면 아래 안내를 확인하세요.';
  if(e.name==='SecurityError'||e.name==='NotAllowedError')return '이 사이트의 Bluetooth 장치 선택 권한을 확인하세요.';
  if(e.name==='NetworkError')return '연결이 끊겼습니다. 전시 탭을 하나만 열고 컵 전원을 확인하세요.';
  return e.message?.length<72?e.message:'Bluetooth 연결을 확인하세요.';
}
export function startRadio(notice){
  const dialog=$('blePanel'),open=$('connection'),message=$('bleMessage');
  const call=localBridge(),hub=new Hub(call,notice);
  let active=true,ready=false,busy=false,warning='',lastNotice=0;
  const available=!!navigator.bluetooth&&!!window.isSecureContext;
  open.onclick=()=>dialog.showModal();
  $('bleClose').onclick=()=>dialog.close();
  dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close();});
  const rows=hub.nodes.map(node=>{
    const el=$('ble'+node.id),button=el.querySelector('button');
    button.onclick=()=>node.device?forget(node):choose(node);
    return {button,status:el.querySelector('output')};
  });
  function draw(){
    message.textContent=!available?'Windows PC의 Chrome에서 http://127.0.0.1:8000/ 을 열고 Bluetooth를 켜세요.':
      !ready?'다른 전시 탭이 열려 있으면 닫아 주세요.':warning||(hub.nodes.some(n=>n.failed)?
      '같은 ZIP의 컵 코드와 PC 프로그램을 사용하세요. 아래에서 연결 점검 방법을 볼 수 있습니다.':
      '인터넷 Wi-Fi는 켜 두세요. 세 컵이 연결되면 이 창을 닫고 장르를 고르세요.');
    for(const node of hub.nodes){
      const {button,status}=rows[node.id];
      const up=node.s&&performance.now()-node.s.at<3000;
      status.textContent=up?(node.info||'연결됨 · AES · '+node.s.cap+' B'):(node.message||'연결 대기');
      status.classList.toggle('ok',!!up);
      button.disabled=!ready||!available||!!node.selecting;
      button.textContent=node.device?(up?'연결 해제':'재시도 중지'):'연결';
    }
  }
  function forget(node){
    const d=node.device;
    node.run=(node.run||0)+1;
    node.failed=false;node.device=null;hub.stop(node.id);node.ctrl=null;node.bulk=null;node.message='';remember(node.id,null);
    if(d?.gatt?.connected)d.gatt.disconnect();
    draw();
  }
  async function choose(node){
    if(node.selecting||!ready||!available)return;
    node.failed=false;node.selecting=true;node.message='목록에서 선택하세요.';draw();
    try{
      const device=await navigator.bluetooth.requestDevice({filters:[{name:node.name}],optionalServices:[uuid(0)]});
      link(node,device);
    }catch(e){node.message=explain(e);}finally{node.selecting=false;draw();}
  }
  async function link(node,device,confirmed=false){
    if(node.device||!active)return;
    const run=node.run=(node.run||0)+1;
    node.device=device;
    const current=()=>active&&node.run===run&&node.device===device;
    let retry=0;
    while(current()){
      let audio,changed,phase='장치 연결',stop=false,listening=false;
      const stage=(part,hint=part+' 중')=>{phase=part;if(current()){node.message=hint;draw();}};
      try{
        stage('장치 연결',retry?'다시 연결 중':'컵에 연결 중');
        const g=await timed(device.gatt.connect(),45000);
        if(!current()){if(!node.device)g.disconnect();break;}
        stage('서비스 확인');
        const service=await timed(g.getPrimaryService(uuid(0)),18000);
        if(!current())break;
        const status=await timed(service.getCharacteristic(uuid(1)),15000);
        if(!current())break;
        const command=await timed(service.getCharacteristic(uuid(2)),15000);
        if(!current())break;
        audio=await timed(service.getCharacteristic(uuid(3)),15000);
        if(!current())break;
        const handshake=await timed(service.getCharacteristic(uuid(4)),15000);
        if(!current())break;
        stage('컵 인증','같은 키트의 컵인지 확인 중');
        const secure=await session(node.id,handshake,call,timed,current);
        if(!current())break;
        stage('상태 확인');
        const readStatus=async()=>parseStatus(await secure.open(1,await timed(status.readValue())),node.id);
        const initial=await readStatus();
        if(!current())break;
        stage('알림 설정');
        let pending=Promise.resolve();
        listening=true;
        changed=e=>{
          if(!current()||!listening)return;
          const v=e.target.value;
          const frame=new DataView(v.buffer.slice(v.byteOffset,v.byteOffset+v.byteLength));
          // Preserve order across asynchronous Web Crypto calls. The Hub asks
          // again for missing audio from its last authenticated offset.
          pending=pending.then(async()=>{
            if(!current()||!listening)return;
            const plain=await secure.open(3,frame);
            if(current()&&listening)hub.receive(node.id,plain);
          }).catch(()=>{});
        };
        audio.addEventListener('characteristicvaluechanged',changed);
        await timed(audio.startNotifications(),12000);
        if(!current())break;
        confirmed=true;remember(node.id,device.id);
        phase='데이터 통신';node.failed=false;
        node.s=initial;node.limit=224;node.message='';retry=0;
        let confirmedWrites=false;
        const write=async(data,fast)=>{
          const packet=await secure.seal(data);
          if(!current()||!listening||!g.connected)throw Error('연결 종료');
          if(fast&&!confirmedWrites){
            try{await timed(command.writeValueWithoutResponse(packet));return;}
            catch(e){
              if(!g.connected||!current()||!listening||e.message==='응답 지연')throw e;
              confirmedWrites=true;
              return write(data,false);
            }
          }
          await timed(command.writeValueWithResponse(packet));
        };
        node.ctrl=data=>write(data,false);
        node.bulk=data=>write(data,true);
        draw();
        while(current()&&g.connected){
          const snap=await readStatus();
          if(!current())break;
          try{await hub.step(node,snap);}
          catch(e){
            if(!e.status)throw e;
            if(e.status!==409)warning=e.message;
            await sleep(300);
          }
          if(dialog.open)draw();
          await sleep(node.info?12:(node.id===0?80:130));
        }
      }catch(e){
        if(current()){
          const denied=['NotAllowedError','SecurityError'].includes(e.name);
          stop=!confirmed||denied||['컵 인증','상태 확인','알림 설정'].includes(phase)||e.name==='NotFoundError';
          const reason=e.name==='NotFoundError'?'3.4.1 업로드와 이전 Windows 등록을 확인하세요.':
            phase==='컵 인증'&&e.name==='NetworkError'?'같은 ZIP의 CupKey.h와 시리얼 BLE AUTH를 확인하세요.':explain(e);
          node.message=phase+' 실패 · '+reason+' ('+e.name+')';
          if(stop)node.failed=true;
        }
      }
      finally{
        listening=false;
        if(audio&&changed)audio.removeEventListener('characteristicvaluechanged',changed);
        if(current()){
          hub.stop(node.id);node.ctrl=null;node.bulk=null;
          if(device.gatt.connected)device.gatt.disconnect();
          if(stop){
            remember(node.id,null);node.device=null;
          }else if(!node.message)node.message='연결 끊김 · 다시 시도합니다.';
          draw();
        }
      }
      if(current())await sleep(Math.min(9500,1000+1250*retry++));
    }
  }
  async function report(){
    if(!active)return;
    try{await hub.exchange();warning='';}
    catch(e){
      hub.binding=null;warning=e.message;
      if(!dialog.open&&performance.now()-lastNotice>12000){lastNotice=performance.now();notice(warning);}
    }
    if(dialog.open)draw();
    setTimeout(report,120);
  }
  async function own(){
    if(!active||busy)return;
    busy=true;ready=true;draw();report();
    if(navigator.bluetooth?.getDevices){
      try{
        const list=await navigator.bluetooth.getDevices();
        for(const node of hub.nodes){
          const old=list.find(d=>d.id===recall(node.id)&&d.name===node.name);
          if(old&&!node.device&&!node.selecting){link(node,old,true);await sleep(450);}
        }
      }catch{}
    }
    if(active)await new Promise(resolve=>window.addEventListener('pagehide',resolve,{once:true}));
  }
  draw();
  if(available){
    if(navigator.locks)navigator.locks.request('soundcup-ble-central',own).catch(()=>{warning='전시 탭을 다시 열어 주세요.';});
    else own();
  }
  window.addEventListener('pagehide',()=>{
    active=false;
    for(const n of hub.nodes)if(n.device?.gatt.connected)n.device.gatt.disconnect();
    hub.invalidate();
  });
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
  return {
    reset:()=>hub.invalidate(),
    summary(){
      return hub.nodes.map(n=>n.info&&types[n.id]+' · '+n.info).filter(Boolean).join('   /   ');
    }
  };
}
